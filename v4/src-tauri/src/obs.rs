//! T2 — the OBS WebSocket v5 client in Rust.
//!
//! A port of configurator/src/main/obs-{auth,client,service}.ts, kept deliberately
//! small: discovery reads OBS's own obs-websocket/config.json (never writes it),
//! the handshake is Hello → Identify (challenge auth when the server asks) →
//! Identified, requests are op 6/7 with string ids, events are op 5. The service
//! keeps one reconnecting session and a snapshot in the shape the renderer's
//! ObsSnapshot expects, so the same UI reads it.
//!
//! Verified against the real server (OBS 33.0.3 / obs-websocket 5.7.6 on
//! 127.0.0.1:4455 with auth on), not a mock.

use base64::Engine;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

const OBS_DEFAULT_PORT: u16 = 4455;
const OBS_RPC_VERSION: u32 = 1;
/// Everything except the high-volume subscriptions (meters, transforms): 2047.
const EVENT_SUBSCRIPTIONS_ALL: u32 = 2047;

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;
type WsWrite = SplitSink<Ws, Message>;
type WsRead = SplitStream<Ws>;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn sha256_base64(value: &str) -> String {
    let digest = Sha256::digest(value.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(digest)
}

/// obs-websocket v5's challenge response:
///   secret = base64(sha256(password + salt)); answer = base64(sha256(secret + challenge))
pub fn compute_auth(password: &str, salt: &str, challenge: &str) -> String {
    let secret = sha256_base64(&format!("{password}{salt}"));
    sha256_base64(&format!("{secret}{challenge}"))
}

#[derive(Clone, Debug)]
pub struct Endpoint {
    pub config_found: bool,
    pub server_enabled: bool,
    pub port: u16,
    pub auth_required: bool,
    pub password: Option<String>,
    pub config_path: Option<String>,
}

impl Endpoint {
    pub fn url(&self) -> String {
        format!("ws://127.0.0.1:{}", self.port)
    }
    pub fn discovery_state(&self) -> &'static str {
        if !self.config_found {
            "config-missing"
        } else if !self.server_enabled {
            "server-disabled"
        } else {
            "found"
        }
    }
}

/// Base directory holding OBS's config (Windows %APPDATA%, macOS Application Support,
/// Linux XDG_CONFIG_HOME or ~/.config).
fn config_base() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var("APPDATA").ok().map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var("HOME")
            .ok()
            .map(|h| PathBuf::from(h).join("Library/Application Support"))
    } else {
        std::env::var("XDG_CONFIG_HOME")
            .ok()
            .map(PathBuf::from)
            .or_else(|| std::env::var("HOME").ok().map(|h| PathBuf::from(h).join(".config")))
    }
}

/// Where OBS keeps the obs-websocket config (obs-websocket 5.2+ and anything bundled in
/// OBS 30+), per platform. Read-only.
pub fn config_path() -> Option<PathBuf> {
    Some(config_base()?.join("obs-studio/plugin_config/obs-websocket/config.json"))
}

/// Older obs-websocket (5.1.x — what Debian 12 ships with OBS 29.0.2) keeps its settings in
/// OBS's global.ini under [OBSWebSocket] instead: FirstLoad, ServerEnabled, ServerPort,
/// AlertsEnabled, AuthRequired, ServerPassword. Read-only.
pub fn legacy_config_path() -> Option<PathBuf> {
    Some(config_base()?.join("obs-studio/global.ini"))
}

/// Parse the [OBSWebSocket] section of global.ini → (server_enabled, port, auth_required,
/// password). None when the section is absent.
pub fn parse_legacy_global_ini(text: &str) -> Option<(bool, u16, bool, Option<String>)> {
    let mut in_section = false;
    let mut seen = false;
    let mut enabled = false;
    let mut port = OBS_DEFAULT_PORT;
    let mut auth = true;
    let mut password: Option<String> = None;
    for raw in text.lines() {
        let line = raw.trim();
        if line.starts_with('[') {
            in_section = line.eq_ignore_ascii_case("[OBSWebSocket]");
            if in_section {
                seen = true;
            }
            continue;
        }
        if !in_section || line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else { continue };
        let (key, value) = (key.trim(), value.trim());
        match key.to_ascii_lowercase().as_str() {
            "serverenabled" => enabled = value.eq_ignore_ascii_case("true"),
            "serverport" => port = value.parse::<u16>().ok().filter(|p| *p > 0).unwrap_or(OBS_DEFAULT_PORT),
            "authrequired" => auth = value.eq_ignore_ascii_case("true"),
            "serverpassword" => password = if value.is_empty() { None } else { Some(value.to_string()) },
            _ => {}
        }
    }
    if seen {
        Some((enabled, port, auth, password))
    } else {
        None
    }
}

/// Read OBS's own obs-websocket config. Never writes to it.
pub fn discover() -> Endpoint {
    let Some(path) = config_path() else {
        return Endpoint { config_found: false, server_enabled: false, port: OBS_DEFAULT_PORT, auth_required: true, password: None, config_path: None };
    };
    let shown = path.to_string_lossy().to_string();
    let parsed: Option<Value> = std::fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str(&text).ok());
    let Some(parsed) = parsed else {
        // No config.json: older obs-websocket (OBS 29 / 5.1.x) keeps the same settings in
        // OBS's global.ini under [OBSWebSocket].
        if let Some(legacy) = legacy_config_path() {
            if let Ok(text) = std::fs::read_to_string(&legacy) {
                if let Some((enabled, port, auth, password)) = parse_legacy_global_ini(&text) {
                    return Endpoint {
                        config_found: true,
                        server_enabled: enabled,
                        port,
                        auth_required: auth,
                        password,
                        config_path: Some(legacy.to_string_lossy().to_string()),
                    };
                }
            }
        }
        return Endpoint { config_found: false, server_enabled: false, port: OBS_DEFAULT_PORT, auth_required: true, password: None, config_path: Some(shown) };
    };
    let port = parsed
        .get("server_port")
        .and_then(|p| p.as_u64())
        .filter(|p| *p > 0 && *p < 65536)
        .map(|p| p as u16)
        .unwrap_or(OBS_DEFAULT_PORT);
    let auth_required = parsed.get("auth_required").and_then(|a| a.as_bool()).unwrap_or(true);
    let password = parsed
        .get("server_password")
        .and_then(|p| p.as_str())
        .filter(|p| !p.is_empty())
        .map(|p| p.to_string());
    let server_enabled = parsed.get("server_enabled").and_then(|s| s.as_bool()).unwrap_or(false);
    Endpoint { config_found: true, server_enabled, port, auth_required, password, config_path: Some(shown) }
}

// ---- state -----------------------------------------------------------------------------

pub struct ObsState {
    pub discovery: Endpoint,
    pub phase: String,
    pub reason: Option<String>,
    pub detail: Option<String>,
    pub attempts: u32,
    pub sessions: u32,
    pub connected_at: Option<u64>,
    pub obs: Option<Value>,
    pub scenes: Option<Value>,
    pub sources: Option<Value>,
    pub events_total: u64,
    pub events_last: Option<Value>,
    pub events_counts: HashMap<String, u64>,
    pub requests_sent: u64,
    pub requests_matched: u64,
    pub requests_unmatched: u64,
    pub next_id: u64,
    pub updated_at: u64,
}

impl ObsState {
    fn new(discovery: Endpoint) -> Self {
        ObsState {
            discovery,
            phase: "idle".into(),
            reason: None,
            detail: None,
            attempts: 0,
            sessions: 0,
            connected_at: None,
            obs: None,
            scenes: None,
            sources: None,
            events_total: 0,
            events_last: None,
            events_counts: HashMap::new(),
            requests_sent: 0,
            requests_matched: 0,
            requests_unmatched: 0,
            next_id: 1,
            updated_at: now_ms(),
        }
    }

    fn guidance(&self) -> Value {
        let title = match self.reason.as_deref() {
            Some("obs-not-running") => Some(format!("Nothing is listening on port {}", self.discovery.port)),
            Some("server-disabled") => Some("OBS's WebSocket server is switched off".to_string()),
            Some("config-missing") => Some("OBS has not written its WebSocket settings yet".to_string()),
            Some("needs-password") => Some("OBS wants a password, but none is in its settings file".to_string()),
            Some("auth-failed") => Some("OBS refused the password".to_string()),
            _ => None,
        };
        match title {
            Some(title) => json!({ "title": title, "steps": [] }),
            None => Value::Null,
        }
    }

    pub fn snapshot(&self) -> Value {
        let connection = json!({
            "phase": self.phase,
            "reason": self.reason,
            "detail": self.detail,
            "attempts": self.attempts,
            "sessions": self.sessions,
            "connectedAt": self.connected_at,
            "guidance": self.guidance(),
        });
        let discovery = json!({
            "state": self.discovery.discovery_state(),
            "configPath": self.discovery.config_path,
            "port": self.discovery.port,
            "authRequired": self.discovery.auth_required,
            "passwordAvailable": self.discovery.password.is_some(),
            "pluginInstalled": false,
            "pluginPath": null,
            "guidance": null,
        });
        let session = self.obs.as_ref().map(|obs| {
            json!({
                "obsStudioVersion": obs.get("obsVersion"),
                "obsWebSocketVersion": obs.get("webSocketVersion"),
                "rpcVersion": obs.get("rpcVersion"),
                "negotiatedRpcVersion": OBS_RPC_VERSION,
                "identifiedAt": self.connected_at,
            })
        });
        json!({
            "discovery": discovery,
            "connection": connection,
            "stale": self.phase != "connected" && self.obs.is_some(),
            "session": session,
            "obs": self.obs,
            "scenes": self.scenes,
            "sources": self.sources,
            "events": { "total": self.events_total, "last": self.events_last, "counts": self.events_counts },
            "requests": {
                "nextId": self.next_id,
                "sent": self.requests_sent,
                "matched": self.requests_matched,
                "unmatched": self.requests_unmatched,
                "pending": 0,
                "numericIdsEchoed": 0,
            },
            "updatedAt": self.updated_at,
        })
    }
}

pub enum Command {
    Request { request_type: String, data: Value, reply: oneshot::Sender<Value> },
    Refresh { reply: Option<oneshot::Sender<()>> },
}

pub struct ObsService {
    state: Arc<Mutex<ObsState>>,
    commands: Mutex<Option<mpsc::Sender<Command>>>,
    on_change: Mutex<Option<Arc<dyn Fn(Value) + Send + Sync>>>,
    /// every op-5 event, as (eventType, eventData) — the feedback engine listens here
    on_event: Mutex<Option<Arc<dyn Fn(String, Value) + Send + Sync>>>,
}

impl ObsService {
    pub fn new() -> Arc<Self> {
        Arc::new(ObsService {
            state: Arc::new(Mutex::new(ObsState::new(discover()))),
            commands: Mutex::new(None),
            on_change: Mutex::new(None),
            on_event: Mutex::new(None),
        })
    }

    pub fn set_listener(&self, listener: Arc<dyn Fn(Value) + Send + Sync>) {
        if let Ok(mut guard) = self.on_change.lock() {
            *guard = Some(listener);
        }
    }

    pub fn set_event_listener(&self, listener: Arc<dyn Fn(String, Value) + Send + Sync>) {
        if let Ok(mut guard) = self.on_event.lock() {
            *guard = Some(listener);
        }
    }

    fn publish(&self) {
        let snapshot = self.snapshot();
        if let Ok(guard) = self.on_change.lock() {
            if let Some(listener) = guard.as_ref() {
                listener(snapshot);
            }
        }
    }

    fn update<F: FnOnce(&mut ObsState)>(&self, change: F) {
        if let Ok(mut state) = self.state.lock() {
            change(&mut state);
            state.updated_at = now_ms();
        }
        self.publish();
    }

    pub fn snapshot(&self) -> Value {
        self.state.lock().map(|s| s.snapshot()).unwrap_or(Value::Null)
    }

    pub fn start(self: &Arc<Self>) {
        let service = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            service.run().await;
        });
    }

    /// Send one request on the live session; answers {ok, code, comment, data} the
    /// way obs-service.ts's send() does. Never throws.
    pub async fn request(&self, request_type: &str, data: Value) -> Value {
        let sender = self.commands.lock().ok().and_then(|g| g.clone());
        let Some(sender) = sender else {
            return json!({ "ok": false, "code": -1, "comment": "no OBS connection", "data": Value::Null });
        };
        let (reply_tx, reply_rx) = oneshot::channel();
        if sender.send(Command::Request { request_type: request_type.to_string(), data, reply: reply_tx }).await.is_err() {
            return json!({ "ok": false, "code": -1, "comment": "no OBS connection", "data": Value::Null });
        }
        match tokio::time::timeout(Duration::from_secs(5), reply_rx).await {
            Ok(Ok(response)) => response,
            _ => json!({ "ok": false, "code": -1, "comment": "the request timed out", "data": Value::Null }),
        }
    }

    pub async fn refresh(&self) {
        let sender = self.commands.lock().ok().and_then(|g| g.clone());
        if let Some(sender) = sender {
            let (tx, rx) = oneshot::channel();
            if sender.send(Command::Refresh { reply: Some(tx) }).await.is_ok() {
                let _ = tokio::time::timeout(Duration::from_secs(5), rx).await;
            }
        }
    }

    async fn run(self: Arc<Self>) {
        loop {
            let endpoint = discover();
            let blocked = if !endpoint.config_found {
                Some("config-missing")
            } else if !endpoint.server_enabled {
                Some("server-disabled")
            } else {
                None
            };
            if let Some(reason) = blocked {
                self.update(|s| {
                    s.discovery = endpoint.clone();
                    s.phase = "unavailable".into();
                    s.reason = Some(reason.into());
                    s.detail = endpoint.config_path.clone();
                });
                tokio::time::sleep(Duration::from_secs(3)).await;
                continue;
            }
            self.update(|s| {
                s.discovery = endpoint.clone();
                s.attempts += 1;
                if s.phase != "connected" {
                    s.phase = "identifying".into();
                }
            });
            let result = self.session(&endpoint).await;
            let reason = result.err().unwrap_or_else(|| "closed".into());
            self.update(|s| {
                s.phase = if s.discovery.server_enabled && s.discovery.config_found {
                    "reconnecting".into()
                } else {
                    "unavailable".into()
                };
                s.reason = Some(reason);
                s.detail = None;
            });
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }

    /// One connection: handshake, first fetch, then serve commands and events.
    async fn session(self: &Arc<Self>, endpoint: &Endpoint) -> Result<(), String> {
        let connect = tokio::time::timeout(Duration::from_secs(3), tokio_tungstenite::connect_async(endpoint.url()));
        let (ws, _) = match connect.await {
            Err(_) => return Err("timeout".into()),
            Ok(Err(_)) => return Err("obs-not-running".into()),
            Ok(Ok(pair)) => pair,
        };
        let (mut write, mut read) = ws.split();

        // Hello (op 0)
        let hello = match tokio::time::timeout(Duration::from_secs(5), read.next()).await {
            Err(_) => return Err("timeout".into()),
            Ok(None) | Ok(Some(Err(_))) => return Err("closed".into()),
            Ok(Some(Ok(Message::Text(text)))) => serde_json::from_str::<Value>(&text).map_err(|_| "protocol".to_string())?,
            Ok(Some(Ok(_))) => return Err("protocol".into()),
        };
        if hello.get("op").and_then(|o| o.as_u64()) != Some(0) {
            return Err("protocol".into());
        }
        let hello_data = hello.get("d").cloned().unwrap_or(Value::Null);
        let hello_rpc = hello_data.get("rpcVersion").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        if hello_rpc != OBS_RPC_VERSION {
            return Err("protocol".into());
        }

        // Identify (op 1) — challenge response when OBS asks for it.
        let mut identify = json!({ "rpcVersion": OBS_RPC_VERSION, "eventSubscriptions": EVENT_SUBSCRIPTIONS_ALL });
        if let Some(authentication) = hello_data.get("authentication") {
            let salt = authentication.get("salt").and_then(|s| s.as_str()).unwrap_or("");
            let challenge = authentication.get("challenge").and_then(|c| c.as_str()).unwrap_or("");
            let Some(password) = endpoint.password.as_deref() else {
                return Err("needs-password".into());
            };
            identify["authentication"] = json!(compute_auth(password, salt, challenge));
        }
        write
            .send(Message::Text(json!({ "op": 1, "d": identify }).to_string().into()))
            .await
            .map_err(|_| "closed".to_string())?;

        // Identified (op 2) or RequestError (op 7)
        match tokio::time::timeout(Duration::from_secs(5), read.next()).await {
            Err(_) => return Err("timeout".into()),
            Ok(None) | Ok(Some(Err(_))) => return Err("closed".into()),
            Ok(Some(Ok(Message::Text(text)))) => {
                let message: Value = serde_json::from_str(&text).map_err(|_| "protocol".to_string())?;
                match message.get("op").and_then(|o| o.as_u64()) {
                    Some(2) => {}
                    Some(7) => {
                        let code = message
                            .get("d")
                            .and_then(|d| d.get("requestStatus"))
                            .and_then(|s| s.get("code"))
                            .and_then(|c| c.as_u64());
                        return Err(if matches!(code, Some(4008) | Some(4009)) { "auth-failed".into() } else { "protocol".into() });
                    }
                    _ => return Err("protocol".into()),
                }
            }
            Ok(Some(Ok(_))) => return Err("protocol".into()),
        }

        let (command_tx, mut command_rx) = mpsc::channel::<Command>(32);
        if let Ok(mut guard) = self.commands.lock() {
            *guard = Some(command_tx);
        }
        self.update(|s| {
            s.phase = "connected".into();
            s.reason = None;
            s.detail = None;
            s.sessions += 1;
            s.connected_at = Some(now_ms());
        });

        let mut pending: Pending = HashMap::new();
        if let Err(error) = self.fetch_all(&mut write, &mut read, &mut pending).await {
            if let Ok(mut guard) = self.commands.lock() {
                *guard = None;
            }
            return Err(error);
        }

        // Serve requests, refreshes and events until the socket closes.
        loop {
            tokio::select! {
                command = command_rx.recv() => {
                    match command {
                        None => return Ok(()),
                        Some(Command::Refresh { reply }) => {
                            if let Err(error) = self.fetch_all(&mut write, &mut read, &mut pending).await {
                                if let Some(reply) = reply { let _ = reply.send(()); }
                                return Err(error);
                            }
                            if let Some(reply) = reply { let _ = reply.send(()); }
                        }
                        Some(Command::Request { request_type, data, reply }) => {
                            match send_request(&mut write, self, &request_type, data).await {
                                Ok(id) => {
                                    let (tx, rx) = oneshot::channel::<Value>();
                                    pending.insert(id, tx);
                                    tauri::async_runtime::spawn(async move {
                                        if let Ok(response) = rx.await {
                                            let _ = reply.send(response);
                                        }
                                    });
                                }
                                Err(error) => {
                                    let _ = reply.send(json!({ "ok": false, "code": -1, "comment": error, "data": Value::Null }));
                                    return Err("closed".into());
                                }
                            }
                        }
                    }
                }
                frame = read.next() => {
                    match frame {
                        None | Some(Err(_)) => return Err("closed".into()),
                        Some(Ok(Message::Text(text))) => {
                            if let Ok(message) = serde_json::from_str::<Value>(&text) {
                                self.route(&mut pending, message);
                            }
                        }
                        Some(Ok(_)) => {}
                    }
                }
            }
        }
    }

    /// Route one incoming message: op 7 responses to whoever is waiting, op 5 events
    /// to the state (counted; the scene event updates the program scene).
    fn route(&self, pending: &mut Pending, message: Value) {
        match message.get("op").and_then(|o| o.as_u64()) {
            Some(7) => {
                let d = message.get("d").cloned().unwrap_or(Value::Null);
                let id = match d.get("requestId") {
                    Some(Value::String(s)) => s.clone(),
                    Some(Value::Number(n)) => n.to_string(),
                    _ => String::new(),
                };
                let status = d.get("requestStatus").cloned().unwrap_or(Value::Null);
                let ok = status.get("result").and_then(|r| r.as_bool()).unwrap_or(false);
                let response = json!({
                    "ok": ok,
                    "code": status.get("code").cloned().unwrap_or(json!(0)),
                    "comment": status.get("comment").cloned().unwrap_or(Value::Null),
                    "data": d.get("responseData").cloned().unwrap_or(Value::Null),
                });
                if let Some(tx) = pending.remove(&id) {
                    self.update(|s| s.requests_matched += 1);
                    let _ = tx.send(response);
                } else {
                    self.update(|s| s.requests_unmatched += 1);
                }
            }
            Some(5) => {
                let d = message.get("d").cloned().unwrap_or(Value::Null);
                let event_type = d.get("eventType").and_then(|t| t.as_str()).unwrap_or("Unknown").to_string();
                let data = d.get("eventData").cloned().unwrap_or(Value::Null);
                let at = now_ms();
                let event_for_listener = (event_type.clone(), data.clone());
                self.update(|s| {
                    s.events_total += 1;
                    s.events_last = Some(json!({ "type": event_type, "at": at }));
                    *s.events_counts.entry(event_type.clone()).or_insert(0) += 1;
                    if event_type == "CurrentProgramSceneChanged" {
                        if let Some(scene) = data.get("sceneName").and_then(|n| n.as_str()) {
                            if let Some(scenes) = s.scenes.as_mut() {
                                scenes["programScene"] = json!(scene);
                            }
                        }
                    }
                });
                if let Ok(guard) = self.on_event.lock() {
                    if let Some(listener) = guard.as_ref() {
                        listener(event_for_listener.0, event_for_listener.1);
                    }
                }
            }
            _ => {}
        }
    }

    async fn fetch_all(&self, write: &mut WsWrite, read: &mut WsRead, pending: &mut Pending) -> Result<(), String> {
        let version = request(write, read, pending, self, "GetVersion", json!({})).await?;
        if version.get("ok").and_then(|o| o.as_bool()) != Some(true) {
            return Err("protocol".into());
        }
        let data = version.get("data").cloned().unwrap_or(Value::Null);
        let available: Vec<String> = data
            .get("availableRequests")
            .and_then(|a| a.as_array())
            .map(|items| items.iter().filter_map(|i| i.as_str().map(String::from)).collect())
            .unwrap_or_default();
        let obs = json!({
            "version": data.get("obsVersion").cloned().unwrap_or(Value::Null),
            "webSocketVersion": data.get("obsWebSocketVersion").cloned().unwrap_or(Value::Null),
            "rpcVersion": data.get("rpcVersion").cloned().unwrap_or(json!(OBS_RPC_VERSION)),
            "platform": data.get("platform").cloned().unwrap_or(Value::Null),
            "platformDescription": data.get("platformDescription").cloned().unwrap_or(Value::Null),
            "availableRequests": available,
            "fetchedAt": now_ms(),
        });

        let scene_list = request(write, read, pending, self, "GetSceneList", json!({})).await?;
        let scene_data = scene_list.get("data").cloned().unwrap_or(Value::Null);
        let mut names: Vec<String> = Vec::new();
        let mut uuids = serde_json::Map::new();
        if let Some(scenes) = scene_data.get("scenes").and_then(|s| s.as_array()) {
            for scene in scenes {
                if let Some(name) = scene.get("sceneName").and_then(|n| n.as_str()) {
                    names.push(name.to_string());
                    if let Some(uuid) = scene.get("sceneUuid").and_then(|u| u.as_str()) {
                        uuids.insert(name.to_string(), json!(uuid));
                    }
                }
            }
        }
        let mut program_scene = scene_data
            .get("currentProgramSceneName")
            .and_then(|n| n.as_str())
            .map(String::from);
        if let Ok(program) = request(write, read, pending, self, "GetCurrentProgramScene", json!({})).await {
            if let Some(name) = program.get("data").and_then(|d| d.get("currentProgramSceneName")).and_then(|n| n.as_str()) {
                program_scene = Some(name.to_string());
            }
        }
        let mut program_items: Option<usize> = None;
        if let Some(scene) = &program_scene {
            if let Ok(list) = request(write, read, pending, self, "GetSceneItemList", json!({ "sceneName": scene })).await {
                program_items = list.get("data").and_then(|d| d.get("sceneItems")).and_then(|i| i.as_array()).map(|a| a.len());
            }
        }
        let scenes = json!({
            "count": names.len(),
            "names": names,
            "uuids": uuids,
            "programScene": program_scene,
            "programSceneItems": program_items,
        });

        let input_list = request(write, read, pending, self, "GetInputList", json!({})).await?;
        let inputs: Vec<Value> = input_list
            .get("data")
            .and_then(|d| d.get("inputs"))
            .and_then(|i| i.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|input| {
                        Some(json!({
                            "name": input.get("inputName")?.as_str()?,
                            "kind": input.get("inputKind").and_then(|k| k.as_str()).unwrap_or(""),
                            "uuid": input.get("inputUuid").and_then(|u| u.as_str()).unwrap_or(""),
                        }))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let sources = json!({ "count": inputs.len(), "items": inputs });

        self.update(|s| {
            s.obs = Some(obs);
            s.scenes = Some(scenes);
            s.sources = Some(sources);
        });
        Ok(())
    }
}

type Pending = HashMap<String, oneshot::Sender<Value>>;

async fn send_request(write: &mut WsWrite, service: &ObsService, request_type: &str, data: Value) -> Result<String, String> {
    let id = {
        let mut state = service.state.lock().map_err(|_| "state".to_string())?;
        let id = state.next_id;
        state.next_id += 1;
        state.requests_sent += 1;
        id
    };
    let mut d = serde_json::Map::new();
    d.insert("requestType".into(), json!(request_type));
    d.insert("requestId".into(), json!(id.to_string()));
    if !data.is_null() {
        d.insert("requestData".into(), data);
    }
    let payload = json!({ "op": 6, "d": Value::Object(d) });
    write
        .send(Message::Text(payload.to_string().into()))
        .await
        .map_err(|_| "closed".to_string())?;
    Ok(id.to_string())
}

/// Send one request and wait for its response; events and other responses arriving
/// in between are routed.
async fn request(
    write: &mut WsWrite,
    read: &mut WsRead,
    pending: &mut Pending,
    service: &ObsService,
    request_type: &str,
    data: Value,
) -> Result<Value, String> {
    let id = send_request(write, service, request_type, data).await?;
    let (tx, mut rx) = oneshot::channel::<Value>();
    pending.insert(id, tx);
    loop {
        match read.next().await {
            None | Some(Err(_)) => return Err("closed".into()),
            Some(Ok(Message::Text(text))) => {
                if let Ok(message) = serde_json::from_str::<Value>(&text) {
                    service.route(pending, message);
                }
                match rx.try_recv() {
                    Ok(value) => return Ok(value),
                    Err(oneshot::error::TryRecvError::Closed) => return Err("closed".into()),
                    Err(oneshot::error::TryRecvError::Empty) => {}
                }
            }
            Some(Ok(_)) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_global_ini_section_is_parsed() {
        let ini = "[General]\nLanguage=en-US\n\n[OBSWebSocket]\nFirstLoad=false\nServerEnabled=true\nServerPort=4455\nAlertsEnabled=false\nAuthRequired=true\nServerPassword=rebelldeck-vm-4455\n\n[Other]\nServerPassword=wrong\n";
        let (enabled, port, auth, password) = parse_legacy_global_ini(ini).expect("section present");
        assert!(enabled);
        assert_eq!(port, 4455);
        assert!(auth);
        assert_eq!(password.as_deref(), Some("rebelldeck-vm-4455"));
    }

    #[test]
    fn legacy_global_ini_without_section_is_none() {
        assert!(parse_legacy_global_ini("[General]\nFirstRun=true\n").is_none());
    }
}

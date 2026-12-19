//! T3 slice 3 — the feedback engine in Rust.
//!
//! Port of configurator/src/main/obs-feedback.ts. The deck firmware shows state by
//! note number: a note on a button's own number sets that button's mute state (white
//! lamp and the mixer's mute column), a note on a key's own number paints its pixel.
//! In WebSocket mode this engine decides those notes from OBS's own state and events;
//! in MIDI mode obs-midi-mg owns the deck and this engine does nothing at all — one
//! driver at a time, chosen by the transport setting, never both.
//!
//! The rules, unchanged from the TypeScript:
//!   - a state is only sent when it is known: an unread state leaves the control alone;
//!   - a state is only sent when it changes (per control), except after a
//!     (re)connection or a mapping change, when everything is repainted;
//!   - scenes: one comparison per program change — the key whose scene IS the program
//!     scene is on, every other bound key is off;
//!   - momentary outputs (Replay Buffer Saved, Screenshot Taken) flash for 350 ms.

use crate::mapping::{self, ObsBinding, ObsMapping};
use crate::obs::ObsService;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// JavaScript's String(value) for the scalar shapes a scene item id can take.
fn scalar_text(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        other => other.to_string(),
    }
}

fn item_key(scene: &str, item: &Value) -> String {
    format!("{scene}\u{0}{}", scalar_text(item))
}

fn filter_key(source: &str, filter: &str) -> String {
    format!("{source}\u{0}{filter}")
}

fn text_of<'a>(data: &'a Value, key: &str) -> Option<&'a str> {
    data.get(key).and_then(|v| v.as_str())
}

fn bool_of(data: &Value, key: &str) -> bool {
    data.get(key).and_then(|v| v.as_bool()).unwrap_or(false)
}

struct State {
    mapping: ObsMapping,
    muted: HashMap<String, bool>,
    program_scene: Option<String>,
    preview_scene: Option<String>,
    recording: Option<bool>,
    recording_paused: Option<bool>,
    streaming: Option<bool>,
    virtual_cam: Option<bool>,
    replay_buffer: Option<bool>,
    studio_mode: Option<bool>,
    scene_items: HashMap<String, bool>,
    scene_items_locked: HashMap<String, bool>,
    filters: HashMap<String, bool>,
    media_playing: HashMap<String, bool>,
    monitor_on: HashMap<String, bool>,
    current_transition: Option<String>,
    current_profile: Option<String>,
    current_collection: Option<String>,
    last_sent: HashMap<String, bool>,
    flash_gen: HashMap<String, u64>,
    notes_sent: u64,
    volume_events: u64,
    last_note: Option<Value>,
    last_ignored: Option<String>,
}

impl State {
    fn new() -> Self {
        State {
            mapping: ObsMapping::default(),
            muted: HashMap::new(),
            program_scene: None,
            preview_scene: None,
            recording: None,
            recording_paused: None,
            streaming: None,
            virtual_cam: None,
            replay_buffer: None,
            studio_mode: None,
            scene_items: HashMap::new(),
            scene_items_locked: HashMap::new(),
            filters: HashMap::new(),
            media_playing: HashMap::new(),
            monitor_on: HashMap::new(),
            current_transition: None,
            current_profile: None,
            current_collection: None,
            last_sent: HashMap::new(),
            flash_gen: HashMap::new(),
            notes_sent: 0,
            volume_events: 0,
            last_note: None,
            last_ignored: None,
        }
    }
}

pub struct Feedback {
    state: Mutex<State>,
    obs: Arc<ObsService>,
    on_note: Mutex<Option<Arc<dyn Fn(Value) + Send + Sync>>>,
    owner: AtomicBool,
    connected: AtomicBool,
    refreshing: AtomicBool,
    next_flash: AtomicU64,
}

impl Feedback {
    pub fn new(obs: Arc<ObsService>) -> Arc<Self> {
        Arc::new(Feedback {
            state: Mutex::new(State::new()),
            obs,
            on_note: Mutex::new(None),
            owner: AtomicBool::new(false),
            connected: AtomicBool::new(false),
            refreshing: AtomicBool::new(false),
            next_flash: AtomicU64::new(1),
        })
    }

    pub fn set_note_listener(&self, listener: Arc<dyn Fn(Value) + Send + Sync>) {
        if let Ok(mut guard) = self.on_note.lock() {
            *guard = Some(listener);
        }
    }

    /// Replace the active mapping. A changed mapping is a changed set of controls:
    /// forget what was sent and repaint (reading the state it needs if connected).
    pub fn set_mapping(self: &Arc<Self>, raw: &Value) {
        let mapping = mapping::normalise_mapping(raw);
        if let Ok(mut state) = self.state.lock() {
            state.mapping = mapping;
            state.last_sent.clear();
        }
        if self.owner.load(Ordering::SeqCst) && self.connected.load(Ordering::SeqCst) {
            let me = Arc::clone(self);
            tauri::async_runtime::spawn(async move { me.refresh_and_paint().await });
        } else {
            self.apply(false);
        }
    }

    /// Only the WebSocket transport may drive feedback; MIDI mode belongs to the plugin.
    pub fn set_owner(&self, owner: bool) {
        if self.owner.swap(owner, Ordering::SeqCst) == owner {
            return;
        }
        if let Ok(mut state) = self.state.lock() {
            state.last_sent.clear();
            if owner {
                // Switching to WebSocket: repaint from what is already known.
                state.last_ignored = None;
            } else {
                state.flash_gen.clear();
                state.last_ignored = Some("feedback owned by obs-midi-mg (MIDI transport)".into());
            }
        }
        if owner {
            self.apply(false);
        }
    }

    /// Called when a session is identified (true) and when it drops (false).
    pub fn set_connected(self: &Arc<Self>, connected: bool) {
        self.connected.store(connected, Ordering::SeqCst);
        if let Ok(mut state) = self.state.lock() {
            state.last_sent.clear();
            if !connected {
                state.flash_gen.clear();
                state.last_ignored = Some("OBS is not connected".into());
            }
        }
        if connected && self.owner.load(Ordering::SeqCst) {
            let me = Arc::clone(self);
            tauri::async_runtime::spawn(async move { me.refresh_and_paint().await });
        }
    }

    pub fn snapshot(&self) -> Value {
        let Ok(state) = self.state.lock() else {
            return Value::Null;
        };
        let controlled = mapping::feedback_controls(&state.mapping).len();
        let muted: serde_json::Map<String, Value> = state.muted.iter().map(|(k, v)| (k.clone(), json!(v))).collect();
        json!({
            "owner": self.owner.load(Ordering::SeqCst),
            "connected": self.connected.load(Ordering::SeqCst),
            "controlled": controlled,
            "notesSent": state.notes_sent,
            "lastNote": state.last_note,
            "lastIgnored": state.last_ignored,
            "programScene": state.program_scene,
            "muted": Value::Object(muted),
            "recording": state.recording,
            "recordingPaused": state.recording_paused,
            "streaming": state.streaming,
            "replayBuffer": state.replay_buffer,
            "virtualCam": state.virtual_cam,
            "studioMode": state.studio_mode,
            "previewScene": state.preview_scene,
            "currentTransition": state.current_transition,
            "currentProfile": state.current_profile,
            "currentCollection": state.current_collection,
            "volumeEvents": state.volume_events,
        })
    }

    fn emit(&self, control: &str, desired: bool, reason: &str) {
        let velocity = if desired { 127 } else { 0 };
        let note = json!({ "control": control, "velocity": velocity, "reason": reason });
        if let Ok(guard) = self.on_note.lock() {
            if let Some(listener) = guard.as_ref() {
                listener(note.clone());
            }
        }
        if let Ok(mut state) = self.state.lock() {
            state.notes_sent += 1;
            let mut stored = note;
            stored["at"] = json!(now_ms());
            state.last_note = Some(stored);
        }
    }

    fn controls(&self) -> Vec<ObsBinding> {
        self.state
            .lock()
            .map(|s| mapping::feedback_controls(&s.mapping).into_iter().cloned().collect())
            .unwrap_or_default()
    }

    /// A momentary output: light the LED, then clear it 350 ms later.
    fn flash(self: &Arc<Self>, led: &str) {
        if !self.owner.load(Ordering::SeqCst) || !self.connected.load(Ordering::SeqCst) {
            return;
        }
        let (on_reason, off_reason) = if led == "replaybuffer.saved" {
            ("replay buffer saved", "replay buffer saved (flash off)")
        } else {
            ("screenshot taken", "screenshot taken (flash off)")
        };
        for binding in self.controls() {
            if mapping::led_state_of(&binding) != Some(led) {
                continue;
            }
            let generation = self.next_flash.fetch_add(1, Ordering::SeqCst);
            if let Ok(mut state) = self.state.lock() {
                state.last_sent.insert(binding.control.clone(), true);
                state.flash_gen.insert(binding.control.clone(), generation);
            }
            self.emit(&binding.control, true, on_reason);
            let me = Arc::clone(self);
            let control = binding.control.clone();
            let off_reason = off_reason.to_string();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(350)).await;
                if !me.owner.load(Ordering::SeqCst) || !me.connected.load(Ordering::SeqCst) {
                    return;
                }
                let still_current = me
                    .state
                    .lock()
                    .map(|mut s| {
                        if s.flash_gen.get(&control) == Some(&generation) {
                            s.last_sent.insert(control.clone(), false);
                            true
                        } else {
                            false
                        }
                    })
                    .unwrap_or(false);
                if still_current {
                    me.emit(&control, false, &off_reason);
                }
            });
        }
    }

    /// The boolean a binding's LED should show right now, or None when unknown.
    fn desired_for(state: &State, binding: &ObsBinding) -> Option<(bool, String)> {
        let Some(led) = mapping::led_state_of(binding) else {
            return None;
        };
        let target = mapping::led_target_of(binding).unwrap_or_else(|| json!({}));
        let name = target.get("name").and_then(|n| n.as_str()).unwrap_or("");
        match led {
            "sources.muteChanged" => {
                let muted = *state.muted.get(name)?;
                Some((muted, format!("source {name} {}", if muted { "muted" } else { "unmuted" })))
            }
            "scenes.statusChange" | "scenes.switched" => {
                let program = state.program_scene.as_deref()?;
                if name.is_empty() {
                    return None;
                }
                let live = program == name;
                Some((live, if live { format!("program scene is {name}") } else { format!("program scene is {program}") }))
            }
            "studiomode.previewSceneChanged" => {
                let preview = state.preview_scene.as_deref()?;
                if name.is_empty() {
                    return None;
                }
                let live = preview == name;
                Some((live, if live { format!("preview scene is {name}") } else { format!("preview scene is {preview}") }))
            }
            "recording.statusChanged" => state
                .recording
                .map(|recording| (recording, format!("recording {}", if recording { "on" } else { "off" }))),
            "recording.pauseChanged" => state
                .recording_paused
                .map(|paused| (paused, format!("recording {}", if paused { "paused" } else { "not paused" }))),
            "streaming.statusChanged" => state
                .streaming
                .map(|on| (on, format!("streaming {}", if on { "on" } else { "off" }))),
            "virtualcam.statusChanged" => state
                .virtual_cam
                .map(|on| (on, format!("virtual camera {}", if on { "on" } else { "off" }))),
            "replaybuffer.statusChanged" => state
                .replay_buffer
                .map(|on| (on, format!("replay buffer {}", if on { "active" } else { "inactive" }))),
            "studiomode.statusChanged" => state
                .studio_mode
                .map(|on| (on, format!("studio mode {}", if on { "on" } else { "off" }))),
            "sceneitems.visibilityChanged" | "sceneitems.locked" => {
                let item = target.get("itemId").filter(|v| !v.is_null())?;
                if name.is_empty() {
                    return None;
                }
                let key = item_key(name, item);
                let id_text = scalar_text(item);
                if led == "sceneitems.visibilityChanged" {
                    let visible = *state.scene_items.get(&key)?;
                    Some((visible, format!("scene item {name}#{id_text} {}", if visible { "visible" } else { "hidden" })))
                } else {
                    let locked = *state.scene_items_locked.get(&key)?;
                    Some((locked, format!("scene item {name}#{id_text} {}", if locked { "locked" } else { "unlocked" })))
                }
            }
            "sources.monitorChanged" => {
                let on = *state.monitor_on.get(name)?;
                Some((on, format!("source {name} monitoring {}", if on { "on" } else { "off" })))
            }
            "sources.mediaStatusChanged" => {
                let playing = *state.media_playing.get(name)?;
                Some((playing, format!("source {name} {}", if playing { "playing" } else { "not playing" })))
            }
            "filters.visibilityChanged" => {
                let filter = target.get("filter").and_then(|f| f.as_str()).filter(|f| !f.is_empty())?;
                if name.is_empty() {
                    return None;
                }
                let enabled = *state.filters.get(&filter_key(name, filter))?;
                Some((enabled, format!("filter {filter} on {name} {}", if enabled { "enabled" } else { "disabled" })))
            }
            "transitions.currentChanged" => {
                let current = state.current_transition.as_deref()?;
                if name.is_empty() {
                    return None;
                }
                let is_current = current == name;
                Some((is_current, if is_current { format!("current transition is {name}") } else { format!("current transition is {current}") }))
            }
            "profiles.changed" => {
                let current = state.current_profile.as_deref()?;
                if name.is_empty() {
                    return None;
                }
                let is_current = current == name;
                Some((is_current, if is_current { format!("current profile is {name}") } else { format!("current profile is {current}") }))
            }
            "collections.changed" => {
                let current = state.current_collection.as_deref()?;
                if name.is_empty() {
                    return None;
                }
                let is_current = current == name;
                Some((is_current, if is_current { format!("current collection is {name}") } else { format!("current collection is {current}") }))
            }
            // momentary outputs are driven by flash(), not by a steady state
            _ => None,
        }
    }

    /// Send only what changed (everything, with force). Called after any state change.
    fn apply(&self, force: bool) {
        if !self.owner.load(Ordering::SeqCst) || !self.connected.load(Ordering::SeqCst) {
            return;
        }
        let controls = self.controls();
        let mut to_emit: Vec<(String, bool, String)> = Vec::new();
        if let Ok(mut state) = self.state.lock() {
            for binding in &controls {
                let Some((desired, reason)) = Self::desired_for(&state, binding) else {
                    continue;
                };
                if !force && state.last_sent.get(&binding.control) == Some(&desired) {
                    continue;
                }
                state.last_sent.insert(binding.control.clone(), desired);
                to_emit.push((binding.control.clone(), desired, reason));
            }
        }
        for (control, desired, reason) in to_emit {
            self.emit(&control, desired, &reason);
        }
    }

    /// Read the state the deck should show — only what the bound LEDs actually display —
    /// then paint everything. One refresh at a time.
    async fn refresh_and_paint(self: &Arc<Self>) {
        if !self.owner.load(Ordering::SeqCst) || !self.connected.load(Ordering::SeqCst) {
            return;
        }
        if self.controls().is_empty() {
            return;
        }
        if self.refreshing.swap(true, Ordering::SeqCst) {
            return;
        }
        // (led, target) for every controlled binding
        let entries: Vec<(String, Value)> = self
            .controls()
            .iter()
            .filter_map(|b| {
                let led = mapping::led_state_of(b)?;
                let target = mapping::led_target_of(b).unwrap_or_else(|| json!({}));
                Some((led.to_string(), target))
            })
            .collect();
        let states: HashSet<String> = entries.iter().map(|(led, _)| led.clone()).collect();
        let names_for = |led: &str| -> Vec<String> {
            let mut seen = HashSet::new();
            entries
                .iter()
                .filter(|(l, t)| l == led && t.get("name").and_then(|n| n.as_str()).map(|n| !n.is_empty()).unwrap_or(false))
                .filter_map(|(_, t)| t.get("name").and_then(|n| n.as_str()).map(String::from))
                .filter(|n| seen.insert(n.clone()))
                .collect()
        };

        if states.contains("sources.muteChanged") {
            for name in names_for("sources.muteChanged") {
                let result = self.obs.request("GetInputMute", json!({ "inputName": name })).await;
                if let Some(value) = result_data_bool(&result, "inputMuted") {
                    if let Ok(mut state) = self.state.lock() {
                        state.muted.insert(name, value);
                    }
                }
            }
        }
        if states.contains("scenes.statusChange") || states.contains("scenes.switched") {
            let scene = self.obs.request("GetCurrentProgramScene", Value::Null).await;
            if let Some(name) = result_data_str(&scene, "currentProgramSceneName") {
                if let Ok(mut state) = self.state.lock() {
                    state.program_scene = Some(name);
                }
            }
        }
        if states.contains("studiomode.previewSceneChanged") {
            let preview = self.obs.request("GetCurrentPreviewScene", Value::Null).await;
            let name = result_data_str(&preview, "sceneName").or_else(|| result_data_str(&preview, "currentPreviewSceneName"));
            if let Some(name) = name {
                if let Ok(mut state) = self.state.lock() {
                    state.preview_scene = Some(name);
                }
            }
        }
        if states.contains("recording.statusChanged") || states.contains("recording.pauseChanged") {
            let record = self.obs.request("GetRecordStatus", Value::Null).await;
            if let Some(active) = result_data_bool(&record, "outputActive") {
                let paused = result_data_bool(&record, "outputPaused").unwrap_or(false);
                if let Ok(mut state) = self.state.lock() {
                    state.recording_paused = Some(paused);
                    state.recording = Some(active || paused);
                }
            }
        }
        if states.contains("streaming.statusChanged") {
            let stream = self.obs.request("GetStreamStatus", Value::Null).await;
            if let Some(active) = result_data_bool(&stream, "outputActive") {
                if let Ok(mut state) = self.state.lock() {
                    state.streaming = Some(active);
                }
            }
        }
        if states.contains("virtualcam.statusChanged") {
            let cam = self.obs.request("GetVirtualCamStatus", Value::Null).await;
            if let Some(active) = result_data_bool(&cam, "outputActive") {
                if let Ok(mut state) = self.state.lock() {
                    state.virtual_cam = Some(active);
                }
            }
        }
        if states.contains("replaybuffer.statusChanged") {
            let buffer = self.obs.request("GetReplayBufferStatus", Value::Null).await;
            let value = result_data_bool(&buffer, "outputActive").or_else(|| {
                // OBS answers 604 (ReplayBufferNotActive) when the buffer never started
                (buffer.get("code").and_then(|c| c.as_u64()) == Some(604)).then_some(false)
            });
            if let Some(active) = value {
                if let Ok(mut state) = self.state.lock() {
                    state.replay_buffer = Some(active);
                }
            }
        }
        if states.contains("studiomode.statusChanged") {
            let studio = self.obs.request("GetStudioModeEnabled", Value::Null).await;
            if let Some(enabled) = result_data_bool(&studio, "studioModeEnabled") {
                if let Ok(mut state) = self.state.lock() {
                    state.studio_mode = Some(enabled);
                }
            }
        }
        let items_for = |led: &str| -> Vec<(String, Value)> {
            entries
                .iter()
                .filter(|(l, t)| {
                    l == led
                        && t.get("name").and_then(|n| n.as_str()).map(|n| !n.is_empty()).unwrap_or(false)
                        && t.get("itemId").map(|v| !v.is_null() && !(v.as_str() == Some(""))).unwrap_or(false)
                })
                .map(|(_, t)| (t.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string(), t.get("itemId").cloned().unwrap_or(Value::Null)))
                .collect()
        };
        if states.contains("sceneitems.visibilityChanged") {
            for (name, item) in items_for("sceneitems.visibilityChanged") {
                let result = self.obs.request("GetSceneItemEnabled", json!({ "sceneName": name, "sceneItemId": item })).await;
                if let Some(enabled) = result_data_bool(&result, "sceneItemEnabled") {
                    if let Ok(mut state) = self.state.lock() {
                        state.scene_items.insert(item_key(&name, &item), enabled);
                    }
                }
            }
        }
        if states.contains("sceneitems.locked") {
            for (name, item) in items_for("sceneitems.locked") {
                let result = self.obs.request("GetSceneItemLocked", json!({ "sceneName": name, "sceneItemId": item })).await;
                if let Some(locked) = result_data_bool(&result, "sceneItemLocked") {
                    if let Ok(mut state) = self.state.lock() {
                        state.scene_items_locked.insert(item_key(&name, &item), locked);
                    }
                }
            }
        }
        if states.contains("sources.monitorChanged") {
            for name in names_for("sources.monitorChanged") {
                let result = self.obs.request("GetInputAudioMonitorType", json!({ "inputName": name })).await;
                if let Some(kind) = result_data_str(&result, "monitorType") {
                    if let Ok(mut state) = self.state.lock() {
                        state.monitor_on.insert(name.clone(), kind != "OBS_MONITORING_TYPE_NONE");
                    }
                }
            }
        }
        if states.contains("sources.mediaStatusChanged") {
            for name in names_for("sources.mediaStatusChanged") {
                let result = self.obs.request("GetMediaInputStatus", json!({ "inputName": name })).await;
                if let Some(media_state) = result_data_str(&result, "mediaState") {
                    if let Ok(mut state) = self.state.lock() {
                        state.media_playing.insert(name.clone(), media_state == "OBS_MEDIA_STATE_PLAYING");
                    }
                }
            }
        }
        if states.contains("filters.visibilityChanged") {
            for (name, target) in entries
                .iter()
                .filter(|(led, t)| {
                    led == "filters.visibilityChanged"
                        && t.get("name").and_then(|n| n.as_str()).map(|n| !n.is_empty()).unwrap_or(false)
                        && t.get("filter").and_then(|f| f.as_str()).map(|f| !f.is_empty()).unwrap_or(false)
                })
                .map(|(_, t)| (t.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string(), t.get("filter").and_then(|f| f.as_str()).unwrap_or("").to_string()))
            {
                let result = self.obs.request("GetSourceFilter", json!({ "sourceName": name, "filterName": target })).await;
                if let Some(enabled) = result_data_bool(&result, "filterEnabled") {
                    if let Ok(mut state) = self.state.lock() {
                        state.filters.insert(filter_key(&name, &target), enabled);
                    }
                }
            }
        }
        if states.contains("transitions.currentChanged") {
            let transition = self.obs.request("GetCurrentSceneTransition", Value::Null).await;
            if let Some(name) = result_data_str(&transition, "transitionName") {
                if let Ok(mut state) = self.state.lock() {
                    state.current_transition = Some(name);
                }
            }
        }
        if states.contains("profiles.changed") {
            let profiles = self.obs.request("GetProfileList", Value::Null).await;
            if let Some(name) = result_data_str(&profiles, "currentProfileName") {
                if let Ok(mut state) = self.state.lock() {
                    state.current_profile = Some(name);
                }
            }
        }
        if states.contains("collections.changed") {
            let collections = self.obs.request("GetSceneCollectionList", Value::Null).await;
            if let Some(name) = result_data_str(&collections, "currentSceneCollectionName") {
                if let Ok(mut state) = self.state.lock() {
                    state.current_collection = Some(name);
                }
            }
        }
        self.refreshing.store(false, Ordering::SeqCst);
        if self.owner.load(Ordering::SeqCst) && self.connected.load(Ordering::SeqCst) {
            self.apply(true);
        }
    }

    /// One OBS event, from the service's subscription (op 5).
    pub fn on_event(self: &Arc<Self>, event_type: &str, data: &Value) {
        match event_type {
            "InputMuteStateChanged" => {
                if let Some(name) = text_of(data, "inputName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.muted.insert(name.to_string(), bool_of(data, "inputMuted"));
                    }
                }
                self.apply(false);
            }
            "InputAudioMonitorTypeChanged" => {
                if let (Some(name), Some(kind)) = (text_of(data, "inputName"), text_of(data, "monitorType")) {
                    if let Ok(mut state) = self.state.lock() {
                        state.monitor_on.insert(name.to_string(), kind != "OBS_MONITORING_TYPE_NONE");
                    }
                }
                self.apply(false);
            }
            "CurrentProgramSceneChanged" => {
                if let Some(name) = text_of(data, "sceneName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.program_scene = Some(name.to_string());
                    }
                }
                self.apply(false);
            }
            "CurrentPreviewSceneChanged" => {
                if let Some(name) = text_of(data, "sceneName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.preview_scene = Some(name.to_string());
                    }
                }
                self.apply(false);
            }
            "RecordStateChanged" => {
                // Measured on OBS 33.0.3 / obs-websocket 5.7.6: a paused recording reports
                // outputActive=false with outputState PAUSED. The output state is the
                // authority — a paused recording is still a recording in progress, so the
                // recording key stays lit while the pause key lights and clears.
                let state_name = text_of(data, "outputState").unwrap_or("");
                let paused = state_name == "OBS_WEBSOCKET_OUTPUT_PAUSED";
                let running = paused
                    || state_name == "OBS_WEBSOCKET_OUTPUT_STARTED"
                    || state_name == "OBS_WEBSOCKET_OUTPUT_RESUMED"
                    || bool_of(data, "outputActive");
                if let Ok(mut state) = self.state.lock() {
                    state.recording = Some(running);
                    state.recording_paused = Some(paused);
                }
                self.apply(false);
            }
            "StreamStateChanged" => {
                if let Ok(mut state) = self.state.lock() {
                    state.streaming = Some(bool_of(data, "outputActive"));
                }
                self.apply(false);
            }
            "VirtualcamStateChanged" => {
                if let Ok(mut state) = self.state.lock() {
                    state.virtual_cam = Some(bool_of(data, "outputActive"));
                }
                self.apply(false);
            }
            "ReplayBufferStateChanged" => {
                if let Ok(mut state) = self.state.lock() {
                    state.replay_buffer = Some(bool_of(data, "outputActive"));
                }
                self.apply(false);
            }
            "ReplayBufferSaved" => self.flash("replaybuffer.saved"),
            "StudioModeStateChanged" => {
                if let Ok(mut state) = self.state.lock() {
                    state.studio_mode = Some(bool_of(data, "studioModeEnabled"));
                }
                self.apply(false);
            }
            "SceneItemEnableStateChanged" => {
                if let (Some(scene), Some(item)) = (text_of(data, "sceneName"), data.get("sceneItemId").filter(|v| !v.is_null())) {
                    if let Ok(mut state) = self.state.lock() {
                        state.scene_items.insert(item_key(scene, item), bool_of(data, "sceneItemEnabled"));
                    }
                }
                self.apply(false);
            }
            "SceneItemLockStateChanged" => {
                if let (Some(scene), Some(item)) = (text_of(data, "sceneName"), data.get("sceneItemId").filter(|v| !v.is_null())) {
                    if let Ok(mut state) = self.state.lock() {
                        state.scene_items_locked.insert(item_key(scene, item), bool_of(data, "sceneItemLocked"));
                    }
                }
                self.apply(false);
            }
            "SourceFilterEnableStateChanged" => {
                if let (Some(source), Some(filter)) = (text_of(data, "sourceName"), text_of(data, "filterName")) {
                    if let Ok(mut state) = self.state.lock() {
                        state.filters.insert(filter_key(source, filter), bool_of(data, "filterEnabled"));
                    }
                }
                self.apply(false);
            }
            "MediaInputPlaybackStarted" => {
                if let Some(name) = text_of(data, "inputName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.media_playing.insert(name.to_string(), true);
                    }
                }
                self.apply(false);
            }
            "MediaInputPlaybackEnded" => {
                if let Some(name) = text_of(data, "inputName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.media_playing.insert(name.to_string(), false);
                    }
                }
                self.apply(false);
            }
            "MediaInputActionTriggered" => {
                let Some(name) = text_of(data, "inputName") else {
                    return;
                };
                let action = text_of(data, "mediaAction").unwrap_or("");
                let starts = ["MEDIA_INPUT_ACTION_PLAY", "MEDIA_INPUT_ACTION_RESTART", "MEDIA_INPUT_ACTION_NEXT", "MEDIA_INPUT_ACTION_PREVIOUS"]
                    .iter()
                    .any(|suffix| action.ends_with(suffix) || action.ends_with(&format!("{suffix}")));
                let stops = ["MEDIA_INPUT_ACTION_PAUSE", "MEDIA_INPUT_ACTION_STOP"].iter().any(|suffix| action.ends_with(suffix));
                if let Ok(mut state) = self.state.lock() {
                    if starts {
                        state.media_playing.insert(name.to_string(), true);
                    } else if stops {
                        state.media_playing.insert(name.to_string(), false);
                    }
                }
                self.apply(false);
            }
            "CurrentSceneTransitionChanged" => {
                if let Some(name) = text_of(data, "transitionName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.current_transition = Some(name.to_string());
                    }
                }
                self.apply(false);
            }
            "CurrentProfileChanged" => {
                if let Some(name) = text_of(data, "profileName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.current_profile = Some(name.to_string());
                    }
                }
                self.apply(false);
            }
            "CurrentSceneCollectionChanged" => {
                if let Some(name) = text_of(data, "sceneCollectionName") {
                    if let Ok(mut state) = self.state.lock() {
                        state.current_collection = Some(name.to_string());
                    }
                }
                self.apply(false);
            }
            "ScreenshotSaved" => self.flash("scenes.screenshotTaken"),
            "InputVolumeChanged" => {
                // Observed and counted; the faders have no motors and an LED cannot show a
                // level, so a volume change paints nothing.
                if let Ok(mut state) = self.state.lock() {
                    state.volume_events += 1;
                }
            }
            "Exiting" => {
                if let Ok(mut state) = self.state.lock() {
                    state.last_ignored = Some("OBS is exiting".into());
                }
            }
            _ => {}
        }
    }
}

fn result_data_bool(result: &Value, key: &str) -> Option<bool> {
    if result.get("ok").and_then(|o| o.as_bool()) != Some(true) {
        return None;
    }
    result.get("data").and_then(|d| d.get(key)).and_then(|v| v.as_bool())
}

fn result_data_str(result: &Value, key: &str) -> Option<String> {
    if result.get("ok").and_then(|o| o.as_bool()) != Some(true) {
        return None;
    }
    result.get("data").and_then(|d| d.get(key)).and_then(|v| v.as_str()).map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feedback_with(notes: Arc<Mutex<Vec<Value>>>) -> Arc<Feedback> {
        let fb = Feedback::new(ObsService::new());
        let sink = Arc::clone(&notes);
        fb.set_note_listener(Arc::new(move |note| sink.lock().unwrap().push(note)));
        fb.set_owner(true);
        fb.connected.store(true, Ordering::SeqCst);
        fb.state.lock().unwrap().mapping = mapping::normalise_mapping(&json!({ "bindings": [
            { "control": "button.0", "action": "sources.mute", "target": { "name": "Music" } },
            { "control": "key.0", "action": "recording.status" },
            { "control": "key.1", "action": "scenes.switch", "target": { "name": "Lobby" } },
            { "control": "key.2", "action": "scenes.switch", "target": { "name": "Game" } }
        ] }));
        fb
    }

    #[test]
    fn events_paint_only_what_changed_and_only_when_known() {
        let notes: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
        let fb = feedback_with(Arc::clone(&notes));

        // unknown states send nothing; a volume event is counted, never painted
        fb.on_event("InputVolumeChanged", &json!({ "inputName": "Music" }));
        assert!(notes.lock().unwrap().is_empty());
        assert_eq!(fb.snapshot()["volumeEvents"], 1);

        fb.on_event("InputMuteStateChanged", &json!({ "inputName": "Music", "inputMuted": true }));
        fb.on_event("InputMuteStateChanged", &json!({ "inputName": "Music", "inputMuted": true }));
        {
            let notes = notes.lock().unwrap();
            assert_eq!(notes.len(), 1);
            assert_eq!(notes[0]["control"], "button.0");
            assert_eq!(notes[0]["velocity"], 127);
            assert_eq!(notes[0]["reason"], "source Music muted");
        }
        notes.lock().unwrap().clear();

        // one scene comparison: the key whose scene is the program scene lights, the other clears
        fb.on_event("CurrentProgramSceneChanged", &json!({ "sceneName": "Lobby" }));
        {
            let notes = notes.lock().unwrap();
            assert_eq!(notes.len(), 2);
            let lobby = notes.iter().find(|n| n["control"] == "key.1").unwrap();
            let game = notes.iter().find(|n| n["control"] == "key.2").unwrap();
            assert_eq!(lobby["velocity"], 127);
            assert_eq!(game["velocity"], 0);
        }
        notes.lock().unwrap().clear();

        // a paused recording still counts as recording: the recording key stays on across resume
        fb.on_event("RecordStateChanged", &json!({ "outputState": "OBS_WEBSOCKET_OUTPUT_PAUSED", "outputActive": false }));
        assert_eq!(fb.snapshot()["recording"], true);
        assert_eq!(fb.snapshot()["recordingPaused"], true);
        assert_eq!(notes.lock().unwrap().len(), 1);
        notes.lock().unwrap().clear();
        fb.on_event("RecordStateChanged", &json!({ "outputState": "OBS_WEBSOCKET_OUTPUT_RESUMED", "outputActive": true }));
        assert!(notes.lock().unwrap().is_empty());
        fb.on_event("RecordStateChanged", &json!({ "outputState": "OBS_WEBSOCKET_OUTPUT_STOPPED", "outputActive": false }));
        {
            let notes = notes.lock().unwrap();
            assert_eq!(notes.len(), 1);
            assert_eq!(notes[0]["control"], "key.0");
            assert_eq!(notes[0]["velocity"], 0);
        }
    }

    #[test]
    fn midi_transport_takes_ownership_away_and_clears_the_reason_on_return() {
        let notes: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
        let fb = feedback_with(Arc::clone(&notes));
        fb.set_owner(false);
        fb.on_event("InputMuteStateChanged", &json!({ "inputName": "Music", "inputMuted": true }));
        assert!(notes.lock().unwrap().is_empty(), "no notes while obs-midi-mg owns the deck");
        let snap = fb.snapshot();
        assert_eq!(snap["owner"], false);
        assert_eq!(snap["lastIgnored"], "feedback owned by obs-midi-mg (MIDI transport)");
        fb.set_owner(true);
        assert_eq!(fb.snapshot()["lastIgnored"], Value::Null);
        // repaint from what is known: the mute that arrived while the plugin owned it
        assert_eq!(notes.lock().unwrap().len(), 1);
    }
}

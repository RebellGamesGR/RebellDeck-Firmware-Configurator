//! The line-delimited JSON sidecar build of rebelldeck-midi (see lib.rs for the
//! library the Tauri shell links). Protocol documented in README.md.

use rebelldeck_midi::DeckMidi;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::sync::{Arc, Mutex};

fn main() {
    let out = Arc::new(Mutex::new(io::stdout()));
    let emit = {
        let out = Arc::clone(&out);
        Arc::new(move |value: Value| {
            if let Ok(mut o) = out.lock() {
                let _ = writeln!(o, "{}", value);
                let _ = o.flush();
            }
        })
    };
    let mut deck = DeckMidi::new(Some({
        let emit = Arc::clone(&emit);
        Arc::new(move |value: Value| emit(value))
    }));
    let reply = |id: &Value, ok: bool, mut body: serde_json::Map<String, Value>| {
        body.insert("id".into(), id.clone());
        body.insert("ok".into(), json!(ok));
        emit(Value::Object(body));
    };
    let reply_err = |id: &Value, error: &str| {
        let mut body = serde_json::Map::new();
        body.insert("error".into(), json!(error));
        reply(id, false, body);
    };
    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                reply_err(&json!(null), &format!("invalid JSON: {e}"));
                continue;
            }
        };
        let id = request.get("id").cloned().unwrap_or(json!(null));
        let cmd = request.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
        match cmd {
            "ports" => match deck.ports() {
                Ok(ports) => {
                    let mut body = serde_json::Map::new();
                    body.insert("ports".into(), ports);
                    reply(&id, true, body);
                }
                Err(e) => reply_err(&id, &e),
            },
            "listen" => match deck.listen() {
                Ok(()) => {
                    let mut body = serde_json::Map::new();
                    body.insert("listening".into(), json!(true));
                    reply(&id, true, body);
                }
                Err(e) => reply_err(&id, &e),
            },
            "stop" => {
                deck.stop();
                let mut body = serde_json::Map::new();
                body.insert("stopped".into(), json!(true));
                reply(&id, true, body);
            }
            "send" => {
                let kind = request.get("kind").and_then(|v| v.as_str()).unwrap_or("note");
                let channel = request.get("channel").and_then(|v| v.as_u64()).unwrap_or(0) as u8;
                let number = request.get("number").and_then(|v| v.as_u64()).unwrap_or(0) as u8;
                let value = request.get("value").and_then(|v| v.as_u64()).unwrap_or(0) as u8;
                match deck.send(kind, channel, number, value) {
                    Ok(()) => {
                        let mut body = serde_json::Map::new();
                        body.insert("sent".into(), json!({"kind": kind, "channel": channel, "number": number, "value": value}));
                        reply(&id, true, body);
                    }
                    Err(e) => reply_err(&id, &e),
                }
            }
            "sysex" => {
                let bytes: Vec<u8> = request.get("bytes").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|b| b.as_u64().map(|n| n as u8)).collect()).unwrap_or_default();
                match deck.send_sysex(&bytes) {
                    Ok(n) => {
                        let mut body = serde_json::Map::new();
                        body.insert("sent".into(), json!({"ports": n, "bytes": bytes}));
                        reply(&id, true, body);
                    }
                    Err(e) => reply_err(&id, &e),
                }
            }
            "identity" => {
                let timeout = request.get("timeout_ms").and_then(|v| v.as_u64()).unwrap_or(5000);
                match deck.identity(timeout) {
                    Ok(v) => {
                        let mut body = serde_json::Map::new();
                        if let Some(obj) = v.as_object() {
                            for (k, val) in obj {
                                body.insert(k.clone(), val.clone());
                            }
                        }
                        reply(&id, true, body);
                    }
                    Err(e) => reply_err(&id, &e),
                }
            }
            other => reply_err(&id, &format!("unknown cmd {other}")),
        }
    }
    deck.stop();
}

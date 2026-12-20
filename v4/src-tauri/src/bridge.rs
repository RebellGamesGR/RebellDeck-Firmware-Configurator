//! T3 slice 2 — the WebSocket bridge in Rust.
//!
//! Port of configurator/src/main/obs-bridge.ts: the plan comes from `mapping.rs`,
//! the connection from `obs.rs`, and this keeps only the per-control previous value
//! (so a fader's edge-triggered action fires once), the counters the diagnostics
//! panel reports, and the last request. It never guesses: an unbound control, a
//! release, a fader that did not cross the middle, or an incomplete target all
//! result in nothing sent and a reason recorded.

use crate::mapping::{self, ObsMapping};
use crate::obs::ObsService;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

struct Inner {
    mapping: ObsMapping,
    previous: HashMap<String, f64>,
    executed: u64,
    failed: u64,
    ignored: u64,
    last: Option<Value>,
    last_ignored: Option<String>,
}

pub struct Bridge {
    inner: Mutex<Inner>,
    obs: Arc<ObsService>,
}

/// "SetInputVolume(inputName=\"Music\" inputVolumeDb=-44.6)" — how the diagnostics
/// panel shows the last request.
fn request_summary(request: &Value) -> String {
    let request_type = request.get("requestType").and_then(|t| t.as_str()).unwrap_or("");
    match request.get("requestData").and_then(|d| d.as_object()) {
        Some(data) if !data.is_empty() => {
            let parts: Vec<String> = data.iter().map(|(k, v)| format!("{k}={v}")).collect();
            format!("{request_type}({})", parts.join(" "))
        }
        _ => request_type.to_string(),
    }
}

fn is_control_ref(reference: &str) -> bool {
    mapping::parse_control_ref(reference).is_some()
}

impl Bridge {
    pub fn new(obs: Arc<ObsService>) -> Arc<Self> {
        Arc::new(Bridge {
            inner: Mutex::new(Inner {
                mapping: ObsMapping::default(),
                previous: HashMap::new(),
                executed: 0,
                failed: 0,
                ignored: 0,
                last: None,
                last_ignored: None,
            }),
            obs,
        })
    }

    fn status_of(inner: &Inner) -> Value {
        json!({
            "bindings": inner.mapping.bindings.len(),
            "executed": inner.executed,
            "failed": inner.failed,
            "ignored": inner.ignored,
            "last": inner.last,
            "lastIgnored": inner.last_ignored,
        })
    }

    /// Replace the active mapping and answer the new status. Previous values are
    /// kept so pushing a mapping while a fader rests high does not re-fire it.
    pub fn configure(&self, raw: &Value) -> Value {
        let mapping = mapping::normalise_mapping(raw);
        if let Ok(mut inner) = self.inner.lock() {
            inner.mapping = mapping;
            return Self::status_of(&inner);
        }
        Value::Null
    }

    pub fn status(&self) -> Value {
        self.inner.lock().map(|i| Self::status_of(&i)).unwrap_or(Value::Null)
    }

    /// One control message from the deck: `control` is `fader.N` / `button.N` /
    /// `key.N`, `value` the MIDI value 0..127 (a release arrives as 0).
    pub async fn handle(&self, control: &str, value: &Value) -> Value {
        let raw = match value {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.trim().parse::<f64>().ok(),
            _ => None,
        };
        let Some(raw) = raw.filter(|v| v.is_finite()) else {
            return json!({ "control": control, "sent": 0, "skipped": "not a control message", "ok": false });
        };
        if !is_control_ref(control) {
            return json!({ "control": control, "sent": 0, "skipped": "not a control message", "ok": false });
        }
        let clamped = raw.round().clamp(0.0, 127.0);

        // Take the previous value, plan, and record the new value in one critical section.
        let (plan, action_id, previous_known) = {
            let Ok(mut inner) = self.inner.lock() else {
                return json!({ "control": control, "sent": 0, "skipped": "bridge state unavailable", "ok": false });
            };
            let previous = inner.previous.get(control).copied();
            inner.previous.insert(control.to_string(), clamped);
            let Some(binding) = mapping::binding_for(&inner.mapping, control).cloned() else {
                inner.ignored += 1;
                inner.last_ignored = Some(format!("{control}: unbound"));
                return json!({ "control": control, "sent": 0, "skipped": "unbound", "ok": false });
            };
            let action_known = binding.action == "none.action" || mapping::action_spec(&binding.action).is_some();
            if !action_known {
                inner.ignored += 1;
                inner.last_ignored = Some(format!("{control}: unknown action {}", binding.action));
                return json!({ "control": control, "sent": 0, "skipped": "unknown action", "ok": false });
            }
            let plan = mapping::plan_binding(&inner.mapping, control, clamped, previous);
            let action_id = binding.action.clone();
            (plan, action_id, previous.is_some())
        };
        let _ = previous_known;

        if plan.skipped.is_some() || plan.requests.is_empty() {
            let reason = plan.skipped.unwrap_or_else(|| "nothing to send".to_string());
            if let Ok(mut inner) = self.inner.lock() {
                inner.ignored += 1;
                inner.last_ignored = Some(format!("{control} {action_id}: {reason}"));
            }
            return json!({ "control": control, "sent": 0, "skipped": reason, "ok": false });
        }

        let mut sent = 0u64;
        let mut all_ok = true;
        let mut last_code: Value = Value::Null;
        let mut last_comment: Value = Value::Null;
        let mut summaries: Vec<String> = Vec::new();
        for request in &plan.requests {
            let request_type = request.get("requestType").and_then(|t| t.as_str()).unwrap_or("");
            let data = request.get("requestData").cloned().unwrap_or(Value::Null);
            let result = self.obs.request(request_type, data).await;
            let ok = result.get("ok").and_then(|o| o.as_bool()).unwrap_or(false);
            last_code = result.get("code").cloned().unwrap_or(json!(0));
            last_comment = result.get("comment").cloned().unwrap_or(Value::Null);
            summaries.push(request_summary(request));
            if let Ok(mut inner) = self.inner.lock() {
                if ok {
                    sent += 1;
                    inner.executed += 1;
                } else {
                    all_ok = false;
                    inner.failed += 1;
                }
            }
        }
        if let Ok(mut inner) = self.inner.lock() {
            inner.last = Some(json!({
                "control": control,
                "action": action_id,
                "requests": summaries,
                "ok": all_ok,
                "code": last_code,
                "comment": last_comment,
                "at": now_ms(),
            }));
        }
        json!({ "control": control, "sent": sent, "skipped": Value::Null, "ok": all_ok })
    }
}

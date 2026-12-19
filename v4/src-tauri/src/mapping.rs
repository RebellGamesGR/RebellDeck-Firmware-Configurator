//! T3 — the neutral OBS mapping in Rust.
//!
//! A port of configurator/src/shared/obs-mapping.ts (the 37 bindable actions, how a
//! deck value becomes op-6 request JSON, the control/MIDI table and control names).
//! It exists so the bridge and feedback engines can run in the Tauri shell without
//! a JS runtime. The TypeScript reference exports
//! tests/fixtures/vectors/mapping-vectors.json; the tests below read that same file
//! and must reproduce it exactly.

use serde_json::{json, Value};

pub struct FieldSpec {
    pub key: &'static str,
    pub kind: &'static str,
    pub required: bool,
}

pub struct ActionSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub shape: &'static str,
    /// "bridge" (reachable over WebSocket), "none" (not reachable), "event"/"poll" (feedback only)
    pub support: &'static str,
    pub range: Option<(f64, f64)>,
    pub fields: &'static [FieldSpec],
}

pub const ACTIONS: &[ActionSpec] = &[
    ActionSpec { id: "streaming.status", label: "Streaming · Streaming Status", shape: "toggle", support: "bridge", range: None, fields: &[] },
    ActionSpec { id: "recording.status", label: "Recording · Recording Status", shape: "toggle", support: "bridge", range: None, fields: &[] },
    ActionSpec { id: "recording.pause", label: "Recording · Pause Status", shape: "toggle", support: "bridge", range: None, fields: &[] },
    ActionSpec { id: "virtualcam.status", label: "VirtualCamera · Virtual Camera Status", shape: "toggle", support: "bridge", range: None, fields: &[] },
    ActionSpec { id: "replaybuffer.status", label: "ReplayBuffer · Replay Buffer Status", shape: "toggle", support: "bridge", range: None, fields: &[] },
    ActionSpec { id: "replaybuffer.save", label: "ReplayBuffer · Save Replay Buffer", shape: "trigger", support: "bridge", range: None, fields: &[] },
    ActionSpec { id: "studiomode.status", label: "StudioMode · Studio Mode Status", shape: "switch", support: "bridge", range: None, fields: &[] },
    ActionSpec { id: "studiomode.previewScene", label: "StudioMode · Change Studio Mode Preview Scene", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
    ActionSpec { id: "scenes.switch", label: "Scenes · Switch Scene", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
    ActionSpec { id: "scenes.screenshot", label: "Scenes · Take Screenshot", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "field", kind: "text", required: true }] },
    ActionSpec { id: "sceneitems.position", label: "SceneItems · Position", shape: "range", support: "bridge", range: Some((0.0, 1920.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }, FieldSpec { key: "field", kind: "choice", required: true }, FieldSpec { key: "min", kind: "number", required: false }, FieldSpec { key: "max", kind: "number", required: false }] },
    ActionSpec { id: "sceneitems.visibility", label: "SceneItems · Visibility", shape: "switch", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }] },
    ActionSpec { id: "sceneitems.locking", label: "SceneItems · Locking", shape: "switch", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }] },
    ActionSpec { id: "sceneitems.crop", label: "SceneItems · Crop", shape: "range", support: "bridge", range: Some((0.0, 1080.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }, FieldSpec { key: "field", kind: "choice", required: true }, FieldSpec { key: "min", kind: "number", required: false }, FieldSpec { key: "max", kind: "number", required: false }] },
    ActionSpec { id: "sceneitems.alignment", label: "SceneItems · Alignment", shape: "range", support: "bridge", range: Some((0.0, 10.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }] },
    ActionSpec { id: "sceneitems.scale", label: "SceneItems · Scale", shape: "range", support: "bridge", range: Some((0.1, 4.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }, FieldSpec { key: "field", kind: "choice", required: true }, FieldSpec { key: "min", kind: "number", required: false }, FieldSpec { key: "max", kind: "number", required: false }] },
    ActionSpec { id: "sceneitems.scaleFiltering", label: "SceneItems · Scale Filtering", shape: "none", support: "none", range: None, fields: &[] },
    ActionSpec { id: "sceneitems.rotation", label: "SceneItems · Rotation", shape: "range", support: "bridge", range: Some((-180.0, 180.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }, FieldSpec { key: "min", kind: "number", required: false }, FieldSpec { key: "max", kind: "number", required: false }] },
    ActionSpec { id: "sceneitems.boundsType", label: "SceneItems · Bounding Box Type", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }, FieldSpec { key: "field", kind: "choice", required: true }] },
    ActionSpec { id: "sceneitems.boundsSize", label: "SceneItems · Bounding Box Size", shape: "range", support: "bridge", range: Some((0.0, 1920.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }, FieldSpec { key: "field", kind: "choice", required: true }, FieldSpec { key: "min", kind: "number", required: false }, FieldSpec { key: "max", kind: "number", required: false }] },
    ActionSpec { id: "sceneitems.boundsAlignment", label: "SceneItems · Bounding Box Alignment", shape: "range", support: "bridge", range: Some((0.0, 10.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }] },
    ActionSpec { id: "sceneitems.blendMode", label: "SceneItems · Blending Mode", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "itemId", kind: "number", required: true }, FieldSpec { key: "field", kind: "choice", required: true }] },
    ActionSpec { id: "sources.volume", label: "Sources · Volume", shape: "range", support: "bridge", range: Some((-60.0, 0.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
    ActionSpec { id: "sources.mute", label: "Sources · Mute Status", shape: "toggle", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
    ActionSpec { id: "sources.syncOffset", label: "Sources · Sync Offset", shape: "range", support: "bridge", range: Some((-950.0, 950.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "min", kind: "number", required: false }, FieldSpec { key: "max", kind: "number", required: false }] },
    ActionSpec { id: "sources.monitor", label: "Sources · Monitor", shape: "switch", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
    ActionSpec { id: "sources.mediaStatus", label: "Sources · Media Status", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "field", kind: "choice", required: true }] },
    ActionSpec { id: "sources.customSettings", label: "Sources · Custom Source Settings", shape: "json", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "field", kind: "json", required: true }] },
    ActionSpec { id: "transitions.current", label: "Transitions · Change Current Transition", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
    ActionSpec { id: "transitions.tbar", label: "Transitions · Set Transition Bar (Studio Mode)", shape: "range", support: "bridge", range: Some((0.0, 1.0)), fields: &[] },
    ActionSpec { id: "transitions.customSettings", label: "Transitions · Custom Transition Settings", shape: "json", support: "bridge", range: None, fields: &[FieldSpec { key: "field", kind: "json", required: true }] },
    ActionSpec { id: "filters.visibility", label: "Filters · Visibility", shape: "switch", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "filter", kind: "text", required: true }] },
    ActionSpec { id: "filters.reorder", label: "Filters · Reorder Filter Appearance", shape: "range", support: "bridge", range: Some((0.0, 20.0)), fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "filter", kind: "text", required: true }] },
    ActionSpec { id: "filters.customSettings", label: "Filters · Custom Filter Settings", shape: "json", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "filter", kind: "text", required: true }, FieldSpec { key: "field", kind: "json", required: true }] },
    ActionSpec { id: "hotkeys.trigger", label: "Hotkeys · Activate Predefined Hotkey", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }, FieldSpec { key: "group", kind: "text", required: false }] },
    ActionSpec { id: "profiles.change", label: "Profiles · Change Profiles", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
    ActionSpec { id: "collections.change", label: "Collections · Change Scene Collections", shape: "trigger", support: "bridge", range: None, fields: &[FieldSpec { key: "name", kind: "text", required: true }] },
];

pub fn action_spec(id: &str) -> Option<&'static ActionSpec> {
    ACTIONS.iter().find(|spec| spec.id == id)
}

fn target_str<'a>(target: &'a Value, key: &str) -> Option<&'a str> {
    target.get(key).and_then(|v| v.as_str())
}

/// A JSON number the way the TypeScript produces it: whole values stay integers.
fn num(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() < 9.0e15 {
        json!(value as i64)
    } else {
        json!(value)
    }
}

/// Required fields still missing from a target, by key. Mirrors incompleteFields():
/// itemId must be a non-negative integer, everything else a non-empty value.
pub fn incomplete_fields(spec: &ActionSpec, target: &Value) -> Vec<&'static str> {
    let mut missing = Vec::new();
    for field in spec.fields.iter().filter(|f| f.required) {
        let value = target.get(field.key);
        if field.key == "itemId" {
            let ok = match value {
                Some(Value::Number(n)) => n.as_f64().map(|f| f >= 0.0 && f.fract() == 0.0).unwrap_or(false),
                Some(Value::String(s)) => {
                    let t = s.trim();
                    !t.is_empty() && t.parse::<i64>().map(|n| n >= 0).unwrap_or(false)
                }
                _ => false,
            };
            if !ok {
                missing.push(field.key);
            }
            continue;
        }
        let ok = match value {
            None | Some(Value::Null) => false,
            Some(Value::String(s)) => !s.trim().is_empty(),
            Some(_) => true,
        };
        if !ok {
            missing.push(field.key);
        }
    }
    missing
}

/// 0..127 → min..max, rounded to a tenth (dB, milliseconds and scale factors all want that).
pub fn scale_range(value: f64, min: f64, max: f64) -> f64 {
    let clamped = value.clamp(0.0, 127.0);
    ((min + ((max - min) * clamped) / 127.0) * 10.0).round() / 10.0
}

pub fn shape_boolean(value: f64) -> bool {
    value >= 64.0
}

pub fn range_for(spec: &ActionSpec, target: &Value) -> (f64, f64) {
    let (base_min, base_max) = spec.range.unwrap_or((0.0, 1.0));
    let min = target.get("min").and_then(|v| v.as_f64()).unwrap_or(base_min);
    let max = target.get("max").and_then(|v| v.as_f64()).unwrap_or(base_max);
    (min, max)
}

fn parse_json_field(raw: Option<&str>) -> Option<Value> {
    let raw = raw?;
    let parsed: Value = serde_json::from_str(raw).ok()?;
    if parsed.is_object() {
        Some(parsed)
    } else {
        None
    }
}

const TRANSFORM_FIELDS: [&str; 13] = [
    "positionX", "positionY", "cropLeft", "cropRight", "cropTop", "cropBottom", "scaleX", "scaleY", "rotation", "alignment",
    "boundsWidth", "boundsHeight", "boundsAlignment",
];

fn default_transform_field(action_id: &str) -> &'static str {
    match action_id {
        "sceneitems.position" => "positionX",
        "sceneitems.crop" => "cropLeft",
        "sceneitems.alignment" => "alignment",
        "sceneitems.scale" => "scaleX",
        "sceneitems.rotation" => "rotation",
        "sceneitems.boundsSize" => "boundsWidth",
        "sceneitems.boundsAlignment" => "boundsAlignment",
        _ => "positionX",
    }
}

fn transform_field_of(spec: &ActionSpec, target: &Value) -> &'static str {
    if let Some(field) = target_str(target, "field") {
        if let Some(found) = TRANSFORM_FIELDS.iter().find(|f| **f == field) {
            return found;
        }
    }
    default_transform_field(spec.id)
}

fn media_action(field: Option<&str>) -> &'static str {
    match field.unwrap_or("play") {
        "play" => "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY",
        "pause" => "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE",
        "restart" => "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART",
        "stop" => "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP",
        "next" => "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_NEXT",
        "previous" => "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PREVIOUS",
        _ => "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY",
    }
}

fn image_format_of(path: Option<&str>) -> String {
    let path = path.unwrap_or("");
    match path.rsplit_once('.') {
        Some((_, ext)) if !ext.is_empty() && ext.chars().all(|c| c.is_ascii_alphanumeric()) => ext.to_ascii_lowercase(),
        _ => "png".to_string(),
    }
}

fn item_id(target: &Value) -> Value {
    match target.get("itemId") {
        Some(Value::Number(n)) => json!(n.as_f64().map(|f| f as i64).unwrap_or(0)),
        Some(Value::String(s)) => json!(s.trim().parse::<i64>().unwrap_or(0)),
        _ => json!(0),
    }
}

fn scene_item_ref(target: &Value) -> serde_json::Map<String, Value> {
    let mut map = serde_json::Map::new();
    map.insert("sceneName".into(), json!(target_str(target, "name").unwrap_or("")));
    map.insert("sceneItemId".into(), item_id(target));
    map
}

/// The concrete op-6 requests for one action at one deck value (0..127). None when
/// the target is incomplete or the action has no WebSocket surface — the caller
/// says why rather than sending something half-formed.
pub fn render_requests(spec: &ActionSpec, target: &Value, value: f64) -> Option<Vec<Value>> {
    if spec.shape == "none" {
        return None;
    }
    if !incomplete_fields(spec, target).is_empty() {
        return None;
    }
    let on = shape_boolean(value);
    let (range_min, range_max) = range_for(spec, target);
    let scaled = scale_range(value, range_min, range_max);
    let name = target_str(target, "name").unwrap_or("").to_string();
    let field = target_str(target, "field");
    let filter = target_str(target, "filter").unwrap_or("").to_string();

    let request = |request_type: &str, data: Option<Value>| -> Option<Vec<Value>> {
        let mut item = serde_json::Map::new();
        item.insert("requestType".into(), json!(request_type));
        if let Some(data) = data {
            item.insert("requestData".into(), data);
        }
        Some(vec![Value::Object(item)])
    };

    match spec.id {
        "streaming.status" => request("ToggleStream", None),
        "recording.status" => request("ToggleRecord", None),
        "recording.pause" => request("ToggleRecordPause", None),
        "virtualcam.status" => request("ToggleVirtualCam", None),
        "replaybuffer.status" => request("ToggleReplayBuffer", None),
        "replaybuffer.save" => request("SaveReplayBuffer", None),
        "studiomode.status" => request("SetStudioModeEnabled", Some(json!({ "studioModeEnabled": on }))),
        "studiomode.previewScene" => request("SetCurrentPreviewScene", Some(json!({ "sceneName": name }))),
        "scenes.switch" => request("SetCurrentProgramScene", Some(json!({ "sceneName": name }))),
        "scenes.screenshot" => request(
            "SaveSourceScreenshot",
            Some(json!({ "sourceName": name, "imageFormat": image_format_of(field), "imageFilePath": field.unwrap_or("") })),
        ),
        "sceneitems.position" | "sceneitems.crop" | "sceneitems.alignment" | "sceneitems.scale" | "sceneitems.rotation"
        | "sceneitems.boundsSize" | "sceneitems.boundsAlignment" => {
            let key = transform_field_of(spec, target);
            let mut transform = serde_json::Map::new();
            transform.insert(key.into(), num(scaled));
            let mut data = scene_item_ref(target);
            data.insert("sceneItemTransform".into(), Value::Object(transform));
            request("SetSceneItemTransform", Some(Value::Object(data)))
        }
        "sceneitems.boundsType" => {
            let mut transform = serde_json::Map::new();
            transform.insert("boundsType".into(), json!(field.unwrap_or("")));
            let mut data = scene_item_ref(target);
            data.insert("sceneItemTransform".into(), Value::Object(transform));
            request("SetSceneItemTransform", Some(Value::Object(data)))
        }
        "sceneitems.visibility" => {
            let mut data = scene_item_ref(target);
            data.insert("sceneItemEnabled".into(), json!(on));
            request("SetSceneItemEnabled", Some(Value::Object(data)))
        }
        "sceneitems.locking" => {
            let mut data = scene_item_ref(target);
            data.insert("sceneItemLocked".into(), json!(on));
            request("SetSceneItemLocked", Some(Value::Object(data)))
        }
        "sceneitems.blendMode" => {
            let mut data = scene_item_ref(target);
            data.insert("sceneItemBlendMode".into(), json!(field.unwrap_or("")));
            request("SetSceneItemBlendMode", Some(Value::Object(data)))
        }
        "sources.volume" => request("SetInputVolume", Some(json!({ "inputName": name, "inputVolumeDb": num(scaled) }))),
        "sources.mute" => request("ToggleInputMute", Some(json!({ "inputName": name }))),
        "sources.syncOffset" => request("SetInputAudioSyncOffset", Some(json!({ "inputName": name, "inputAudioSyncOffset": scaled.round() as i64 }))),
        "sources.monitor" => request(
            "SetInputAudioMonitorType",
            Some(json!({
                "inputName": name,
                "monitorType": if on { "OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT" } else { "OBS_MONITORING_TYPE_NONE" }
            })),
        ),
        "sources.mediaStatus" => request(
            "TriggerMediaInputAction",
            Some(json!({ "inputName": name, "mediaAction": media_action(field) })),
        ),
        "sources.customSettings" => {
            let settings = parse_json_field(field)?;
            request("SetInputSettings", Some(json!({ "inputName": name, "inputSettings": settings, "overlay": true })))
        }
        "transitions.current" => request("SetCurrentSceneTransition", Some(json!({ "transitionName": name }))),
        "transitions.tbar" => request(
            "SetTBarPosition",
            Some(json!({ "position": num((scaled * 1000.0).round() / 1000.0), "release": true })),
        ),
        "transitions.customSettings" => {
            let settings = parse_json_field(field)?;
            request("SetCurrentSceneTransitionSettings", Some(json!({ "transitionSettings": settings, "overlay": true })))
        }
        "filters.visibility" => request(
            "SetSourceFilterEnabled",
            Some(json!({ "sourceName": name, "filterName": filter, "filterEnabled": on })),
        ),
        "filters.reorder" => request(
            "SetSourceFilterIndex",
            Some(json!({ "sourceName": name, "filterName": filter, "filterIndex": scaled.round() as i64 })),
        ),
        "filters.customSettings" => {
            let settings = parse_json_field(field)?;
            request(
                "SetSourceFilterSettings",
                Some(json!({ "sourceName": name, "filterName": filter, "filterSettings": settings, "overlay": true })),
            )
        }
        "hotkeys.trigger" => {
            let mut data = serde_json::Map::new();
            data.insert("hotkeyName".into(), json!(name));
            if let Some(group) = target_str(target, "group") {
                if !group.is_empty() {
                    data.insert("contextName".into(), json!(group));
                }
            }
            request("TriggerHotkeyByName", Some(Value::Object(data)))
        }
        "profiles.change" => request("SetCurrentProfile", Some(json!({ "profileName": name }))),
        "collections.change" => request("SetCurrentSceneCollection", Some(json!({ "sceneCollectionName": name }))),
        _ => None,
    }
}

// ---- Deck layout, controls, MIDI messages -------------------------------------------------

pub struct DeckLayout {
    pub master_faders: usize,
    pub slave_faders: usize,
    pub buttons: usize,
    pub keypad_rows: usize,
    pub keypad_cols: usize,
}

fn count_if_enabled(board: &Value, key: &str, field: &str) -> usize {
    let block = &board[key];
    if block.is_object() && block.get("enabled").and_then(|e| e.as_bool()) != Some(false) {
        block.get(field).and_then(|c| c.as_u64()).unwrap_or(0) as usize
    } else {
        0
    }
}

pub fn layout_of(config: &Value) -> DeckLayout {
    let faders = |board: &Value| -> usize {
        let block = &board["faders"];
        if block.is_object() && block.get("enabled").and_then(|e| e.as_bool()) != Some(false) {
            block.get("count").and_then(|c| c.as_u64()).unwrap_or(0) as usize
        } else {
            0
        }
    };
    let master = &config["master"];
    let slave = &config["slave"];
    let has_slave = slave.is_object();
    let buttons = count_if_enabled(slave, "buttons", "count");
    let keypad = &slave["keypad"];
    let keypad_active = has_slave && keypad.is_object() && keypad.get("enabled").and_then(|e| e.as_bool()) != Some(false);
    DeckLayout {
        master_faders: faders(master),
        slave_faders: if has_slave { faders(slave) } else { 0 },
        buttons,
        keypad_rows: if keypad_active { keypad.get("rows").and_then(|r| r.as_u64()).unwrap_or(4) as usize } else { 0 },
        keypad_cols: if keypad_active { keypad.get("cols").and_then(|c| c.as_u64()).unwrap_or(4) as usize } else { 0 },
    }
}

pub fn control_refs(layout: &DeckLayout) -> Vec<String> {
    let mut refs = Vec::new();
    for i in 0..layout.master_faders {
        refs.push(format!("fader.{i}"));
    }
    for i in 0..layout.slave_faders {
        refs.push(format!("fader.{}", layout.master_faders + i));
    }
    for i in 0..layout.buttons {
        refs.push(format!("button.{i}"));
    }
    for i in 0..layout.keypad_rows * layout.keypad_cols {
        refs.push(format!("key.{i}"));
    }
    refs
}

fn parse_control(reference: &str) -> Option<(&str, usize)> {
    let (kind, index) = reference.split_once('.')?;
    if !matches!(kind, "fader" | "button" | "key") {
        return None;
    }
    let index = index.parse::<usize>().ok()?;
    Some((kind, index))
}

pub fn control_label(reference: &str, layout: &DeckLayout) -> String {
    let Some((kind, index)) = parse_control(reference) else {
        return reference.to_string();
    };
    match kind {
        "fader" => {
            if index < layout.master_faders {
                format!("Master fader {}", index + 1)
            } else {
                format!("Slave fader {}", index - layout.master_faders + 1)
            }
        }
        "button" => format!("Button {}", index + 1),
        _ => format!("Keypad {}", index + 1),
    }
}

pub fn control_kind(reference: &str) -> Option<&'static str> {
    match parse_control(reference)?.0 {
        "fader" => Some("fader"),
        "button" => Some("button"),
        _ => Some("key"),
    }
}

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ControlMessage {
    pub control: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub channel: u8,
    pub number: u8,
}

impl ControlMessage {
    pub fn to_json(&self) -> Value {
        json!({ "control": self.control, "type": self.kind, "channel": self.channel, "number": self.number })
    }
}

/// Which message each control sends, from `midi.mappings` — the same arithmetic the
/// firmware generator and the obs-midi-mg exporter use.
pub fn control_messages(config: &Value) -> Vec<ControlMessage> {
    let layout = layout_of(config);
    let mappings = &config["midi"]["mappings"];
    let mut messages = Vec::new();
    let channel = |block: &Value| block.get("channel").and_then(|c| c.as_u64()).unwrap_or(0) as u8;

    if mappings["master_faders"].is_object() {
        let base = mappings["master_faders"].get("base_cc").and_then(|v| v.as_u64()).unwrap_or(21) as u8;
        for i in 0..layout.master_faders {
            messages.push(ControlMessage {
                control: format!("fader.{i}"),
                kind: "cc".into(),
                channel: channel(&mappings["master_faders"]),
                number: base.wrapping_add(i as u8),
            });
        }
    }
    if mappings["slave_faders"].is_object() {
        let base = mappings["slave_faders"].get("base_cc").and_then(|v| v.as_u64()).unwrap_or(24) as u8;
        for i in 0..layout.slave_faders {
            messages.push(ControlMessage {
                control: format!("fader.{}", layout.master_faders + i),
                kind: "cc".into(),
                channel: channel(&mappings["slave_faders"]),
                number: base.wrapping_add(i as u8),
            });
        }
    }
    if mappings["slave_buttons"].is_object() {
        let base = mappings["slave_buttons"].get("base_note").and_then(|v| v.as_u64()).unwrap_or(60) as u8;
        for i in 0..layout.buttons {
            messages.push(ControlMessage {
                control: format!("button.{i}"),
                kind: "note".into(),
                channel: channel(&mappings["slave_buttons"]),
                number: base.wrapping_add(i as u8),
            });
        }
    }
    let pad = &layout.keypad_rows * &layout.keypad_cols;
    if mappings["slave_keypad"].is_object() && pad > 0 {
        let keypad_map = &mappings["slave_keypad"];
        let is_cc = keypad_map.get("type").and_then(|t| t.as_str()) == Some("cc");
        let key_notes: Vec<Option<u8>> = config["slave"]["keypad"]["key_notes"]
            .as_array()
            .map(|a| a.iter().map(|v| v.as_u64().map(|n| n as u8)).collect())
            .unwrap_or_default();
        let base = if is_cc {
            keypad_map.get("base_cc").and_then(|v| v.as_u64()).unwrap_or(20) as u8
        } else {
            keypad_map.get("base_note").and_then(|v| v.as_u64()).unwrap_or(36) as u8
        };
        for index in 0..pad {
            let value = key_notes.get(index).and_then(|n| *n).unwrap_or_else(|| base.wrapping_add(index as u8));
            messages.push(ControlMessage {
                control: format!("key.{index}"),
                kind: if is_cc { "cc".into() } else { "note".into() },
                channel: channel(keypad_map),
                number: value,
            });
        }
    }
    messages
}

/// One MIDI message → which control, and its value (a note-off is a release, 0).
pub fn decode_deck_message(messages: &[ControlMessage], bytes: &[u8]) -> Option<(String, u8)> {
    if bytes.len() < 3 {
        return None;
    }
    let status = bytes[0] & 0xf0;
    let channel = bytes[0] & 0x0f;
    let data1 = bytes[1];
    let data2 = bytes[2];
    if status != 0xb0 && status != 0x90 && status != 0x80 {
        return None;
    }
    let kind = if status == 0xb0 { "cc" } else { "note" };
    let value = if status == 0x80 { 0 } else { data2 };
    messages
        .iter()
        .find(|m| m.kind == kind && m.channel == channel && m.number == data1)
        .map(|m| (m.control.clone(), value))
}

// ---- Bindings and the execution plan (ported from obs-mapping.ts) -------------------------

#[derive(Debug, Clone)]
pub struct ObsBinding {
    pub control: String,
    pub action: String,
    pub target: Option<Value>,
    pub lamp: Option<String>,
    pub lamp_target: Option<Value>,
}

#[derive(Debug, Clone, Default)]
pub struct ObsMapping {
    pub bindings: Vec<ObsBinding>,
}

/// A control reference is `fader.N`, `button.N` or `key.N` — nothing else is accepted.
pub fn parse_control_ref(reference: &str) -> Option<(&str, usize)> {
    parse_control(reference)
}

/// Keep only well-formed, known, first-seen bindings — the same filter the TypeScript
/// applies so the Rust bridge and the Electron one run the same mapping.
pub fn normalise_mapping(raw: &Value) -> ObsMapping {
    let mut bindings: Vec<ObsBinding> = Vec::new();
    let empty = Vec::new();
    let entries = raw.get("bindings").and_then(|b| b.as_array()).unwrap_or(&empty);
    for entry in entries {
        let (Some(control), Some(action)) = (entry.get("control").and_then(|c| c.as_str()), entry.get("action").and_then(|a| a.as_str())) else {
            continue;
        };
        if parse_control(control).is_none() {
            continue;
        }
        if bindings.iter().any(|b| b.control == control) {
            continue;
        }
        if action_spec(action).is_none() && action != "none.action" && action != "none.event" {
            continue;
        }
        let target = entry.get("target").filter(|t| t.is_object()).cloned();
        let lamp = entry.get("lamp").and_then(|l| l.as_str()).and_then(normalise_led_id).map(String::from);
        let lamp_target = match (&lamp, entry.get("lampTarget")) {
            (Some(_), Some(t)) if t.is_object() => Some(t.clone()),
            _ => None,
        };
        bindings.push(ObsBinding { control: control.to_string(), action: action.to_string(), target, lamp, lamp_target });
    }
    ObsMapping { bindings }
}

pub fn binding_for<'a>(mapping: &'a ObsMapping, control: &str) -> Option<&'a ObsBinding> {
    mapping.bindings.iter().find(|b| b.control == control)
}

pub struct BindingPlan {
    pub requests: Vec<Value>,
    pub skipped: Option<String>,
}

fn skip(reason: &str) -> BindingPlan {
    BindingPlan { requests: Vec::new(), skipped: Some(reason.to_string()) }
}

/// Decide what one deck message does for one binding — the Rust twin of planBinding().
/// Buttons and keys fire on the press only (a switch on both edges); a fader is
/// continuous for ranges, edge-triggered across the middle for toggles and triggers.
pub fn plan_binding(mapping: &ObsMapping, control: &str, value: f64, previous: Option<f64>) -> BindingPlan {
    let Some(binding) = binding_for(mapping, control) else {
        return skip("unbound");
    };
    if binding.action == "none.action" {
        return skip("no action: LED only");
    }
    let Some(spec) = action_spec(&binding.action) else {
        return skip("unknown action");
    };
    if spec.support != "bridge" {
        return skip(&if spec.support == "none" { "not reachable over WebSocket".to_string() } else { format!("handled as {}", spec.support) });
    }
    let target = binding.target.clone().unwrap_or_else(|| json!({}));
    let missing = incomplete_fields(spec, &target);
    if !missing.is_empty() {
        return skip(&format!("target incomplete: {}", missing.join(", ")));
    }
    let is_fader = parse_control(control).map(|(k, _)| k == "fader").unwrap_or(false);
    let press = value > 0.0;

    if spec.shape == "range" {
        if !is_fader && value == 0.0 {
            return skip("release");
        }
        return match render_requests(spec, &target, value) {
            Some(requests) => BindingPlan { requests, skipped: None },
            None => skip("could not render"),
        };
    }
    if spec.shape == "json" {
        if is_fader {
            return skip("a settings payload needs a button or a key");
        }
        if !press {
            return skip("release");
        }
        return match render_requests(spec, &target, 127.0) {
            Some(requests) => BindingPlan { requests, skipped: None },
            None => skip("the JSON payload is not valid"),
        };
    }
    // trigger, toggle, switch
    if is_fader {
        let was_on = previous.map(shape_boolean).unwrap_or(false);
        let is_on = shape_boolean(value);
        if was_on == is_on {
            return skip("no edge");
        }
        if !is_on && spec.shape != "switch" {
            return skip("no edge");
        }
        return match render_requests(spec, &target, if is_on { 127.0 } else { 0.0 }) {
            Some(requests) => BindingPlan { requests, skipped: None },
            None => skip("could not render"),
        };
    }
    if !press && spec.shape != "switch" {
        return skip("release");
    }
    match render_requests(spec, &target, if press { 127.0 } else { 0.0 }) {
        Some(requests) => BindingPlan { requests, skipped: None },
        None => skip("could not render"),
    }
}

// ---- The LED catalogue (output states a bound button or key can show) ----------------------

/// Every LED row, in the catalogue's order. These are output-side ids, never input
/// action ids — a legacy id is mapped by `LEGACY_LAMP` before lookup.
pub const LED_IDS: [&str; 20] = [
    "streaming.statusChanged",
    "recording.statusChanged",
    "recording.pauseChanged",
    "virtualcam.statusChanged",
    "replaybuffer.statusChanged",
    "replaybuffer.saved",
    "studiomode.statusChanged",
    "studiomode.previewSceneChanged",
    "scenes.switched",
    "scenes.statusChange",
    "scenes.screenshotTaken",
    "sceneitems.visibilityChanged",
    "sceneitems.locked",
    "sources.muteChanged",
    "sources.monitorChanged",
    "sources.mediaStatusChanged",
    "filters.visibilityChanged",
    "transitions.currentChanged",
    "profiles.changed",
    "collections.changed",
];

/// The LED ids the first A3 build accepted (input action ids) → the output rows they meant.
fn legacy_lamp(id: &str) -> Option<&'static str> {
    match id {
        "sources.mute" => Some("sources.muteChanged"),
        "scenes.switch" => Some("scenes.statusChange"),
        "streaming.status" => Some("streaming.statusChanged"),
        "recording.status" => Some("recording.statusChanged"),
        "recording.pause" => Some("recording.pauseChanged"),
        "replaybuffer.status" => Some("replaybuffer.statusChanged"),
        _ => None,
    }
}

/// Accepts an LED id, a legacy id, or nothing; returns a valid LED id or None.
pub fn normalise_led_id(id: &str) -> Option<&'static str> {
    if id.is_empty() {
        return None;
    }
    let mapped = legacy_lamp(id).unwrap_or(id);
    LED_IDS.iter().find(|led| **led == mapped).copied()
}

/// The LED each action shows by default, when no LED is chosen separately.
fn default_led(action: &str) -> Option<&'static str> {
    match action {
        "sources.mute" => Some("sources.muteChanged"),
        "scenes.switch" => Some("scenes.statusChange"),
        "streaming.status" => Some("streaming.statusChanged"),
        "recording.status" => Some("recording.statusChanged"),
        "recording.pause" => Some("recording.pauseChanged"),
        "replaybuffer.status" => Some("replaybuffer.statusChanged"),
        _ => None,
    }
}

/// Which LED state a binding shows; None = the LED stays dark.
pub fn led_state_of(binding: &ObsBinding) -> Option<&'static str> {
    if let Some(chosen) = binding.lamp.as_deref().and_then(normalise_led_id) {
        return Some(chosen);
    }
    default_led(&binding.action)
}

/// The target the LED uses: its own when it has one, otherwise the action's.
pub fn led_target_of(binding: &ObsBinding) -> Option<Value> {
    if binding.lamp.is_some() && binding.lamp_target.is_some() {
        return binding.lamp_target.clone();
    }
    binding.lamp_target.clone().or_else(|| binding.target.clone())
}

/// The controls whose LED feedback owns: buttons and keys with a state to show.
pub fn feedback_controls(mapping: &ObsMapping) -> Vec<&ObsBinding> {
    mapping
        .bindings
        .iter()
        .filter(|b| matches!(parse_control(&b.control).map(|(k, _)| k), Some("button") | Some("key")))
        .filter(|b| led_state_of(b).is_some())
        .collect()
}

#[cfg(test)]
mod plan_tests {
    use super::*;

    fn mapping() -> ObsMapping {
        normalise_mapping(&json!({ "bindings": [
            { "control": "button.0", "action": "sources.mute", "target": { "name": "Music" } },
            { "control": "fader.0", "action": "sources.volume", "target": { "name": "Music" } },
            { "control": "key.0", "action": "scenes.switch", "target": { "name": "Game" } },
            { "control": "button.1", "action": "studiomode.status" },
            { "control": "fader.1", "action": "recording.status" },
            { "control": "key.1", "action": "sources.customSettings", "target": { "name": "Music", "field": "{\"a\":1}" } },
            { "control": "key.2", "action": "none.action" },
            { "control": "key.3", "action": "sceneitems.scaleFiltering", "target": { "name": "S", "itemId": 1 } },
            { "control": "bogus", "action": "sources.mute" }
        ] }))
    }

    #[test]
    fn led_choice_is_normalised_and_defaults_follow_the_action() {
        assert_eq!(normalise_led_id("sources.mute"), Some("sources.muteChanged"));
        assert_eq!(normalise_led_id("replaybuffer.saved"), Some("replaybuffer.saved"));
        assert_eq!(normalise_led_id("nonsense"), None);
        let m = normalise_mapping(&json!({ "bindings": [
            { "control": "key.0", "action": "recording.status" },
            { "control": "key.1", "action": "replaybuffer.save", "lamp": "replaybuffer.statusChanged" },
            { "control": "key.2", "action": "hotkeys.trigger", "target": { "name": "H" } },
            { "control": "key.3", "action": "sources.mute", "target": { "name": "A" }, "lamp": "sources.mute", "lampTarget": { "name": "B" } },
            { "control": "fader.0", "action": "sources.mute", "target": { "name": "A" } }
        ] }));
        assert_eq!(led_state_of(&m.bindings[0]), Some("recording.statusChanged"));
        assert_eq!(led_state_of(&m.bindings[1]), Some("replaybuffer.statusChanged"));
        assert_eq!(led_state_of(&m.bindings[2]), None);
        assert_eq!(led_state_of(&m.bindings[3]), Some("sources.muteChanged"));
        assert_eq!(led_target_of(&m.bindings[3]).unwrap()["name"], "B");
        assert_eq!(led_target_of(&m.bindings[0]), None);
        let controls: Vec<&str> = feedback_controls(&m).iter().map(|b| b.control.as_str()).collect();
        assert_eq!(controls, vec!["key.0", "key.1", "key.3"]);
    }

    #[test]
    fn normalise_drops_bad_entries_and_duplicates() {
        let m = mapping();
        assert_eq!(m.bindings.len(), 8);
        assert!(m.bindings.iter().all(|b| b.control != "bogus"));
    }

    #[test]
    fn buttons_fire_on_press_only_and_switches_on_both_edges() {
        let m = mapping();
        let press = plan_binding(&m, "button.0", 127.0, None);
        assert_eq!(press.requests.len(), 1);
        assert_eq!(press.requests[0]["requestType"], "ToggleInputMute");
        assert_eq!(press.requests[0]["requestData"]["inputName"], "Music");
        let release = plan_binding(&m, "button.0", 0.0, Some(127.0));
        assert_eq!(release.requests.len(), 0);
        assert_eq!(release.skipped.as_deref(), Some("release"));
        let on = plan_binding(&m, "button.1", 127.0, None);
        assert_eq!(on.requests[0]["requestData"]["studioModeEnabled"], true);
        let off = plan_binding(&m, "button.1", 0.0, Some(127.0));
        assert_eq!(off.requests[0]["requestData"]["studioModeEnabled"], false);
    }

    #[test]
    fn ranges_follow_the_fader_and_toggles_edge_cross_the_middle() {
        let m = mapping();
        let low = plan_binding(&m, "fader.0", 127.0, Some(0.0));
        assert_eq!(low.requests[0]["requestType"], "SetInputVolume");
        assert_eq!(low.requests[0]["requestData"]["inputVolumeDb"], 0);
        let mid = plan_binding(&m, "fader.0", 64.0, Some(63.0));
        assert_eq!(mid.requests[0]["requestData"]["inputVolumeDb"], -29.8);
        // release on a range fader is still sent (the fader value is the state)
        let zero = plan_binding(&m, "fader.0", 0.0, Some(64.0));
        assert_eq!(zero.requests[0]["requestData"]["inputVolumeDb"], -60);
        // toggle on a fader: only on crossing up past 64; falling back sends nothing
        assert_eq!(plan_binding(&m, "fader.1", 64.0, Some(63.0)).requests[0]["requestType"], "ToggleRecord");
        assert_eq!(plan_binding(&m, "fader.1", 10.0, Some(64.0)).skipped.as_deref(), Some("no edge"));
        assert_eq!(plan_binding(&m, "fader.1", 70.0, Some(80.0)).skipped.as_deref(), Some("no edge"));
        // first message below the middle: nothing
        assert_eq!(plan_binding(&m, "fader.1", 10.0, None).skipped.as_deref(), Some("no edge"));
        // first message above the middle: the toggle fires (wasOn=false, isOn=true)
        assert_eq!(plan_binding(&m, "fader.1", 64.0, None).requests[0]["requestType"], "ToggleRecord");
    }

    #[test]
    fn json_payloads_need_a_button_and_valid_json() {
        let m = mapping();
        let fired = plan_binding(&m, "key.1", 127.0, None);
        assert_eq!(fired.requests[0]["requestType"], "SetInputSettings");
        assert_eq!(fired.requests[0]["requestData"]["inputSettings"]["a"], 1);
        assert_eq!(plan_binding(&m, "key.1", 0.0, Some(127.0)).skipped.as_deref(), Some("release"));
        let fader = normalise_mapping(&json!({ "bindings": [{ "control": "fader.0", "action": "sources.customSettings", "target": { "name": "M", "field": "{}" } }] }));
        assert_eq!(plan_binding(&fader, "fader.0", 127.0, None).skipped.as_deref(), Some("a settings payload needs a button or a key"));
        let bad = normalise_mapping(&json!({ "bindings": [{ "control": "key.0", "action": "sources.customSettings", "target": { "name": "M", "field": "not json" } }] }));
        assert_eq!(plan_binding(&bad, "key.0", 127.0, None).skipped.as_deref(), Some("the JSON payload is not valid"));
    }

    #[test]
    fn unmappable_bindings_explain_themselves() {
        let m = mapping();
        assert_eq!(plan_binding(&m, "key.9", 127.0, None).skipped.as_deref(), Some("unbound"));
        assert_eq!(plan_binding(&m, "key.2", 127.0, None).skipped.as_deref(), Some("no action: LED only"));
        assert_eq!(plan_binding(&m, "key.3", 127.0, None).skipped.as_deref(), Some("not reachable over WebSocket"));
        let incomplete = normalise_mapping(&json!({ "bindings": [{ "control": "button.0", "action": "sources.mute", "target": {} }] }));
        assert_eq!(plan_binding(&incomplete, "button.0", 127.0, None).skipped.as_deref(), Some("target incomplete: name"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn vectors_path() -> PathBuf {
        if let Ok(path) = std::env::var("REBELLDECK_VECTORS") {
            return PathBuf::from(path);
        }
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/vectors/mapping-vectors.json");
        assert!(path.exists(), "golden vectors not found at {} — the test must not pass without them", path.display());
        path
    }

    fn config_path(name: &str) -> PathBuf {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../../contract/default-configs/{name}.json"));
        assert!(path.exists(), "default config {name} not found at {}", path.display());
        path
    }

    #[test]
    fn every_action_renders_the_golden_requests() {
        let vectors: Value = serde_json::from_str(&fs::read_to_string(vectors_path()).unwrap()).unwrap();
        let actions = vectors["actions"].as_array().unwrap();
        assert!(actions.len() >= 35);
        for action in actions {
            let id = action["id"].as_str().unwrap();
            let spec = action_spec(id).unwrap_or_else(|| panic!("missing action {id}"));
            assert_eq!(spec.label, action["label"].as_str().unwrap(), "{id} label");
            let target = action["target"].clone();
            for value in [0u32, 64, 127] {
                let expected = &action["requests"][value.to_string()];
                let rendered = render_requests(spec, &target, value as f64);
                let rendered_value = match rendered {
                    Some(list) => Value::Array(list),
                    None => Value::Null,
                };
                assert_eq!(&rendered_value, expected, "{id} at {value}");
            }
        }
    }

    #[test]
    fn control_tables_match_the_golden_vectors() {
        let vectors: Value = serde_json::from_str(&fs::read_to_string(vectors_path()).unwrap()).unwrap();
        for (name, expected) in vectors["controlMessages"].as_object().unwrap() {
            let config: Value = serde_json::from_str(&fs::read_to_string(config_path(name)).unwrap()).unwrap();
            let messages: Vec<Value> = control_messages(&config).iter().map(|m| m.to_json()).collect();
            assert_eq!(&Value::Array(messages.clone()), expected, "{name} controlMessages");

            let layout = layout_of(&config);
            let refs: Vec<Value> = control_refs(&layout).into_iter().map(|r| json!(r)).collect();
            assert_eq!(&Value::Array(refs), &vectors["controlRefs"][name], "{name} controlRefs");

            let labels = vectors["controlLabels"][name].as_object().unwrap();
            for (control, label) in labels {
                assert_eq!(&json!(control_label(control, &layout)), label, "{name} label of {control}");
            }

            // decode every encoded message of this config plus the unknown-note case
            let messages_rust = control_messages(&config);
            for entry in vectors["decode"].as_array().unwrap() {
                if entry["config"].as_str() != Some(name) {
                    continue;
                }
                let bytes: Vec<u8> = entry["bytes"].as_array().unwrap().iter().map(|b| b.as_u64().unwrap() as u8).collect();
                let decoded = decode_deck_message(&messages_rust, &bytes);
                let expected = &entry["result"];
                match decoded {
                    Some((control, value)) => assert_eq!(&json!({ "control": control, "value": value }), expected, "{name} decode {:?}", bytes),
                    None => assert!(expected.is_null(), "{name} decode {:?} should be null", bytes),
                }
            }
        }
    }

    #[test]
    fn known_values_shape_as_the_reference_does() {
        assert_eq!(scale_range(64.0, -60.0, 0.0), -29.8);
        assert_eq!(scale_range(0.0, -60.0, 0.0), -60.0);
        assert_eq!(scale_range(127.0, -60.0, 0.0), 0.0);
        assert!(shape_boolean(64.0));
        assert!(!shape_boolean(63.0));
        let mute = action_spec("sources.mute").unwrap();
        assert_eq!(incomplete_fields(mute, &json!({})), vec!["name"]);
        assert!(incomplete_fields(mute, &json!({ "name": "Music" })).is_empty());
        assert_eq!(render_requests(mute, &json!({ "name": "Music" }), 127.0).unwrap()[0]["requestType"], "ToggleInputMute");
    }
}

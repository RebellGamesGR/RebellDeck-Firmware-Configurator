//! rebelldeck-midi — the deck's native MIDI transport, as a library.
//!
//! It began as a stdio sidecar (main.rs keeps that JSON-lines protocol); the Tauri
//! shell links the same code directly as a library so no sidecar process is needed.
//! One `DeckMidi` owns the listen input, the cached send output and the identity
//! handshake; a listener receives every deck message as a JSON event.

pub mod identity;

use identity::{parse_compact_report, parse_identity_reply, COMPACT_BYTES, COMPACT_CC_NIBBLE, COMPACT_CC_START, IDENTITY_REQUEST};
use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

pub fn looks_like_deck(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("rebell") || lower.contains("deck")
}

#[derive(Serialize, Clone)]
pub struct PortInfo {
    pub name: String,
    pub connected: bool,
    pub deck: bool,
}

fn input_ports() -> Result<Vec<(String, midir::MidiInputPort)>, String> {
    let input = MidiInput::new("rebelldeck-midi ports").map_err(|e| e.to_string())?;
    let ports = input.ports();
    let named = ports
        .iter()
        .map(|p| input.port_name(p).unwrap_or_else(|_| "(unnamed)".to_string()))
        .collect::<Vec<_>>();
    Ok(ports.into_iter().zip(named).map(|(p, n)| (n, p)).collect())
}

fn output_ports() -> Result<Vec<(String, midir::MidiOutputPort)>, String> {
    let output = MidiOutput::new("rebelldeck-midi ports out").map_err(|e| e.to_string())?;
    let ports = output.ports();
    let named = ports
        .iter()
        .map(|p| output.port_name(p).unwrap_or_else(|_| "(unnamed)".to_string()))
        .collect::<Vec<_>>();
    Ok(ports.into_iter().zip(named).map(|(p, n)| (n, p)).collect())
}

/// One received MIDI message → the event the renderer would see from Web MIDI.
pub fn describe_message(message: &[u8]) -> Option<Value> {
    if message.is_empty() {
        return None;
    }
    let status = message[0] & 0xf0;
    let channel = message[0] & 0x0f;
    match status {
        0x90 | 0x80 if message.len() >= 3 => {
            let value = if status == 0x80 { 0 } else { message[2] };
            Some(json!({"event":"message","kind":"note","channel":channel,"number":message[1],"value":value,"raw":message}))
        }
        0xb0 if message.len() >= 3 => {
            Some(json!({"event":"message","kind":"cc","channel":channel,"number":message[1],"value":message[2],"raw":message}))
        }
        0xf0 => Some(json!({"event":"sysex","bytes":message})),
        _ => None,
    }
}

pub type EventListener = Arc<dyn Fn(Value) + Send + Sync>;

pub struct DeckMidi {
    listen_input: Option<MidiInputConnection<()>>,
    send_output: Option<MidiOutputConnection>,
    identity_outputs: Vec<(String, MidiOutputConnection)>,
    identity_inputs: Vec<(String, MidiInputConnection<()>)>,
    listener: Option<EventListener>,
}

impl DeckMidi {
    pub fn new(listener: Option<EventListener>) -> Self {
        DeckMidi { listen_input: None, send_output: None, identity_outputs: Vec::new(), identity_inputs: Vec::new(), listener }
    }

    pub fn is_listening(&self) -> bool {
        self.listen_input.is_some()
    }

    /// Port names in both directions, with the deck-named ones flagged.
    pub fn ports(&self) -> Result<Value, String> {
        let ins = input_ports()?;
        let outs = output_ports()?;
        let inputs: Vec<PortInfo> = ins.iter().map(|(n, _)| PortInfo { name: n.clone(), connected: true, deck: looks_like_deck(n) }).collect();
        let outputs: Vec<PortInfo> = outs.iter().map(|(n, _)| PortInfo { name: n.clone(), connected: true, deck: looks_like_deck(n) }).collect();
        Ok(json!({ "inputs": inputs, "outputs": outputs }))
    }

    /// Send to the deck by name if a deck-named output exists, else every output.
    fn outputs_for_deck(&mut self) -> Vec<MidiOutputConnection> {
        if let Some(conn) = self.send_output.take() {
            return vec![conn];
        }
        let ports = match output_ports() {
            Ok(p) => p,
            Err(_) => return Vec::new(),
        };
        let deck: Vec<_> = ports.iter().filter(|(n, _)| looks_like_deck(n)).cloned().collect();
        let chosen = if deck.is_empty() { ports } else { deck };
        let mut conns = Vec::new();
        for (name, port) in chosen {
            let output = match MidiOutput::new("rebelldeck-midi out") {
                Ok(o) => o,
                Err(_) => continue,
            };
            if let Ok(conn) = output.connect(&port, &format!("rebelldeck-midi -> {name}")) {
                conns.push(conn);
            }
        }
        conns
    }

    pub fn stop(&mut self) {
        self.listen_input = None;
        self.identity_inputs.clear();
        self.identity_outputs.clear();
    }

    pub fn stop_listen(&mut self) {
        self.listen_input = None;
    }

    /// The open output connection, dropped so a re-plugged deck is found again.
    pub fn drop_output(&mut self) {
        self.send_output = None;
    }

    pub fn listen(&mut self) -> Result<(), String> {
        if self.listen_input.is_some() {
            return Ok(());
        }
        let mut input = MidiInput::new("rebelldeck-midi listen").map_err(|e| e.to_string())?;
        input.ignore(Ignore::None);
        let ports = input.ports();
        if ports.is_empty() {
            return Err("no MIDI input ports".into());
        }
        let named: Vec<(String, midir::MidiInputPort)> = ports
            .into_iter()
            .map(|p| {
                let n = input.port_name(&p).unwrap_or_else(|_| "(unnamed)".into());
                (n, p)
            })
            .collect();
        let deck: Vec<(String, midir::MidiInputPort)> = named.iter().filter(|(n, _)| looks_like_deck(n)).cloned().collect();
        let (name, port) = if let Some(d) = deck.into_iter().next() {
            d
        } else {
            named.into_iter().next().ok_or("no MIDI input ports")?
        };
        let listener = self.listener.clone();
        let conn = input
            .connect(
                &port,
                "rebelldeck-midi in",
                move |_stamp, message, _| {
                    if let Some(listener) = &listener {
                        if let Some(value) = describe_message(message) {
                            listener(value);
                        }
                    }
                },
                (),
            )
            .map_err(|e| e.to_string())?;
        self.listen_input = Some(conn);
        let _ = name;
        Ok(())
    }

    pub fn send(&mut self, kind: &str, channel: u8, number: u8, value: u8) -> Result<(), String> {
        let status = match kind {
            "note" => 0x90,
            "cc" => 0xb0,
            other => return Err(format!("unknown message kind {other}")),
        };
        if channel > 15 {
            return Err("channel must be 0..15".into());
        }
        let conns = self.outputs_for_deck();
        if conns.is_empty() {
            return Err("no MIDI output port".into());
        }
        let bytes = [status | (channel & 0x0f), number & 0x7f, value & 0x7f];
        let mut last_err = None;
        let mut sent = 0;
        for mut conn in conns {
            match conn.send(&bytes) {
                Ok(()) => sent += 1,
                Err(e) => last_err = Some(e.to_string()),
            }
            self.send_output = Some(conn);
            break; // keep the first working connection; extra outputs are for identity only
        }
        if sent == 0 {
            return Err(last_err.unwrap_or_else(|| "send failed".into()));
        }
        Ok(())
    }

    pub fn send_sysex(&mut self, bytes: &[u8]) -> Result<usize, String> {
        let conns = self.outputs_for_deck();
        if conns.is_empty() {
            return Err("no MIDI output port".into());
        }
        let mut sent = 0;
        let mut last_err = None;
        for mut conn in conns {
            match conn.send(bytes) {
                Ok(()) => sent += 1,
                Err(e) => last_err = Some(e.to_string()),
            }
            if self.send_output.is_none() {
                self.send_output = Some(conn);
            }
        }
        if sent == 0 {
            return Err(last_err.unwrap_or_else(|| "sysex send failed".into()));
        }
        Ok(sent)
    }

    /// Ask the deck what it runs. Sends the identity request, listens for the reply in
    /// either its SysEx form or its compact CC form, and gives up after timeout_ms.
    pub fn identity(&mut self, timeout_ms: u64) -> Result<Value, String> {
        let (tx, rx) = mpsc::channel::<Reply>();
        let mut inputs = MidiInput::new("rebelldeck-midi identity in").map_err(|e| e.to_string())?;
        inputs.ignore(Ignore::None);
        let ports = inputs.ports();
        let named: Vec<(String, midir::MidiInputPort)> = ports
            .iter()
            .map(|p| {
                let n = inputs.port_name(p).unwrap_or_else(|_| "(unnamed)".into());
                (n, p.clone())
            })
            .collect();
        let deck = named.iter().find(|(n, _)| looks_like_deck(n)).cloned();
        let chosen = deck.or_else(|| named.first().cloned());
        match chosen {
            Some((name, port)) => {
                let tx = tx.clone();
                let label = name.clone();
                let conn = inputs
                    .connect(
                        &port,
                        "rebelldeck-midi identity",
                        move |_stamp, message, _| classify_for_identity(&tx, &label, message),
                        (),
                    )
                    .map_err(|e| e.to_string())?;
                self.identity_inputs.push((name.clone(), conn));
            }
            None => return Err("no MIDI input port to ask".into()),
        };
        if let Err(e) = self.send_sysex(&IDENTITY_REQUEST) {
            return Err(e);
        }
        let start = Instant::now();
        let deadline = Duration::from_millis(timeout_ms.max(500));
        let mut heard: usize = 0;
        let mut nibbles: Vec<u8> = Vec::new();
        let retries = [600u64, 1500, 2600];
        let mut next_retry = 0usize;
        loop {
            if start.elapsed() >= deadline {
                break;
            }
            if next_retry < retries.len() && start.elapsed() >= Duration::from_millis(retries[next_retry]) {
                let _ = self.send_sysex(&IDENTITY_REQUEST);
                next_retry += 1;
            }
            match rx.recv_timeout(Duration::from_millis(60)) {
                Ok(reply) => {
                    heard += 1;
                    match reply {
                        Reply::Sysex(bytes, device) => {
                            if let Some(report) = parse_identity_reply(&bytes) {
                                self.identity_inputs.clear();
                                return Ok(json!({ "report": report, "device": device }));
                            }
                        }
                        Reply::CompactControl { control, value } => {
                            if control == COMPACT_CC_START {
                                nibbles.clear();
                            } else if control == COMPACT_CC_NIBBLE {
                                nibbles.push(value & 0x0f);
                                if nibbles.len() == COMPACT_BYTES * 2 {
                                    let bytes: Vec<u8> = nibbles.chunks(2).map(|c| (c[0] << 4) | c[1]).collect();
                                    if let Some(report) = parse_compact_report(&bytes) {
                                        self.identity_inputs.clear();
                                        return Ok(json!({ "report": report, "device": "RebellDeck" }));
                                    }
                                }
                            }
                        }
                        Reply::Other(_) => {}
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        self.identity_inputs.clear();
        Err(if heard > 0 {
            "the deck sent something that is not this reply".into()
        } else {
            "the deck did not answer".into()
        })
    }
}

enum Reply {
    Sysex(Vec<u8>, String),
    CompactControl { control: u8, value: u8 },
    Other(Vec<u8>),
}

fn classify_for_identity(tx: &mpsc::Sender<Reply>, device: &str, message: &[u8]) {
    if message.is_empty() {
        return;
    }
    if message[0] == 0xbf && message.len() >= 3 {
        let _ = tx.send(Reply::CompactControl { control: message[1], value: message[2] });
        return;
    }
    if message[0] == 0xf0 {
        let _ = tx.send(Reply::Sysex(message.to_vec(), device.to_string()));
        return;
    }
    let _ = tx.send(Reply::Other(message.to_vec()));
}

/// Keeps the EventListener type in the public API of the sidecar build too.
pub fn _unused_guard(_: Arc<Mutex<()>>) {}

//! v4 migration — bring a user's setup over from the Electron app.
//!
//! The Electron build keeps its profile in `%APPDATA%\rebelldeck-configurator`
//! (`~/.config/rebelldeck-configurator` on Linux, `~/Library/Application Support/…`
//! on macOS): plain JSON files for the mapping, transport and zoom, and the deck
//! configuration itself in the Chromium localStorage LevelDB under
//! `Local Storage/leveldb`. This module reads all of it — read-only, never writes
//! into the Electron profile — and hands it to the shell so the renderer can seed
//! its own localStorage.
//!
//! The localStorage reader parses Chromium's LevelDB write-ahead log directly
//! (32 KiB blocks, CRC + length + type headers, reassembled WriteBatch records,
//! varint-tagged puts); the value of a localStorage key is one format byte
//! (0 = UTF-16LE, 1 = Latin-1) followed by the string. If the value only survives
//! in a compacted .ldb table (Snappy blocks) a raw JSON scan is the last resort.

use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

const CONFIG_KEY: &[u8] = b"rebelldeck.config";

pub fn electron_profile_dir() -> Option<PathBuf> {
    let base = if cfg!(windows) {
        std::env::var("APPDATA").ok().map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var("HOME").ok().map(|h| PathBuf::from(h).join("Library/Application Support"))
    } else {
        std::env::var("XDG_CONFIG_HOME")
            .ok()
            .map(PathBuf::from)
            .or_else(|| std::env::var("HOME").ok().map(|h| PathBuf::from(h).join(".config")))
    }?;
    Some(base.join("rebelldeck-configurator"))
}

fn varint(bytes: &[u8], i: &mut usize) -> Option<u64> {
    let mut result: u64 = 0;
    let mut shift: u32 = 0;
    loop {
        let byte = *bytes.get(*i)?;
        *i += 1;
        result |= ((byte & 0x7f) as u64) << shift;
        if byte & 0x80 == 0 {
            return Some(result);
        }
        shift += 7;
        if shift > 63 {
            return None;
        }
    }
}

/// Reassemble the logical records (WriteBatches) out of a LevelDB .log file.
fn log_records(data: &[u8]) -> Vec<Vec<u8>> {
    const BLOCK: usize = 32768;
    let mut out: Vec<Vec<u8>> = Vec::new();
    let mut pending: Vec<u8> = Vec::new();
    let mut pos = 0usize;
    while pos < data.len() {
        let block_end = (((pos / BLOCK) + 1) * BLOCK).min(data.len());
        if pos + 7 > block_end {
            pos = block_end;
            continue;
        }
        let length = u16::from_le_bytes([data[pos + 4], data[pos + 5]]) as usize;
        let kind = data[pos + 6];
        pos += 7;
        if kind == 0 && length == 0 {
            pos = block_end;
            continue;
        }
        if pos + length > data.len() {
            break;
        }
        let chunk = &data[pos..pos + length];
        pos += length;
        match kind {
            1 => {
                pending.clear();
                out.push(chunk.to_vec());
            }
            2 => {
                pending = chunk.to_vec();
            }
            3 => pending.extend_from_slice(chunk),
            4 => {
                pending.extend_from_slice(chunk);
                out.push(std::mem::take(&mut pending));
            }
            _ => {}
        }
    }
    out
}

/// Put records of one WriteBatch: (key, value).
fn batch_puts(record: &[u8]) -> Vec<(Vec<u8>, Vec<u8>)> {
    let mut puts = Vec::new();
    if record.len() < 12 {
        return puts;
    }
    let count = u32::from_le_bytes([record[8], record[9], record[10], record[11]]);
    let mut i = 12usize;
    let mut seen = 0u32;
    while i < record.len() && seen < count {
        let tag = record[i];
        i += 1;
        let Some(klen) = varint(record, &mut i) else { break };
        let klen = klen as usize;
        if i + klen > record.len() {
            break;
        }
        let key = record[i..i + klen].to_vec();
        i += klen;
        if tag == 1 {
            let Some(vlen) = varint(record, &mut i) else { break };
            let vlen = vlen as usize;
            if i + vlen > record.len() {
                break;
            }
            puts.push((key, record[i..i + vlen].to_vec()));
            i += vlen;
        }
        seen += 1;
    }
    puts
}

fn decode_localstorage_value(val: &[u8]) -> Option<String> {
    let (&enc, body) = val.split_first()?;
    if enc == 0 {
        if body.len() % 2 != 0 {
            return None;
        }
        let units: Vec<u16> = body.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        String::from_utf16(&units).ok()
    } else {
        Some(body.iter().map(|&b| b as char).collect())
    }
}

fn parse_config(text: &str) -> Option<Value> {
    let parsed: Value = serde_json::from_str(text).ok()?;
    if parsed.is_object() && (parsed.get("metadata").is_some() || parsed.get("master").is_some() || parsed.get("architecture").is_some()) {
        Some(parsed)
    } else {
        None
    }
}

fn config_from_logs(ledger: &Path) -> Option<String> {
    let mut logs: Vec<PathBuf> = fs::read_dir(ledger)
        .ok()?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("log"))
        .collect();
    logs.sort();
    let mut latest: Option<String> = None;
    for path in logs {
        let Ok(data) = fs::read(&path) else { continue };
        for record in log_records(&data) {
            for (key, value) in batch_puts(&record) {
                if !key.ends_with(CONFIG_KEY) {
                    continue;
                }
                let Some(text) = decode_localstorage_value(&value) else { continue };
                if parse_config(&text).is_some() {
                    latest = Some(text);
                }
            }
        }
    }
    latest
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// End index (exclusive) of the JSON object starting at `start`, honouring strings.
fn brace_end(data: &[u8], start: usize) -> Option<usize> {
    let mut depth = 0i32;
    let mut in_string = false;
    let mut escaped = false;
    for (offset, &byte) in data[start..].iter().enumerate() {
        if in_string {
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                in_string = false;
            }
            continue;
        }
        match byte {
            b'"' => in_string = true,
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(start + offset + 1);
                }
            }
            _ => {}
        }
    }
    None
}

/// Last resort when the value only survives in compacted tables: look for the JSON
/// object itself (uncompressed blocks only — Snappy blocks are skipped naturally
/// because they do not parse).
fn config_from_tables(ledger: &Path) -> Option<String> {
    let mut tables: Vec<PathBuf> = fs::read_dir(ledger)
        .ok()?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("ldb"))
        .collect();
    tables.sort();
    let mut latest: Option<String> = None;
    for path in tables {
        let Ok(data) = fs::read(&path) else { continue };
        for needle in [&b"{\"metadata\""[..], &b"{\"architecture\""[..]] {
            let mut cursor = 0usize;
            while let Some(found) = find_subslice(&data[cursor..], needle) {
                let start = cursor + found;
                if let Some(end) = brace_end(&data, start) {
                    if let Ok(text) = std::str::from_utf8(&data[start..end]) {
                        if parse_config(text).is_some() {
                            latest = Some(text.to_string());
                        }
                    }
                }
                cursor = start + 1;
            }
        }
    }
    latest
}

pub fn config_from_profile(dir: &Path) -> Option<String> {
    let ledger = dir.join("Local Storage").join("leveldb");
    config_from_logs(&ledger).or_else(|| config_from_tables(&ledger))
}

pub struct ElectronSetup {
    pub dir: PathBuf,
    pub config_text: Option<String>,
    pub config_value: Option<Value>,
}

impl ElectronSetup {
    pub fn config_name(&self) -> Option<String> {
        self.config_value.as_ref()?.get("metadata")?.get("name")?.as_str().map(String::from)
    }
    pub fn architecture(&self) -> Option<String> {
        self.config_value.as_ref()?.get("architecture")?.as_str().map(String::from)
    }
    pub fn obs_bindings(&self) -> usize {
        self.config_value
            .as_ref()
            .and_then(|c| c.get("obs"))
            .and_then(|o| o.get("bindings"))
            .and_then(|b| b.as_array())
            .map(|a| a.len())
            .unwrap_or(0)
    }
}

/// Everything the Electron profile holds, read-only.
pub fn read_electron_setup(dir: &Path) -> ElectronSetup {
    let config_text = config_from_profile(dir);
    let config_value = config_text.as_deref().and_then(parse_config);
    ElectronSetup { dir: dir.to_path_buf(), config_text, config_value }
}

pub fn read_json_file(path: &Path) -> Option<Value> {
    fs::read_to_string(path).ok().and_then(|text| serde_json::from_str(&text).ok())
}

pub fn summary(setup: &ElectronSetup) -> Value {
    let settings = read_json_file(&setup.dir.join("app-settings.json"));
    let ui = read_json_file(&setup.dir.join("ui-settings.json"));
    let mapping = read_json_file(&setup.dir.join("obs-mapping.json"));
    json!({
        "electronProfile": setup.dir.to_string_lossy(),
        "hasConfig": setup.config_text.is_some(),
        "configBytes": setup.config_text.as_ref().map(|t| t.len()).unwrap_or(0),
        "configName": setup.config_name(),
        "architecture": setup.architecture(),
        "obsBindings": setup.obs_bindings(),
        "mappingBindings": mapping.and_then(|m| m.get("bindings").and_then(|b| b.as_array()).map(|a| a.len())).unwrap_or(0),
        "transport": settings.as_ref().and_then(|s| s.get("transport").and_then(|t| t.as_str())),
        "remembered": settings.as_ref().and_then(|s| s.get("remembered").and_then(|r| r.as_bool())),
        "zoomPercent": ui.as_ref().and_then(|u| u.get("zoomPercent").and_then(|z| z.as_u64())),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put_varint(out: &mut Vec<u8>, mut value: usize) {
        loop {
            let mut byte = (value & 0x7f) as u8;
            value >>= 7;
            if value != 0 {
                byte |= 0x80;
            }
            out.push(byte);
            if value == 0 {
                break;
            }
        }
    }

    fn batch(puts: &[(&[u8], &[u8])]) -> Vec<u8> {
        let mut record = vec![0u8; 8];
        record.extend_from_slice(&(puts.len() as u32).to_le_bytes());
        for (key, value) in puts {
            record.push(1);
            put_varint(&mut record, key.len());
            record.extend_from_slice(key);
            put_varint(&mut record, value.len());
            record.extend_from_slice(value);
        }
        record
    }

    fn log_frame(record: &[u8]) -> Vec<u8> {
        let mut out = vec![0u8; 4]; // crc (ignored)
        out.extend_from_slice(&(record.len() as u16).to_le_bytes());
        out.push(1); // FULL
        out.extend_from_slice(record);
        out
    }

    #[test]
    fn reads_the_config_from_a_leveldb_log_including_utf16_values() {
        let dir = std::env::temp_dir().join(format!("rd-migration-test-{}", std::process::id()));
        let ledger = dir.join("Local Storage").join("leveldb");
        fs::create_dir_all(&ledger).unwrap();
        let config = r#"{"metadata":{"name":"TestDeck"},"architecture":"dual_pico","master":{},"slave":{}}"#;

        // older log: latin-1 value
        let mut data = log_frame(&batch(&[(b"_file://\x00\x01rebelldeck.theme", b"\x01dark")]));
        let mut latin = vec![1u8];
        latin.extend_from_slice(config.as_bytes());
        data.extend(log_frame(&batch(&[(b"_file://\x00\x01rebelldeck.config", &latin)])));
        fs::write(ledger.join("000001.log"), &data).unwrap();

        // newer log: UTF-16LE value with a different origin
        let newer = r#"{"metadata":{"name":"Newer"},"architecture":"dual_pico","master":{},"slave":{}}"#;
        let mut wide = vec![0u8];
        for unit in newer.encode_utf16() {
            wide.extend_from_slice(&unit.to_le_bytes());
        }
        let data2 = log_frame(&batch(&[(b"_http://localhost:5173\x00\x01rebelldeck.config", &wide)]));
        fs::write(ledger.join("000002.log"), &data2).unwrap();

        let text = config_from_profile(&dir).expect("a config must be found");
        assert!(text.contains("Newer"), "utf-16 value decoded from the log: {text}");
        let parsed = parse_config(&text).unwrap();
        assert_eq!(parsed["metadata"]["name"], "Newer");

        // a later write that is not a valid config must not hide the good one
        let bad = log_frame(&batch(&[(b"_file://\x00\x01rebelldeck.config", b"\x01not json")]));
        fs::write(ledger.join("000003.log"), &bad).unwrap();
        let text = config_from_profile(&dir).expect("config survives a later bad write");
        assert!(text.contains("Newer"), "the last VALID config wins: {text}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn broken_records_and_foreign_keys_are_ignored() {
        let dir = std::env::temp_dir().join(format!("rd-migration-test-bad-{}", std::process::id()));
        let ledger = dir.join("Local Storage").join("leveldb");
        fs::create_dir_all(&ledger).unwrap();
        fs::write(ledger.join("000003.log"), b"garbage that is not a leveldb log").unwrap();
        assert!(config_from_profile(&dir).is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}

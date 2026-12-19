// The deck's identity handshake — a straight port of
// configurator/src/renderer/src/lib/device-report.ts, pinned by the same vectors.
// The bytes are defined in firmware/include/rebeldeck_identity.h.

use serde::Serialize;

pub const IDENTITY_REQUEST: [u8; 6] = [0xf0, 0x7d, 0x52, 0x44, 0x01, 0xf7];

const MANUFACTURER: u8 = 0x7d;
const VENDOR: [u8; 2] = [0x52, 0x44]; // "RD"
const REPLY_COMMAND: u8 = 0x02;
const PAYLOAD_LENGTH: usize = 14;

pub const COMPACT_BYTES: usize = 10;
pub const COMPACT_CC_START: u8 = 0x3f;
pub const COMPACT_CC_NIBBLE: u8 = 0x40;

/// Feature names in the order of the flag bits, low byte first.
pub const FEATURE_BITS: [&str; 9] = [
    "boot animation",
    "display menu",
    "EEPROM persistence",
    "encoder navigation",
    "idle screensaver",
    "LED feedback",
    "MIDI input",
    "MIDI output",
    "OBS integration",
];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceReport {
    pub firmware: String,
    pub contract: u8,
    pub revision: u32,
    pub revision_hex: String,
    pub features: Vec<String>,
    pub missing: Vec<String>,
}

/// Parse a reply, with or without the F0/F7 framing. Returns None for anything else.
pub fn parse_identity_reply(data: &[u8]) -> Option<DeviceReport> {
    if data.len() < PAYLOAD_LENGTH {
        return None;
    }
    // Find the header rather than assuming an offset: different hosts keep or drop
    // the framing.
    let mut start = None;
    if data.len() >= 4 {
        for index in 0..=data.len() - 4 {
            if data[index] == MANUFACTURER && data[index + 1] == VENDOR[0] && data[index + 2] == VENDOR[1] {
                start = Some(index);
                break;
            }
        }
    }
    let start = start?;
    if start + PAYLOAD_LENGTH > data.len() {
        return None;
    }
    let payload = &data[start..start + PAYLOAD_LENGTH];
    if payload[3] != REPLY_COMMAND {
        return None;
    }
    let contract = payload[7];
    let revision = u32::from_le_bytes([payload[8], payload[9], payload[10], payload[11]]);
    let flags = u16::from_le_bytes([payload[12], payload[13]]);
    let mut features = Vec::new();
    let mut missing = Vec::new();
    for (bit, name) in FEATURE_BITS.iter().enumerate() {
        if flags & (1 << bit) != 0 {
            features.push((*name).to_string());
        } else {
            missing.push((*name).to_string());
        }
    }
    Some(DeviceReport {
        firmware: format!("{}.{}.{}", payload[4], payload[5], payload[6]),
        contract,
        revision,
        revision_hex: format!("0x{:08X}", revision),
        features,
        missing,
    })
}

/// The same report as ten bytes, for decks whose SysEx arrives mangled: two nibbles
/// per byte over CC 0x40 after a CC 0x3f start, on channel 16 (status 0xbf).
pub fn parse_compact_report(bytes: &[u8]) -> Option<DeviceReport> {
    if bytes.len() < COMPACT_BYTES {
        return None;
    }
    let [major, minor, patch, contract, r0, r1, r2, r3, lo, hi] = bytes[..COMPACT_BYTES].try_into().ok()?;
    let framed = [
        MANUFACTURER, VENDOR[0], VENDOR[1], REPLY_COMMAND, major, minor, patch, contract, r0, r1, r2, r3, lo, hi,
    ];
    parse_identity_reply(&framed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply_bytes(framed: bool, revision: u32, flags: u16) -> Vec<u8> {
        let mut p = vec![MANUFACTURER, VENDOR[0], VENDOR[1], REPLY_COMMAND, 2, 0, 0, 1];
        p.extend_from_slice(&revision.to_le_bytes());
        p.extend_from_slice(&flags.to_le_bytes());
        if framed {
            let mut out = vec![0xf0];
            out.extend_from_slice(&p);
            out.push(0xf7);
            out
        } else {
            p
        }
    }

    #[test]
    fn request_bytes_are_pinned() {
        assert_eq!(IDENTITY_REQUEST, [0xf0, 0x7d, 0x52, 0x44, 0x01, 0xf7]);
    }

    #[test]
    fn full_reply_parses_framed_or_bare() {
        for framed in [false, true] {
            let report = parse_identity_reply(&reply_bytes(framed, 0x294f7ca9, 0x01ff)).expect("reply must parse");
            assert_eq!(report.firmware, "2.0.0");
            assert_eq!(report.contract, 1);
            assert_eq!(report.revision, 0x294f7ca9);
            assert_eq!(report.revision_hex, "0x294F7CA9");
            assert_eq!(report.features, FEATURE_BITS.iter().map(|s| s.to_string()).collect::<Vec<_>>());
            assert!(report.missing.is_empty());
        }
    }

    #[test]
    fn a_missing_flag_moves_to_missing() {
        let without_output = parse_identity_reply(&reply_bytes(false, 0x294f7ca9, 0x01ff & !(1 << 7))).unwrap();
        assert_eq!(without_output.missing, vec!["MIDI output".to_string()]);
        assert_eq!(without_output.features.len(), 8);
        let bare = parse_identity_reply(&reply_bytes(false, 0x294f7ca9, 0)).unwrap();
        assert_eq!(bare.missing.len(), FEATURE_BITS.len());
    }

    #[test]
    fn anything_else_is_refused() {
        assert_eq!(parse_identity_reply(&[]), None);
        assert_eq!(parse_identity_reply(&[0xf0, 0x7d, 0x52, 0x44, 0xf7]), None);
        let mut wrong_command = reply_bytes(false, 1, 0x01ff);
        wrong_command[3] = 0x01;
        assert_eq!(parse_identity_reply(&wrong_command), None);
        let mut wrong_vendor = reply_bytes(false, 1, 0x01ff);
        wrong_vendor[1] = 0x00;
        assert_eq!(parse_identity_reply(&wrong_vendor), None);
    }

    #[test]
    fn zero_revision_formats_as_eight_digits() {
        let zero = parse_identity_reply(&reply_bytes(false, 0, 0)).unwrap();
        assert_eq!(zero.revision_hex, "0x00000000");
    }

    #[test]
    fn compact_report_parses() {
        let compact = parse_compact_report(&[2, 0, 0, 1, 0xa9, 0x7c, 0x4f, 0x29, 0xff, 0x01]).expect("compact report must parse");
        assert_eq!(compact.firmware, "2.0.0");
        assert_eq!(compact.contract, 1);
        assert_eq!(compact.revision, 0x294f7ca9);
        assert_eq!(compact.features.len(), FEATURE_BITS.len());
        assert_eq!(parse_compact_report(&[2, 0, 0]), None);
    }
}

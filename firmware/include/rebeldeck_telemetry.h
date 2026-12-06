#pragma once

// Live telemetry: what the deck sees, 10 Hz, on demand.
//
// The identity report answers "which firmware is this?". It cannot answer the
// question that follows the moment a button misbehaves: did the deck see the
// press? A key that lights an LED on the board but never sends its note is a
// different fault from a key that was never read, and nothing observable from the
// host can tell them apart. So the deck publishes its own input state.
//
// Both directions ride the channel-message transport, on channel 16, because that
// is the one Windows demonstrably delivers on this hardware (the SysEx reply
// arrives mangled). The control numbers are deliberately different from the
// identity report's 0x3F/0x40, so the two can be decoded independently even when
// they interleave.
//
//   host -> deck : BF 3C 7F   start, and refresh the lease;  BF 3C 00  stop
//   host -> deck : BF 3E <m>  lamp test: bits 0..5 drive the six white LEDs
//   deck -> host : BF 3D 7F   a snapshot starts here
//                  BF 41 <v>  one 7-bit value, fifteen of them, in this order:
//
//     0  sequence        0..127, wraps; a gap means a snapshot was lost
//     1  flags           see kFlag* below
//     2  buttons        bits 0..5, the six strip buttons
//     3  keypad 0..6
//     4  keypad 7..13
//     5  keypad 14..15   (low two bits)
//     6  fader 0
//     7  fader 1
//     8  fader 2
//     9  fader 3
//    10  fader 4
//    11  fader 5
//    12  encoder        detents since the previous snapshot, -63..63 biased by 64
//    13  white LEDs     bits 0..5, as driven
//    14  faders valid   bits 0..5; a fader the deck is not reading reports 0
//
// The lease is the whole safety story: the app refreshes it while its panel is
// open, and a deck whose host stopped asking goes quiet 1.5 s later. A crashed
// app cannot leave the board flooding the endpoint, which is the failure that
// truncated the identity reply in 1.9.x.

#include <cstddef>
#include <cstdint>

namespace RebelDeckTelemetry {

inline constexpr uint8_t kChannel = 16; // status byte 0xBF

inline constexpr uint8_t kStartCc = 0x3C;
inline constexpr uint8_t kStartValue = 0x7F;
inline constexpr uint8_t kStopValue = 0x00;

// Long enough that one dropped message does not end the stream, short enough that
// a host crash stops it before the user notices the board is still talking.
inline constexpr uint32_t kLeaseMs = 1500;

// 10 Hz. Deliberately one fixed rate: a "faster" mode used to be tempting and
// would only reintroduce the endpoint pressure that broke the SysEx reply.
inline constexpr uint32_t kIntervalMs = 100;

inline constexpr uint8_t kMarkerCc = 0x3D;
inline constexpr uint8_t kMarkerValue = 0x7F;
inline constexpr uint8_t kDataCc = 0x41;

// Lamp test. The six white LEDs normally mirror fader-mute state, so a carrier
// with no faders can never demonstrate them; this drives the outputs directly.
// It is leased like the stream: re-send within kLeaseMs or the normal mapping
// resumes, so a host that dies mid-test cannot leave the lights on.
inline constexpr uint8_t kLampTestCc = 0x3E;
inline constexpr uint8_t kLampTestMask = 0x3F;

inline constexpr size_t kSnapshotBytes = 15;

// Snapshot index of each field, so neither side hard-codes numbers twice.
inline constexpr size_t kSeq = 0;
inline constexpr size_t kFlags = 1;
inline constexpr size_t kButtons = 2;
inline constexpr size_t kKeypad0 = 3;
inline constexpr size_t kKeypad1 = 4;
inline constexpr size_t kKeypad2 = 5;
inline constexpr size_t kFader0 = 6;
inline constexpr size_t kEncoder = 12;
inline constexpr size_t kWhiteLeds = 13;
inline constexpr size_t kFadersValid = 14;

// Byte 1 flags.
inline constexpr uint8_t kFlagSlaveOnline = uint8_t(1u) << 0;
inline constexpr uint8_t kFlagSelfTest = uint8_t(1u) << 1;
inline constexpr uint8_t kFlagMenuOpen = uint8_t(1u) << 2;
inline constexpr uint8_t kFlagObsLink = uint8_t(1u) << 3;
inline constexpr uint8_t kFlagEncoder = uint8_t(1u) << 4;
inline constexpr uint8_t kFlagScreenBlanked = uint8_t(1u) << 5;
// This build understands the lamp test. The host can only light the LEDs on a
// deck that says so, instead of offering a button that silently does nothing on
// a firmware that predates the command.
inline constexpr uint8_t kFlagLampTest = uint8_t(1u) << 6;

/** True when `channel` (1-based, as the MIDI library reports it) is ours. */
inline bool isTelemetryChannel(uint8_t channel) { return channel == kChannel; }

/** The encoder field for a signed detent count, clamped to what 7 bits can carry. */
inline uint8_t encodeEncoderDelta(int value)
{
	if (value > 63) value = 63;
	if (value < -63) value = -63;
	return uint8_t(value + 64);
}

} // namespace RebelDeckTelemetry

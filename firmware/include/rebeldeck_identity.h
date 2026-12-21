#pragma once

// Device identity over USB MIDI SysEx.
//
// The configurator can only guess what a connected deck is running: it knows the
// config on screen, not the firmware on the board. This handshake answers that in
// one round trip — firmware version, contract version, the config revision the
// board booted with, and which behavioural features this build actually compiled
// in.
//
// Manufacturer 0x7D is the non-commercial / educational id, so no allocation is
// needed; the two vendor bytes keep the messages distinguishable from any other
// device that also uses 0x7D.
//
//   request : F0 7D 52 44 01 F7
//   reply   : F0 7D 52 44 02 maj min pat contract rev0 rev1 rev2 rev3 lo hi F7
//
// The payload below excludes the F0/F7 that the MIDI library adds and strips.

#include <cstddef>
#include <cstdint>

namespace RebelDeckIdentity {

inline constexpr uint8_t kManufacturer = 0x7D;
inline constexpr uint8_t kVendorA = 'R';
inline constexpr uint8_t kVendorB = 'D';
inline constexpr uint8_t kCommandRequest = 0x01;
inline constexpr uint8_t kCommandReply = 0x02;

// Kept here rather than in a generated header: this is the firmware's own version,
// not the configuration's.
//
// The patch is the beta number, because a missing number is not a version. Every beta
// reports "2.0.0" otherwise, so neither the app nor the person holding the deck can tell
// beta 26 from beta 33 - and "is the version correct?" becomes a guess. A test compares
// this against the Tauri app's version in v4/src-tauri/tauri.conf.json (the version that
// is shipped; configurator/package.json is the frozen Electron beta.12 line), so the two
// cannot drift: bump this byte with the app version on every release. A beta reports its beta
// number (3.0.29 for v3.0.0-beta.29); the 3.0.0 release reports 3.0.0 (patch 0).
inline constexpr uint8_t kFirmwareMajor = 3;
inline constexpr uint8_t kFirmwareMinor = 1;
inline constexpr uint8_t kFirmwarePatch = 1;

// Manufacturer, vendor, command, version (3), contract, revision (4), flags (2).
inline constexpr size_t kReplyPayload = 14;

// The deck also announces itself unprompted: a host that cannot write to the
// device — one direction wired, a permission never granted, a driver that drops
// SysEx — still hears the deck, because this is the direction that works.
inline constexpr uint32_t kAnnounceIntervalMs = 2000;

// Flag bits, in the order the configurator lists them.
inline constexpr uint8_t kFlagBootAnim = 1u << 0;
inline constexpr uint8_t kFlagDisplayMenu = 1u << 1;
inline constexpr uint8_t kFlagEepromPersist = 1u << 2;
inline constexpr uint8_t kFlagEncoderNav = 1u << 3;
inline constexpr uint8_t kFlagIdleScreensaver = 1u << 4;
inline constexpr uint8_t kFlagLedFeedback = 1u << 5;
inline constexpr uint8_t kFlagMidiInput = 1u << 6;
inline constexpr uint8_t kFlagMidiOutput = 1u << 7;

// Second byte: OBS integration is the only flag left over.
// The ninth flag lives in the second byte, so it is bit 8 of the 16-bit word.
inline constexpr uint16_t kFlagObsIntegration = uint16_t(1u) << 8;

/**
 * True when `data` is the identity request, with or without the F0/F7 the library
 * may or may not include. Nothing else is accepted, so a stray SysEx from another
 * device is ignored rather than answered.
 */
inline bool isIdentityRequest(const uint8_t *data, size_t size)
{
	if (data == nullptr) return false;
	for (size_t offset = 0; offset + 4 <= size && offset < 2; ++offset) {
		if (data[offset] == kManufacturer && data[offset + 1] == kVendorA &&
		    data[offset + 2] == kVendorB && data[offset + 3] == kCommandRequest) {
			return true;
		}
	}
	return false;
}

/** Build the reply payload (no F0/F7). `flags` is little-endian. */
inline void buildIdentityReply(uint8_t *out, uint32_t revision, uint16_t flags, uint8_t contract)
{
	out[0] = kManufacturer;
	out[1] = kVendorA;
	out[2] = kVendorB;
	out[3] = kCommandReply;
	out[4] = kFirmwareMajor;
	out[5] = kFirmwareMinor;
	out[6] = kFirmwarePatch;
	out[7] = contract;
	out[8] = uint8_t(revision & 0xFF);
	out[9] = uint8_t((revision >> 8) & 0xFF);
	out[10] = uint8_t((revision >> 16) & 0xFF);
	out[11] = uint8_t((revision >> 24) & 0xFF);
	out[12] = uint8_t(flags & 0xFF);
	out[13] = uint8_t((flags >> 8) & 0xFF);
}

} // namespace RebelDeckIdentity

#pragma once

/**
 * The settings that live in the preset image, and the way the host changes them.
 *
 * These are the values the on-device menu edits — MIDI channel, startup view, display
 * and RGB brightness, the RGB power ceiling, the effect and its speed. They belong to
 * the deck, not to the build, which is why they are stored per preset instead of being
 * baked into the generated headers: a reflash must not silently undo what the user
 * tuned on the box.
 *
 * The host needs to set them anyway, and asking a person to walk an eight-row menu with
 * a knob to change one number is not a feature. So they travel as channel messages, the
 * same transport the pin table uses, for the same reason: a host-to-device SysEx is not
 * reliably delivered on this platform.
 *
 *   host -> deck   BF 60 7F            start
 *                  BF 61 <byte>        one CC per payload byte
 *                  BF 60 00            end: nothing is applied until this arrives
 *   deck -> host   BF 64 <status>      acknowledgement, repeated three times
 *   host -> deck   BF 62 7F            ask for the current values
 *   deck -> host   BF 62 7F            marker
 *                  BF 63 <byte>        one CC per payload byte, checksum last
 *
 * Every byte is seven-bit. Brightness is carried as a percentage because the stored
 * value is 0-255 and a data byte cannot hold it; the deck converts. The checksum is the
 * XOR of the payload, so a dropped CC is refused rather than half-applied.
 */

#include <stdint.h>

#include "rebeldeck_types.h"

namespace RebelDeckSettings {

// Kept clear of the shipped mapping: the status feedback owns 70-72 and the scene
// select 55, so an acknowledgement must not land on one of them.
inline constexpr uint8_t kStartControl = 0x60;
inline constexpr uint8_t kDataControl = 0x61;
inline constexpr uint8_t kReadControl = 0x62;
inline constexpr uint8_t kByteControl = 0x63;
inline constexpr uint8_t kAckControl = 0x64;

inline constexpr size_t kPayloadBytes = 14; // 13 values + checksum

enum class Field : uint8_t {
	MidiChannel = 0,
	StartupView = 1,
	DisplayBrightnessPercent = 2,
	RgbBrightnessPercent = 3,
	RgbPowerLimitPercent = 4,
	RgbMode = 5,
	EffectSpeed = 6,
	// The static colour, as its three channels: what the strip shows for Static, Chase,
	// Sparkle and Breath, and the base every effect is scaled from.
	ColorR = 7,
	ColorG = 8,
	ColorB = 9,
	// Minutes of stillness before the panel blanks; zero means never. Deck-wide, not
	// per-preset: a screen that sleeps is a property of the box.
	ScreenSleepMinutes = 10,
	// Which of the four presets is in use, one to four.
	PresetSlot = 11,
	// What to do with the slot once the values are applied: nothing, save the values into
	// it, or load it. The deck's own menu has Save Preset and Load Preset; the app needs
	// the same two verbs.
	Command = 12,
};

enum class SettingsCommand : uint8_t {
	None = 0,
	SaveSlot = 1,
	LoadSlot = 2,
};

enum class Result : uint8_t {
	Ok = 0,
	BadLength = 1,
	BadChecksum = 2,
	OutOfRange = 3,
	SaveFailed = 5,
};

/** 0-255 stored, 0-100 on the wire. */
inline uint8_t percentToLevel(uint8_t percent)
{
	const uint16_t scaled = uint16_t(percent) * 255U / 100U;
	return uint8_t(scaled > 255U ? 255U : scaled);
}

inline uint8_t levelToPercent(uint8_t level)
{
	return uint8_t(uint16_t(level) * 100U / 255U);
}

/** True when a payload describes settings this firmware can hold. */
inline bool valid(const uint8_t *payload)
{
	const uint8_t channel = payload[uint8_t(Field::MidiChannel)];
	const uint8_t view = payload[uint8_t(Field::StartupView)];
	const uint8_t display = payload[uint8_t(Field::DisplayBrightnessPercent)];
	const uint8_t rgb = payload[uint8_t(Field::RgbBrightnessPercent)];
	const uint8_t power = payload[uint8_t(Field::RgbPowerLimitPercent)];
	const uint8_t mode = payload[uint8_t(Field::RgbMode)];
	const uint8_t speed = payload[uint8_t(Field::EffectSpeed)];
	if (channel < 1 || channel > 16) return false;
	if (view > 3) return false;
	if (display > 100 || rgb > 100) return false;
	// The ceiling exists to keep a 17-pixel strip inside the USB budget; below ten
	// percent the deck would look broken rather than dim.
	if (power < 10 || power > 100) return false;
	// 8 is the last effect (kRgbModeMax in rebeldeck_types.h): Off, Static, Effects,
	// Ripple, OBS, Wipe, Chase, Sparkle, Breath.
	if (mode > 8) return false;
	// The slave clamps its own copy, but the app should not offer a speed the effect code
	// treats as out of range: 0 is the slowest effect, kEffectSpeedMax the fastest.
	if (speed > RebelDeck::kEffectSpeedMax) return false;
	const uint8_t sleep = payload[uint8_t(Field::ScreenSleepMinutes)];
	const uint8_t slot = payload[uint8_t(Field::PresetSlot)];
	if (sleep > 60) return false;
	if (slot < 1 || slot > 4) return false;
	const uint8_t command = payload[uint8_t(Field::Command)];
	if (command > uint8_t(SettingsCommand::LoadSlot)) return false;
	return true;
}

/** True for any control number this protocol owns, so the mapping lookup can skip it. */
inline bool isSettingsControl(uint8_t control)
{
	return control == kStartControl || control == kDataControl || control == kReadControl ||
	       control == kByteControl || control == kAckControl;
}

inline uint8_t checksum(const uint8_t *payload)
{
	uint8_t value = 0;
	for (size_t i = 0; i < kPayloadBytes - 1; ++i) value ^= payload[i] & 0x7F;
	return value & 0x7F;
}

} // namespace RebelDeckSettings

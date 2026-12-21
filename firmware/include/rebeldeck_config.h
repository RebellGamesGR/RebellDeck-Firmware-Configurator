#pragma once

#include <Arduino.h>
#include <stdint.h>

// Include generated configuration headers
#include "rebeldeck_common_config.h"
#include "rebeldeck_board0_config.h"
#include "rebeldeck_board1_config.h"
#include "rebeldeck_controls_config.h"
#include "rebeldeck_obs_config.h"

namespace RebelDeck::Config {

// ===== USB / MIDI =====
inline constexpr char kUsbManufacturer[] = "RebellDeck";
inline constexpr char kUsbProduct[] = "RebellDeck v2";
inline constexpr char kUsbSerial[] = "RDB2-0001";
// The splash draws its own wordmark now; this stays for the boot-length comment below.
inline constexpr char kPcbRevision[] = "PCB Rev A";

inline constexpr uint8_t kDefaultMidiChannel = kMidiChannelBase + 1;  // 1-based for user
inline constexpr uint8_t kPresetCount = 4;
inline constexpr uint32_t kPresetMagic = 0x52444232UL;
inline constexpr uint16_t kLegacyPresetVersion = 1;
inline constexpr uint16_t kPresetVersion = 2;

// ===== Display (Board 0) =====
// Map board0 display pins to legacy names
inline constexpr uint16_t kTftWidth = kBoard0DisplayWidth;
inline constexpr uint16_t kTftHeight = kBoard0DisplayHeight;
inline constexpr uint16_t kDisplayWidth = kBoard0DisplayHeight;  // rotated
inline constexpr uint16_t kDisplayHeight = kBoard0DisplayWidth;
inline constexpr uint8_t kTftRotation = kBoard0DisplayRotation;
inline constexpr uint32_t kTftBacklightPwmHz = 20000;
inline constexpr uint16_t kSplashDurationMs = 2200;
inline constexpr uint16_t kUiRefreshMs = 33;

inline constexpr int8_t kTftCsPin = kBoard0DisplayCs;
inline constexpr uint8_t kTftDcPin = kBoard0DisplayDc;
inline constexpr uint8_t kTftRstPin = kBoard0DisplayRst;
inline constexpr uint8_t kTftBacklightPin = kBoard0DisplayBlPin;

// ===== I2C =====
inline constexpr uint8_t kI2cAddress = 0x24;  // kI2cAddress from common
inline constexpr uint32_t kI2cClock = kI2cFrequency;
inline constexpr uint16_t kSlavePollMs = 8;
inline constexpr uint16_t kSlaveTimeoutMs = 250;
inline constexpr uint16_t kObsIdleTimeoutMs = 5000;
// Idle time before kFeatureIdleScreensaver blanks the panel; any encoder step,
// button press, slave packet or incoming MIDI counts as activity.
inline constexpr uint32_t kScreensaverIdleMs = 60000;
inline constexpr uint16_t kMidiReadMs = 2;
// Outgoing fader updates are capped: a floating ADC pin produces a change on every
// loop, and a saturated USB endpoint is how a SysEx write is cut in half.
inline constexpr uint16_t kFaderSendIntervalMs = 10;

// ===== Encoder (Board 0) =====
// A component switched off in the configuration compiles to pin 255 and a count of
// zero. The firmware must not touch those pins: reading one returns low, and a deck
// that reads its (absent) encoder button low at boot starts in diagnostics, where it
// sends no MIDI at all.
inline constexpr bool kEncoderPresent = kBoard0EncoderPinBtn != 255;
inline constexpr uint8_t kMasterFaderCount = kBoard0FaderCount > 3 ? 3 : kBoard0FaderCount;
inline constexpr uint8_t kEncoderPinA = kBoard0EncoderPinA;
inline constexpr uint8_t kEncoderPinB = kBoard0EncoderPinB;
inline constexpr uint8_t kEncoderButtonPin = kBoard0EncoderPinBtn;
inline constexpr uint8_t kEncoderQuadrantsPerDetent = kBoard0EncoderQuadrantsPerDetent;

// ===== Faders =====
// Master faders (Board 0)
inline constexpr uint8_t kMasterFaderPins[3] = {kBoard0FaderPins[0], kBoard0FaderPins[1], kBoard0FaderPins[2]};
inline constexpr uint16_t kMasterFaderMin[3] = {kBoard0FaderCalMin, kBoard0FaderCalMin, kBoard0FaderCalMin};
inline constexpr uint16_t kMasterFaderMax[3] = {kBoard0FaderCalMax, kBoard0FaderCalMax, kBoard0FaderCalMax};

// Slave faders (Board 1)
inline constexpr uint8_t kSlaveFaderPins[3] = {kBoard1FaderPins[0], kBoard1FaderPins[1], kBoard1FaderPins[2]};
inline constexpr uint16_t kSlaveFaderMin[3] = {kBoard1FaderCalMin, kBoard1FaderCalMin, kBoard1FaderCalMin};
inline constexpr uint16_t kSlaveFaderMax[3] = {kBoard1FaderCalMax, kBoard1FaderCalMax, kBoard1FaderCalMax};

inline constexpr uint8_t kFaderThreshold = 1;
inline constexpr uint8_t kFaderFilterShift = 2;
inline constexpr uint8_t kFaderPickupThreshold = 2;

// ===== LEDs =====
// White LEDs (Board 0) - 6 LEDs for fader feedback
// Lamp i follows channel i. This used to repeat three channels over six lamps ({0,1,2,0,1,2}),
// which lit two lamps for one muted source and left the fourth channel with none of its own.
inline constexpr uint8_t kWhiteLedToFaderIndex[6] = {0, 1, 2, 3, 4, 5};
inline constexpr uint8_t kWhiteLedPins[6] = {kBoard0LedPins[0], kBoard0LedPins[1], kBoard0LedPins[2], kBoard0LedPins[3], kBoard0LedPins[4], kBoard0LedPins[5]};

// ===== Keypad (Board 1) =====
inline constexpr uint8_t kKeypadRowPins[4] = {kBoard1KeypadRowPins[0], kBoard1KeypadRowPins[1], kBoard1KeypadRowPins[2], kBoard1KeypadRowPins[3]};
inline constexpr uint8_t kKeypadColPins[4] = {kBoard1KeypadColPins[0], kBoard1KeypadColPins[1], kBoard1KeypadColPins[2], kBoard1KeypadColPins[3]};

// ===== Buttons (Board 1) =====
inline constexpr uint8_t kButtonPins[6] = {kBoard1ButtonPins[0], kBoard1ButtonPins[1], kBoard1ButtonPins[2], kBoard1ButtonPins[3], kBoard1ButtonPins[4], kBoard1ButtonPins[5]};
inline constexpr uint16_t kButtonDebounceMs = kBoard1ButtonDebounce;

// ===== WS2812 (Board 1) =====
inline constexpr uint8_t kWs2812Pin = kBoard1Ws2812Pin;
inline constexpr uint8_t kWs2812Count = kBoard1Ws2812PixelCount;
inline constexpr uint8_t kKeypadLedCount = kBoard1Ws2812Seg0Len;
inline constexpr uint8_t kSacrificialLedIndex = kBoard1Ws2812Sacrificial ? 0 : 255;

// Keypad LED mapping: key -> WS2812 pixel, generated from slave.keypad.led_map.
// Pixel 0 is the sacrificial booster and is never in this table.
inline constexpr uint8_t kKeyToLedIndex[16] = {
    kBoard1KeypadLedMap[0], kBoard1KeypadLedMap[1], kBoard1KeypadLedMap[2], kBoard1KeypadLedMap[3],
    kBoard1KeypadLedMap[4], kBoard1KeypadLedMap[5], kBoard1KeypadLedMap[6], kBoard1KeypadLedMap[7],
    kBoard1KeypadLedMap[8], kBoard1KeypadLedMap[9], kBoard1KeypadLedMap[10], kBoard1KeypadLedMap[11],
    kBoard1KeypadLedMap[12], kBoard1KeypadLedMap[13], kBoard1KeypadLedMap[14], kBoard1KeypadLedMap[15],
};

// ===== MIDI Mapping =====
// Master faders -> CC 21-26 (6 CCs for 3 faders, 2 per fader for pickup?)
inline constexpr uint8_t kFaderCc[6] = {
    kMidiMasterFadersBaseCc + 0, kMidiMasterFadersBaseCc + 1,
    kMidiMasterFadersBaseCc + 2, kMidiMasterFadersBaseCc + 3,
    kMidiMasterFadersBaseCc + 4, kMidiMasterFadersBaseCc + 5
};

// Slave faders -> CC 4-9
inline constexpr uint8_t kSlaveFaderCc[6] = {
    kMidiSlaveFadersBaseCc + 0, kMidiSlaveFadersBaseCc + 1,
    kMidiSlaveFadersBaseCc + 2, kMidiSlaveFadersBaseCc + 3,
    kMidiSlaveFadersBaseCc + 4, kMidiSlaveFadersBaseCc + 5
};

// Buttons -> Notes 60-65
inline constexpr uint8_t kButtonNotes[6] = {
    kMidiSlaveButtonsBaseNote + 0, kMidiSlaveButtonsBaseNote + 1,
    kMidiSlaveButtonsBaseNote + 2, kMidiSlaveButtonsBaseNote + 3,
    kMidiSlaveButtonsBaseNote + 4, kMidiSlaveButtonsBaseNote + 5
};

// Keypad -> notes, generated from slave.keypad.key_notes (4x4 = 16 keys)
inline constexpr uint8_t kKeypadNotes[16] = {
    kBoard1KeypadNoteMap[0],  kBoard1KeypadNoteMap[1],  kBoard1KeypadNoteMap[2],  kBoard1KeypadNoteMap[3],
    kBoard1KeypadNoteMap[4],  kBoard1KeypadNoteMap[5],  kBoard1KeypadNoteMap[6],  kBoard1KeypadNoteMap[7],
    kBoard1KeypadNoteMap[8],  kBoard1KeypadNoteMap[9],  kBoard1KeypadNoteMap[10], kBoard1KeypadNoteMap[11],
    kBoard1KeypadNoteMap[12], kBoard1KeypadNoteMap[13], kBoard1KeypadNoteMap[14], kBoard1KeypadNoteMap[15]
};

// Short names for the keypad map, from slave.keypad.labels: what each key does is decided
// in OBS, so the deck can only be told.
inline constexpr const char *kKeypadLabels[16] = {
    kBoard1KeypadLabels[0],  kBoard1KeypadLabels[1],  kBoard1KeypadLabels[2],  kBoard1KeypadLabels[3],
    kBoard1KeypadLabels[4],  kBoard1KeypadLabels[5],  kBoard1KeypadLabels[6],  kBoard1KeypadLabels[7],
    kBoard1KeypadLabels[8],  kBoard1KeypadLabels[9],  kBoard1KeypadLabels[10], kBoard1KeypadLabels[11],
    kBoard1KeypadLabels[12], kBoard1KeypadLabels[13], kBoard1KeypadLabels[14], kBoard1KeypadLabels[15]
};

// Hold-to-activate delays in milliseconds, from slave.keypad.hold_seconds (whole seconds,
// 0..5, generated into the board header). A keypad key only counts - its note is sent - once
// it has been held this long; zero is immediate, and a press released before its hold time
// sends nothing at all. The delay lives in the deck so it behaves the same through obs-midi-mg
// and over the WebSocket bridge. (Buttons act at once: hold is keypad-only.)
inline constexpr uint32_t kKeypadHoldMs[16] = {
    uint32_t(kBoard1KeypadHoldSeconds[0]) * 1000U,  uint32_t(kBoard1KeypadHoldSeconds[1]) * 1000U,
    uint32_t(kBoard1KeypadHoldSeconds[2]) * 1000U,  uint32_t(kBoard1KeypadHoldSeconds[3]) * 1000U,
    uint32_t(kBoard1KeypadHoldSeconds[4]) * 1000U,  uint32_t(kBoard1KeypadHoldSeconds[5]) * 1000U,
    uint32_t(kBoard1KeypadHoldSeconds[6]) * 1000U,  uint32_t(kBoard1KeypadHoldSeconds[7]) * 1000U,
    uint32_t(kBoard1KeypadHoldSeconds[8]) * 1000U,  uint32_t(kBoard1KeypadHoldSeconds[9]) * 1000U,
    uint32_t(kBoard1KeypadHoldSeconds[10]) * 1000U, uint32_t(kBoard1KeypadHoldSeconds[11]) * 1000U,
    uint32_t(kBoard1KeypadHoldSeconds[12]) * 1000U, uint32_t(kBoard1KeypadHoldSeconds[13]) * 1000U,
    uint32_t(kBoard1KeypadHoldSeconds[14]) * 1000U, uint32_t(kBoard1KeypadHoldSeconds[15]) * 1000U
};

// Action-colour blink half-periods in milliseconds per keypad key, from
// slave.keypad.blink_seconds (0 = no blink / solid active colour, 0.5 s = two blinks a
// second, 1 s = one a second; the generator emits 0, 250 or 500). While a key's action is
// active it alternates between its active and base colours every half period; when the
// action is not active the key shows the base colour. Lives on the slave board, which draws
// the pixels, so it behaves the same through obs-midi-mg and over the WebSocket bridge.
inline constexpr uint16_t kKeypadBlinkHalfMs[16] = {
    kBoard1KeypadBlinkHalfMs[0],  kBoard1KeypadBlinkHalfMs[1],  kBoard1KeypadBlinkHalfMs[2],  kBoard1KeypadBlinkHalfMs[3],
    kBoard1KeypadBlinkHalfMs[4],  kBoard1KeypadBlinkHalfMs[5],  kBoard1KeypadBlinkHalfMs[6],  kBoard1KeypadBlinkHalfMs[7],
    kBoard1KeypadBlinkHalfMs[8],  kBoard1KeypadBlinkHalfMs[9],  kBoard1KeypadBlinkHalfMs[10], kBoard1KeypadBlinkHalfMs[11],
    kBoard1KeypadBlinkHalfMs[12], kBoard1KeypadBlinkHalfMs[13], kBoard1KeypadBlinkHalfMs[14], kBoard1KeypadBlinkHalfMs[15]
};


// ===== OBS Integration =====
inline constexpr uint8_t kSceneFeedbackNotes[4] = {
    kObsFb0Color & 0xFF,  // placeholder - would need proper mapping
    53, 54, 55
};
inline constexpr uint8_t kStreamStatusNote = 70;
inline constexpr uint8_t kRecordStatusNote = 71;
inline constexpr uint8_t kMicMuteStatusNote = 72;

// Scene labels (from OBS scene mapping)
inline constexpr const char *kSceneLabels[4] = {
    "Starting Soon",
    "Live Cam",
    "Gameplay",
    "BRB"
};

// ===== Misc =====
inline constexpr uint16_t kKeypadDebounceMs = kBoard1KeypadDebounce;
inline constexpr uint8_t kRippleFrames = 12;
inline constexpr uint16_t kSelfTestBootHoldMs = 400;
inline constexpr uint16_t kLongPressMs = 3000;
// The knob's push switch chatters when the shaft is turned: a detented encoder squeezes it
// closed for a few milliseconds at a time, and the firmware used to read those as clicks. A
// press that starts within this window of a detent is the turning, not the user.
inline constexpr uint16_t kEncoderTurnQuietMs = 60;
// And a click is held deliberately. A detented shaft chatters its own switch for a good part
// of a second while it spins down, so a press shorter than this is turning noise, not a
// decision. Menus stay on the three second press above; this is the ordinary click.
inline constexpr uint16_t kEncoderClickHoldMs = 1000;
inline constexpr uint16_t kEepromSize = 2048;

} // namespace RebelDeck::Config

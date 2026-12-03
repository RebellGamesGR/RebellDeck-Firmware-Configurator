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
inline constexpr char kSplashText[] = "RebellDeck v2";
inline constexpr char kPcbRevision[] = "PCB Rev A";

inline constexpr uint8_t kDefaultMidiChannel = kMidiChannelBase + 1;  // 1-based for user
// Fader response seeded into every preset (0 linear, 1 audio taper).
inline constexpr uint8_t kFaderCurve = ::kFaderCurve;
inline constexpr uint8_t kFaderCurveLinear = 0;
inline constexpr uint8_t kFaderCurveAudio = 1;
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

// ===== Encoder (Board 0) =====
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
inline constexpr uint8_t kWhiteLedToFaderIndex[6] = {0, 1, 2, 0, 1, 2};  // map 6 LEDs to 3 faders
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

// Keypad LED mapping (16 keys -> WS2812 segment 0)
inline constexpr uint8_t kKeyToLedIndex[16] = {
    1, 2, 3, 4,
    8, 7, 6, 5,
    9, 10, 11, 12,
    16, 15, 14, 13,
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

// Keypad -> Notes 36-51 (4x4 = 16 keys)
inline constexpr uint8_t kKeypadNotes[16] = {
    kMidiSlaveKeypadBaseNote + 0,  kMidiSlaveKeypadBaseNote + 1,  kMidiSlaveKeypadBaseNote + 2,  kMidiSlaveKeypadBaseNote + 3,
    kMidiSlaveKeypadBaseNote + 4,  kMidiSlaveKeypadBaseNote + 5,  kMidiSlaveKeypadBaseNote + 6,  kMidiSlaveKeypadBaseNote + 7,
    kMidiSlaveKeypadBaseNote + 8,  kMidiSlaveKeypadBaseNote + 9,  kMidiSlaveKeypadBaseNote + 10, kMidiSlaveKeypadBaseNote + 11,
    kMidiSlaveKeypadBaseNote + 12, kMidiSlaveKeypadBaseNote + 13, kMidiSlaveKeypadBaseNote + 14, kMidiSlaveKeypadBaseNote + 15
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
inline constexpr uint16_t kEepromSize = 2048;

} // namespace RebelDeck::Config

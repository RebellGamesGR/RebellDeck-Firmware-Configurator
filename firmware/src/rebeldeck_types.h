#pragma once

#include <Arduino.h>
#include <stdint.h>

namespace RebelDeck {

enum class ViewId : uint8_t {
	Mixer = 0,
	Status = 1,
	Detail = 2,
	Diagnostics = 3,
};

enum class RgbMode : uint8_t {
	Off = 0,
	StaticColor = 1,
	Effects = 2,
	Ripple = 3,
	ObsStatus = 4,
};

struct MidiMap {
	uint8_t channel;
	uint8_t faderCc[6];
	uint8_t buttonNotes[6];
	uint8_t keypadNotes[16];
	uint8_t sceneNotes[4];
	uint8_t streamStatusNote;
	uint8_t recordStatusNote;
	uint8_t micMuteStatusNote;
};

// Every pin the firmware uses, per board, in one table. The generated headers are
// still the compile-time truth and seed this table on migration; the table exists so
// a running deck can be re-pointed without a rebuild (see references/runtime-pins.md).
//
// 255 is unassigned, exactly as it is in the generated headers. A dual build has two
// independent pin spaces but only the master carries a preset image, so this one
// table holds both boards' pins.
struct PinTable {
	// Board 0
	uint8_t displayCs;
	uint8_t displayDc;
	uint8_t displayRst;
	uint8_t displaySck;
	uint8_t displayMosi;
	uint8_t displayBl;
	uint8_t displayRotation;
	uint8_t encoderA;
	uint8_t encoderB;
	uint8_t encoderButton;
	uint8_t masterFaders[3];
	uint8_t masterLeds[6];
	uint8_t masterWs2812;
	// Board 1
	uint8_t slaveFaders[3];
	uint8_t slaveButtons[6];
	uint8_t slaveLeds[6];
	uint8_t slaveWs2812;
	uint8_t keypadRows[4];
	uint8_t keypadCols[4];
	// Shared
	uint8_t i2cSda;
	uint8_t i2cScl;
};

struct PresetImage {
	uint8_t displayBrightness;
	uint8_t rgbBrightness;
	uint8_t rgbPowerLimitPercent;
	uint8_t effectSpeed;
	RgbMode rgbMode;
	ViewId startupView;
	uint32_t staticColor;
	MidiMap midiMap;
};

struct PersistentData {
	uint32_t magic;
	uint16_t version;
	uint8_t lastPreset;
	uint8_t reserved;
	PresetImage presets[4];
	// Version 4 appends the pin table and its own checksum before the config
	// revision, so the version 3 prefix stays byte-identical and migration is an
	// append rather than a rewrite.
	PinTable pins;
	uint32_t pinsRevision;
	// Revision of the generated config the MIDI mappings were seeded from.
	// A mismatch after a reflash reapplies the mappings without touching
	// brightness, RGB or view settings the user tuned at runtime.
	uint32_t configRevision;
	uint32_t checksum;
};

struct SlaveStatePacket {
	uint16_t faders[3];
	uint8_t buttonsMask;
	uint16_t keypadMask;
	uint8_t heartbeat;
} __attribute__((packed));

struct SlaveCommandPacket {
	uint8_t brightness;
	uint8_t powerLimitPercent;
	uint8_t rgbMode;
	uint8_t effectSpeed;
	uint16_t activeMask;
	uint32_t staticColor;
} __attribute__((packed));

struct ControllerState {
	uint8_t faders[6];
	bool buttons[6];
	bool keypad[16];
	bool mute[6];
	bool live;
	bool recording;
	bool micMuted;
	uint8_t activeScene;
	ViewId activeView;
	uint8_t selectedChannel;
};

} // namespace RebelDeck

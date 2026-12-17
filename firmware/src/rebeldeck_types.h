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
	// Appended, never inserted: the stored mode is a byte in every preset on every deck,
	// so a new effect takes the next number and nothing already written moves.
	Wipe = 5,
	Chase = 6,
	Sparkle = 7,
	Breath = 8,
};
inline constexpr uint8_t kRgbModeMax = uint8_t(RgbMode::Breath);

// The effect speed is a percentage of *speed*, not of delay: 0 is the slowest the strip
// goes and 100 the fastest. Storing a period instead made the number read backwards, and
// every consumer had to remember which way round it was.
inline constexpr uint8_t kEffectSpeedMax = 100;
inline constexpr uint32_t kEffectSlowestMs = 700; // one step per 700 ms at speed 0
inline constexpr uint32_t kEffectFastestMs = 20;  // one step per 20 ms at speed 100

inline uint32_t effectPeriodMs(uint8_t speed)
{
	const uint32_t clamped = speed > kEffectSpeedMax ? kEffectSpeedMax : speed;
	return kEffectSlowestMs - (kEffectSlowestMs - kEffectFastestMs) * clamped / kEffectSpeedMax;
}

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

// These three are wire formats, not host structures: their layout is the protocol.
// Pragmas rather than the GNU packed attribute, because the host suites compile them
// with MSVC, which ignores the attribute and would silently agree with a different
// layout than the firmware sends.
#pragma pack(push, 1)

struct SlaveStatePacket {
	uint16_t faders[3];
	uint8_t buttonsMask;
	uint16_t keypadMask;
	/** Low 16 bits of the master's pin-table checksum, as the slave is using it. The
	 *  master re-sends the table until this matches its own. */
	uint16_t pinsRevision;
	uint8_t heartbeat;
};

struct SlaveCommandPacket {
	uint8_t brightness;
	uint8_t powerLimitPercent;
	uint8_t rgbMode;
	uint8_t effectSpeed;
	uint16_t activeMask;
	uint32_t staticColor;
};

/**
 * The OBS effect's per-key colours, as the deck holds them.
 *
 * They live in EEPROM rather than in the configuration now, so a colour change is applied
 * where it is made and survives a power cycle without a flash. The compiled tables still
 * exist: they seed a deck that has never been told otherwise.
 */
struct ObsPalette {
	uint32_t base[16];
	uint32_t active[16];
};

inline constexpr uint8_t kSlavePaletteTag = 0x03;
inline constexpr uint8_t kPaletteBaseHalf = 1;
inline constexpr uint8_t kPaletteActiveHalf = 2;

/** One half of the palette, master to slave. */
struct SlavePalettePacket {
	uint8_t tag;
	uint8_t half;
	uint8_t rgb[48]; // sixteen keys, three bytes each
};

/**
 * Board 1's pins, sent by the master when its stored table and the slave's copy
 * disagree. Only pins the slave actually drives: the WS2812 output is not included,
 * because re-pointing it means rebuilding the strip around a new pin.
 */
inline constexpr uint8_t kSlavePinsTag = 0x02;
inline constexpr uint8_t kSlavePinsCount = 18; // 3 faders, 6 buttons, 4 rows, 4 cols, strip

struct SlavePinsPacket {
	uint8_t tag;
	uint16_t revision;
	uint8_t pins[kSlavePinsCount];
};

#pragma pack(pop)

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

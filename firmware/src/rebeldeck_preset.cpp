#include "rebeldeck_preset.h"

#include <EEPROM.h>
#include <stddef.h>
#include <string.h>

#include "rebeldeck_config.h"
#include "rebeldeck_contract.h"
#include "rebeldeck_validation.h"

namespace RebelDeck {
namespace {

// The palette lives past the preset image, in EEPROM the image cannot reach.
constexpr int kPaletteOffset = 1024;
constexpr uint32_t kPaletteMagic = 0x504c4554; // 'PLET'
constexpr uint8_t kPaletteVersion = 1;

struct PaletteBlock {
	uint32_t magic;
	uint8_t version;
	uint8_t reserved[3];
	ObsPalette palette;
	uint32_t checksum;
};

static_assert(sizeof(PaletteBlock) <= (Config::kEepromSize - kPaletteOffset),
			  "the palette block must fit past the preset image");

uint32_t paletteChecksum(const PaletteBlock &block)
{
	const uint8_t *bytes = reinterpret_cast<const uint8_t *>(&block);
	const size_t length = offsetof(PaletteBlock, checksum);
	uint32_t sum = 0x811c9dc5u;
	for (size_t i = 0; i < length; ++i) {
		sum ^= bytes[i];
		sum *= 0x01000193u;
	}
	return sum;
}


static_assert(sizeof(PinTable) == 46, "the pin table must stay 46 bytes");
static_assert(sizeof(PresetImage) == 48, "legacy preset layout must remain stable");
static_assert(offsetof(PersistentData, presets) == 8, "legacy header layout must remain stable");
static_assert(offsetof(PersistentData, pins) == 200, "the pin table follows the preset images");
static_assert(offsetof(PersistentData, pinsRevision) == 248, "the pin revision follows the table, 4-byte aligned");
static_assert(offsetof(PersistentData, configRevision) == 252, "config revision follows the pin block");
static_assert(offsetof(PersistentData, checksum) == 256, "checksum must follow the revision");
static_assert(sizeof(PersistentData) == 260, "version 4 image must remain 260 bytes");
static_assert(sizeof(PersistentData) <= Config::kEepromSize, "preset image must fit EEPROM");

// Where each earlier layout kept its checksum, expressed in the current struct.
constexpr size_t kLegacyV2ChecksumOffset = offsetof(PersistentData, configRevision); // 200
constexpr size_t kLegacyV3ChecksumOffset = 204;                                     // 200 + revision

uint32_t crcOf(const uint8_t *bytes, size_t length)
{
	uint32_t crc = 0xffffffffUL;
	for (size_t i = 0; i < length; ++i) {
		crc ^= bytes[i];
		for (uint8_t bit = 0; bit < 8; ++bit)
			crc = (crc >> 1) ^ ((crc & 1U) ? 0xedb88320UL : 0U);
	}
	return ~crc;
}

uint32_t imageChecksum(const PersistentData &data)
{
	// CRC-32/ISO-HDLC over the exact stored header and payload (including padding).
	return crcOf(reinterpret_cast<const uint8_t *>(&data), offsetof(PersistentData, checksum));
}

uint32_t pinTableChecksum(const PinTable &table)
{
	return crcOf(reinterpret_cast<const uint8_t *>(&table), sizeof(PinTable));
}

uint32_t storedUint32At(const PersistentData &data, size_t offset)
{
	uint32_t value = 0;
	memcpy(&value, reinterpret_cast<const uint8_t *>(&data) + offset, sizeof(value));
	return value;
}

uint32_t legacyImageChecksum(const PersistentData &data)
{
	// Version 2 covered the same 200-byte prefix; its checksum sat exactly where
	// the config revision is stored now.
	return crcOf(reinterpret_cast<const uint8_t *>(&data), kLegacyV2ChecksumOffset);
}

uint32_t legacyV3ImageChecksum(const PersistentData &data)
{
	// Version 3 appended the config revision, so its checksum covered 204 bytes and
	// sat inside what is now the pin table. In a version 4 struct those bytes mean
	// nothing, which is why the stored value is read by offset rather than by field.
	return crcOf(reinterpret_cast<const uint8_t *>(&data), kLegacyV3ChecksumOffset);
}

bool hasValidPayload(const PersistentData &data)
{
	if (data.lastPreset >= Config::kPresetCount) return false;
	for (const auto &preset : data.presets)
		if (!isValidPreset(preset)) return false;
	return true;
}

} // namespace

void PresetStore::begin()
{
	// kFeatureEepromPersist off: the presets still exist for this run, built from
	// the compile-time defaults, but nothing is read from or written to flash, so
	// a board with no working EEPROM cannot come up with garbage settings.
	if constexpr (!::kFeatureEepromPersist) {
		loadDefaults();
		return;
	}
	EEPROM.begin(Config::kEepromSize);
	EEPROM.get(0, data_);

	if (data_.magic == Config::kPresetMagic && hasValidPayload(data_)) {
		if (data_.version == kPresetLayoutVersion) {
			if (data_.checksum != imageChecksum(data_)) {
				loadDefaults();
				save();
				return;
			}
			bool dirty = false;
			// A table that disagrees with its own checksum is not trusted: a bit
			// flip there looks exactly like the wrong pin, and the compile-time
			// headers are a better answer than a guess.
			if (data_.pinsRevision != pinTableChecksum(data_.pins)) {
				seedPins();
				dirty = true;
			}
			// A regenerated config supersedes both the MIDI mappings the presets
			// were seeded from and the pins it names. Brightness, RGB and view
			// choices are the user's and survive untouched.
			if (data_.configRevision != REBELDECK_CONFIG_REVISION) {
				applyConfigMappings();
				data_.configRevision = REBELDECK_CONFIG_REVISION;
				seedPins();
				dirty = true;
			}
			if (dirty) save();
			return;
		}
		// Version 3 is the same image without the pin table. It verified its own
		// 204-byte prefix, so adoption is an append: presets, custom maps and the
		// stored revision carry over, and the table is seeded from the headers.
		if (data_.version == kPreviousPresetLayoutVersion) {
			if (storedUint32At(data_, kLegacyV3ChecksumOffset) != legacyV3ImageChecksum(data_)) {
				loadDefaults();
				save();
				return;
			}
			data_.version = kPresetLayoutVersion;
			seedPins();
			if (data_.configRevision != REBELDECK_CONFIG_REVISION) {
				applyConfigMappings();
				data_.configRevision = REBELDECK_CONFIG_REVISION;
			}
			save();
			return;
		}
		// Versions 1 and 2 share the identical 200-byte prefix (header plus four
		// preset images). Version 2 stored its checksum where the config revision
		// sits now, so the old record must still verify before it is adopted.
		// Without that, a bit flip in the version field would "migrate" corrupt data.
		if (data_.version == kLegacyPresetLayoutVersion) {
			if (storedUint32At(data_, kLegacyV2ChecksumOffset) != legacyImageChecksum(data_)) {
				loadDefaults();
				save();
				return;
			}
			// Adopt the current revision without touching the stored maps: they may
			// be user customisations from before this config existed.
			data_.version = kPresetLayoutVersion;
			data_.configRevision = REBELDECK_CONFIG_REVISION;
			seedPins();
			save();
			return;
		}
		// Version 1 predates the checksum, so a valid version 1 image is
		// indistinguishable from a corrupted version 4 whose version byte flipped
		// 4 -> 1. It is not trusted: the image resets to defaults instead.
	}
	loadDefaults();
	save();
}

PresetImage &PresetStore::currentPreset()
{
	return data_.presets[data_.lastPreset];
}

const PresetImage &PresetStore::currentPreset() const
{
	return data_.presets[data_.lastPreset];
}

void PresetStore::resetPinsToConfig()
{
	seedPins();
	save();
}

bool PresetStore::save()
{
	if constexpr (!::kFeatureEepromPersist) return false;
	if (data_.magic != Config::kPresetMagic || data_.version != kPresetLayoutVersion ||
	    !hasValidPayload(data_)) return false;
	// The stored revision must always describe the stored table, so nothing that
	// edits the pins can leave a table that fails its own check on the next boot.
	data_.pinsRevision = pinTableChecksum(data_.pins);
	data_.checksum = imageChecksum(data_);
	EEPROM.put(0, data_);
	return EEPROM.commit();
}

void PresetStore::loadPreset(uint8_t index)
{
	if (index >= Config::kPresetCount) return;
	data_.lastPreset = index;
}

void PresetStore::setLastPreset(uint8_t index)
{
	if (index >= Config::kPresetCount) return;
	data_.lastPreset = index;
}

void PresetStore::resetToDefaults()
{
	loadDefaults();
	save();
}

void PresetStore::loadDefaults()
{
	memset(&data_, 0, sizeof(data_));
	data_.magic = Config::kPresetMagic;
	data_.version = kPresetLayoutVersion;
	data_.lastPreset = 0;
	data_.configRevision = REBELDECK_CONFIG_REVISION;
	seedPins();

	for (uint8_t i = 0; i < Config::kPresetCount; ++i)
		applyDefaultPreset(data_.presets[i]);
}

void PresetStore::seedPins()
{
	// The board-level constants live in the generated headers at global scope; the
	// aggregator only aliases the legacy names. Reading them directly keeps this
	// table honest about what the build actually compiled.
	auto &p = data_.pins;
	p.displayCs = uint8_t(kBoard0DisplayCs);
	p.displayDc = uint8_t(kBoard0DisplayDc);
	p.displayRst = uint8_t(kBoard0DisplayRst);
	p.displaySck = uint8_t(kBoard0DisplaySck);
	p.displayMosi = uint8_t(kBoard0DisplayMosi);
	p.displayBl = uint8_t(kBoard0DisplayBlk);
	p.displayRotation = uint8_t(kBoard0DisplayRotation);

	p.encoderA = uint8_t(kBoard0EncoderPinA);
	p.encoderB = uint8_t(kBoard0EncoderPinB);
	p.encoderButton = uint8_t(kBoard0EncoderPinBtn);

	for (uint8_t i = 0; i < 3; ++i) {
		p.masterFaders[i] = uint8_t(kBoard0FaderPins[i]);
		p.slaveFaders[i] = uint8_t(kBoard1FaderPins[i]);
	}
	for (uint8_t i = 0; i < 6; ++i) {
		p.masterLeds[i] = uint8_t(kBoard0LedPins[i]);
		p.slaveLeds[i] = uint8_t(kBoard1LedPins[i]);
		p.slaveButtons[i] = uint8_t(kBoard1ButtonPins[i]);
	}
	for (uint8_t i = 0; i < 4; ++i) {
		p.keypadRows[i] = uint8_t(kBoard1KeypadRowPins[i]);
		p.keypadCols[i] = uint8_t(kBoard1KeypadColPins[i]);
	}

	p.masterWs2812 = uint8_t(kBoard0Ws2812Pin);
	p.slaveWs2812 = uint8_t(kBoard1Ws2812Pin);
	p.i2cSda = uint8_t(kI2cSdaPin);
	p.i2cScl = uint8_t(kI2cSclPin);
}

void PresetStore::applyDefaultPreset(PresetImage &preset) const
{
	preset.displayBrightness = 180;
	preset.rgbBrightness = 96;
	preset.rgbPowerLimitPercent = 30;
	preset.effectSpeed = 50; // half of kEffectSpeedMax: a visible, middling pace
	preset.rgbMode = RgbMode::Ripple;
	preset.startupView = ViewId::Mixer;
	preset.staticColor = 0x00101010UL;
	applyMidiMap(preset);
}

void PresetStore::applyConfigMappings()
{
	for (auto &preset : data_.presets)
		applyMidiMap(preset);
}

void PresetStore::applyMidiMap(PresetImage &preset) const
{
	preset.midiMap.channel = Config::kDefaultMidiChannel;

	memcpy(preset.midiMap.faderCc, Config::kFaderCc, sizeof(Config::kFaderCc));
	memcpy(preset.midiMap.buttonNotes, Config::kButtonNotes, sizeof(Config::kButtonNotes));
	memcpy(preset.midiMap.keypadNotes, Config::kKeypadNotes, sizeof(Config::kKeypadNotes));
	memcpy(preset.midiMap.sceneNotes, Config::kSceneFeedbackNotes, sizeof(Config::kSceneFeedbackNotes));

	preset.midiMap.streamStatusNote = Config::kStreamStatusNote;
	preset.midiMap.recordStatusNote = Config::kRecordStatusNote;
	preset.midiMap.micMuteStatusNote = Config::kMicMuteStatusNote;
}

void ObsPaletteStore::begin()
{
	PaletteBlock block {};
	EEPROM.get(kPaletteOffset, block);
	if (block.magic == kPaletteMagic && block.version == kPaletteVersion &&
		block.checksum == paletteChecksum(block)) {
		palette_ = block.palette;
		return;
	}
	seedFromConfig();
	save();
}

void ObsPaletteStore::seedFromConfig()
{
	for (uint8_t key = 0; key < 16; ++key) {
		palette_.base[key] = kObsKeyBaseColors[key % 16];
		palette_.active[key] = kObsKeyActiveColors[key % 16];
	}
}

bool ObsPaletteStore::setKey(uint8_t key, bool activeHalf, uint32_t rgb)
{
	if (key >= 16) return false;
	(activeHalf ? palette_.active : palette_.base)[key] = rgb & 0x00ffffffu;
	return save();
}

bool ObsPaletteStore::save()
{
	PaletteBlock block {};
	block.magic = kPaletteMagic;
	block.version = kPaletteVersion;
	block.palette = palette_;
	// The checksum is computed over everything before it, so it has to be written last
	block.checksum = paletteChecksum(block);
	EEPROM.put(kPaletteOffset, block);
	return EEPROM.commit();
}

} // namespace RebelDeck

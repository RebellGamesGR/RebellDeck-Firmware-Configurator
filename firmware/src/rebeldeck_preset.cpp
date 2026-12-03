#include "rebeldeck_preset.h"

#include <EEPROM.h>
#include <stddef.h>
#include <string.h>

#include "rebeldeck_config.h"
#include "rebeldeck_contract.h"
#include "rebeldeck_validation.h"

namespace RebelDeck {
namespace {

static_assert(sizeof(PresetImage) == 48, "legacy preset layout must remain stable");
static_assert(offsetof(PersistentData, presets) == 8, "legacy header layout must remain stable");
static_assert(offsetof(PersistentData, configRevision) == 200, "config revision follows the preset images");
static_assert(offsetof(PersistentData, checksum) == 204, "checksum must follow the revision");
static_assert(sizeof(PersistentData) == 208, "version 3 image must remain 208 bytes");
static_assert(sizeof(PersistentData) <= Config::kEepromSize, "preset image must fit EEPROM");

uint32_t imageChecksum(const PersistentData &data)
{
	// CRC-32/ISO-HDLC over the exact stored header and payload (including padding).
	const auto *bytes = reinterpret_cast<const uint8_t *>(&data);
	uint32_t crc = 0xffffffffUL;
	for (size_t i = 0; i < offsetof(PersistentData, checksum); ++i) {
		crc ^= bytes[i];
		for (uint8_t bit = 0; bit < 8; ++bit)
			crc = (crc >> 1) ^ ((crc & 1U) ? 0xedb88320UL : 0U);
	}
	return ~crc;
}

uint32_t legacyImageChecksum(const PersistentData &data)
{
	// Version 2 covered the same 200-byte prefix; its checksum sat exactly where
	// the config revision is stored now.
	const auto *bytes = reinterpret_cast<const uint8_t *>(&data);
	uint32_t crc = 0xffffffffUL;
	for (size_t i = 0; i < offsetof(PersistentData, configRevision); ++i) {
		crc ^= bytes[i];
		for (uint8_t bit = 0; bit < 8; ++bit)
			crc = (crc >> 1) ^ ((crc & 1U) ? 0xedb88320UL : 0U);
	}
	return ~crc;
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
			// A regenerated config supersedes the MIDI mappings the presets were
			// seeded from. Brightness, RGB and view choices are the user's and
			// survive untouched.
			if (data_.configRevision != REBELDECK_CONFIG_REVISION) {
				applyConfigMappings();
				data_.configRevision = REBELDECK_CONFIG_REVISION;
				save();
			}
			return;
		}
		// Versions 1 and 2 share the identical 200-byte prefix (header plus four
		// preset images). Version 3 only appends the config revision before the
		// checksum, so the stored presets carry over unchanged.
		if (data_.version == kLegacyPresetLayoutVersion) {
			// A version 2 image stored its checksum where the revision now sits, so
			// the old record must still verify before it is adopted. Without this a
			// bit flip in the version field would "migrate" corrupt data.
			if (data_.configRevision != legacyImageChecksum(data_)) {
				loadDefaults();
				save();
				return;
			}
			// Adopt the current revision without touching the stored maps: they may
			// be user customisations from before this config existed.
			data_.version = kPresetLayoutVersion;
			data_.configRevision = REBELDECK_CONFIG_REVISION;
			save();
			return;
		}
		// Version 1 predates the checksum, so a valid version 1 image is
		// indistinguishable from a corrupted version 3 whose version byte flipped
		// 3 -> 1. It is not trusted: the image resets to defaults instead.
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

bool PresetStore::save()
{
	if constexpr (!::kFeatureEepromPersist) return false;
	if (data_.magic != Config::kPresetMagic || data_.version != kPresetLayoutVersion ||
	    !hasValidPayload(data_)) return false;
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

	for (uint8_t i = 0; i < Config::kPresetCount; ++i)
		applyDefaultPreset(data_.presets[i]);
}

void PresetStore::applyDefaultPreset(PresetImage &preset) const
{
	preset.displayBrightness = 180;
	preset.rgbBrightness = 96;
	preset.rgbPowerLimitPercent = 30;
	preset.effectSpeed = 12;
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

} // namespace RebelDeck

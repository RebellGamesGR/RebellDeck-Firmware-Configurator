#pragma once

#include "rebeldeck_types.h"

namespace RebelDeck {

/**
 * The OBS palette, in its own EEPROM block.
 *
 * Deliberately outside PersistentData: that image has a versioned layout and a byte-for-byte
 * migration story, and colours do not need to move with the presets. A separate block with
 * its own magic means a deck that has never been told otherwise simply falls back to the
 * compiled tables.
 */
class ObsPaletteStore {
public:
	/** Load the stored palette, or seed it from the compiled tables. */
	void begin();
	ObsPalette &palette() { return palette_; }
	const ObsPalette &palette() const { return palette_; }
	/** Write one key. Returns false if EEPROM refused the commit. */
	bool setKey(uint8_t key, bool activeHalf, uint32_t rgb);
	bool save();

private:
	void seedFromConfig();
	ObsPalette palette_ {};
};

class PresetStore {
public:
	void begin();
	PersistentData &data() { return data_; }
	const PersistentData &data() const { return data_; }
	PresetImage &currentPreset();
	const PresetImage &currentPreset() const;
	/** The pin table in use. Seeded from the generated headers, persisted with the
	 *  presets, and (from the next phase) re-pointable over USB. */
	PinTable &pins() { return data_.pins; }
	/** Low 16 bits of the pin-table checksum, echoed by the slave so the master knows
	 *  whether its table has arrived. */
	uint16_t pinsSignature() const { return uint16_t(data_.pinsRevision & 0xFFFFu); }
	const PinTable &pins() const { return data_.pins; }
	/** Throw the stored table away and take the compile-time pins again. */
	void resetPinsToConfig();
	// False means invalid data or a failed commit. This is not an atomic flash write.
	bool save();
	void loadPreset(uint8_t index);
	void setLastPreset(uint8_t index);
	void resetToDefaults();

private:
	void loadDefaults();
	/** Take every pin from the generated headers. */
	void seedPins();
	void applyConfigMappings();
	void applyMidiMap(PresetImage &preset) const;
	void applyDefaultPreset(PresetImage &preset) const;

private:
	PersistentData data_ {};
};

} // namespace RebelDeck

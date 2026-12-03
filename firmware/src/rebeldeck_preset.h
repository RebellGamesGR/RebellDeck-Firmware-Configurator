#pragma once

#include "rebeldeck_types.h"

namespace RebelDeck {

class PresetStore {
public:
	void begin();
	PersistentData &data() { return data_; }
	const PersistentData &data() const { return data_; }
	PresetImage &currentPreset();
	const PresetImage &currentPreset() const;
	// False means invalid data or a failed commit. This is not an atomic flash write.
	bool save();
	void loadPreset(uint8_t index);
	void setLastPreset(uint8_t index);
	void resetToDefaults();

private:
	void loadDefaults();
	void applyConfigMappings();
	void applyMidiMap(PresetImage &preset) const;
	void applyDefaultPreset(PresetImage &preset) const;

private:
	PersistentData data_ {};
};

} // namespace RebelDeck

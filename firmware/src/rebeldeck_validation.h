#pragma once

#include "rebeldeck_types.h"

namespace RebelDeck {

inline bool isValidMidiMap(const MidiMap &map)
{
	if (map.channel < 1 || map.channel > 16) return false;
	for (uint8_t id : map.faderCc)
		if (id > 127) return false;
	for (uint8_t id : map.buttonNotes)
		if (id > 127) return false;
	for (uint8_t id : map.keypadNotes)
		if (id > 127) return false;
	for (uint8_t id : map.sceneNotes)
		if (id > 127) return false;
	return map.streamStatusNote <= 127 && map.recordStatusNote <= 127 && map.micMuteStatusNote <= 127;
}

inline bool isValidPreset(const PresetImage &preset)
{
	return preset.rgbPowerLimitPercent <= 100 && preset.effectSpeed >= 1 && preset.effectSpeed <= 40 &&
	       static_cast<uint8_t>(preset.rgbMode) <= static_cast<uint8_t>(RgbMode::ObsStatus) &&
	       static_cast<uint8_t>(preset.startupView) <= static_cast<uint8_t>(ViewId::Diagnostics) &&
	       isValidMidiMap(preset.midiMap);
}

inline bool isValidSlaveCommand(const SlaveCommandPacket &command)
{
	return command.powerLimitPercent <= 100 && command.effectSpeed >= 1 && command.effectSpeed <= 40 &&
	       command.rgbMode <= static_cast<uint8_t>(RgbMode::ObsStatus);
}

} // namespace RebelDeck

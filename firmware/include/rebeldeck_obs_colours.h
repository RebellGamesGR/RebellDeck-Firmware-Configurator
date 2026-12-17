#pragma once

#include <cstdint>

// Reading the OBS effect's per-key colours back off the deck.
//
// The colours are compiled in, so an editor that cannot ask for them can only show its own
// copy — and after a flash from somewhere else that copy is a lie. Two halves of sixteen
// keys at three bytes each, because ninety-six control changes in one burst is more than
// the transport should be asked to carry in one go.
namespace RebelDeckObsColours {

// 0x50 and 0x51, and the reserved control channel: the plugin already owns 0x46 and 0x47
// for record and pause feedback on the preset channel.
inline constexpr uint8_t kReadControl = 0x50;  // value 1 = the base half, 2 = the active half
inline constexpr uint8_t kByteControl = 0x51;
// Writing one key: select it (0..15 base, 16..31 active), then send six nibbles -
// red, green, blue, high then low. Applied and stored on the sixth.
inline constexpr uint8_t kSelectControl = 0x52;
inline constexpr uint8_t kNibbleControl = 0x53;
inline constexpr uint8_t kKeys = 16;
// A control change carries seven bits and a colour channel has eight, so every byte
// travels as two nibbles. One nibble pair per channel is exact, where truncating to seven
// bits would drift a little further from the truth on every round trip.
inline constexpr uint8_t kHalfBytes = kKeys * 3;
inline constexpr uint8_t kHalfMessages = kHalfBytes * 2;

// The reserved control channel. Numbered one to sixteen, the way the MIDI library reports
// it - 0xbf is channel sixteen, and comparing that status byte's low nibble here is how the
// first version of this quietly answered nobody.
inline constexpr uint8_t kChannel = 16;

inline constexpr bool isReadControl(uint8_t control) { return control == kReadControl; }
inline constexpr bool isWriteControl(uint8_t control)
{
	return control == kSelectControl || control == kNibbleControl;
}

}  // namespace RebelDeckObsColours

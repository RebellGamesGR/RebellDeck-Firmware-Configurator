#pragma once

// Writing the pin table from the host, over SysEx.
//
// The table itself lives in the preset image (layout 4) and is seeded from the
// generated headers; this header is only the wire format that replaces it at
// runtime, plus the validation that decides whether a table is allowed anywhere near
// the hardware. One definition, so the firmware and the host suite cannot disagree
// about what a legal table is.
//
// Frame
//   F0 7D 52 44 10 <rev0..rev4> <pin0..pin45> <checksum> F7
//
// 0x10 is the write command; 0x11 is the acknowledgement. Every payload byte is a
// SysEx data byte, so 7-bit: an unassigned pin (255 in the struct) travels as 0x7F,
// and pins must be 0..29 because that is the RP2040's header.
//
// The revision in the frame is the config revision the host believes it is
// describing. A mismatch refuses the write: a table from a different configuration
// is exactly how the wizard and the EEPROM come to disagree.

#include <cstddef>
#include <cstdint>

#include "rebeldeck_contract.h"
#include "rebeldeck_types.h"

namespace RebelDeckPins {

using RebelDeck::PinTable;

inline constexpr uint8_t kManufacturer = 0x7D;
inline constexpr uint8_t kVendorA = 'R';
inline constexpr uint8_t kVendorB = 'D';

/** Control number the acknowledgement is repeated on, for hosts whose driver eats
 *  device-to-host SysEx (Windows does, which is why the identity has a compact form). */
inline constexpr uint8_t kAckControl = 0x42;

/**
 * The same table over channel messages, because on Windows a host-to-device SysEx is
 * not reliably delivered either: the deck answered neither an identity request nor a
 * pin write sent that way, while the control changes that start telemetry arrive every
 * time. So the payload also travels as plain CCs, which demonstrably work both ways:
 *
 *   BF 43 7F   start
 *   BF 44 <b>  one CC per payload byte, kPayloadBytes of them
 *   BF 43 00   end, which is what makes the deck apply and acknowledge
 */
inline constexpr uint8_t kStartControl = 0x43;
inline constexpr uint8_t kDataControl = 0x44;

/**
 * Reading the table back, because an editor that cannot read the deck is an editor
 * that lies the moment anything else changes a pin: it would show the configuration
 * while the deck drove something else, and "send" would then look like it did nothing.
 *
 *   BF 45 7F      the host asks
 *   BF 45 7F      the deck starts its answer
 *   BF 46 <b>     one CC per payload byte, kCcPayloadBytes of them
 */
inline constexpr uint8_t kReadControl = 0x45;
inline constexpr uint8_t kTableByteControl = 0x46;
inline constexpr size_t kCcPayloadBytes = 52; // 5 revision + 46 pins + 1 checksum

inline bool isPinWriteControl(uint8_t control)
{
	return control == kStartControl || control == kDataControl || control == kReadControl;
}

inline constexpr uint8_t kSysexCommandWrite = 0x10;
inline constexpr uint8_t kSysexCommandAck = 0x11;

/** 255 in the struct, 0x7F on the wire. */
inline constexpr uint8_t kWireUnassigned = 0x7F;
/** Pins the RP2040 header actually reaches. */
inline constexpr uint8_t kPinMax = 29;
/** Only these can be read as ADC inputs. */
inline constexpr uint8_t kAdcPinMin = 26;
inline constexpr uint8_t kAdcPinMax = 29;

inline constexpr size_t kPrefixBytes = 4; // 7D 52 44 10, before the payload
// Five 7-bit bytes for the revision: the config CRC uses all 32 bits, and four
// 7-bit bytes only carry 28 - the top four bits were being silently dropped.
inline constexpr size_t kRevisionBytes = 5;
inline constexpr size_t kPayloadBytes = kRevisionBytes + sizeof(PinTable) + 1;
inline constexpr size_t kFrameBytes = kPrefixBytes + kPayloadBytes;
inline constexpr size_t kAckBytes = kPrefixBytes + 1;

enum class Result : uint8_t {
	Ok = 0,
	BadLength = 1,
	BadChecksum = 2,
	BadPin = 3,
	RevisionMismatch = 4,
	SaveFailed = 5,
};

inline uint8_t toWire(uint8_t pin) { return pin == 255 ? kWireUnassigned : uint8_t(pin & 0x7F); }
inline uint8_t fromWire(uint8_t value) { return value == kWireUnassigned ? uint8_t(255) : uint8_t(value & 0x7F); }
inline bool assigned(uint8_t pin) { return pin != 255; }

inline uint8_t checksum(const uint8_t *data, size_t size)
{
	uint8_t value = 0;
	for (size_t i = 0; i < size; ++i) value ^= uint8_t(data[i] & 0x7F);
	return uint8_t(value & 0x7F);
}

/** True when any two assigned pins in the list collide. */
inline bool collides(const uint8_t *pins, size_t count)
{
	for (size_t i = 0; i < count; ++i) {
		if (!assigned(pins[i])) continue;
		for (size_t j = i + 1; j < count; ++j)
			if (assigned(pins[j]) && pins[j] == pins[i]) return true;
	}
	return false;
}

/**
 * Everything that can be known before a pin is driven. Deliberately refuses rather
 * than repairs: a conflict resolved by the firmware is a conflict the user never
 * learns about, and the wrong pin is the thing they are trying to avoid.
 */
inline Result validate(const PinTable &table, uint32_t configRevision)
{
	if (configRevision != uint32_t(REBELDECK_CONFIG_REVISION)) return Result::RevisionMismatch;

	const uint8_t *raw = reinterpret_cast<const uint8_t *>(&table);
	for (size_t i = 0; i < sizeof(PinTable); ++i) {
		// 255 is the only unassigned value; anything else must be a real header pin.
		if (assigned(raw[i]) && raw[i] > kPinMax) return Result::BadPin;
	}

	// Only GP26-29 reach the ADC. A fader elsewhere is not a preference, it is a
	// component that would read garbage.
	for (size_t i = 0; i < 3; ++i) {
		const uint8_t master = table.masterFaders[i];
		const uint8_t slave = table.slaveFaders[i];
		if (assigned(master) && (master < kAdcPinMin || master > kAdcPinMax)) return Result::BadPin;
		if (assigned(slave) && (slave < kAdcPinMin || slave > kAdcPinMax)) return Result::BadPin;
	}

	// The display's SPI pins are fixed peripheral pin sets on the RP2040; re-pointing
	// them is the one thing this phase does not attempt, so they are checked for
	// validity above and left alone here.

	const uint8_t board0[] = {
		table.displayCs, table.displayDc, table.displayRst, table.displaySck,
		table.displayMosi, table.displayBl, table.encoderA, table.encoderB,
		table.encoderButton, table.masterFaders[0], table.masterFaders[1],
		table.masterFaders[2], table.masterLeds[0], table.masterLeds[1],
		table.masterLeds[2], table.masterLeds[3], table.masterLeds[4],
		table.masterLeds[5], table.masterWs2812, table.i2cSda, table.i2cScl,
	};
	if (collides(board0, sizeof(board0))) return Result::BadPin;

	const uint8_t board1[] = {
		table.slaveFaders[0], table.slaveFaders[1], table.slaveFaders[2],
		table.slaveButtons[0], table.slaveButtons[1], table.slaveButtons[2],
		table.slaveButtons[3], table.slaveButtons[4], table.slaveButtons[5],
		table.slaveLeds[0], table.slaveLeds[1], table.slaveLeds[2],
		table.slaveLeds[3], table.slaveLeds[4], table.slaveLeds[5],
		table.slaveWs2812, table.keypadRows[0], table.keypadRows[1],
		table.keypadRows[2], table.keypadRows[3], table.keypadCols[0],
		table.keypadCols[1], table.keypadCols[2], table.keypadCols[3],
	};
	if (collides(board1, sizeof(board1))) return Result::BadPin;

	return Result::Ok;
}

/**
 * Where the payload starts, or size_t(-1) when this is not a write request.
 *
 * The prefix is searched in the first four bytes rather than the first two: whether the
 * host's F0 survives its driver, and whether the transport implies another one, is not
 * something the firmware can depend on — the identity request already has to tolerate a
 * shifted prefix, and a write that is one byte out is silent otherwise.
 */
inline size_t writePayloadOffset(const uint8_t *data, size_t size)
{
	if (data == nullptr) return size_t(-1);
	for (size_t offset = 0; offset + kPrefixBytes <= size && offset < 4; ++offset) {
		if (data[offset] == kManufacturer && data[offset + 1] == kVendorA &&
		    data[offset + 2] == kVendorB && data[offset + 3] == kSysexCommandWrite) {
			return offset + kPrefixBytes;
		}
	}
	return size_t(-1);
}

/**
 * The payload length in a frame, excluding a trailing F7.
 *
 * The transport hands the firmware the terminator as part of the message, and counting
 * it made every write arrive one byte too long — refused as a bad length, with nothing
 * on the bench to say so.
 */
inline size_t payloadLengthIn(const uint8_t *data, size_t size, size_t payloadAt)
{
	if (data == nullptr || payloadAt == size_t(-1) || payloadAt >= size) return 0;
	size_t length = size - payloadAt;
	while (length > 0 && data[payloadAt + length - 1] == 0xF7) --length;
	return length;
}

/** Decode a payload (revision + table + checksum, without the prefix or F7). */
inline Result decode(const uint8_t *payload, size_t size, PinTable &out, uint32_t &configRevision)
{
	if (size != kPayloadBytes) return Result::BadLength;
	if (checksum(payload, kPayloadBytes - 1) != uint8_t(payload[kPayloadBytes - 1] & 0x7F))
		return Result::BadChecksum;

	configRevision = uint32_t(payload[0]) | (uint32_t(payload[1]) << 7) |
			 (uint32_t(payload[2]) << 14) | (uint32_t(payload[3]) << 21) |
			 (uint32_t(payload[4] & 0x0F) << 28);

	uint8_t *raw = reinterpret_cast<uint8_t *>(&out);
	for (size_t i = 0; i < sizeof(PinTable); ++i) raw[i] = fromWire(payload[kRevisionBytes + i]);
	return Result::Ok;
}

/**
 * The seventeen pins board 1 drives, packed in the order the slave expects. The
 * strip is deliberately absent: a WS2812 output cannot be re-pointed without
 * rebuilding the strip object around the new pin.
 */
inline void packSlavePins(const PinTable &table, uint8_t *out)
{
	size_t at = 0;
	for (size_t i = 0; i < 3; ++i) out[at++] = table.slaveFaders[i];
	for (size_t i = 0; i < 6; ++i) out[at++] = table.slaveButtons[i];
	for (size_t i = 0; i < 4; ++i) out[at++] = table.keypadRows[i];
	for (size_t i = 0; i < 4; ++i) out[at++] = table.keypadCols[i];
	// The strip is last so a slave that predates it simply never sees the byte.
	out[at++] = table.slaveWs2812;
}

/** The same validation the master applies, for the slave's own copy. */
inline Result validateSlavePins(const uint8_t *pins)
{
	for (size_t i = 0; i < 18; ++i) {
		const uint8_t pin = pins[i];
		if (assigned(pin) && pin > kPinMax) return Result::BadPin;
	}
	for (size_t i = 0; i < 3; ++i) {
		const uint8_t pin = pins[i];
		if (assigned(pin) && (pin < kAdcPinMin || pin > kAdcPinMax)) return Result::BadPin;
	}
	return collides(pins, 18) ? Result::BadPin : Result::Ok;
}

/** Encode a table for the wire, in the shape decode() expects. */
inline void encode(const PinTable &table, uint32_t configRevision, uint8_t *payload)
{
	payload[0] = uint8_t(configRevision & 0x7F);
	payload[1] = uint8_t((configRevision >> 7) & 0x7F);
	payload[2] = uint8_t((configRevision >> 14) & 0x7F);
	payload[3] = uint8_t((configRevision >> 21) & 0x7F);
	payload[4] = uint8_t((configRevision >> 28) & 0x0F);
	const uint8_t *raw = reinterpret_cast<const uint8_t *>(&table);
	for (size_t i = 0; i < sizeof(PinTable); ++i) payload[kRevisionBytes + i] = toWire(raw[i]);
	payload[kPayloadBytes - 1] = checksum(payload, kPayloadBytes - 1);
}

} // namespace RebelDeckPins

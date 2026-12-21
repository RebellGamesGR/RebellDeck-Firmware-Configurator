#include "rebeldeck_slave.h"

#include <Adafruit_NeoPixel.h>
#include <Wire.h>
#include <hardware/sync.h>

#include <algorithm>
#include <string.h>

#include "rebeldeck_config.h"
#include "rebeldeck_pins.h"
#include "rebeldeck_types.h"
#include "rebeldeck_validation.h"

// The configurator emits the chain's colour order from the chosen hardware.
// Generated headers that predate this define fall back to the prototype's GRB.
#ifndef REBELDECK_NEOPIXEL_ORDER
#define REBELDECK_NEOPIXEL_ORDER NEO_GRB
#endif

namespace RebelDeck {

namespace {

SlaveApp *g_slave = nullptr;
Adafruit_NeoPixel g_strip(Config::kWs2812Count, Config::kWs2812Pin,
			  REBELDECK_NEOPIXEL_ORDER + NEO_KHZ800);
// Foreground and Wire callbacks run on core 0. Access only in a short IRQ-masked
// copy/publication section; the SDK save/restore primitives also fence the compiler.
SlaveCommandPacket g_command {};
// The colours to render in the OBS effect, as the master last described them. Until it has,
// the compiled tables stand in - a deck that has never been told otherwise still works.
ObsPalette g_palette {};
bool g_paletteKnown = false;

uint32_t scaleColor(uint32_t color, uint8_t percent)
{
	const uint8_t r = ((color >> 16) & 0xff) * percent / 100;
	const uint8_t g = ((color >> 8) & 0xff) * percent / 100;
	const uint8_t b = (color & 0xff) * percent / 100;
	return (uint32_t(r) << 16) | (uint32_t(g) << 8) | b;
}

void receiveThunk(int length)
{
	if (g_slave) g_slave->onCommandReceived(length);
}

void requestThunk()
{
	if (g_slave) g_slave->onDataRequested();
}

} // namespace

void SlaveApp::setup()
{
	g_slave = this;
	setupInputs();
	setupLinkLed();
	setupRgb();
	setupI2c();
}

void SlaveApp::loop()
{
	readFaders();
	readButtons();
	readKeypad();
	updateRipple();
	updateLinkLed();
	renderRgb();
	delay(2);
}

void SlaveApp::setupInputs()
{
	analogReadResolution(12);

	// Seed from the compiled configuration. The master replaces this with its own
	// table on the first poll, so this is a fallback that only survives a master that
	// never speaks.
	PinTable seed {};
	seed.slaveWs2812 = uint8_t(Config::kWs2812Pin);
	stripPin_ = uint8_t(Config::kWs2812Pin);
	for (uint8_t i = 0; i < 3; ++i) seed.slaveFaders[i] = Config::kSlaveFaderPins[i];
	for (uint8_t i = 0; i < 6; ++i) seed.slaveButtons[i] = Config::kButtonPins[i];
	for (uint8_t i = 0; i < 4; ++i) seed.keypadRows[i] = Config::kKeypadRowPins[i];
	for (uint8_t i = 0; i < 4; ++i) seed.keypadCols[i] = Config::kKeypadColPins[i];
	RebelDeckPins::packSlavePins(seed, pins_);

	applyPins();
	for (uint8_t i = 0; i < 3; ++i) faderFiltered_[i] = analogRead(pins_[i]);
}

void SlaveApp::applyPins()
{
	// An unassigned pin is skipped, never written: a component that is not fitted has
	// 255 here, and driving 255 reads back as a held input on this hardware.
	for (uint8_t i = 0; i < 3; ++i)
		if (RebelDeckPins::assigned(pins_[i])) pinMode(pins_[i], INPUT);

	for (uint8_t i = 0; i < 6; ++i)
		if (RebelDeckPins::assigned(pins_[3 + i])) pinMode(pins_[3 + i], INPUT_PULLUP);

	// Unselected rows float: driving them HIGH can short through two held keys.
	for (uint8_t i = 0; i < 4; ++i)
		if (RebelDeckPins::assigned(pins_[9 + i])) pinMode(pins_[9 + i], INPUT);

	for (uint8_t i = 0; i < 4; ++i)
		if (RebelDeckPins::assigned(pins_[13 + i])) pinMode(pins_[13 + i], INPUT_PULLUP);

	// The strip is the one output the table can move without a rebuild: setPin re-points
	// the driver and begin() re-arms the output, so a rewired strip lights up on the next
	// frame instead of demanding a reflash.
	const uint8_t stripPin = pins_[17];
	if (RebelDeckPins::assigned(stripPin) && stripPin != stripPin_) {
		stripPin_ = stripPin;
		g_strip.setPin(stripPin);
		g_strip.begin();
		g_strip.clear();
		g_strip.setPixelColor(Config::kSacrificialLedIndex, 0);
		g_strip.show();
	}
}

void SlaveApp::updateDebouncedState(bool reading, bool &rawState, bool &stableState, uint32_t &changedAt, uint16_t debounceMs)
{
	if (reading != rawState) {
		rawState = reading;
		changedAt = millis();
	}

	if (stableState != rawState && millis() - changedAt >= debounceMs) stableState = rawState;
}

void SlaveApp::setupI2c()
{
	Wire.setSDA(::kI2cSdaPin);
	Wire.setSCL(::kI2cSclPin);
	Wire.begin(Config::kI2cAddress);
	Wire.onReceive(receiveThunk);
	Wire.onRequest(requestThunk);
}

void SlaveApp::setupRgb()
{
	g_strip.begin();
	g_strip.setBrightness(96);
	g_strip.clear();
	g_strip.setPixelColor(Config::kSacrificialLedIndex, 0);
	for (uint8_t i = 0; i < Config::kKeypadLedCount; ++i) {
		g_strip.setPixelColor(Config::kKeyToLedIndex[i], scaleColor(0x00102008UL, 40));
		g_strip.show();
		delay(20);
	}
	for (uint8_t i = 0; i < Config::kWs2812Count; ++i)
		g_strip.setPixelColor(i, 0);
	g_strip.show();
}

void SlaveApp::setupLinkLed()
{
#ifdef LED_BUILTIN
	pinMode(LED_BUILTIN, OUTPUT);
	digitalWrite(LED_BUILTIN, LOW);
#endif
}

void SlaveApp::readFaders()
{
	for (uint8_t i = 0; i < 3; ++i) {
		const uint16_t raw = analogRead(pins_[i]);
		faderFiltered_[i] = (faderFiltered_[i] * ((1U << Config::kFaderFilterShift) - 1U) + raw) >>
				    Config::kFaderFilterShift;
	}
}

void SlaveApp::readButtons()
{
	for (uint8_t i = 0; i < 6; ++i) {
		const bool reading = digitalRead(pins_[3 + i]) == LOW;
		updateDebouncedState(reading, buttonRaw_[i], buttons_[i], buttonChangedAt_[i], Config::kButtonDebounceMs);
	}
}

void SlaveApp::readKeypad()
{
	if constexpr (!::kFeatureSlaveKeypad) {
		// Not part of this configuration. Its pins are the 255 sentinel, and
		// digitalRead(255) answers LOW, so scanning anyway reported all sixteen
		// keys permanently pressed — a phantom keypad on a carrier that has none,
		// and a live view that teaches people to ignore it.
		for (uint8_t i = 0; i < 16; ++i) keypad_[i] = false;
		return;
	} else if (!RebelDeckPins::assigned(pins_[9]) || !RebelDeckPins::assigned(pins_[13])) {
		// Compiled in, but the table has unassigned it: same fault, same answer. A key
		// matrix needs at least one row and one column to mean anything.
		for (uint8_t i = 0; i < 16; ++i) keypad_[i] = false;
	} else {
		scanKeypad();
	}
}

void SlaveApp::scanKeypad()
{
	uint16_t newMask = 0;

	for (uint8_t rowIndex = 0; rowIndex < 4; ++rowIndex) {
		const uint8_t row = pins_[9 + rowIndex];
		if (row == 255) continue; // an unassigned row is not a row
		// Set the output latch before enabling the driver; other rows stay INPUT.
		digitalWrite(row, LOW);
		pinMode(row, OUTPUT);
		delayMicroseconds(50);

		for (uint8_t colIndex = 0; colIndex < 4; ++colIndex) {
			const uint8_t col = pins_[13 + colIndex];
			if (col == 255) continue;
			const bool pressed = digitalRead(col) == LOW;
			const uint8_t index = rowIndex * 4 + colIndex;
			updateDebouncedState(pressed, keypadRaw_[index], keypad_[index], keypadChangedAt_[index],
				     Config::kKeypadDebounceMs);
			if (keypad_[index]) newMask |= uint16_t(1U << index);
		}
		pinMode(row, INPUT);
	}

	if (newMask != lastKeypadMask_) {
		rippleMask_ = newMask;
		rippleFrames_ = Config::kRippleFrames;
		lastKeypadMask_ = newMask;
	}
}

void SlaveApp::renderRgb()
{
	const uint32_t irqState = save_and_disable_interrupts();
	const SlaveCommandPacket command = g_command;
	restore_interrupts(irqState);
	g_strip.setBrightness(command.brightness);
	g_strip.clear();
	g_strip.setPixelColor(Config::kSacrificialLedIndex, 0);

	const RgbMode mode = RgbMode(command.rgbMode);
	// One step every effectPeriodMs(): speed 0 crawls, speed 100 is as fast as the strip
	// can be repainted meaningfully.
	const uint32_t tick = millis() / std::max<uint32_t>(effectPeriodMs(command.effectSpeed), 1U);
	const uint8_t pixelCount = uint8_t(Config::kWs2812Count);

	// Sparkle: one pixel at a time lighting up and fading out, over a dim base. The
	// counters are per pixel so a spark lives for a few frames rather than one.
	if (mode == RgbMode::Sparkle) {
		for (uint8_t i = 0; i < Config::kWs2812Count; ++i)
			if (sparkle_[i] > 0) --sparkle_[i];
		sparkleRng_ ^= sparkleRng_ << 13;
		sparkleRng_ ^= sparkleRng_ >> 17;
		sparkleRng_ ^= sparkleRng_ << 5;
		if ((sparkleRng_ & 0x03) == 0 && pixelCount > 0)
			sparkle_[uint8_t(sparkleRng_ >> 9) % pixelCount] = 5;
	}

	// Breath: the whole strip rising and falling, one cycle every few seconds at speed 20.
	uint8_t breathPercent = 100;
	if (mode == RgbMode::Breath) {
		const uint8_t phase = uint8_t(tick * 6U);
		const uint8_t level = phase < 128 ? uint8_t(phase * 2) : uint8_t((255 - phase) * 2);
		breathPercent = uint8_t(uint16_t(level) * 100U / 255U);
	}

	// Chase: one key lit in the chosen colour walking around the ring.
	const uint8_t chasePos = uint8_t(tick % (Config::kKeypadLedCount ? Config::kKeypadLedCount : 1));

	for (uint8_t keyIndex = 0; keyIndex < Config::kKeypadLedCount; ++keyIndex) {
		uint32_t color = 0;
		const uint8_t ledIndex = Config::kKeyToLedIndex[keyIndex];

		switch (RgbMode(command.rgbMode)) {
			case RgbMode::Off:
				color = 0;
				break;
			case RgbMode::StaticColor:
				color = command.staticColor;
				break;
			case RgbMode::Effects: {
				const uint8_t hue = uint8_t(tick + ledIndex * 10);
				color = g_strip.gamma32(g_strip.ColorHSV(uint16_t(hue) * 256U));
				break;
			}
			case RgbMode::Wipe: {
				// The same wheel, but every pixel shares one hue: a colour that washes
				// across the whole strip instead of a gradient along it.
				const uint8_t hue = uint8_t(tick);
				color = g_strip.gamma32(g_strip.ColorHSV(uint16_t(hue) * 256U));
				break;
			}
			case RgbMode::Chase:
				color = keyIndex == chasePos ? command.staticColor : scaleColor(command.staticColor, 10);
				break;
			case RgbMode::Sparkle:
				color = (sparkle_[ledIndex] > 0) ? g_strip.gamma32(0x00ffffffUL)
								 : scaleColor(command.staticColor, 12);
				break;
			case RgbMode::Breath:
				color = scaleColor(command.staticColor, breathPercent);
				break;
			case RgbMode::Ripple:
				color = (rippleMask_ & uint16_t(1U << keyIndex)) ? 0x003040ffUL : 0x00000000UL;
				break;
			case RgbMode::ObsStatus: {
				// Per-key colours from the generator: the app edits them, a flash applies
				// them. Red base and green active are only the defaults.
				const bool active = (command.activeMask & uint16_t(1U << keyIndex)) != 0;
				const uint32_t base = g_paletteKnown ? g_palette.base[keyIndex % 16] : kObsKeyBaseColors[keyIndex % 16];
				const uint32_t hit = g_paletteKnown ? g_palette.active[keyIndex % 16] : kObsKeyActiveColors[keyIndex % 16];
				if (!active) {
					color = base;
				} else {
					// Action-colour blink (slave.keypad.blink_seconds): while the action is
					// active the key alternates between its active and base colours every
					// half period (250 ms for 0.5 s, 500 ms for 1 s). No blink time = solid
					// active. Inactive keys show the base colour and never blink.
					const uint16_t halfMs = Config::kKeypadBlinkHalfMs[keyIndex % 16];
					const bool activePhase = halfMs == 0 || ((millis() / halfMs) & 1U) == 0;
					color = activePhase ? hit : base;
				}
				break;
			}
		}

		color = scaleColor(color, command.powerLimitPercent);
		g_strip.setPixelColor(ledIndex, color);
	}

	g_strip.show();
}

void SlaveApp::updateRipple()
{
	if (rippleFrames_ == 0) {
		return;
	}

	--rippleFrames_;
	if (rippleFrames_ == 0) rippleMask_ = 0;
}

void SlaveApp::updateLinkLed()
{
	if (masterLinked_ && millis() - lastMasterSeenAt_ > Config::kSlaveTimeoutMs) {
		masterLinked_ = false;
	}

#ifdef LED_BUILTIN
	digitalWrite(LED_BUILTIN, masterLinked_ ? HIGH : LOW);
#endif
}

void SlaveApp::onPinsReceived(int length)
{
	SlavePinsPacket candidate {};
	uint8_t *dest = reinterpret_cast<uint8_t *>(&candidate);
	const size_t wanted = sizeof(candidate);
	for (size_t i = 0; i < wanted; ++i) {
		const int value = Wire.read();
		if (value < 0) {
			while (Wire.available()) Wire.read();
			return;
		}
		dest[i] = static_cast<uint8_t>(value);
	}
	while (Wire.available()) Wire.read();

	if (candidate.tag != kSlavePinsTag) return;
	// Refused, never repaired: a table the master would not accept either is not one
	// to build a board around.
	if (RebelDeckPins::validateSlavePins(candidate.pins) != RebelDeckPins::Result::Ok) return;

	const uint32_t irqState = save_and_disable_interrupts();
	for (size_t i = 0; i < kSlavePinsCount; ++i) pins_[i] = candidate.pins[i];
	pinsRevision_ = candidate.revision;
	restore_interrupts(irqState);

	applyPins();
	lastMasterSeenAt_ = millis();
	masterLinked_ = true;
	(void)length;
}

void SlaveApp::onPaletteReceived(int length)
{
	SlavePalettePacket candidate {};
	uint8_t *dest = reinterpret_cast<uint8_t *>(&candidate);
	for (size_t i = 0; i < sizeof(candidate); ++i) {
		const int value = Wire.read();
		if (value < 0) {
			while (Wire.available()) Wire.read();
			return;
		}
		dest[i] = static_cast<uint8_t>(value);
	}
	while (Wire.available()) Wire.read();

	if (candidate.tag != kSlavePaletteTag) return;
	if (candidate.half != kPaletteBaseHalf && candidate.half != kPaletteActiveHalf) return;

	uint32_t *table = (candidate.half == kPaletteActiveHalf) ? g_palette.active : g_palette.base;
	for (uint8_t key = 0; key < 16; ++key) {
		table[key] = (uint32_t(candidate.rgb[key * 3 + 0]) << 16) |
					 (uint32_t(candidate.rgb[key * 3 + 1]) << 8) |
					 uint32_t(candidate.rgb[key * 3 + 2]);
	}
	g_paletteKnown = true;
	lastMasterSeenAt_ = millis();
	masterLinked_ = true;
	(void)length;
}

void SlaveApp::onCommandReceived(int length)
{
	if (length == int(sizeof(SlavePalettePacket)) && Wire.available() == length) {
		onPaletteReceived(length);
		return;
	}
	if (length == int(sizeof(SlavePinsPacket)) && Wire.available() == length) {
		onPinsReceived(length);
		return;
	}
	if (length != sizeof(g_command) || Wire.available() != sizeof(g_command)) {
		while (Wire.available()) Wire.read();
		return;
	}

	SlaveCommandPacket candidate {};
	uint8_t *dest = reinterpret_cast<uint8_t *>(&candidate);
	for (size_t i = 0; i < sizeof(candidate); ++i) {
		const int value = Wire.read();
		if (value < 0) {
			while (Wire.available()) Wire.read();
			return;
		}
		dest[i] = static_cast<uint8_t>(value);
	}
	if (Wire.available()) {
		while (Wire.available()) Wire.read();
		return;
	}
	// A field this build cannot use must not bin the whole command: the mode, the
	// brightness and the mask arrive in the same packet, so rejecting it for a speed the
	// master allowed froze every one of them at once. Clamp instead.
	if (candidate.powerLimitPercent > 100) candidate.powerLimitPercent = 100;
	if (candidate.effectSpeed > kEffectSpeedMax) candidate.effectSpeed = kEffectSpeedMax;
	if (candidate.rgbMode > kRgbModeMax) candidate.rgbMode = uint8_t(RgbMode::StaticColor);

	const uint32_t irqState = save_and_disable_interrupts();
	g_command = candidate;
	restore_interrupts(irqState);
	lastMasterSeenAt_ = millis();
	masterLinked_ = true;
}

void SlaveApp::onDataRequested()
{
	lastMasterSeenAt_ = millis();
	masterLinked_ = true;

	SlaveStatePacket packet {};
	const uint32_t irqState = save_and_disable_interrupts();
	for (uint8_t i = 0; i < 3; ++i)
		packet.faders[i] = faderFiltered_[i];

	for (uint8_t i = 0; i < 6; ++i) {
		if (buttons_[i]) packet.buttonsMask |= uint8_t(1U << i);
	}

	for (uint8_t i = 0; i < 16; ++i) {
		if (keypad_[i]) packet.keypadMask |= uint16_t(1U << i);
	}

	packet.pinsRevision = pinsRevision_;
	packet.heartbeat = heartbeat_++;
	restore_interrupts(irqState);
	Wire.write(reinterpret_cast<const uint8_t *>(&packet), sizeof(packet));
}

} // namespace RebelDeck

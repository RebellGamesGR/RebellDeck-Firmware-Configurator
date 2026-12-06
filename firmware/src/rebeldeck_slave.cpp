#include "rebeldeck_slave.h"

#include <Adafruit_NeoPixel.h>
#include <Wire.h>
#include <hardware/sync.h>

#include <algorithm>
#include <string.h>

#include "rebeldeck_config.h"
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
	for (uint8_t i = 0; i < 3; ++i) {
		pinMode(Config::kSlaveFaderPins[i], INPUT);
		faderFiltered_[i] = analogRead(Config::kSlaveFaderPins[i]);
	}

	for (uint8_t i = 0; i < 6; ++i)
		pinMode(Config::kButtonPins[i], INPUT_PULLUP);

	// Unselected rows float: driving them HIGH can short through two held keys.
	for (uint8_t row : Config::kKeypadRowPins)
		pinMode(row, INPUT);

	for (uint8_t col : Config::kKeypadColPins)
		pinMode(col, INPUT_PULLUP);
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
		const uint16_t raw = analogRead(Config::kSlaveFaderPins[i]);
		faderFiltered_[i] = (faderFiltered_[i] * ((1U << Config::kFaderFilterShift) - 1U) + raw) >>
				    Config::kFaderFilterShift;
	}
}

void SlaveApp::readButtons()
{
	for (uint8_t i = 0; i < 6; ++i) {
		const bool reading = digitalRead(Config::kButtonPins[i]) == LOW;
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
	} else {
		scanKeypad();
	}
}

void SlaveApp::scanKeypad()
{
	uint16_t newMask = 0;

	for (uint8_t rowIndex = 0; rowIndex < 4; ++rowIndex) {
		const uint8_t row = Config::kKeypadRowPins[rowIndex];
		if (row == 255) continue; // an unassigned row is not a row
		// Set the output latch before enabling the driver; other rows stay INPUT.
		digitalWrite(row, LOW);
		pinMode(row, OUTPUT);
		delayMicroseconds(50);

		for (uint8_t colIndex = 0; colIndex < 4; ++colIndex) {
			const uint8_t col = Config::kKeypadColPins[colIndex];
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
				const uint8_t hue =
					uint8_t((millis() / std::max<uint8_t>(command.effectSpeed, 1)) + ledIndex * 10);
				color = g_strip.gamma32(g_strip.ColorHSV(uint16_t(hue) * 256U));
				break;
			}
			case RgbMode::Ripple:
				color = (rippleMask_ & uint16_t(1U << keyIndex)) ? 0x003040ffUL : 0x00000000UL;
				break;
			case RgbMode::ObsStatus:
				color = (command.activeMask & uint16_t(1U << keyIndex)) ? 0x0000ff00UL : 0x00ff0000UL;
				break;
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

void SlaveApp::onCommandReceived(int length)
{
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
	if (!isValidSlaveCommand(candidate)) return;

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

	packet.heartbeat = heartbeat_++;
	restore_interrupts(irqState);
	Wire.write(reinterpret_cast<const uint8_t *>(&packet), sizeof(packet));
}

} // namespace RebelDeck

#pragma once

#include <Arduino.h>
#include <stdint.h>

namespace RebelDeck {

class SlaveApp {
public:
	void setup();
	void loop();
	void onCommandReceived(int length);
	void onDataRequested();

private:
	void setupInputs();
	void setupI2c();
	void setupRgb();
	void setupLinkLed();
	void updateDebouncedState(bool reading, bool &rawState, bool &stableState, uint32_t &changedAt, uint16_t debounceMs);
	void updateLinkLed();
	void readFaders();
	void readButtons();
	void readKeypad();
	/** The matrix scan itself, separate so a build without a keypad compiles no
	 *  dead body after the gate (MSVC treats the unreachable rest as an error). */
	void scanKeypad();
	void renderRgb();
	void updateRipple();

private:
	uint16_t faderFiltered_[3] = {0};
	bool buttons_[6] = {false};
	bool keypad_[16] = {false};
	bool buttonRaw_[6] = {false};
	bool keypadRaw_[16] = {false};
	uint32_t buttonChangedAt_[6] = {0};
	uint32_t keypadChangedAt_[16] = {0};
	uint16_t lastKeypadMask_ = 0;
	uint16_t rippleMask_ = 0;
	uint8_t rippleFrames_ = 0;
	uint8_t heartbeat_ = 0;
	bool masterLinked_ = false;
	uint32_t lastMasterSeenAt_ = 0;
};

} // namespace RebelDeck

#include "rebeldeck_master.h"

#include <Adafruit_GFX.h>
#include <Adafruit_ST7789.h>
#include <Adafruit_TinyUSB.h>
#include <MIDI.h>
#include "rebeldeck_identity.h"
#include "rebeldeck_pins.h"
#include "rebeldeck_settings.h"
#include "rebeldeck_obs_colours.h"
#include "rebeldeck_telemetry.h"
#include <SPI.h>
#include <Wire.h>

#include <algorithm>
#include <stdio.h>
#include <string.h>

#include "rebeldeck_config.h"
#include "rebeldeck_contract.h"

namespace RebelDeck {

namespace {

MasterApp *g_master = nullptr;
Adafruit_USBD_MIDI g_usbMidi;
MIDI_CREATE_INSTANCE(Adafruit_USBD_MIDI, g_usbMidi, USBMIDI);
Adafruit_ST7789 g_tft(Config::kTftCsPin, Config::kTftDcPin, Config::kTftRstPin);

// Quadrature decode, one UI step per detent. The module on this board reports twenty
// pulses per revolution with four quadrant transitions per pulse, so reacting to raw
// channel-A edges moved the selection twice for every click of the knob.
// How long the button's level must hold before it counts. A push switch bounces for a
// few milliseconds, and turning a detented knob blips the switch briefly; 30 ms is
// longer than both and far shorter than any press a finger makes.
constexpr uint32_t kButtonDebounceMs = 30;

// The diagnostics page shows live counters; refreshing it faster than this turns the
// panel into a strobe rather than a readout.
constexpr uint32_t kDiagnosticsRefreshMs = 250;

constexpr int8_t kQuadratureTable[16] = {
	0, 1, -1, 0,
	-1, 0, 0, 1,
	1, 0, 0, -1,
	0, -1, 1, 0,
};

// An ISR has to be a free function, so it forwards to the one app instance.
void encoderEdgeIsr()
{
	if (g_master != nullptr) g_master->onEncoderEdge();
}

/** A fader wired the other way reads 127 with the slider at the bottom. */
bool faderIsInverted(uint8_t index)
{
	if (index < 3) return ::kBoard0FaderInvert[index];
	if (index < 6) return ::kBoard1FaderInvert[index - 3];
	return false;
}

uint8_t scaleAnalogToMidi(uint16_t value, uint16_t lowerBound, uint16_t upperBound)
{
	if (upperBound <= lowerBound) return 0;
	const uint16_t clamped = std::clamp<uint16_t>(value, lowerBound, upperBound);
	return uint8_t((uint32_t(clamped - lowerBound) * 127U) / uint32_t(upperBound - lowerBound));
}

[[maybe_unused]] uint16_t colorFromBool(bool state)
{
	return state ? ST77XX_GREEN : ST77XX_RED;
}

const char *rgbModeName(RgbMode mode)
{
	switch (mode) {
		case RgbMode::Off:
			return "Off";
		case RgbMode::StaticColor:
			return "Static";
		case RgbMode::Effects:
			return "Effects";
		case RgbMode::Ripple:
			return "Ripple";
		case RgbMode::ObsStatus:
			return "OBS";
		case RgbMode::Wipe:
			return "Wipe";
		case RgbMode::Chase:
			return "Chase";
		case RgbMode::Sparkle:
			return "Sparkle";
		case RgbMode::Breath:
			return "Breath";
		default:
			return "Unknown";
	}
}

const char *viewName(ViewId view)
{
	switch (view) {
		case ViewId::Mixer:
			return "Mixer";
		case ViewId::Status:
			return "Status";
		case ViewId::Detail:
			return "Detail";
		case ViewId::Diagnostics:
			return "Diag";
		default:
			return "Unknown";
	}
}

void onMidiNoteOn(byte channel, byte note, byte velocity)
{
	if constexpr (!::kFeatureMidiInput) return;
	if (g_master) g_master->handleNote(velocity > 0, channel, note, velocity);
}

void onMidiNoteOff(byte channel, byte note, byte velocity)
{
	if constexpr (!::kFeatureMidiInput) return;
	if (g_master) g_master->handleNote(false, channel, note, velocity);
}

void onMidiControlChange(byte channel, byte control, byte value)
{
	// The telemetry lease is diagnostic, like the identity handshake: a build with
	// MIDI input switched off must still be observable, or the flag silences the
	// channel that exists to diagnose it. Everything else stays gated.
	const bool telemetryControl =
		RebelDeckTelemetry::isTelemetryChannel(uint8_t(channel)) &&
		uint8_t(control) == RebelDeckTelemetry::kStartCc;
	// A pin write is configuration, not performance: it has to work on a build whose
	// MIDI input is switched off, or the editor could not repair that build.
	const bool pinControl = RebelDeckPins::isPinWriteControl(uint8_t(control));
	// Colours are configuration too: a build with MIDI input switched off still has to be
	// able to be told what to light up, or the editor silently does nothing.
	const bool colourControl = uint8_t(channel) == RebelDeckObsColours::kChannel &&
							   (RebelDeckObsColours::isReadControl(uint8_t(control)) ||
								RebelDeckObsColours::isWriteControl(uint8_t(control)));
	if constexpr (!::kFeatureMidiInput) {
		if (!telemetryControl && !pinControl && !colourControl) return;
	}
	if (g_master) g_master->handleControl(channel, control, value);
}

void onSysEx(byte *array, unsigned size)
{
	if (g_master) g_master->handleSysEx(reinterpret_cast<const uint8_t *>(array), size);
}

} // namespace

namespace {
/**
 * Write a SysEx frame as explicit USB MIDI packets.
 *
 * The library's SysEx path has to infer a code index per byte and, on this
 * hardware, what the host receives is a malformed short message instead of a
 * SysEx. Packets state the code index outright: 4 for three bytes that start or
 * continue one, 5/6/7 for a frame that ends with one, two or three.
 */

} // namespace

void MasterApp::setup()
{
	g_master = this;
	setupLinkLed();
	// The store first: every pin now comes from the table it holds, so reading the
	// inputs before it is seeded would drive and measure GP0.
	presetStore_.begin();
	paletteStore_.begin();
	applyPins(); // white LEDs, faders and the knob come from the stored table
	setupState();
	// The state has just been cleared, so the input seed has to happen after it.
	setupInputs();

	// Self-test is entered by holding the knob at boot so a deck with no MIDI can still
	// be exercised. It is sampled over the whole window rather than read once: the push
	// switch blips when the shaft moves, and one blip at power-up locked the deck into
	// diagnostics - where the strip is driven by the test pattern and ignores every
	// effect, which is exactly how it looked on the bench.
	selfTestMode_ = false;
	if constexpr (Config::kEncoderPresent) {
		if (RebelDeckPins::assigned(encoderButtonPin())) {
			bool heldTheWholeTime = true;
			const uint32_t startedAt = millis();
			while (millis() - startedAt < Config::kSelfTestBootHoldMs) {
				if (digitalRead(encoderButtonPin()) == HIGH) heldTheWholeTime = false;
				delay(5);
			}
			selfTestMode_ = heldTheWholeTime;
		}
	}
	setupDisplay();
	setupI2c();
	setupUsb();
	if constexpr (::kFeatureBootAnim) renderSplash();
}

void MasterApp::loop()
{
	const uint32_t loopStartUs = micros();
#ifdef TINYUSB_NEED_POLLING_TASK
	TinyUSBDevice.task();
#endif

	updateLocalFaders();
	updateEncoder();
	updateButtonHold();
	pollSlave();
	if (paletteSendPending_ && paletteDirty_ != 0) {
		if (sendPaletteToSlave()) paletteSendPending_ = paletteDirty_ != 0;
		else paletteSendPending_ = true;
	}
	readMidi();
	maybeAnnounceIdentity();
	maybeEmitTelemetry();
	pumpBurst();
	syncMidi();
	syncWhiteLeds();
	syncSlaveCommand();
	if (slaveOnline_ && millis() - lastSlaveSeenAt_ > Config::kSlaveTimeoutMs) {
		setSlaveOnline(false);
	}
	updateLinkLed();
	updateObservedLinkState();
	render();
	noteLoopDuration(micros() - loopStartUs);
}

void MasterApp::setupState()
{
	memset(&state_, 0, sizeof(state_));
	state_.selectedChannel = 0;
	state_.activeScene = 0;
	state_.live = false;
	state_.recording = false;
	state_.micMuted = false;
	memset(buttonPressed_, 0, sizeof(buttonPressed_));
	memset(keypadPressed_, 0, sizeof(keypadPressed_));
	memset(buttonHoldSince_, 0, sizeof(buttonHoldSince_));
	memset(buttonHoldMet_, 0, sizeof(buttonHoldMet_));
	memset(keypadHoldSince_, 0, sizeof(keypadHoldSince_));
	memset(keypadHoldMet_, 0, sizeof(keypadHoldMet_));
	memset(faderValid_, 0, sizeof(faderValid_));
	memset(physicalFaders_, 0, sizeof(physicalFaders_));
	memset(pickupArmed_, 0, sizeof(pickupArmed_));
	faderValid_[0] = true;
	faderValid_[1] = true;
	faderValid_[2] = true;
	selectedPresetSlot_ = presetStore_.data().lastPreset;
	// A deck that boots onto one fader looks like it failed to start: the six channels are
	// what the panel is for. The startup-view setting still applies when a preset is loaded,
	// but power-on is the mixer.
	applyCurrentPreset(false);
	state_.activeView = selfTestMode_ ? ViewId::Diagnostics : ViewId::Mixer;
	lastActivityAt_ = millis();
}

void MasterApp::applyCurrentPreset(bool applyStartupView)
{
	suppressHeldNotes();
	const PresetImage &preset = presetStore_.currentPreset();
	if (applyStartupView && !selfTestMode_) {
		// Two pages are gone: an old preset that remembered them starts on the mixer.
		const ViewId wanted = preset.startupView;
		state_.activeView = (wanted == ViewId::Detail) ? ViewId::Detail : ViewId::Mixer;
	}

	memset(state_.mute, 0, sizeof(state_.mute));
	memset(state_.keypad, 0, sizeof(state_.keypad));
	memset(pickupArmed_, 0, sizeof(pickupArmed_));
	state_.live = false;
	state_.recording = false;
	state_.micMuted = false;
	state_.activeScene = 0;
	resetFeedbackValidity();
	for (uint8_t i = 0; i < 6; ++i) {
		if (faderValid_[i]) state_.faders[i] = physicalFaders_[i];
	}

	slaveCommand_.brightness = preset.rgbBrightness;
	slaveCommand_.powerLimitPercent = preset.rgbPowerLimitPercent;
	slaveCommand_.rgbMode = uint8_t(preset.rgbMode);
	slaveCommand_.effectSpeed = preset.effectSpeed;
	slaveCommand_.activeMask = 0;
	slaveCommand_.staticColor = preset.staticColor;
	analogWrite(Config::kTftBacklightPin, preset.displayBrightness);
	selectedPresetSlot_ = presetStore_.data().lastPreset;
	markMidiDirty();
	needsFullRedraw_ = true;
}

void MasterApp::markMidiDirty()
{
	for (auto &value : lastSentFaders_) value = 0xff;
}

void MasterApp::setupUsb()
{
	if (!TinyUSBDevice.isInitialized()) {
		TinyUSBDevice.begin(0);
	}

	TinyUSBDevice.setManufacturerDescriptor(Config::kUsbManufacturer);
	TinyUSBDevice.setProductDescriptor(Config::kUsbProduct);
	TinyUSBDevice.setSerialDescriptor(Config::kUsbSerial);
	g_usbMidi.setStringDescriptor(Config::kUsbProduct);

#if REBELDECK_ENABLE_USB_SERIAL
	Serial.begin(115200);
#endif

	USBMIDI.begin(MIDI_CHANNEL_OMNI);
	// OBS feedback is input state, never a command to echo back to the plugin.
	USBMIDI.turnThruOff();
	USBMIDI.setHandleNoteOn(onMidiNoteOn);
	USBMIDI.setHandleNoteOff(onMidiNoteOff);
	USBMIDI.setHandleControlChange(onMidiControlChange);
	USBMIDI.setHandleSystemExclusive(onSysEx);

	if (TinyUSBDevice.mounted()) {
		TinyUSBDevice.detach();
		delay(10);
		TinyUSBDevice.attach();
	}
}

void MasterApp::setupDisplay()
{
	pinMode(Config::kTftBacklightPin, OUTPUT);
	analogWriteFreq(Config::kTftBacklightPwmHz);
	analogWriteRange(255);
	analogWrite(Config::kTftBacklightPin, presetStore_.currentPreset().displayBrightness);

	g_tft.init(Config::kTftWidth, Config::kTftHeight);
	g_tft.setRotation(Config::kTftRotation);
	g_tft.fillScreen(ST77XX_BLACK);
	g_tft.setTextWrap(false);
}

void MasterApp::setupI2c()
{
	Wire.setSDA(::kI2cSdaPin);
	Wire.setSCL(::kI2cSclPin);
	Wire.begin();
	Wire.setClock(Config::kI2cClock);
}

void MasterApp::setupInputs()
{
	analogReadResolution(12);
	for (uint8_t i = 0; i < Config::kMasterFaderCount; ++i) {
		const uint8_t pin = faderPin(i);
		if (!RebelDeckPins::assigned(pin)) continue;
		pinMode(pin, INPUT);
		localFaderFiltered_[i] = analogRead(pin);
		// Same funnel as the live scan: invert, taper, validity and the state update all
		// live in one place, so a change there cannot drift from the boot seed.
		processPhysicalFader(i, localFaderFiltered_[i], Config::kMasterFaderMin[i],
				     Config::kMasterFaderMax[i]);
	}

	if constexpr (Config::kEncoderPresent) {
		if (RebelDeckPins::assigned(encoderPinA())) pinMode(encoderPinA(), INPUT_PULLUP);
		if (RebelDeckPins::assigned(encoderPinB())) pinMode(encoderPinB(), INPUT_PULLUP);
		if (RebelDeckPins::assigned(encoderButtonPin())) pinMode(encoderButtonPin(), INPUT_PULLUP);
		if (encoderFitted())
			encoderState_ = uint8_t((digitalRead(encoderPinA()) == HIGH ? 2 : 0) |
						(digitalRead(encoderPinB()) == HIGH ? 1 : 0));
		encoderAccum_ = 0;
		// encoderButtonPrev_ means "was released", which is what the press and release
		// branches test; the debounce state means "is pressed", which is the level.
		const bool seededPressed = digitalRead(encoderButtonPin()) == LOW;
		encoderButtonRaw_ = seededPressed;
		encoderButtonStable_ = seededPressed;
		encoderButtonPrev_ = !seededPressed;
		encoderButtonRawChangedAt_ = millis();
		attachEncoderInterrupts();
	}
}

void MasterApp::setupLinkLed()
{
#ifdef LED_BUILTIN
	pinMode(LED_BUILTIN, OUTPUT);
	digitalWrite(LED_BUILTIN, LOW);
#endif
}

void MasterApp::updateLinkLed()
{
#ifdef LED_BUILTIN
	digitalWrite(LED_BUILTIN, slaveOnline_ ? HIGH : LOW);
#endif
}

void MasterApp::processPhysicalFader(uint8_t index, uint16_t rawValue, uint16_t lowerBound, uint16_t upperBound)
{
	uint8_t midi = scaleAnalogToMidi(rawValue, lowerBound, upperBound);
	if (faderIsInverted(index)) midi = uint8_t(127 - midi);
	// One curve, and it is the fader's own: the deck sends the position it measures and
	// leaves the shaping to whoever consumes it. Loudness belongs to the app on the other
	// end - the OBS export asks the plugin for decibels - and a second curve here would be
	// applied on top of that one.
	// A fader resting between two steps dithers across the boundary: measured on a real
	// deck, fader three sent 358 messages in three minutes while nobody touched it, and
	// every one of them also moved the OBS source by a thousandth. A one-count step is not
	// a decision, so it is ignored - the ends of the travel excepted, or a fader could
	// never reach silence or full scale.
	const bool hadSample = faderValid_[index];
	if (hadSample && midi != 0 && midi != 127 && midi != physicalFaders_[index] &&
	    abs(int(midi) - int(physicalFaders_[index])) < 2)
		midi = physicalFaders_[index];

	const uint8_t previous = physicalFaders_[index];
	physicalFaders_[index] = midi;
	faderValid_[index] = true;

	if (pickupArmed_[index]) {
		const uint8_t target = state_.faders[index];
		const bool crossed = hadSample && ((previous < target && midi >= target) ||
						(previous > target && midi <= target));
		if (crossed || abs(int(midi) - int(target)) <= Config::kFaderPickupThreshold) {
			pickupArmed_[index] = false;
			state_.faders[index] = midi;
			needsFullRedraw_ = true;
		}
		return;
	}

	if (abs(int(midi) - int(state_.faders[index])) >= Config::kFaderThreshold) {
		state_.faders[index] = midi;
		needsFullRedraw_ = true;
	}
}

void MasterApp::updateLocalFaders()
{
	for (uint8_t i = 0; i < Config::kMasterFaderCount; ++i) {
		const uint8_t pin = faderPin(i);
		// Unassigned is not zero: pin 255 reads garbage here, and a phantom fader that
		// jitters is worse than none.
		if (!RebelDeckPins::assigned(pin)) continue;
		const uint16_t raw = analogRead(pin);
		localFaderFiltered_[i] = (localFaderFiltered_[i] * ((1U << Config::kFaderFilterShift) - 1U) + raw) >>
					 Config::kFaderFilterShift;
		if (localFaderFiltered_[i] < faderMin_[i]) faderMin_[i] = localFaderFiltered_[i];
		if (localFaderFiltered_[i] > faderMax_[i]) faderMax_[i] = localFaderFiltered_[i];
		processPhysicalFader(i, localFaderFiltered_[i], Config::kMasterFaderMin[i], Config::kMasterFaderMax[i]);
	}
}

void MasterApp::updateEncoder()
{
	// No encoder fitted: nothing to read, and pin 255 reads low forever, which the
	// quadrature table would interpret as endless rotation.
	if constexpr (!Config::kEncoderPresent) return;
	// The table can unassign it at runtime, and pin 255 reads LOW for ever, which the
	// quadrature table turns into endless rotation in one direction.
	if (!encoderFitted()) return;
	// kFeatureEncoderNav off: the knob is a mechanical part that is not wired to
	// the UI, so its edges are ignored rather than half-tracked.
	if constexpr (!::kFeatureEncoderNav) return;
	int accumulator;
	if (encoderInterrupts_) {
		// Every transition was decoded as it happened; take what the interrupt
		// collected and leave it empty. Sampling here instead lost detents: one click
		// is four edges inside a couple of milliseconds, and this loop spends longer
		// than that drawing the screen.
		noInterrupts();
		accumulator = int(encoderAccum_) + int(encoderEdgeAccum_);
		encoderEdgeAccum_ = 0;
		interrupts();
	} else {
		// No edge interrupt - a host build, or a pin that cannot take one: sample.
		const uint8_t state = uint8_t((digitalRead(encoderPinA()) == HIGH ? 2 : 0) |
					      (digitalRead(encoderPinB()) == HIGH ? 1 : 0));
		if (state == encoderState_) return;
		accumulator = int(encoderAccum_) + kQuadratureTable[(encoderState_ << 2) | state];
		encoderState_ = state;
	}
	if (accumulator > int8_t(2 * Config::kEncoderQuadrantsPerDetent))
		accumulator = int8_t(2 * Config::kEncoderQuadrantsPerDetent);
	if (accumulator < -int8_t(2 * Config::kEncoderQuadrantsPerDetent))
		accumulator = -int8_t(2 * Config::kEncoderQuadrantsPerDetent);

	// A detent normally costs four quadrants; the first one after a reversal costs
	// three, because the corner itself ate one.
	int8_t detents = 0;
	int threshold = int(Config::kEncoderQuadrantsPerDetent);
	if (reversalArmed_ && threshold > 1) --threshold;
	while (accumulator >= threshold) {
		accumulator -= threshold;
		++detents;
		threshold = int(Config::kEncoderQuadrantsPerDetent);
	}
	while (accumulator <= -threshold) {
		accumulator += threshold;
		--detents;
		threshold = int(Config::kEncoderQuadrantsPerDetent);
	}
	encoderAccum_ = int8_t(accumulator);
	if (detents != 0) {
		lastDetentSign_ = detents > 0 ? int8_t(1) : int8_t(-1);
		reversalArmed_ = false;
	}
	if (detents == 0) return;
	lastEncoderDetentAt_ = millis();
	// Telemetry reports what the knob did, including while a menu is open: the menu
	// is UI, the knob is hardware, and the live view is about the hardware.
	const int turns = int(telemetryTurns_) + detents;
	telemetryTurns_ = int16_t(turns > 127 ? 127 : (turns < -127 ? -127 : turns));
	lastActivityAt_ = millis();

	if (menuOpen_) {
		handleMenuRotation(detents);
	} else if (keypadMapOpen_) {
		stepKeypadCursor(detents);
	} else if (!showingDiagnostics()) {
		// The knob is a selector now: turning it walks the six channels, on either page.
		// Flipping views with it was a poor use of the one pleasant control on the deck,
		// and it made the bring-up page a single careless turn away.
		stepChannel(detents);
	}
}

void MasterApp::updateButtonHold()
{
	if constexpr (!Config::kEncoderPresent) return;
	const bool raw = RebelDeckPins::assigned(encoderButtonPin()) &&
			 digitalRead(encoderButtonPin()) == LOW;
	if (raw != encoderButtonRaw_) {
		// The level just moved: restart the clock. Until it holds, it means nothing.
		encoderButtonRaw_ = raw;
		encoderButtonRawChangedAt_ = millis();
	}
	if (encoderButtonStable_ != encoderButtonRaw_ &&
	    millis() - encoderButtonRawChangedAt_ >= kButtonDebounceMs) {
		encoderButtonStable_ = encoderButtonRaw_;
	}
	const bool pressed = encoderButtonStable_;
	if (pressed) lastActivityAt_ = millis();

	// Leave diagnostics on a press. Without this the only way out was to power-cycle
	// without holding the knob, which is a poor thing to ask of a user whose deck just
	// booted into the wrong mode.
	if (selfTestMode_) {
		if (pressed && encoderButtonPrev_) {
			selfTestMode_ = false;
			encoderButtonPrev_ = false;
			needsFullRedraw_ = true;
		}
		return;
	}

	if (pressed && encoderButtonPrev_) {
		// A detented shaft squeezes the push switch closed in passing. If the knob has just
		// moved, this level change is that squeeze and not a decision: the release that
		// follows must not act on it.
		encoderPressIgnored_ = (millis() - lastEncoderDetentAt_ < Config::kEncoderTurnQuietMs);
		encoderPressStartedAt_ = millis();
		encoderLongPressFired_ = false;
		encoderButtonPrev_ = false;
		return;
	}

	// kFeatureDisplayMenu off: the long press opens nothing, so the knob only
	// cycles views.
	if constexpr (::kFeatureDisplayMenu) {
		if (pressed && !encoderButtonPrev_ && !encoderLongPressFired_ && !encoderPressIgnored_ &&
		    millis() - encoderPressStartedAt_ >= Config::kLongPressMs) {
			if (diagnosticsPageOpen_ || keypadMapOpen_) {
				diagnosticsPageOpen_ = false;
				keypadMapOpen_ = false;
				state_.activeView = ViewId::Mixer;
				encoderLongPressFired_ = true;
				needsFullRedraw_ = true;
				return;
			}
			menuOpen_ = !menuOpen_;
			menuEditing_ = false;
			encoderLongPressFired_ = true;
			needsFullRedraw_ = true;
			return;
		}
	}

	if (!pressed && !encoderButtonPrev_) {
		if (encoderPressIgnored_) {
			encoderPressIgnored_ = false;
			encoderButtonPrev_ = true;
			return;
		}
		if (!encoderLongPressFired_ &&
		    millis() - encoderPressStartedAt_ < Config::kEncoderClickHoldMs) {
			// Not held long enough to be a decision: the shaft settling, not a press.
			encoderButtonPrev_ = true;
			return;
		}
		if (!encoderLongPressFired_) {
			if (diagnosticsPageOpen_ || keypadMapOpen_) {
				diagnosticsPageOpen_ = false;
				keypadMapOpen_ = false;
				state_.activeView = ViewId::Mixer;
				needsFullRedraw_ = true;
			} else if (!menuOpen_) {
				toggleFocus();
			} else {
				handleMenuClick();
			}
		}
		encoderButtonPrev_ = true;
	}
}

void MasterApp::pollSlave()
{
	if (millis() - lastSlavePollAt_ < Config::kSlavePollMs) return;
	lastSlavePollAt_ = millis();
	const bool wasSlaveOnline = slaveOnline_;

	// The slave echoes the pin-table signature it is using. While it disagrees with
	// ours it gets the table instead of a command: one poll of frozen brightness is
	// cheaper than a board driving pins nobody asked for.
	uint8_t txStatus = 0;
	if (slaveState_.pinsRevision != presetStore_.pinsSignature()) {
		SlavePinsPacket pins {};
		pins.tag = kSlavePinsTag;
		pins.revision = presetStore_.pinsSignature();
		RebelDeckPins::packSlavePins(presetStore_.pins(), pins.pins);
		Wire.beginTransmission(Config::kI2cAddress);
		Wire.write(reinterpret_cast<const uint8_t *>(&pins), sizeof(pins));
		txStatus = Wire.endTransmission();
	} else {
		Wire.beginTransmission(Config::kI2cAddress);
		Wire.write(reinterpret_cast<const uint8_t *>(&slaveCommand_), sizeof(slaveCommand_));
		txStatus = Wire.endTransmission();
	}
	if (txStatus != 0) {
		++slavePollErrors_;
		if (millis() - lastSlaveSeenAt_ > Config::kSlaveTimeoutMs) setSlaveOnline(false);
		return;
	}

	const int requested = Wire.requestFrom(int(Config::kI2cAddress), int(sizeof(slaveState_)));
	if (requested != sizeof(slaveState_) || Wire.available() != sizeof(slaveState_)) {
		++slavePollErrors_;
		if (millis() - lastSlaveSeenAt_ > Config::kSlaveTimeoutMs) setSlaveOnline(false);
		return;
	}

	uint8_t *dest = reinterpret_cast<uint8_t *>(&slaveState_);
	for (size_t i = 0; i < sizeof(slaveState_); ++i)
		dest[i] = Wire.read();

	lastSlaveSeenAt_ = millis();
	setSlaveOnline(true);
	if (!wasSlaveOnline) needsFullRedraw_ = true;
	// A keypad or button press on the slave is user activity too, so it wakes a
	// blanked panel — that board has no other way to touch the master.
	if (slaveState_.buttonsMask || slaveState_.keypadMask) lastActivityAt_ = millis();
	if (slaveState_.heartbeat != lastSlaveHeartbeat_) lastSlaveHeartbeat_ = slaveState_.heartbeat;

	for (uint8_t i = 0; i < 3; ++i) {
		processPhysicalFader(i + 3, slaveState_.faders[i], Config::kSlaveFaderMin[i], Config::kSlaveFaderMax[i]);
		faderValid_[i + 3] = true;
	}

	for (uint8_t i = 0; i < 6; ++i) {
		buttonPressed_[i] = (slaveState_.buttonsMask >> i) & 0x01;
		state_.buttons[i] = buttonPressed_[i];
	}

	// A press is reported and nothing more. The lamps show what OBS says they should show:
	// a key that lit itself on press contradicted the feedback for every binding whose state
	// comes from elsewhere, a mute among them.
	bool keypadMoved = false;
	for (uint8_t i = 0; i < 16; ++i) {
		const bool pressed = (slaveState_.keypadMask >> i) & 0x01;
		if (pressed != keypadPressed_[i]) keypadMoved = true;
		keypadPressed_[i] = pressed;
	}
	if (keypadMoved) needsFullRedraw_ = true;

	requestDiagnosticsRepaint();
}

void MasterApp::requestDiagnosticsRepaint()
{
	if (!showingDiagnostics()) return;
	// Repainting on every slave poll strobed the panel: thirty-odd text runs after a
	// clear, over a software SPI bus, at thirty frames a second. Four times a second
	// still reads as live and stays legible.
	if (millis() - lastDiagnosticsRepaintAt_ < kDiagnosticsRefreshMs) return;
	lastDiagnosticsRepaintAt_ = millis();
	needsFullRedraw_ = true;
}

void MasterApp::setSlaveOnline(bool online)
{
	if (slaveOnline_ == online) return;
	if (!online) {
		suppressHeldNotes();
		memset(buttonPressed_, 0, sizeof(buttonPressed_));
		memset(keypadPressed_, 0, sizeof(keypadPressed_));
		memset(buttonHoldSince_, 0, sizeof(buttonHoldSince_));
		memset(buttonHoldMet_, 0, sizeof(buttonHoldMet_));
		memset(keypadHoldSince_, 0, sizeof(keypadHoldSince_));
		memset(keypadHoldMet_, 0, sizeof(keypadHoldMet_));
		memset(state_.buttons, 0, sizeof(state_.buttons));
		for (uint8_t i = 3; i < 6; ++i) faderValid_[i] = false;
	}
	slaveOnline_ = online;
	if (online) {
		// A slave that has just come up holds whatever the compiled tables say. It is told
		// the palette once the link exists, but from the loop and not from the poll: the poll
		// has a command to deliver and a palette packet would take its place.
		paletteDirty_ = 0x03;
		paletteSendPending_ = true;
	}
	needsFullRedraw_ = true;
}

void MasterApp::readMidi()
{
	// The byte pump is transport and runs whatever kFeatureMidiInput says: the flag
	// decides, in the callbacks, whether note and CC feedback is applied.
	if (millis() - lastMidiReadAt_ < Config::kMidiReadMs) return;
	lastMidiReadAt_ = millis();

	// Packets, not bytes. On a USB MIDI device the transport's stream API returns
	// the payload with the leading F0 stripped, because the packet's code index
	// already said a SysEx had started — so a MIDI library reading that stream can
	// never parse an incoming SysEx. The request would arrive as "7D 52 44 01 F7",
	// look like stray data with no status, and be dropped in silence. Reassembling
	// from packets is what makes the deck answer at all.
	uint8_t packet[4];
	for (uint8_t i = 0; i < 64 && g_usbMidi.readPacket(packet); ++i)
	{
		switch (packet[0] & 0x0f)
		{
		case 0x04: // SysEx starts or continues, three bytes
			if (sysexLength_ == 0) sysexBuffer_[sysexLength_++] = 0xf0;
			appendSysExByte(packet[1]);
			appendSysExByte(packet[2]);
			appendSysExByte(packet[3]);
			break;
		case 0x05: appendSysExByte(packet[1]); break;
		case 0x06: appendSysExByte(packet[1]); appendSysExByte(packet[2]); break;
		case 0x07: appendSysExByte(packet[1]); appendSysExByte(packet[2]); appendSysExByte(packet[3]); break;
		case 0x08: onMidiNoteOff((packet[1] & 0x0f) + 1, packet[2], packet[3]); break;
		case 0x09: onMidiNoteOn((packet[1] & 0x0f) + 1, packet[2], packet[3]); break;
		case 0x0b: onMidiControlChange((packet[1] & 0x0f) + 1, packet[2], packet[3]); break;
		default: break; // program change, pitch bend, aftertouch: not used
		}
	}
}

void MasterApp::appendSysExByte(uint8_t byte)
{
	if (sysexLength_ >= sizeof(sysexBuffer_))
	{
		sysexLength_ = 0; // malformed: a message longer than the buffer is dropped
		return;
	}
	sysexBuffer_[sysexLength_++] = byte;
	if (byte != 0xf7) return;
	if (g_master) g_master->handleSysEx(sysexBuffer_, sysexLength_);
	sysexLength_ = 0;
}

bool MasterApp::handleSysEx(const uint8_t *data, size_t size)
{
	if (RebelDeckIdentity::isIdentityRequest(data, size)) {
		sendIdentityReply();
		return true;
	}
	const size_t payloadAt = RebelDeckPins::writePayloadOffset(data, size);
	if (payloadAt != size_t(-1)) {
		handlePinWrite(data + payloadAt, RebelDeckPins::payloadLengthIn(data, size, payloadAt));
		return true;
	}
	return false;
}

void MasterApp::handlePinWrite(const uint8_t *payload, size_t size)
{
	using namespace RebelDeckPins;
	PinTable candidate {};
	uint32_t revision = 0;
	Result result = decode(payload, size, candidate, revision);
	if (result == Result::Ok) result = validate(candidate, revision);
	if (result == Result::Ok) {
		// Nothing is written until the whole table has been accepted: a half-applied
		// pin map is a board that half-works, which is harder to diagnose than one
		// that stayed as it was.
		presetStore_.pins() = candidate;
		if (!presetStore_.save()) result = Result::SaveFailed;
	}
	if (result == Result::Ok) applyPins();
	sendPinWriteAck(uint8_t(result));
}

void MasterApp::handlePinControl(uint8_t control, uint8_t value)
{
	using namespace RebelDeckPins;
	if (control == kReadControl) {
		if (value >= 64) sendPinTable();
		return;
	}

	if (control == kStartControl) {
		if (value >= 64) {
			pinWriteActive_ = true;
			pinWriteLength_ = 0;
			return;
		}
		// The end marker is what asks for the table to be applied: nothing is validated
		// or stored while the bytes are still arriving.
		if (!pinWriteActive_) return;
		pinWriteActive_ = false;
		const uint8_t length = pinWriteLength_;
		pinWriteLength_ = 0;
		if (length == uint8_t(kCcPayloadBytes)) handlePinWrite(pinWriteBuffer_, length);
		else sendPinWriteAck(uint8_t(Result::BadLength));
		return;
	}

	if (control != kDataControl || !pinWriteActive_) return;
	if (pinWriteLength_ >= kCcPayloadBytes) {
		// More bytes than a table holds: the frame is not one this deck can trust.
		pinWriteActive_ = false;
		pinWriteLength_ = 0;
		sendPinWriteAck(uint8_t(Result::BadLength));
		return;
	}
	pinWriteBuffer_[pinWriteLength_++] = value & 0x7F;
}

void MasterApp::handleSettingsControl(uint8_t control, uint8_t value)
{
	using namespace RebelDeckSettings;
	if (control == kReadControl) {
		if (value >= 64) sendSettings();
		return;
	}

	if (control == kStartControl) {
		if (value >= 64) {
			settingsWriteActive_ = true;
			settingsLength_ = 0;
			return;
		}
		// Nothing is applied while the bytes are still arriving; the end marker is what
		// asks for it, and only a complete, checksummed frame is believed.
		if (!settingsWriteActive_) return;
		settingsWriteActive_ = false;
		const uint8_t length = settingsLength_;
		settingsLength_ = 0;
		if (length == uint8_t(kPayloadBytes)) handleSettingsWrite(settingsBuffer_, length);
		else sendSettingsAck(uint8_t(Result::BadLength));
		return;
	}

	if (control != kDataControl || !settingsWriteActive_) return;
	if (settingsLength_ >= kPayloadBytes) {
		settingsWriteActive_ = false;
		settingsLength_ = 0;
		sendSettingsAck(uint8_t(Result::BadLength));
		return;
	}
	settingsBuffer_[settingsLength_++] = value & 0x7F;
}

void MasterApp::handleSettingsWrite(const uint8_t *payload, size_t size)
{
	using namespace RebelDeckSettings;
	if (size != kPayloadBytes) {
		sendSettingsAck(uint8_t(Result::BadLength));
		return;
	}
	if (checksum(payload) != payload[kPayloadBytes - 1]) {
		sendSettingsAck(uint8_t(Result::BadChecksum));
		return;
	}
	if (!valid(payload)) {
		sendSettingsAck(uint8_t(Result::OutOfRange));
		return;
	}

	// The slot field says which of the four profiles the frame is about; the command says
	// what to do with it. Loading replaces everything, so it happens first and the rest of
	// the payload is ignored - the values in a load frame belong to the preset being left.
	const uint8_t wantedSlot = uint8_t(payload[uint8_t(Field::PresetSlot)] - 1);
	const SettingsCommand command = SettingsCommand(payload[uint8_t(Field::Command)]);
	if (command == SettingsCommand::LoadSlot && wantedSlot < Config::kPresetCount) {
		selectedPresetSlot_ = wantedSlot;
		presetStore_.loadPreset(wantedSlot);
		presetStore_.setLastPreset(wantedSlot);
		presetStore_.data().reserved = payload[uint8_t(Field::ScreenSleepMinutes)];
		applyCurrentPreset(true);
		const bool loaded = presetStore_.save();
		needsFullRedraw_ = true;
		sendSettingsAck(uint8_t(loaded ? Result::Ok : Result::SaveFailed));
		return;
	}

	presetStore_.data().reserved = payload[uint8_t(Field::ScreenSleepMinutes)];

	PresetImage &preset = presetStore_.currentPreset();
	preset.midiMap.channel = payload[uint8_t(Field::MidiChannel)];
	preset.startupView = ViewId(payload[uint8_t(Field::StartupView)]);
	preset.displayBrightness = percentToLevel(payload[uint8_t(Field::DisplayBrightnessPercent)]);
	preset.rgbBrightness = percentToLevel(payload[uint8_t(Field::RgbBrightnessPercent)]);
	preset.rgbPowerLimitPercent = payload[uint8_t(Field::RgbPowerLimitPercent)];
	preset.rgbMode = RgbMode(payload[uint8_t(Field::RgbMode)]);
	preset.effectSpeed = payload[uint8_t(Field::EffectSpeed)];
	// A data byte holds seven bits, so a channel travels 0-127 and is stretched to the
	// 0-255 the strip uses. Without the stretch every colour would arrive at half.
	const auto channel8 = [](uint8_t value) { return uint8_t(uint16_t(value & 0x7F) * 255U / 127U); };
	preset.staticColor = (uint32_t(channel8(payload[uint8_t(Field::ColorR)])) << 16) |
			     (uint32_t(channel8(payload[uint8_t(Field::ColorG)])) << 8) |
			     uint32_t(channel8(payload[uint8_t(Field::ColorB)]));

	// The LED path reads the preset every pass, so the change is visible at once; the
	// backlight and the slave's strip values have to be pushed.
	analogWrite(Config::kTftBacklightPin, preset.displayBrightness);
	slaveCommand_.brightness = preset.rgbBrightness;
	slaveCommand_.powerLimitPercent = preset.rgbPowerLimitPercent;
	slaveCommand_.rgbMode = uint8_t(preset.rgbMode);
	slaveCommand_.effectSpeed = preset.effectSpeed;
	// Saving writes the values just applied into the chosen slot, and makes it the one in
	// use: the same two things the deck's own Save Preset does.
	if (command == SettingsCommand::SaveSlot && wantedSlot < Config::kPresetCount) {
		presetStore_.data().presets[wantedSlot] = preset;
		presetStore_.setLastPreset(wantedSlot);
		selectedPresetSlot_ = wantedSlot;
	}
	const bool saved = presetStore_.save();
	needsFullRedraw_ = true;
	sendSettingsAck(uint8_t(saved ? Result::Ok : Result::SaveFailed));
}

void MasterApp::sendSettings()
{
	using namespace RebelDeckSettings;
	const PresetImage &preset = presetStore_.currentPreset();
	uint8_t payload[kPayloadBytes] = {};
	payload[uint8_t(Field::MidiChannel)] = preset.midiMap.channel;
	payload[uint8_t(Field::StartupView)] = uint8_t(preset.startupView);
	payload[uint8_t(Field::DisplayBrightnessPercent)] = levelToPercent(preset.displayBrightness);
	payload[uint8_t(Field::RgbBrightnessPercent)] = levelToPercent(preset.rgbBrightness);
	payload[uint8_t(Field::RgbPowerLimitPercent)] = preset.rgbPowerLimitPercent;
	payload[uint8_t(Field::RgbMode)] = uint8_t(preset.rgbMode);
	payload[uint8_t(Field::EffectSpeed)] = preset.effectSpeed;
	const auto channel7 = [](uint32_t value) { return uint8_t(value * 127U / 255U) & 0x7F; };
	payload[uint8_t(Field::ColorR)] = channel7((preset.staticColor >> 16) & 0xFF);
	payload[uint8_t(Field::ColorG)] = channel7((preset.staticColor >> 8) & 0xFF);
	payload[uint8_t(Field::ColorB)] = channel7(preset.staticColor & 0xFF);
	payload[uint8_t(Field::ScreenSleepMinutes)] = presetStore_.data().reserved;
	payload[uint8_t(Field::PresetSlot)] = uint8_t(presetStore_.data().lastPreset + 1);
	payload[uint8_t(Field::Command)] = uint8_t(SettingsCommand::None);
	payload[kPayloadBytes - 1] = checksum(payload);

	// The marker restarts the host's buffer, so one lost message costs one reply. Queued
	// like the other replies: a burst written straight into the FIFO loses packets.
	queueControl(kReadControl, 0x7F);
	for (size_t i = 0; i < kPayloadBytes; ++i) queueControl(kByteControl, uint8_t(payload[i] & 0x7F));
}

void MasterApp::sendSettingsAck(uint8_t status)
{
	// Sent three times, like the pin acknowledgement: one CC can be lost and the host
	// has no way to ask again.
	for (uint8_t i = 0; i < 3; ++i)
		queueControl(RebelDeckSettings::kAckControl, uint8_t(status & 0x7F));
}

void MasterApp::queuePacket(const uint8_t packet[4])
{
	if (burst_.sent >= burst_.length) {
		// Nothing outstanding: this reply becomes the burst.
		burst_.length = 0;
		burst_.sent = 0;
	}
	if (burst_.length >= OutBurst::kCapacity) return;
	for (uint8_t i = 0; i < 4; ++i) burst_.packets[burst_.length][i] = packet[i];
	++burst_.length;
}

void MasterApp::queueControl(uint8_t control, uint8_t value)
{
	const uint8_t packet[4] = {0x0b, 0xbf, control, value};
	queuePacket(packet);
}

void MasterApp::queueSysEx(const uint8_t *frame, size_t size)
{
	for (size_t i = 0; i < size; i += 3) {
		const uint8_t remaining = uint8_t(size - i);
		const uint8_t count = remaining > 3 ? 3 : remaining;
		uint8_t codeIndex;
		if (i == 0) codeIndex = 4; // starts with F0, three bytes
		else if (count == 3) codeIndex = 4;
		else codeIndex = count == 2 ? 6 : 5;
		if (i > 0 && i + count == size) codeIndex = count == 3 ? 7 : (count == 2 ? 6 : 5);
		uint8_t packet[4] = {codeIndex, 0, 0, 0};
		for (uint8_t k = 0; k < count; ++k) packet[1 + k] = frame[i + k];
		queuePacket(packet);
	}
}

void MasterApp::pumpBurst()
{
	// Four packets a loop: at the deck's loop rate that is thousands a second, which is
	// faster than the host drains them, and it leaves the loop doing its real work between
	// batches instead of blocking for twenty milliseconds inside a MIDI callback.
	uint8_t budget = 4;
	while (burst_.sent < burst_.length && budget-- > 0) {
		if (!g_usbMidi.writePacket(burst_.packets[burst_.sent])) return; // FIFO full: next loop
		++burst_.sent;
	}
}

void MasterApp::sendPinTable()
{
	using namespace RebelDeckPins;
	uint8_t payload[kCcPayloadBytes] = {};
	encode(presetStore_.pins(), uint32_t(REBELDECK_CONFIG_REVISION), payload);

	queueControl(kReadControl, 0x7f); // start marker: the host throws away anything before it
	for (uint8_t i = 0; i < kCcPayloadBytes; ++i)
		queueControl(kTableByteControl, uint8_t(payload[i] & 0x7f));
}

void MasterApp::writeObsColourKey(uint8_t key, bool activeHalf, uint32_t rgb)
{
	if (key >= 16) return;
	paletteStore_.setKey(key, activeHalf, rgb);
	// The slave renders it, so it has to be told. Both halves are cheap enough that a
	// single key edit only needs its own half resent.
	paletteDirty_ |= activeHalf ? 0x02 : 0x01;
	if (slaveOnline_) paletteSendPending_ = true;
}

void MasterApp::handleObsColourWrite(uint8_t control, uint8_t value)
{
	using namespace RebelDeckObsColours;
	if (control == kSelectControl) {
		const uint8_t index = uint8_t(value & 0x3f);
		if (index >= 32) {
			colourWriteKey_ = -1;
			return;
		}
		colourWriteKey_ = int8_t(index);
		colourWriteCount_ = 0;
		return;
	}
	if (colourWriteKey_ < 0 || colourWriteCount_ >= 6) return;
	colourWriteNibbles_[colourWriteCount_++] = uint8_t(value & 0x0f);
	if (colourWriteCount_ < 6) return;

	auto byte = [&](uint8_t at) {
		return uint8_t((colourWriteNibbles_[at] << 4) | colourWriteNibbles_[at + 1]);
	};
	const uint32_t rgb = (uint32_t(byte(0)) << 16) | (uint32_t(byte(2)) << 8) | uint32_t(byte(4));
	const uint8_t index = uint8_t(colourWriteKey_);
	colourWriteKey_ = -1;
	colourWriteCount_ = 0;
	writeObsColourKey(uint8_t(index & 0x0f), index >= 16, rgb);
}

bool MasterApp::sendPaletteToSlave()
{
	uint8_t half = 0;
	if (paletteDirty_ & 0x01) {
		half = kPaletteBaseHalf;
		paletteDirty_ &= uint8_t(~0x01);
	} else if (paletteDirty_ & 0x02) {
		half = kPaletteActiveHalf;
		paletteDirty_ &= uint8_t(~0x02);
	} else {
		return false;
	}

	SlavePalettePacket packet {};
	packet.tag = kSlavePaletteTag;
	packet.half = half;
	const uint32_t *table = (half == kPaletteActiveHalf) ? paletteStore_.palette().active
														 : paletteStore_.palette().base;
	for (uint8_t key = 0; key < 16; ++key) {
		packet.rgb[key * 3 + 0] = uint8_t((table[key] >> 16) & 0xff);
		packet.rgb[key * 3 + 1] = uint8_t((table[key] >> 8) & 0xff);
		packet.rgb[key * 3 + 2] = uint8_t(table[key] & 0xff);
	}
	Wire.beginTransmission(Config::kI2cAddress);
	Wire.write(reinterpret_cast<const uint8_t *>(&packet), sizeof(packet));
	return Wire.endTransmission() == 0;
}

void MasterApp::sendObsColourHalf(uint8_t half)
{
	using namespace RebelDeckObsColours;
	const uint32_t *table = (half == 2) ? paletteStore_.palette().active : paletteStore_.palette().base;

	queueControl(kReadControl, half); // which half is following, and where the bytes restart
	auto byte = [&](uint8_t value) {
		queueControl(kByteControl, uint8_t(value >> 4));   // high nibble
		queueControl(kByteControl, uint8_t(value & 0x0f)); // low nibble
	};
	for (uint8_t key = 0; key < kKeys; ++key) {
		const uint32_t colour = table[key];
		byte(uint8_t((colour >> 16) & 0xff)); // red
		byte(uint8_t((colour >> 8) & 0xff));  // green
		byte(uint8_t(colour & 0xff));         // blue
	}
}

void MasterApp::sendPinWriteAck(uint8_t status)
{
	// A short acknowledgement, on the same manufacturer id, so the host knows whether
	// to believe its own copy of the table.
	const uint8_t frame[RebelDeckPins::kAckBytes + 2] = {
		0xf0, RebelDeckIdentity::kManufacturer, RebelDeckIdentity::kVendorA,
		RebelDeckIdentity::kVendorB, RebelDeckPins::kSysexCommandAck, status, 0xf7};
	queueSysEx(frame, sizeof(frame));
	// Belt and braces: on Windows a device-to-host SysEx is routinely mangled before it
	// reaches the port, so the same status is repeated as a control change. Whichever
	// form the host understands is the one it uses.
	for (uint8_t i = 0; i < 3; ++i) queueControl(RebelDeckPins::kAckControl, status);
}

void MasterApp::maybeAnnounceIdentity()
{
	// Independent of every UI mode on purpose: a deck in self-test, a deck with a menu
	// open, a deck with no components configured — all of them must still be able to
	// say what they are. This is the channel that has to work before anything else can
	// be diagnosed, so it is the one thing the application state cannot gate.
	if (!TinyUSBDevice.mounted()) return;
	if (millis() - lastIdentityAnnounceAt_ < RebelDeckIdentity::kAnnounceIntervalMs) return;
	lastIdentityAnnounceAt_ = millis();
	sendIdentityReply();
}


void MasterApp::sendIdentityReply()
{
	// The nine behavioural flags, as compiled: the configurator compares these with
	// the toggles on screen, so a build that dropped a subsystem says so.
	uint16_t flags = 0;
	if constexpr (::kFeatureBootAnim) flags |= RebelDeckIdentity::kFlagBootAnim;
	if constexpr (::kFeatureDisplayMenu) flags |= RebelDeckIdentity::kFlagDisplayMenu;
	if constexpr (::kFeatureEepromPersist) flags |= RebelDeckIdentity::kFlagEepromPersist;
	if constexpr (::kFeatureEncoderNav) flags |= RebelDeckIdentity::kFlagEncoderNav;
	if constexpr (::kFeatureIdleScreensaver) flags |= RebelDeckIdentity::kFlagIdleScreensaver;
	if constexpr (::kFeatureLedFeedback) flags |= RebelDeckIdentity::kFlagLedFeedback;
	if constexpr (::kFeatureMidiInput) flags |= RebelDeckIdentity::kFlagMidiInput;
	if constexpr (::kFeatureMidiOutput) flags |= RebelDeckIdentity::kFlagMidiOutput;
	if constexpr (::kFeatureObsIntegration) flags |= RebelDeckIdentity::kFlagObsIntegration;

	uint8_t reply[RebelDeckIdentity::kReplyPayload] {};
	RebelDeckIdentity::buildIdentityReply(reply, ::kConfigRevision, flags,
					      uint8_t(REBELDECK_CONTRACT_VERSION));
	// Written as explicit USB MIDI packets rather than through the library's SysEx
	// path: the stream writer has to infer a code index per byte and, on this
	// hardware, what arrives at the host is a malformed short message instead of a
	// SysEx. Packets state the code index outright — 4 for a SysEx that starts or
	// continues with three bytes, 5/6/7 for one that ends with one, two or three.
	const uint8_t frame[RebelDeckIdentity::kReplyPayload + 2] = {
		0xf0, reply[0], reply[1], reply[2], reply[3], reply[4], reply[5], reply[6],
		reply[7], reply[8], reply[9], reply[10], reply[11], reply[12], reply[13],
		0xf7};
	queueSysEx(frame, sizeof(frame));
	sendCompactIdentity(reply);
}

void MasterApp::sendCompactIdentity(const uint8_t *reply)
{
	// The same ten facts as the SysEx, as plain channel messages — a message type the
	// transport demonstrably delivers on this hardware, where the SysEx comes out
	// mangled. Ten bytes, two nibbles each, framed by a start marker:
	//   CC 0x3F 0x7F starts a report, CC 0x40 carries each nibble, high nibble first.
	// 0xBF is channel 16, chosen because nothing else on the desk uses it.
	auto send = [this](uint8_t cc, uint8_t value) { queueControl(cc, value); };
	const uint8_t bytes[10] = {reply[4], reply[5], reply[6], reply[7], reply[8],
				   reply[9], reply[10], reply[11], reply[12], reply[13]};
	send(0x3f, 0x7f);
	for (uint8_t i = 0; i < 10; ++i) {
		send(0x40, uint8_t(bytes[i] >> 4));
		send(0x40, uint8_t(bytes[i] & 0x0f));
	}
}

bool MasterApp::handleTelemetryControl(uint8_t channel, uint8_t control, uint8_t value)
{
	using namespace RebelDeckTelemetry;
	if (!isTelemetryChannel(channel)) return false;

	if (control == kLampTestCc) {
		lampTestMask_ = uint8_t(value & kLampTestMask);
		lampTestAt_ = millis();
		lampTestActive_ = true;
		// The test owns the outputs on the next sync, not on the next frame, so
		// the panel shows the change at the speed of the press.
		syncWhiteLeds();
		return true;
	}

	if (control != kStartCc) return false;
	// Same convention as every boolean on this wire: half scale or more is "on".
	if (value >= 64) {
		telemetryOn_ = true;
		telemetryRequestedAt_ = millis();
	} else {
		telemetryOn_ = false;
	}
	return true;
}

void MasterApp::maybeEmitTelemetry()
{
	if (!telemetryOn_) return;
	// The lease is the entire safety story: a host that crashed or was closed
	// without saying goodbye must not leave the board talking.
	if (millis() - telemetryRequestedAt_ >= RebelDeckTelemetry::kLeaseMs) {
		telemetryOn_ = false;
		return;
	}
	if (!TinyUSBDevice.mounted()) return;
	if (millis() - lastTelemetryAt_ < RebelDeckTelemetry::kIntervalMs) return;
	lastTelemetryAt_ = millis();
	sendTelemetrySnapshot();
}

void MasterApp::sendTelemetrySnapshot()
{
	// What the deck sees, not what it sent: the whole point is that a press which
	// never became a note still shows up here. Written as raw packets, on channel
	// 16, for the same reason the compact identity report is — the SysEx path is
	// not delivered intact on this hardware.
	using namespace RebelDeckTelemetry;
	uint8_t bytes[kSnapshotBytes] {};

	bytes[kSeq] = telemetrySeq_;
	telemetrySeq_ = uint8_t((telemetrySeq_ + 1) % 128);

	uint8_t flags = 0;
	if (slaveOnline_) flags |= kFlagSlaveOnline;
	if (selfTestMode_) flags |= kFlagSelfTest;
	if (menuOpen_) flags |= kFlagMenuOpen;
	if (obsLinkActive_) flags |= kFlagObsLink;
	if constexpr (Config::kEncoderPresent) flags |= kFlagEncoder;
	if (screenBlanked_) flags |= kFlagScreenBlanked;
	// This build answers the lamp test, whatever else the config says.
	flags |= kFlagLampTest;
	bytes[kFlags] = flags;

	for (uint8_t i = 0; i < 6; ++i) {
		if (buttonPressed_[i]) bytes[kButtons] |= uint8_t(1u << i);
		if (faderValid_[i]) bytes[kFadersValid] |= uint8_t(1u << i);
		bytes[kFader0 + i] = uint8_t(state_.faders[i] & 0x7f);
	}
	uint16_t keys = 0;
	for (uint8_t i = 0; i < 16; ++i) {
		if (keypadPressed_[i]) keys |= uint16_t(1u << i);
	}
	bytes[kKeypad0] = uint8_t(keys & 0x7f);
	bytes[kKeypad1] = uint8_t((keys >> 7) & 0x7f);
	bytes[kKeypad2] = uint8_t((keys >> 14) & 0x03);

	bytes[kEncoder] = encodeEncoderDelta(telemetryTurns_);
	telemetryTurns_ = 0;
	bytes[kWhiteLeds] = whiteLedMask_;

	auto send = [](uint8_t cc, uint8_t value) {
		const uint8_t packet[4] = {0x0b, 0xbf, cc, value};
		return g_usbMidi.writePacket(packet);
	};
	// A marker first, so a host that joined mid-report never assembles half a
	// snapshot out of the tail of the previous one.
	send(kMarkerCc, kMarkerValue);
	for (uint8_t i = 0; i < kSnapshotBytes; ++i) send(kDataCc, bytes[i]);
}

void MasterApp::syncMidi()
{
	if (selfTestMode_) return;
	const bool mounted = TinyUSBDevice.mounted();
	if (mounted != usbWasMounted_) {
		usbWasMounted_ = mounted;
		if (!mounted) {
			suppressHeldNotes();
			resetFeedbackValidity();
		}
		for (uint8_t i = 0; i < 6; ++i)
			lastSentFaders_[i] = faderFeedbackKnown_[i] ? state_.faders[i] : 0xff;
	}
	if (!mounted) return;

	const auto &map = presetStore_.currentPreset().midiMap;

	// An unconnected or noisy fader input changes on every single loop, which is how
	// a deck ends up putting seven hundred messages a second on the wire. That fills
	// the endpoint, and a SysEx write that runs out of room is cut in half — which is
	// how the identity reply died. Faders go out on a schedule; keys stay immediate.
	if (millis() - lastFaderSendAt_ >= Config::kFaderSendIntervalMs) {
		lastFaderSendAt_ = millis();
		for (uint8_t i = 0; i < 6; ++i) {
			if (!faderValid_[i]) continue;
			if (pickupArmed_[i]) continue;
			if (state_.faders[i] == lastSentFaders_[i]) continue;
			if (sendMidiMessage(0xb0, map.faderCc[i], state_.faders[i], map.channel))
				lastSentFaders_[i] = state_.faders[i];
		}
	}

	// Hold-to-activate: the MIDI layer sees a control as pressed only once it has been
	// held for its configured time (slave.buttons.hold_seconds / slave.keypad.hold_seconds,
	// zero = immediate). A control let go before that never sends its note at all.
	for (uint8_t i = 0; i < 6; ++i) {
		const bool counted = heldLongEnough(buttonPressed_[i], Config::kButtonHoldMs[i],
						    buttonHoldSince_[i], buttonHoldMet_[i]);
		syncNote(counted, map.buttonNotes[i], map.channel, lastSentButtons_[i],
			 sentButtonNotes_[i], sentButtonChannels_[i], suppressedButtons_[i], pendingButtonOff_[i]);
	}

	for (uint8_t i = 0; i < 16; ++i) {
		const bool counted = heldLongEnough(keypadPressed_[i], Config::kKeypadHoldMs[i],
						    keypadHoldSince_[i], keypadHoldMet_[i]);
		syncNote(counted, map.keypadNotes[i], map.channel, lastSentKeypad_[i],
			 sentKeypadNotes_[i], sentKeypadChannels_[i], suppressedKeypad_[i], pendingKeypadOff_[i]);
	}
}

bool MasterApp::heldLongEnough(bool down, uint32_t holdMs, uint32_t &since, bool &met)
{
	if (!down) {
		since = 0;
		met = false;
		return false;
	}
	if (met) return true;
	if (holdMs == 0) {
		met = true;
		return true;
	}
	const uint32_t now = millis();
	if (since == 0) {
		// 0 is the "not timing" sentinel; a press that begins at millis() == 0 starts at 1.
		since = now == 0 ? 1U : now;
		return false;
	}
	if (now - since >= holdMs) {
		met = true;
		return true;
	}
	return false;
}

bool MasterApp::sendMidiMessage(uint8_t type, uint8_t data1, uint8_t data2, uint8_t channel)
{
	// kFeatureMidiOutput off: the build is a controller for the OBS/DAW side to
	// read, so it must not put a single byte on the wire. Returning false also
	// stops syncMidi advancing its "already sent" caches, so nothing queues up.
	if constexpr (!::kFeatureMidiOutput) return false;
	if (selfTestMode_ || !TinyUSBDevice.mounted() || channel < 1 || channel > 16 ||
	    data1 > 127 || data2 > 127) return false;
	// Raw USB packets expose queue acceptance; MIDI's serial adapter discards it.
	const uint8_t packet[4] = {uint8_t(type >> 4), uint8_t(type | (channel - 1)), data1, data2};
	return g_usbMidi.writePacket(packet);
}

void MasterApp::suppressHeldNotes()
{
	for (uint8_t i = 0; i < 6; ++i)
		suppressedButtons_[i] = suppressedButtons_[i] || buttonPressed_[i] || lastSentButtons_[i];
	for (uint8_t i = 0; i < 16; ++i)
		suppressedKeypad_[i] = suppressedKeypad_[i] || keypadPressed_[i] || lastSentKeypad_[i];
}

void MasterApp::syncNote(bool pressed, uint8_t note, uint8_t channel, bool &active,
			 uint8_t &sentNote, uint8_t &sentChannel, bool &suppressed, bool &releasePending)
{
	// An offline synthetic release must not re-arm a physically held key.
	if (slaveOnline_ && !pressed) suppressed = false;
	if (active && (!pressed || suppressed || sentNote != note || sentChannel != channel))
		releasePending = true;
	if (active && releasePending) {
		if (sendMidiMessage(0x80, sentNote, 0, sentChannel)) {
			active = false;
			releasePending = false;
		}
		return;
	}
	if (pressed && !active && !suppressed && sendMidiMessage(0x90, note, 127, channel)) {
		active = true;
		sentNote = note;
		sentChannel = channel;
	}
}

uint8_t MasterApp::faderPin(uint8_t index) const
{
	const PinTable &table = presetStore_.pins();
	return index < 3 ? table.masterFaders[index] : uint8_t(255);
}

uint8_t MasterApp::encoderPinA() const { return presetStore_.pins().encoderA; }
uint8_t MasterApp::encoderPinB() const { return presetStore_.pins().encoderB; }
uint8_t MasterApp::encoderButtonPin() const { return presetStore_.pins().encoderButton; }

bool MasterApp::encoderFitted() const
{
	return RebelDeckPins::assigned(encoderPinA()) && RebelDeckPins::assigned(encoderPinB());
}

void MasterApp::onEncoderEdge()
{
	// Runs between any two instructions of loop(): read the two channels, take one
	// quadrature step, clamp. No printing, no sleeping, no allocation. A knob the table
	// no longer names must not be read at all.
	if (!encoderFitted()) return;
	const uint8_t state = uint8_t((digitalRead(encoderPinA()) == HIGH ? 2 : 0) |
			      (digitalRead(encoderPinB()) == HIGH ? 1 : 0));
	const int step = kQuadratureTable[(encoderEdgeState_ << 2) | state];
	encoderEdgeState_ = state;
	// At a corner the knob turns back: the first transition of the new direction is
	// spent on bounce and hysteresis, so the click that follows is one quadrant short.
	// Note it here, at the boundary, and charge it to the next detent.
	if (step != 0 && encoderEdgeAccum_ == 0 && lastDetentSign_ != 0 &&
	    (step > 0) != (lastDetentSign_ > 0)) {
		reversalArmed_ = true;
	}
	const int limit = int(Config::kEncoderQuadrantsPerDetent) * 2;
	int accumulator = int(encoderEdgeAccum_) + step;
	if (accumulator > limit) accumulator = limit;
	if (accumulator < -limit) accumulator = -limit;
	encoderEdgeAccum_ = int8_t(accumulator);
}

void MasterApp::attachEncoderInterrupts()
{
	encoderInterrupts_ = false;
	// Disarm whatever was armed before: a knob moved by the pin editor would otherwise
	// keep interrupting on the pins it left, and the accumulator would count edges from
	// a wire that is no longer the knob.
	if (encoderIntPinA_ != 255) detachInterrupt(digitalPinToInterrupt(encoderIntPinA_));
	if (encoderIntPinB_ != 255) detachInterrupt(digitalPinToInterrupt(encoderIntPinB_));
	encoderIntPinA_ = 255;
	encoderIntPinB_ = 255;
	if constexpr (!Config::kEncoderPresent) return;
	if (!encoderFitted() || encoderPinA() == encoderPinB()) return;
	encoderEdgeState_ = uint8_t((digitalRead(encoderPinA()) == HIGH ? 2 : 0) |
				(digitalRead(encoderPinB()) == HIGH ? 1 : 0));
	encoderEdgeAccum_ = 0;
	encoderState_ = encoderEdgeState_;
	encoderAccum_ = 0;
	attachInterrupt(digitalPinToInterrupt(encoderPinA()), encoderEdgeIsr, CHANGE);
	attachInterrupt(digitalPinToInterrupt(encoderPinB()), encoderEdgeIsr, CHANGE);
	encoderIntPinA_ = encoderPinA();
	encoderIntPinB_ = encoderPinB();
	encoderInterrupts_ = true;
}

uint8_t MasterApp::ledPin(uint8_t index) const
{
	const PinTable &table = presetStore_.pins();
	return index < 6 ? table.masterLeds[index] : uint8_t(255);
}

void MasterApp::driveLed(uint8_t index, bool on)
{
	const uint8_t pin = ledPin(index);
	// An unassigned LED is a real answer: 255 would be written to a pin that does not
	// exist, and on this hardware that reads back as a held switch.
	if (!RebelDeckPins::assigned(pin)) return;
	digitalWrite(pin, on ? HIGH : LOW);
}

void MasterApp::applyPins()
{
	// This phase re-points the white LEDs only. The WS2812 strip and the buttons live
	// on the slave and travel with the board-1 phase, over a Wire frame that has to
	// change shape first.
	for (uint8_t i = 0; i < 6; ++i) {
		const uint8_t pin = ledPin(i);
		if (!RebelDeckPins::assigned(pin)) continue;
		pinMode(pin, OUTPUT);
		digitalWrite(pin, LOW);
	}
	// The faders and the knob are master-side inputs, so they come with the lamps: a
	// moved fader reads its new pin on the next scan, without a reflash.
	for (uint8_t i = 0; i < Config::kMasterFaderCount; ++i) {
		const uint8_t pin = faderPin(i);
		if (RebelDeckPins::assigned(pin)) pinMode(pin, INPUT);
	}
	if constexpr (Config::kEncoderPresent) {
		const uint8_t knobA = encoderPinA();
		const uint8_t knobB = encoderPinB();
		if (RebelDeckPins::assigned(knobA)) pinMode(knobA, INPUT_PULLUP);
		if (RebelDeckPins::assigned(knobB)) pinMode(knobB, INPUT_PULLUP);
		if (RebelDeckPins::assigned(encoderButtonPin())) pinMode(encoderButtonPin(), INPUT_PULLUP);
		// Unassigned is 255, and reading it is reading past the end of the pin table: the
		// deck returns garbage and a host with container assertions aborts.
		if (RebelDeckPins::assigned(knobA) && RebelDeckPins::assigned(knobB))
			encoderState_ = uint8_t((digitalRead(knobA) == HIGH ? 2 : 0) |
						(digitalRead(knobB) == HIGH ? 1 : 0));
		attachEncoderInterrupts(); // a moved knob is re-armed on its new pins
	}
	// Then put the lamps back where they belong, rather than leaving them all dark
	// until something else happens to redraw them.
	syncWhiteLeds();
}

void MasterApp::syncWhiteLeds()
{
	// A lamp test outranks everything, including the feature gate: it exists to
	// prove six outputs on a carrier that may have neither faders to mirror nor
	// the feedback feature on. Leased, so a closed panel cannot leave them lit.
	if (lampTestActive_ && millis() - lampTestAt_ >= RebelDeckTelemetry::kLeaseMs) {
		lampTestActive_ = false;
	}
	if (lampTestActive_) {
		for (uint8_t i = 0; i < 6; ++i) driveLed(i, (lampTestMask_ >> i) & 1);
		whiteLedMask_ = uint8_t(lampTestMask_ & RebelDeckTelemetry::kLampTestMask);
		return;
	}

	if constexpr (!::kFeatureLedFeedback) {
		// Pins are still driven low so a board without the feature fitted does
		// not float its LED gates high.
		for (uint8_t i = 0; i < 6; ++i) driveLed(i, false);
		whiteLedMask_ = 0;
		return;
	}
	uint8_t mask = 0;
	for (uint8_t i = 0; i < 6; ++i) {
		const bool on =
			selfTestMode_ ? buttonPressed_[i]
				      : (muteFeedbackKnown_[Config::kWhiteLedToFaderIndex[i]] &&
					 state_.mute[Config::kWhiteLedToFaderIndex[i]]);
		driveLed(i, on);
		if (on) mask |= uint8_t(1u << i);
	}
	// What the deck is driving, which is the only LED state it knows: telemetry
	// reports this rather than the mute state the host sent.
	whiteLedMask_ = mask;
}

void MasterApp::syncSlaveCommand()
{
	if (selfTestMode_) {
		slaveCommand_.rgbMode = uint8_t(RgbMode::ObsStatus);
		slaveCommand_.activeMask = 0;
		for (uint8_t i = 0; i < 16; ++i) {
			if (keypadPressed_[i]) slaveCommand_.activeMask |= uint16_t(1U << i);
		}
		return;
	}

	const PresetImage &preset = presetStore_.currentPreset();
	slaveCommand_.brightness = preset.rgbBrightness;
	slaveCommand_.powerLimitPercent = preset.rgbPowerLimitPercent;
	slaveCommand_.effectSpeed = preset.effectSpeed;
	slaveCommand_.staticColor = preset.staticColor;

	// Only the OBS mode depends on OBS. Overriding every mode when no feedback has
	// arrived made the wheel, the ripple and a chosen static colour do nothing at all —
	// which is exactly what a deck with no OBS running looked like.
	if (!obsStateKnown_ && preset.rgbMode == RgbMode::ObsStatus) {
		slaveCommand_.rgbMode = uint8_t(RgbMode::StaticColor);
		slaveCommand_.staticColor = 0x00040410UL;
		return;
	}

	slaveCommand_.rgbMode = uint8_t(preset.rgbMode);
	slaveCommand_.activeMask = 0;
	for (uint8_t i = 0; i < 16; ++i) {
		if (state_.keypad[i]) slaveCommand_.activeMask |= uint16_t(1U << i);
	}
}

void MasterApp::updateObservedLinkState()
{
	const bool previousObsLinkActive = obsLinkActive_;
	const bool previousObsStateKnown = obsStateKnown_;

	if (selfTestMode_) {
		obsLinkActive_ = false;
		obsStateKnown_ = false;
	} else if (!TinyUSBDevice.mounted()) {
		obsLinkActive_ = false;
		resetFeedbackValidity();
	} else {
		obsLinkActive_ = true;
		if (lastMidiSeenAt_ == 0 && millis() > Config::kObsIdleTimeoutMs) obsStateKnown_ = false;
	}

	if (previousObsLinkActive != obsLinkActive_ || previousObsStateKnown != obsStateKnown_) {
		needsFullRedraw_ = true;
	}
}

void MasterApp::render()
{
	// kFeatureBootAnim off: the panel goes straight to the mixer instead of
	// holding a splash for kSplashDurationMs on every boot.
	if constexpr (::kFeatureBootAnim) {
		if (millis() - splashStartedAt_ < Config::kSplashDurationMs) {
			renderSplash();
			return;
		}
	}

	if (!bootViewSettled_) {
		bootViewSettled_ = true;
		// Whatever the first seconds produced - a stray press on a chattering switch, a
		// preset that remembered the focus page - a deck that has just come up shows the
		// six channels. Anything the user actually did already overrides this.
		if (!selfTestMode_ && !menuOpen_ && !diagnosticsPageOpen_ && !keypadMapOpen_ &&
			state_.activeView == ViewId::Detail)
			state_.activeView = ViewId::Mixer;
	}

	if constexpr (::kFeatureIdleScreensaver) {
		// Blanking the panel is the screensaver: an OLED/IPS left showing the same
		// frame for hours burns it in, and on a bench build it is the difference
		// between the deck looking asleep and looking frozen.
		// Zero means never: a panel that blanks while a streamer is watching it reads as a
		// crash, so the deck only sleeps when it has been told to.
		const uint8_t sleepMinutes = presetStore_.data().reserved;
		const uint32_t sleepMs = uint32_t(sleepMinutes) * 60000UL;
		if (!selfTestMode_ && sleepMs != 0 && millis() - lastActivityAt_ >= sleepMs) {
			if (!screenBlanked_) {
				g_tft.fillScreen(ST77XX_BLACK);
				screenBlanked_ = true;
				hasRenderedMainUi_ = false;
			}
			return;
		}
		if (screenBlanked_) {
			screenBlanked_ = false;
			needsFullRedraw_ = true;
		}
	}

	if (!needsFullRedraw_) return;
	if (millis() - lastUiRefreshAt_ < Config::kUiRefreshMs) return;
	lastUiRefreshAt_ = millis();
	needsFullRedraw_ = false;

	// A service page opening or closing replaces everything on the panel, so it is a change
	// of screen in the same sense a change of view is. Without this the page underneath kept
	// its pixels and the two read as blended together on the way back.
	const uint8_t pageNow = uint8_t((keypadMapOpen_ ? 1 : 0) | (showingDiagnostics() ? 2 : 0));
	const bool pageChanged = !hasRenderedMainUi_ || lastRenderedPage_ != pageNow;
	lastRenderedPage_ = pageNow;
	const bool viewChanged = pageChanged || lastRenderedView_ != state_.activeView;
	const bool menuChanged = !hasRenderedMainUi_ || lastRenderedMenuOpen_ != menuOpen_;
	if (viewChanged) {
		g_tft.fillScreen(ST77XX_BLACK);
		statusLineCache_[0] = 0;
		lastSelfTestBadge_ = !selfTestMode_;
		invalidateCells();
		menuPanelDrawn_ = false;
		splashDrawn_ = true;
	}
	if (menuChanged && !menuOpen_) {
		// The panel covered the view; wipe its whole footprint and let the view's own cells
		// repaint into it. The old rectangle was inset, so the header row and both margins
		// kept their menu pixels and the two screens appeared blended together.
		g_tft.fillRect(0, 0, int16_t(Config::kDisplayWidth), 184, ST77XX_BLACK);
		invalidateCells();
		menuPanelDrawn_ = false;
	}

	if constexpr (::kFeatureDisplayMenu) {
		if (menuOpen_) {
			// The overlay owns the panel while it is open. Painting the view underneath
			// it first was wasted work and read as a flicker between the two.
			renderMenuOverlay();
			renderStatusIcons();
		} else if (keypadMapOpen_) {
			renderKeypadMapView();
			renderStatusIcons();
		} else if (showingDiagnostics()) {
			renderDiagnosticsView();
			renderStatusIcons();
		} else {
			switch (state_.activeView) {
				case ViewId::Mixer: renderMixerView(); break;
				case ViewId::Status: renderMixerView(); break; // folded into the header
				case ViewId::Detail: renderDetailView(); break;
				case ViewId::Diagnostics: renderDiagnosticsView(); break;
			}
			renderStatusIcons();
		}
	} else if (keypadMapOpen_) {
		renderKeypadMapView();
		renderStatusIcons();
	} else if (showingDiagnostics()) {
		renderDiagnosticsView();
		renderStatusIcons();
	} else {
		switch (state_.activeView) {
			case ViewId::Mixer: renderMixerView(); break;
			case ViewId::Status: renderMixerView(); break; // folded into the header
			case ViewId::Detail: renderDetailView(); break;
			case ViewId::Diagnostics: renderDiagnosticsView(); break;
		}
		renderStatusIcons();
	}
	lastRenderedView_ = state_.activeView;
	lastRenderedMenuOpen_ = menuOpen_;
	hasRenderedMainUi_ = true;
}

bool MasterApp::cellChanged(uint8_t slot, const char *text)
{
	if (slot >= kCellSlots) return true;
	if (strcmp(cells_[slot].text, text) == 0) return false;
	strncpy(cells_[slot].text, text, sizeof(cells_[slot].text) - 1);
	cells_[slot].text[sizeof(cells_[slot].text) - 1] = '\0';
	return true;
}

namespace {
uint16_t rgb565(uint32_t rgb)
{
	return uint16_t(((rgb >> 19) & 0x1f) << 11) | uint16_t(((rgb >> 10) & 0x3f) << 5) |
		   uint16_t((rgb >> 3) & 0x1f);
}
} // namespace

void MasterApp::paintCell(uint8_t slot, int16_t x, int16_t y, int16_t w, int16_t h, uint16_t colour, const char *text)
{
	if (!cellChanged(slot, text)) return;
	g_tft.fillRect(x, y, w, h, ST77XX_BLACK);
	g_tft.setTextColor(colour);
	g_tft.setCursor(x, y);
	g_tft.print(text);
}

void MasterApp::paintBar(uint8_t slot, int16_t x, int16_t y, int16_t w, int16_t h, uint8_t value, uint16_t colour)
{
	if (slot >= kCellSlots) return;
	if (cellValues_[slot] == int16_t(value)) return;
	cellValues_[slot] = int16_t(value);
	g_tft.fillRect(x, y, w, h, ST77XX_BLACK);
	const int16_t filled = int16_t((int32_t(h) * value) / 127);
	if (filled > 0) g_tft.fillRect(x + 1, int16_t(y + h - filled), int16_t(w - 2), filled, colour);
}

void MasterApp::paintMeter(uint8_t slot, int16_t x, int16_t y, int16_t w, int16_t h, uint8_t value, uint16_t colour)
{
	if (slot >= kCellSlots) return;
	if (cellValues_[slot] == int16_t(value)) return;
	cellValues_[slot] = int16_t(value);
	g_tft.fillRect(x, y, w, h, ST77XX_BLACK);
	const int16_t filled = int16_t((int32_t(w) * value) / 127);
	if (filled > 0) g_tft.fillRect(x, int16_t(y + 1), filled, int16_t(h - 2), colour);
}

void MasterApp::invalidateCells()
{
	memset(cells_, 0, sizeof(cells_));
	for (uint8_t slot = 0; slot < kCellSlots; ++slot) cellValues_[slot] = -1;
}

void MasterApp::renderSplash()
{
	// A boot screen that redraws itself is a boot screen that flickers. Everything static
	// is painted once; afterwards only the progress bar and the status word change, and
	// only when their value does.
	if (splashStartedAt_ == 0) splashStartedAt_ = millis();

	const int16_t width = int16_t(Config::kDisplayWidth);
	const int16_t height = int16_t(Config::kDisplayHeight);
	// The wordmark sets its own size: three on the 280-wide panel, two on anything smaller,
	// so the same layout works on every display the generator can emit.
	const uint8_t markSize = width >= 240 ? 3 : 2;
	const int16_t markAdvance = int16_t(6 * markSize);
	const int16_t barWidth = int16_t(width > 240 ? 200 : width - 40);
	const int16_t barX = int16_t((width - barWidth) / 2);
	const int16_t barY = int16_t(height - 70);

	if (!splashDrawn_) {
		g_tft.fillScreen(ST77XX_BLACK);

		// A hairline frame, one shade above black: it reads as a crafted panel rather
		// than a blank screen somebody forgot to finish.
		g_tft.drawRect(8, 8, int16_t(width - 16), int16_t(Config::kDisplayHeight - 16), 0x0841);

		const char *wordmark = "REBELLDECK";
		const int16_t markWidth = int16_t(strlen(wordmark) * markAdvance);
		const int16_t markX = int16_t((width - markWidth) / 2);
		const int16_t markY = int16_t(height / 2 - 34);
		g_tft.setTextSize(markSize);
		g_tft.setTextColor(0x0841); // a one-pixel shadow, dark enough to be felt not seen
		g_tft.setCursor(markX + 1, int16_t(markY + 1));
		g_tft.print(wordmark);
		g_tft.setTextColor(ST77XX_WHITE);
		g_tft.setCursor(markX, markY);
		g_tft.print(wordmark);

		g_tft.drawFastHLine(markX, int16_t(markY + 32), markWidth, 0x2DE7);
		g_tft.setTextSize(1);
		g_tft.setTextColor(0x8410);
		const char *tagline = "MIDI CONTROLLER  -  OBS";
		g_tft.setCursor(int16_t((width - int16_t(strlen(tagline) * 6)) / 2), int16_t(markY + 40));
		g_tft.print(tagline);

		char version[24];
		snprintf(version, sizeof(version), "firmware v%u.%u.%u",
			 unsigned(RebelDeckIdentity::kFirmwareMajor),
			 unsigned(RebelDeckIdentity::kFirmwareMinor),
			 unsigned(RebelDeckIdentity::kFirmwarePatch));
		g_tft.setCursor(int16_t((width - int16_t(strlen(version) * 6)) / 2), int16_t(markY + 52));
		g_tft.setTextColor(0x4A69);
		g_tft.print(version);

		// The bar's frame and track are static; only the fill is ever rewritten.
		g_tft.drawRect(barX, barY, barWidth, 6, 0x2945);
		g_tft.fillRect(int16_t(barX + 1), int16_t(barY + 1), int16_t(barWidth - 2), 4, 0x18C3);

		splashDrawn_ = true;
		splashPct_ = -1;
		splashStage_ = -1;
	}

	const uint32_t elapsed = millis() - splashStartedAt_;
	const int8_t pct = int8_t(elapsed >= Config::kSplashDurationMs
					  ? 100
					  : int8_t(uint32_t(elapsed) * 100U / Config::kSplashDurationMs));
	const int8_t stage = pct < 30 ? 0 : pct < 65 ? 1 : pct < 100 ? 2 : 3;

	if (pct != splashPct_) {
		const int16_t filled = int16_t(int16_t(barWidth - 2) * pct / 100);
		g_tft.fillRect(int16_t(barX + 1), int16_t(barY + 1), int16_t(barWidth - 2), 4, 0x18C3);
		if (filled > 0) g_tft.fillRect(int16_t(barX + 1), int16_t(barY + 1), filled, 4, 0x2DE7);
		splashPct_ = pct;
	}

	if (stage != splashStage_) {
		static const char *kStages[] = {"LINKING DISPLAY", "USB MIDI", "LOADING PRESETS", "READY"};
		const char *text = kStages[uint8_t(stage)];
		g_tft.fillRect(0, int16_t(barY + 16), width, 12, ST77XX_BLACK);
		g_tft.setTextSize(1);
		g_tft.setTextColor(stage == 3 ? 0x2DE7 : 0x8410);
		g_tft.setCursor(int16_t((width - int16_t(strlen(text) * 6)) / 2), int16_t(barY + 18));
		g_tft.print(text);
		splashStage_ = stage;
	}

	// Three ticks under the bar, so the eye has something to measure the wait against.
	if (splashStage_ == 0 && pct == 0) {
		for (uint8_t i = 1; i < 3; ++i) {
			const int16_t x = int16_t(barX + barWidth * i / 3);
			g_tft.drawFastVLine(x, int16_t(barY + 8), 3, 0x2945);
		}
	}
}

void MasterApp::renderMixerView()
{
	// A monitor, not a diagnostic: six troughs, their channel numbers, their levels and
	// a word for the mute state, laid out across whatever width the panel reports. The
	// panel is 280x240 in landscape, not square, so nothing may assume a fixed width.
	const int16_t width = int16_t(Config::kDisplayWidth);
	const int16_t columnW = int16_t((width - 8) / 6);
	char buffer[40];

	g_tft.setTextSize(2);
	paintCell(0, 6, 12, int16_t(width - 80), 18, 0x2DE7 /* cyan */, "LEVELS");
	g_tft.setTextSize(1);
	paintCell(64, int16_t(width - 66), 14, 60, 10, 0x8410, "6 CHANNELS");

	// The rule under the header is drawn once and belongs to the frame, not to a value.
	if (cellValues_[61] != 1) {
		cellValues_[61] = 1;
		g_tft.drawFastHLine(6, 32, int16_t(width - 12), 0x0A7A);
	}

	if (cellValues_[60] != int16_t(state_.selectedChannel) + 1) {
		cellValues_[60] = int16_t(state_.selectedChannel) + 1;
		g_tft.fillRect(0, 34, width, 2, ST77XX_BLACK);
		const int16_t cursorX = int16_t(4 + state_.selectedChannel * columnW + 4);
		g_tft.fillRect(cursorX, 34, int16_t(columnW - 8), 2, 0x2DE7);
	}

	for (uint8_t i = 0; i < 6; ++i) {
		const int16_t x = int16_t(4 + i * columnW);
		const int16_t troughX = int16_t(x + (columnW - 22) / 2);

		snprintf(buffer, sizeof(buffer), "F%u", unsigned(i + 1));
		paintCell(uint8_t(1 + i), int16_t(troughX + 4), 36, 22, 9, 0x8410, buffer);

		const uint8_t troughSlot = uint8_t(7 + i);
		if (cellValues_[troughSlot] != 1) {
			cellValues_[troughSlot] = 1;
			g_tft.drawRect(troughX, 46, 22, 104, 0x4208);
			g_tft.fillRect(int16_t(troughX + 1), 47, 20, 102, ST77XX_BLACK);
		}
		paintBar(uint8_t(13 + i), int16_t(troughX + 2), 48, 18, 100, state_.faders[i], 0x2DE7);

		snprintf(buffer, sizeof(buffer), "%u", unsigned(state_.faders[i]));
		// The channel the knob is on, so turning it looks like it did something.
		const bool selected = (i == state_.selectedChannel);
		paintCell(uint8_t(19 + i), int16_t(troughX + 2), 152, 22, 9,
				  selected ? 0x2DE7 : ST77XX_WHITE, buffer);

		// One word for the mute state, in a box, so the colour alone is not the only cue.
		const bool known = muteFeedbackKnown_[i];
		const bool muted = state_.mute[i];
		const uint16_t colour = !known ? 0xB5A2 : (muted ? 0xF8A5 : 0x5D0A);
		snprintf(buffer, sizeof(buffer), "%s", !known ? "?" : (muted ? "MUTE" : "LIVE"));
		const uint8_t chipSlot = uint8_t(25 + i);
		if (cellChanged(chipSlot, buffer)) {
			const int16_t chipW = int16_t(!known ? 10 : 28);
			const int16_t chipX = int16_t(x + (columnW - chipW) / 2);
			g_tft.fillRect(chipX, 166, chipW, 11, ST77XX_BLACK);
			g_tft.drawRect(chipX, 166, chipW, 11, colour);
			g_tft.setTextColor(colour);
			g_tft.setCursor(int16_t(chipX + 2), 168);
			g_tft.print(buffer);
		}
	}

	g_tft.setTextSize(1);
	// The status page is gone: what it showed is one line of the footer, and only when OBS
	// has actually said something.
	if (sceneFeedbackKnown_) {
		snprintf(buffer, sizeof(buffer), "SCENE %.13s", Config::kSceneLabels[state_.activeScene]);
		paintCell(62, 6, 222, 96, 10, 0xFFE0, buffer);
	} else if (obsStateKnown_) {
		snprintf(buffer, sizeof(buffer), "OBS %c%c%c", state_.live ? 'L' : '-',
				 state_.recording ? 'R' : '-', state_.micMuted ? 'M' : '-');
		paintCell(62, 6, 222, 96, 10, 0x8410, buffer);
	} else {
		paintCell(62, 6, 222, 96, 10, 0x6B4D, "NO OBS FEEDBACK");
	}
	paintCell(63, int16_t(width - 96), 222, 90, 10, 0x6B4D, "CLICK: FOCUS");
}

void MasterApp::renderDetailView()
{
	const uint8_t channel = std::min<uint8_t>(state_.selectedChannel, 5);
	const int16_t width = int16_t(Config::kDisplayWidth);
	char buffer[40];

	g_tft.setTextSize(2);
	snprintf(buffer, sizeof(buffer), "FADER %u", unsigned(channel + 1));
	paintCell(0, 6, 12, int16_t(width - 120), 18, 0x2DE7, buffer);
	g_tft.setTextSize(1);
	snprintf(buffer, sizeof(buffer), "CH %u · CC %u", unsigned(presetStore_.currentPreset().midiMap.channel),
		 unsigned(presetStore_.currentPreset().midiMap.faderCc[channel]));
	paintCell(64, int16_t(width - 126), 14, 120, 10, 0x8410, buffer);
	if (cellValues_[61] != 1) {
		cellValues_[61] = 1;
		g_tft.drawFastHLine(6, 32, int16_t(width - 12), 0x0A7A);
	}

	// The number is the point of this page, so it is the biggest thing on it.
	if (faderValid_[channel]) {
		snprintf(buffer, sizeof(buffer), "%u", unsigned(state_.faders[channel]));
	} else {
		snprintf(buffer, sizeof(buffer), "---");
	}
	g_tft.setTextSize(3);
	paintCell(2, 8, 44, 80, 24, ST77XX_WHITE, buffer);
	g_tft.setTextSize(1);

	// A meter beside it, filled to the same value, so the number has a shape.
	if (cellValues_[59] != 1) {
		cellValues_[59] = 1;
		g_tft.drawRect(96, 48, int16_t(width - 108), 18, 0x4208);
		g_tft.fillRect(97, 49, int16_t(width - 110), 16, ST77XX_BLACK);
	}
	paintMeter(3, 97, 49, int16_t(width - 110), 16, faderValid_[channel] ? state_.faders[channel] : 0, 0x2DE7);

	snprintf(buffer, sizeof(buffer), "%s",
		 !muteFeedbackKnown_[channel] ? "Unknown" : (state_.mute[channel] ? "Muted" : "Unmuted"));
	const uint16_t stateColour = !muteFeedbackKnown_[channel] ? 0xB5A2 : (state_.mute[channel] ? 0xF8A5 : 0x5D0A);
	paintCell(4, 8, 76, int16_t(width - 16), 10, stateColour, buffer);

	snprintf(buffer, sizeof(buffer), "%s", pickupArmed_[channel] ? "PICKUP — move the fader to it" : "Following");
	paintCell(5, 8, 96, int16_t(width - 16), 10, pickupArmed_[channel] ? 0xFFE0 : 0x8410, buffer);

	g_tft.setTextSize(1);
	paintCell(6, 8, 200, int16_t(width - 16), 10, 0x6B4D, "FOCUS · TURN: CH · CLICK: BACK");
}

void MasterApp::renderKeypadMapView()
{
	// Sixteen unlabelled keys: this page says what each one does and shows what it is doing.
	// The name comes from the configuration, because only the configuration knows; the colour
	// comes from the palette, so the page and the strip always agree.
	const int16_t width = int16_t(Config::kDisplayWidth);
	const int16_t cellW = int16_t((width - 8) / 4);
	const int16_t cellH = 42;
	const MidiMap &map = presetStore_.currentPreset().midiMap;
	char buffer[40];

	// Repaint the grid only when something it shows has moved - including a key going down.
	uint32_t pressedMask = 0;
	for (uint8_t i = 0; i < 16; ++i)
		if (keypadPressed_[i]) pressedMask |= uint32_t(1) << i;
	uint32_t signature = pressedMask * 2654435761u + uint32_t(state_.activeScene) +
						 (sceneFeedbackKnown_ ? 32u : 0u) + (uint32_t(keypadCursor_) << 8) +
						 (uint32_t(map.channel) << 16);
	for (uint8_t i = 0; i < 16; ++i) signature = signature * 31u + map.keypadNotes[i];
	if (signature == keypadMapSignature_ && hasRenderedMainUi_) {
		renderStatusIcons();
		return;
	}
	keypadMapSignature_ = signature;

	g_tft.setTextSize(2);
	paintCell(0, 6, 12, int16_t(width - 130), 18, 0x2DE7, "KEYPAD");
	g_tft.setTextSize(1);
	paintCell(64, int16_t(width - 76), 14, 70, 10, 0x8410, "CLICK: BACK");
	if (cellValues_[61] != 1) {
		cellValues_[61] = 1;
		g_tft.drawFastHLine(6, 32, int16_t(width - 12), 0x0A7A);
	}

	for (uint8_t i = 0; i < 16; ++i) {
		const int16_t x = int16_t(4 + (i % 4) * cellW);
		const int16_t y = int16_t(36 + (i / 4) * (cellH + 2));

		int scene = -1;
		for (uint8_t n = 0; n < 4; ++n)
			if (map.sceneNotes[n] == map.keypadNotes[i]) scene = int(n);
		const bool held = keypadPressed_[i];
		const bool live = scene >= 0 && sceneFeedbackKnown_ && state_.activeScene == uint8_t(scene);
		const bool on = held || live;
		const uint32_t rgb = on ? paletteStore_.palette().active[i] : paletteStore_.palette().base[i];
		const uint16_t colour = rgb565(rgb);
		const bool bright = (((rgb >> 16) & 0xff) + ((rgb >> 8) & 0xff) + (rgb & 0xff)) > 0x170;
		const uint16_t text = on ? (bright ? ST77XX_BLACK : ST77XX_WHITE) : ST77XX_WHITE;

		// The whole footprint is cleared first, one pixel wider than the cell: the cursor
		// ring is drawn outside the border, and a ring left behind is a ghost of the last
		// cell the knob was on.
		g_tft.fillRect(int16_t(x - 2), int16_t(y - 2), int16_t(cellW), int16_t(cellH + 4), ST77XX_BLACK);
		g_tft.fillRect(x, y, int16_t(cellW - 2), cellH, on ? colour : ST77XX_BLACK);
		g_tft.drawRect(x, y, int16_t(cellW - 2), cellH, colour);

		g_tft.setTextColor(text);
		snprintf(buffer, sizeof(buffer), "K%u", unsigned(i + 1));
		g_tft.setCursor(int16_t(x + 4), int16_t(y + 3));
		g_tft.print(buffer);
		// The configuration's name, else the scene this note selects, else the note itself.
		const char *label = Config::kKeypadLabels[i];
		snprintf(buffer, sizeof(buffer), "%s", label[0] ? label : (scene >= 0 ? Config::kSceneLabels[scene] : ""));
		if (!buffer[0]) snprintf(buffer, sizeof(buffer), "N%u", unsigned(map.keypadNotes[i]));
		g_tft.setCursor(int16_t(x + 4), int16_t(y + 16));
		g_tft.print(buffer);
		if (held) {
			g_tft.setCursor(int16_t(x + 4), int16_t(y + 28));
			g_tft.print(F("DOWN"));
		} else if (live) {
			g_tft.setCursor(int16_t(x + 4), int16_t(y + 28));
			g_tft.print(F("LIVE"));
		}

		if (i == keypadCursor_)
			g_tft.drawRect(int16_t(x - 1), int16_t(y - 1), int16_t(cellW), int16_t(cellH + 2), 0x2DE7);
	}
}

void MasterApp::renderDiagnosticsView()
{
	// The bring-up page in the same language as the rest: a titled header, labelled values
	// in a column, and the raw readings where a person testing a board wants them. It is
	// still the only page that repaints while it is being watched, so it is paced and every
	// region is a cached cell.
	lastDiagnosticsRepaintAt_ = millis();
	const int16_t width = int16_t(Config::kDisplayWidth);
	char buffer[40];

	g_tft.setTextSize(2);
	paintCell(0, 6, 12, int16_t(width - 120), 18, 0x2DE7, "DIAGNOSTICS");
	g_tft.setTextSize(1);
	paintCell(64, int16_t(width - 66), 14, 60, 10, 0x8410, "BRING-UP");
	if (cellValues_[61] != 1) {
		cellValues_[61] = 1;
		g_tft.drawFastHLine(6, 32, int16_t(width - 12), 0x0A7A);
	}

	const uint16_t dim = 0x8410;
	const uint16_t white = 0xE71C;

	// Left: the link, in a column of labelled values.
	paintCell(1, 8, 40, 44, 9, dim, "SLAVE");
	paintCell(2, 60, 40, 70, 9, slaveOnline_ ? 0x5D0A : 0xF8A5, slaveOnline_ ? "ONLINE" : "OFFLINE");

	snprintf(buffer, sizeof(buffer), "%lu ms",
		 slaveOnline_ ? (unsigned long)(millis() - lastSlaveSeenAt_) : 0UL);
	paintCell(3, 8, 58, 44, 9, dim, "AGE");
	paintCell(4, 60, 58, 80, 9, white, buffer);

	snprintf(buffer, sizeof(buffer), "%u", unsigned(slavePollErrors_));
	paintCell(5, 8, 76, 44, 9, dim, "I2C ERR");
	paintCell(6, 60, 76, 60, 9, slavePollErrors_ ? 0xF8A5 : white, buffer);

	snprintf(buffer, sizeof(buffer), "%lu us", (unsigned long)loopMaxUs_);
	paintCell(7, 8, 94, 44, 9, dim, "LOOP MAX");
	paintCell(8, 60, 94, 80, 9, white, buffer);

	snprintf(buffer, sizeof(buffer), "%lu", (unsigned long)frames_);
	paintCell(9, 8, 112, 44, 9, dim, "FRAMES");
	paintCell(10, 60, 112, 80, 9, white, buffer);

	// Right: the six fader readings, raw and mapped, which is what a wiring fault shows in.
	for (uint8_t i = 0; i < 3; ++i) {
		snprintf(buffer, sizeof(buffer), "M%u %u>%u", unsigned(i + 1),
			 unsigned(localFaderFiltered_[i]), unsigned(state_.faders[i]));
		paintCell(uint8_t(11 + i), 8, int16_t(136 + i * 14), 120, 9, dim, buffer);

		if (faderValid_[i + 3]) {
			snprintf(buffer, sizeof(buffer), "S%u %u>%u", unsigned(i + 4),
				 unsigned(slaveState_.faders[i]), unsigned(state_.faders[i + 3]));
		} else {
			snprintf(buffer, sizeof(buffer), "S%u ---", unsigned(i + 4));
		}
		paintCell(uint8_t(14 + i), 146, int16_t(136 + i * 14), 120, 9, dim, buffer);
	}

	// Buttons as a compact word, then the sixteen keys as a grid.
	snprintf(buffer, sizeof(buffer), "BTN %c%c%c%c%c%c",
		 buttonPressed_[0] ? '1' : '0', buttonPressed_[1] ? '1' : '0',
		 buttonPressed_[2] ? '1' : '0', buttonPressed_[3] ? '1' : '0',
		 buttonPressed_[4] ? '1' : '0', buttonPressed_[5] ? '1' : '0');
	paintCell(17, 8, 190, int16_t(width - 16), 9, white, buffer);

	paintCell(18, 8, 206, 30, 9, dim, "KEY");
	const int16_t gridX = 40;
	const int16_t gridY = 204;
	uint16_t mask = 0;
	for (uint8_t i = 0; i < 16; ++i)
		if (keypadPressed_[i]) mask |= uint16_t(1U << i);
	if (mask != diagKeypadMask_) {
		diagKeypadMask_ = mask;
		for (uint8_t i = 0; i < 16; ++i) {
			const int16_t x = int16_t(gridX + (i % 8) * 16);
			const int16_t y = int16_t(gridY + (i / 8) * 15);
			g_tft.fillRect(x, y, 13, 12, keypadPressed_[i] ? 0x5D0A : 0x2104);
		}
	}

	if (cellValues_[63] != 1) {
		cellValues_[63] = 1;
		g_tft.drawFastHLine(8, 224, int16_t(width - 16), 0x2104);
	}
}

void MasterApp::renderStatusIcons()
{
	char buffer[32];
	snprintf(buffer, sizeof(buffer), "USB:%c OBS:%c SLV:%c P:%u",
		 TinyUSBDevice.mounted() ? 'Y' : 'N', obsStateKnown_ ? 'Y' : (obsLinkActive_ ? '?' : 'N'),
		 slaveOnline_ ? 'Y' : 'N',
		 presetStore_.data().lastPreset + 1);

	// This strip is redrawn on every render of every view, and it is unchanged almost
	// all of the time; flashing it was half of the flicker on the live page.
	const bool lineChanged = strcmp(statusLineCache_, buffer) != 0;
	const bool badgeChanged = selfTestMode_ != lastSelfTestBadge_;
	if (!lineChanged && !badgeChanged) return;

	if (lineChanged) {
		strncpy(statusLineCache_, buffer, sizeof(statusLineCache_) - 1);
		statusLineCache_[sizeof(statusLineCache_) - 1] = '\0';
		g_tft.setTextSize(1);
		g_tft.setTextColor(ST77XX_WHITE);
		g_tft.fillRect(0, 0, Config::kDisplayWidth, 10, ST77XX_BLACK);
		g_tft.setCursor(6, 0);
		g_tft.print(buffer);
	}
	if (selfTestMode_) {
		g_tft.fillRect(178, 0, 62, 10, ST77XX_BLACK);
		g_tft.setTextSize(1);
		g_tft.setTextColor(ST77XX_YELLOW);
		g_tft.setCursor(180, 0);
		g_tft.print(F("TEST"));
	} else if (badgeChanged) {
		g_tft.fillRect(178, 0, 62, 10, ST77XX_BLACK);
	}
	lastSelfTestBadge_ = selfTestMode_;
	g_tft.setTextColor(ST77XX_WHITE);
}

void MasterApp::renderMenuOverlay()
{
	static const char *kItems[] = {
		"MIDI Learn",
		"MIDI Ch",
		"Startup View",
		"Screen Sleep",
		"Preset Slot",
		"Disp Bright",
		"RGB Bright",
		"RGB Power",
		"RGB Mode",
		"FX Speed",
		"Save Preset",
		"Load Preset",
		"Factory Reset",
		"Diagnostics",
		"Keypad Map",
	};
	static constexpr uint8_t kItemCount = sizeof(kItems) / sizeof(kItems[0]);
	static constexpr uint8_t kVisibleItems = 7;
	static constexpr int16_t kRowHeight = 20;
	static constexpr int16_t kFirstRowY = 40;

	const int16_t width = int16_t(Config::kDisplayWidth);
	char buffer[40];
	char value[24];

	g_tft.setTextSize(2);
	paintCell(0, 6, 12, int16_t(width - 90), 18, 0x2DE7, "CONFIG");
	g_tft.setTextSize(1);
	snprintf(buffer, sizeof(buffer), "%u / %u", unsigned(menuIndex_ + 1), unsigned(kItemCount));
	paintCell(64, int16_t(width - 6 - 6 * strlen(buffer)), 14, 60, 10, 0x8410, buffer);
	if (cellValues_[61] != 1) {
		cellValues_[61] = 1;
		g_tft.drawFastHLine(6, 32, int16_t(width - 12), 0x0A7A);
	}

	// The window follows the selection but only moves when it has to, so the list does not
	// scroll under the eye while the highlight is still in view.
	int16_t startIndex = int16_t(menuIndex_) - 3;
	if (startIndex < 0) startIndex = 0;
	if (startIndex > int16_t(kItemCount) - int16_t(kVisibleItems)) startIndex = int16_t(kItemCount) - int16_t(kVisibleItems);

	if (startIndex != int16_t(menuStartDrawn_)) {
		// A new window means every row is different: clear the list once and let the cells
		// below repaint their own text.
		g_tft.fillRect(0, kFirstRowY, width, int16_t(kVisibleItems * kRowHeight), ST77XX_BLACK);
		for (uint8_t slot = 41; slot <= 66; ++slot) cells_[slot].text[0] = 0;
		menuStartDrawn_ = int8_t(startIndex);
	}

	for (uint8_t line = 0; line < kVisibleItems; ++line) {
		const uint8_t i = uint8_t(startIndex + line);
		if (i >= kItemCount) break;
		const int16_t y = int16_t(kFirstRowY + line * kRowHeight);
		const bool selected = i == menuIndex_;

		value[0] = '\0';
		switch (i) {
			case 1:
				snprintf(value, sizeof(value), "%u", presetStore_.currentPreset().midiMap.channel);
				break;
			case 2:
				snprintf(value, sizeof(value), "%s", viewName(presetStore_.currentPreset().startupView));
				break;
			case 3: {
				const uint8_t minutes = presetStore_.data().reserved;
				if (minutes == 0) snprintf(value, sizeof(value), "Never");
				else snprintf(value, sizeof(value), "%u min", unsigned(minutes));
				break;
			}
			case 4:
				snprintf(value, sizeof(value), "%s", ::kPresetNames[selectedPresetSlot_]);
				break;
			case 5:
				snprintf(value, sizeof(value), "%u", presetStore_.currentPreset().displayBrightness);
				break;
			case 6:
				snprintf(value, sizeof(value), "%u", presetStore_.currentPreset().rgbBrightness);
				break;
			case 7:
				snprintf(value, sizeof(value), "%u%%", presetStore_.currentPreset().rgbPowerLimitPercent);
				break;
			case 8:
				snprintf(value, sizeof(value), "%s", rgbModeName(presetStore_.currentPreset().rgbMode));
				break;
			case 9:
				snprintf(value, sizeof(value), "%u", presetStore_.currentPreset().effectSpeed);
				break;
			case 10:
			case 11:
				snprintf(value, sizeof(value), "%u", unsigned(selectedPresetSlot_ + 1));
				break;
			case 12:
				snprintf(value, sizeof(value), "v%u", unsigned(Config::kPresetVersion));
				break;
			default:
				break;
		}

		// The selected row is a filled bar with dark ink; everything changes with it, so
		// the selection travels in the cache key of both halves.
		snprintf(buffer, sizeof(buffer), "%c%s%s", selected ? '1' : '0',
			 selected ? (menuEditing_ ? "* " : "> ") : "  ", kItems[i]);
		if (cellChanged(uint8_t(41 + line), buffer)) {
			g_tft.fillRect(0, y, int16_t(width - 74), kRowHeight, selected ? 0x0E9A : ST77XX_BLACK);
			g_tft.setTextColor(selected ? ST77XX_BLACK : 0xE71C);
			g_tft.setCursor(8, int16_t(y + 6));
			g_tft.print(buffer + 1); // the selection flag is not printed
		}

		snprintf(buffer, sizeof(buffer), "%c%s", selected ? '1' : '0', value);
		if (cellChanged(uint8_t(54 + line), buffer)) {
			const int16_t areaX = int16_t(width - 72);
			g_tft.fillRect(areaX, y, 72, kRowHeight, selected ? 0x0E9A : ST77XX_BLACK);
			g_tft.setTextColor(selected ? ST77XX_BLACK : 0x2DE7);
			g_tft.setCursor(int16_t(width - 8 - int16_t(6 * strlen(value))), int16_t(y + 6));
			g_tft.print(value);
		}
	}

	// A scroll hint on the right edge: a track with a thumb whose size is the window.
	if (cellValues_[67] != int16_t(startIndex)) {
		cellValues_[67] = int16_t(startIndex);
		const int16_t trackTop = kFirstRowY;
		const int16_t trackHeight = int16_t(kVisibleItems * kRowHeight);
		g_tft.drawFastVLine(int16_t(width - 3), trackTop, trackHeight, 0x2104);
		const int16_t thumbHeight = int16_t((int32_t(trackHeight) * kVisibleItems) / kItemCount);
		const int16_t thumbY = int16_t(trackTop + (int32_t(trackHeight - thumbHeight) * startIndex) /
							int32_t(kItemCount - kVisibleItems));
		g_tft.fillRect(int16_t(width - 4), thumbY, 3, thumbHeight, 0x3D8F);
	}

	g_tft.setTextSize(1);
	paintCell(68, 6, 226, int16_t(width - 12), 10, 0x6B4D, menuEditing_ ? "TURN: CHANGE   PRESS: DONE" : "TURN: SELECT   PRESS: EDIT");
}

void MasterApp::drawStatusBadge(int16_t x, int16_t y, const char *label, bool active, uint16_t onColor)
{
	g_tft.drawRoundRect(x, y, 64, 42, 6, ST77XX_WHITE);
	g_tft.fillRoundRect(x + 2, y + 2, 60, 38, 6, active ? onColor : 0x4208);
	g_tft.setTextColor(ST77XX_WHITE);
	g_tft.setCursor(x + 10, y + 14);
	g_tft.print(label);
}

void MasterApp::handleNote(bool on, byte channel, byte note, byte velocity)
{
	(void)velocity;
	if (channel != presetStore_.currentPreset().midiMap.channel || note > 127) return;
	if (applyBooleanFeedback(note, on)) markFeedbackSeen();
}

void MasterApp::handleControl(byte channel, byte control, byte value)
{
	// The host's telemetry lease lives on its own channel and is not part of any
	// preset's mapping, so it is answered before the mapping lookup that would
	// otherwise discard it.
	if (handleTelemetryControl(uint8_t(channel), uint8_t(control), uint8_t(value))) return;
	// A pin table arriving as channel messages: not part of any preset's mapping, and
	// answered before the mapping lookup that would otherwise discard it.
	if (RebelDeckPins::isPinWriteControl(uint8_t(control))) {
		handlePinControl(uint8_t(control), uint8_t(value));
		return;
	}
	// The OBS effect's colours, on the same transport for the same reason: a host that
	// wants to show what the deck is running asks for it.
	if (uint8_t(channel) == RebelDeckObsColours::kChannel &&
	    RebelDeckObsColours::isReadControl(uint8_t(control))) {
		const uint8_t half = uint8_t(value);
		if (half == 1 || half == 2) sendObsColourHalf(half);
		return;
	}
	// Writing one key of the palette: the deck applies it and keeps it, so a colour change
	// needs no flash and survives a power cycle.
	if (uint8_t(channel) == RebelDeckObsColours::kChannel &&
	    RebelDeckObsColours::isWriteControl(uint8_t(control))) {
		handleObsColourWrite(uint8_t(control), uint8_t(value));
		return;
	}
	// The preset settings, on the same transport for the same reason.
	if (RebelDeckSettings::isSettingsControl(uint8_t(control))) {
		handleSettingsControl(uint8_t(control), uint8_t(value));
		return;
	}
	const auto &map = presetStore_.currentPreset().midiMap;
	if (channel != map.channel || control > 127 || value > 127) return;
	for (uint8_t i = 0; i < 6; ++i) {
		if (control == map.faderCc[i]) {
			state_.faders[i] = value;
			faderFeedbackKnown_[i] = true;
			lastSentFaders_[i] = value;
			pickupArmed_[i] = abs(int(physicalFaders_[i]) - int(value)) > Config::kFaderPickupThreshold;
			markFeedbackSeen();
			return;
		}
	}
	if (applyBooleanFeedback(control, value >= 64)) markFeedbackSeen();
}

bool MasterApp::applyBooleanFeedback(uint8_t id, bool on)
{
	// kFeatureObsIntegration off: incoming status messages are just notes and CCs
	// someone else sent; they must not paint the deck's mute/LED/scene state.
	if constexpr (!::kFeatureObsIntegration) { (void)id; (void)on; return false; }
	const auto &map = presetStore_.currentPreset().midiMap;
	for (uint8_t i = 0; i < 6; ++i) {
		if (id == map.buttonNotes[i]) {
			state_.mute[i] = on;
			muteFeedbackKnown_[i] = true;
			return true;
		}
	}
	for (uint8_t i = 0; i < 16; ++i) {
		if (id == map.keypadNotes[i]) {
			state_.keypad[i] = on;
			keypadFeedbackKnown_[i] = true;
			return true;
		}
	}
	bool matchedScene = false;
	for (uint8_t i = 0; i < 4; ++i) {
		if (id == map.sceneNotes[i]) {
			if (on) { state_.activeScene = i; sceneFeedbackKnown_ = true; }
			matchedScene = true;
			break;
		}
	}
	if (id == map.streamStatusNote) {
		state_.live = on;
		liveFeedbackKnown_ = true;
	} else if (id == map.recordStatusNote) {
		state_.recording = on;
		recordingFeedbackKnown_ = true;
	} else if (id == map.micMuteStatusNote) {
		state_.micMuted = on;
		micFeedbackKnown_ = true;
	} else {
		return matchedScene;
	}
	return true;
}

void MasterApp::markFeedbackSeen()
{
	if constexpr (!::kFeatureObsIntegration) return;
	lastMidiSeenAt_ = millis();
	obsLinkActive_ = true;
	obsStateKnown_ = true;
	needsFullRedraw_ = true;
}

void MasterApp::resetFeedbackValidity()
{
	memset(muteFeedbackKnown_, 0, sizeof(muteFeedbackKnown_));
	memset(keypadFeedbackKnown_, 0, sizeof(keypadFeedbackKnown_));
	memset(faderFeedbackKnown_, 0, sizeof(faderFeedbackKnown_));
	sceneFeedbackKnown_ = liveFeedbackKnown_ = recordingFeedbackKnown_ = micFeedbackKnown_ = false;
	obsStateKnown_ = false;
	lastMidiSeenAt_ = 0;
}

void MasterApp::stepChannel(int8_t delta)
{
	const int next = (int(state_.selectedChannel) + int(delta) + 6) % 6;
	if (next == int(state_.selectedChannel)) return;
	state_.selectedChannel = uint8_t(next);
	needsFullRedraw_ = true;
	lastActivityAt_ = millis();
}

void MasterApp::stepKeypadCursor(int8_t delta)
{
	const int next = (int(keypadCursor_) + int(delta) + 16) % 16;
	if (next == int(keypadCursor_)) return;
	keypadCursor_ = uint8_t(next);
	needsFullRedraw_ = true;
	lastActivityAt_ = millis();
}

void MasterApp::toggleFocus()
{
	state_.activeView = (state_.activeView == ViewId::Detail) ? ViewId::Mixer : ViewId::Detail;
	needsFullRedraw_ = true;
	lastActivityAt_ = millis();
}

void MasterApp::handleMenuRotation(int8_t delta)
{
	if (!menuEditing_) {
			int next = int(menuIndex_) + delta;
		if (next < 0) next = 14;
		if (next > 14) next = 0;
		menuIndex_ = uint8_t(next);
		needsFullRedraw_ = true;
		return;
	}

	PresetImage &preset = presetStore_.currentPreset();
	switch (menuIndex_) {
		case 1:
			if (std::clamp<int>(preset.midiMap.channel + delta, 1, 16) != preset.midiMap.channel) {
				suppressHeldNotes();
				preset.midiMap.channel = std::clamp<int>(preset.midiMap.channel + delta, 1, 16);
				applyCurrentPreset(false);
			}
			break;
		case 2:
			// Two views remain, so this is a choice between them rather than a walk round
			// four. A preset saved with a retired page as its startup view shows the mixer.
			preset.startupView = (preset.startupView == ViewId::Detail) ? ViewId::Mixer : ViewId::Detail;
			state_.activeView = preset.startupView;
			break;
		case 3: {
			// A short list of choices rather than a raw number: nobody tunes a sleep timer
			// one minute at a time with a knob.
			static const uint8_t kStages[] = {0, 1, 5, 15, 30, 60};
			uint8_t index = 0;
			for (uint8_t i = 0; i < sizeof(kStages); ++i)
				if (kStages[i] == presetStore_.data().reserved) index = i;
			index = uint8_t((int(index) + (delta > 0 ? 1 : -1) + int(sizeof(kStages))) %
							int(sizeof(kStages)));
			presetStore_.data().reserved = kStages[index];
			presetStore_.save();
			break;
		}
		case 4:
			selectedPresetSlot_ = uint8_t((int(selectedPresetSlot_) + delta + Config::kPresetCount) % Config::kPresetCount);
			break;
		case 5:
			preset.displayBrightness = std::clamp<int>(preset.displayBrightness + delta * 8, 8, 255);
			analogWrite(Config::kTftBacklightPin, preset.displayBrightness);
			break;
		case 6:
			preset.rgbBrightness = std::clamp<int>(preset.rgbBrightness + delta * 4, 1, 255);
			slaveCommand_.brightness = preset.rgbBrightness;
			break;
		case 7:
			preset.rgbPowerLimitPercent = std::clamp<int>(preset.rgbPowerLimitPercent + delta * 5, 5, 100);
			slaveCommand_.powerLimitPercent = preset.rgbPowerLimitPercent;
			break;
		case 8: {
			int mode = int(preset.rgbMode) + delta;
			if (mode < 0) mode = int(kRgbModeMax);
			if (mode > int(kRgbModeMax)) mode = 0;
			preset.rgbMode = RgbMode(mode);
			slaveCommand_.rgbMode = uint8_t(preset.rgbMode);
			break;
		}
		case 9:
			preset.effectSpeed = std::clamp<int>(preset.effectSpeed + delta, 1, 40);
			slaveCommand_.effectSpeed = preset.effectSpeed;
			break;
		default:
			break;
	}

	needsFullRedraw_ = true;
}

void MasterApp::handleMenuClick()
{
	if (!menuOpen_) return;

	switch (menuIndex_) {
		case 0:
			menuEditing_ = false;
			break;
		case 1:
		case 2:
		case 3:
		case 4:
		case 5:
		case 6:
		case 7:
		case 8:
		case 9:
			menuEditing_ = !menuEditing_;
			break;
		case 10:
			presetStore_.data().presets[selectedPresetSlot_] = presetStore_.currentPreset();
			presetStore_.setLastPreset(selectedPresetSlot_);
			presetStore_.save();
			selectedPresetSlot_ = presetStore_.data().lastPreset;
			menuEditing_ = false;
			break;
		case 11:
			presetStore_.loadPreset(selectedPresetSlot_);
			applyCurrentPreset(true);
			presetStore_.save();
			menuEditing_ = false;
			break;
		case 12:
			presetStore_.resetToDefaults();
			applyCurrentPreset(true);
			menuEditing_ = false;
			break;
		case 14:
			menuOpen_ = false;
			menuEditing_ = false;
			keypadMapOpen_ = true;
			keypadMapSignature_ = 0;
			break;
		case 13:
			// A bring-up page is a service page, not a stop on the way round. It opens
			// from here and closes on a click or a long press.
			menuOpen_ = false;
			menuEditing_ = false;
			state_.activeView = ViewId::Diagnostics;
			diagnosticsPageOpen_ = true;
			lastDiagnosticsRepaintAt_ = 0;
			break;
	}

	needsFullRedraw_ = true;
}


} // namespace RebelDeck

#pragma once

#include "rebeldeck_pins.h"
#include "rebeldeck_preset.h"
#include "rebeldeck_settings.h"

namespace RebelDeck {

class MasterApp {
public:
	void setup();
	void loop();
	void handleNote(bool on, byte channel, byte note, byte velocity);
	void handleControl(byte channel, byte control, byte value);
	/** Answer the identity SysEx with version, contract, revision and feature flags. */
	bool handleSysEx(const uint8_t *data, size_t size);
	/** Send the identity reply, whether asked or unprompted. */
	void sendIdentityReply();
	/** The same report as short channel messages, for hosts that mangle SysEx. */
	void sendCompactIdentity(const uint8_t *reply);
	/** Announce on a schedule, whatever state the UI is in. */
	void maybeAnnounceIdentity();
	/** Emit a telemetry snapshot while the host's lease is alive. */
	void maybeEmitTelemetry();
	/** Send one snapshot of what the deck sees, on channel 16. */
	void sendTelemetrySnapshot();
	/** Take a start/stop from the host; false when the message is not ours. */
	bool handleTelemetryControl(uint8_t channel, uint8_t control, uint8_t value);
	/** Re-point the outputs this phase owns from the stored pin table. */
	void applyPins();
	/** The edge interrupt's body: an ISR has to be a free function, so it forwards
	 *  here. Public because that free function is not a member. */
	void onEncoderEdge();
	void appendSysExByte(uint8_t byte);

private:
	/** Accept or refuse a pin table from the host, and say which. */
	void handlePinWrite(const uint8_t *payload, size_t size);
	/** The same table, arriving as channel messages: start, one CC per byte, end. */
	void handlePinControl(uint8_t control, uint8_t value);
	/** The preset settings the on-device menu edits, arriving from the host. */
	void handleSettingsControl(uint8_t control, uint8_t value);
	void handleSettingsWrite(const uint8_t *payload, size_t size);
	void sendSettingsAck(uint8_t status);
	void sendSettings();
	bool settingsWriteActive_ = false;
	uint8_t settingsLength_ = 0;
	/**
	 * A reply built as a list of control changes and sent a few per loop.
	 *
	 * Writing ninety-seven packets into the USB FIFO in one go lost most of them: the host
	 * answered a colour read with forty-eight bytes out of ninety-six, which the editor reads
	 * as silence. The burst is queued instead and pumped, so the transport keeps up.
	 */
	struct OutBurst {
		static constexpr uint8_t kCapacity = 128;
		// Whole packets, not control/value pairs: a SysEx reply is several packets that must
		// stay together, and one control change slipped between them is a frame the host
		// refuses to parse - which is exactly how "the deck did not answer" happened.
		uint8_t packets[kCapacity][4] = {};
		uint8_t length = 0;
		uint8_t sent = 0;
	} burst_;
	/** Append one packet. Starts a new burst when the old one has finished. */
	void queuePacket(const uint8_t packet[4]);
	/** Append a control change on the reserved channel. */
	void queueControl(uint8_t control, uint8_t value);
	/** Append a SysEx frame, split into three-byte packets. */
	void queueSysEx(const uint8_t *frame, size_t size);
	/** Send a few queued packets. Called every loop; stops early if the FIFO is full. */
	void pumpBurst();
	uint8_t settingsBuffer_[RebelDeckSettings::kPayloadBytes] = {};
	/** Send the table the deck is actually driving, so the app need not guess. */
	void sendPinTable();
	// Sixteen keys of one half of the OBS effect's colours, as control changes.
	void sendObsColourHalf(uint8_t half);
	/** Write one key of one half from host nibbles, apply it, and persist. */
	void writeObsColourKey(uint8_t key, bool activeHalf, uint32_t rgb);
	/** Hand the slave whichever halves are still outstanding. */
	bool sendPaletteToSlave();
	void sendPinWriteAck(uint8_t status);
	/** The pin for white LED `index`, from the stored table (255 = unassigned). */
	uint8_t ledPin(uint8_t index) const;
	/** Master fader `index`, and the encoder, from the stored table (255 = anything
	 *  that is not fitted). */
	uint8_t faderPin(uint8_t index) const;
	uint8_t encoderPinA() const;
	uint8_t encoderPinB() const;
	uint8_t encoderButtonPin() const;
	/** True when both encoder channels are fitted. Compile-time kEncoderPresent says
	 *  whether the build has one at all; this says whether the table still names it. */
	bool encoderFitted() const;
	void driveLed(uint8_t index, bool on);
	void setupUsb();
	void setupDisplay();
	void setupI2c();
	void setupInputs();
	void setupState();
	void setupLinkLed();
	void applyCurrentPreset(bool applyStartupView);
	void markMidiDirty();
	void renderStatusIcons();
	void noteLoopDuration(uint32_t us) { ++frames_; if (us > loopMaxUs_) loopMaxUs_ = us; }
	void updateObservedLinkState();
	void updateLinkLed();
	void processPhysicalFader(uint8_t index, uint16_t rawValue, uint16_t lowerBound, uint16_t upperBound);

	void updateLocalFaders();
	void updateEncoder();
	void updateButtonHold();
	void pollSlave();
	void setSlaveOnline(bool online);
	void readMidi();
	void syncMidi();
	bool sendMidiMessage(uint8_t type, uint8_t data1, uint8_t data2, uint8_t channel);
	void suppressHeldNotes();
	void syncNote(bool pressed, uint8_t note, uint8_t channel, bool &active,
		      uint8_t &sentNote, uint8_t &sentChannel, bool &suppressed, bool &releasePending);
	/** True once a held control has been down for its configured hold time (0 = at once).
	 *  Letting go resets it, so the next press waits the hold time again. */
	static bool heldLongEnough(bool down, uint32_t holdMs, uint32_t &since, bool &met);
	void syncWhiteLeds();
	void syncSlaveCommand();
	void render();
	void renderSplash();
	void renderMixerView();
	void renderDetailView();
	void renderDiagnosticsView();
	void renderKeypadMapView();
	void renderMenuOverlay();
	void drawStatusBadge(int16_t x, int16_t y, const char *label, bool active, uint16_t onColor);
	void handleMenuRotation(int8_t delta);
	void handleMenuClick();


	bool applyBooleanFeedback(uint8_t id, bool on);
	void markFeedbackSeen();
	void resetFeedbackValidity();

private:
	PresetStore presetStore_;
	/** The OBS effect's colours, held in their own EEPROM block. */
	ObsPaletteStore paletteStore_;
	/** Which halves of the palette the slave still has to be told about. */
	uint8_t paletteDirty_ = 0x03;
	/** Set when the slave still has to hear about a change; cleared once it has. */
	bool paletteSendPending_ = false;
	/** A key being written by the host: which one, and the nibbles of its three channels. */
	int8_t colourWriteKey_ = -1;
	uint8_t colourWriteNibbles_[6] = {};
	uint8_t colourWriteCount_ = 0;
	/** The bring-up page: opened from CONFIG, never part of the rotation. */
	bool diagnosticsPageOpen_ = false;
	/** False until the first frame of the main UI has been drawn. */
	bool bootViewSettled_ = false;
	/** False until the first frame of the main UI has been drawn. */

	/** The keypad map, opened the same way: what each of the sixteen keys does. */
	bool keypadMapOpen_ = false;
	uint8_t keypadCursor_ = 0;
	/** When the last detent was counted: a press close behind it is the turning. */
	uint32_t lastEncoderDetentAt_ = 0;
	/** A press that arrived while the shaft was moving, so its release is not a click. */
	bool encoderPressIgnored_ = false;
	/** What the map was last drawn for, so it is only redrawn when something moved. */
	uint32_t keypadMapSignature_ = 0;
	/** The page the last frame drew: opening or closing one is a change of screen. */
	uint8_t lastRenderedPage_ = 0;
	/** True while the bring-up page is what the panel is showing. */
	bool showingDiagnostics() const
	{
		return selfTestMode_ || diagnosticsPageOpen_ || state_.activeView == ViewId::Diagnostics;
	}
	/** Move the mixer's cursor, which is the same channel the focus page shows. */
	void stepChannel(int8_t delta);
	/** Mixer and focus page, the only two views there are now. */
	void stepKeypadCursor(int8_t delta);
	void toggleFocus();
	/** Handle a select or a nibble from the host. */
	void handleObsColourWrite(uint8_t control, uint8_t value);
	ControllerState state_ {};
	SlaveStatePacket slaveState_ {};
	SlaveCommandPacket slaveCommand_ {};
	bool buttonPressed_[6] = {false};
	bool keypadPressed_[16] = {false};
	bool faderValid_[6] = {false};
	uint8_t physicalFaders_[6] = {0};
	bool pickupArmed_[6] = {false};
	uint8_t lastSentFaders_[6] = {0};
	bool lastSentButtons_[6] = {false};
	bool lastSentKeypad_[16] = {false};
	uint8_t sentButtonNotes_[6] = {0};
	uint8_t sentButtonChannels_[6] = {0};
	uint8_t sentKeypadNotes_[16] = {0};
	uint8_t sentKeypadChannels_[16] = {0};
	bool suppressedButtons_[6] = {false};
	bool suppressedKeypad_[16] = {false};
	bool pendingButtonOff_[6] = {false};
	bool pendingKeypadOff_[16] = {false};
	uint32_t buttonHoldSince_[6] = {0};
	bool buttonHoldMet_[6] = {false};
	uint32_t keypadHoldSince_[16] = {0};
	bool keypadHoldMet_[16] = {false};
	bool menuOpen_ = false;
	bool menuEditing_ = false;
	uint8_t menuIndex_ = 0;
	uint8_t selectedPresetSlot_ = 0;
	uint32_t splashStartedAt_ = 0;
	/** What the splash last drew, so a frame repaints only what moved. -1 means nothing yet. */
	int8_t splashPct_ = -1;
	int8_t splashStage_ = -1;
	uint32_t lastUiRefreshAt_ = 0;
	uint32_t lastSlavePollAt_ = 0;
	uint32_t lastMidiReadAt_ = 0;
	// USB MIDI packets are reassembled here: the transport's byte stream has no way
	// to say "a SysEx starts", so the leading F0 is implied by the packet code.
	uint8_t sysexBuffer_[64] = {};
	uint8_t sysexLength_ = 0;
	uint32_t lastIdentityAnnounceAt_ = 0;
	uint8_t pinWriteBuffer_[RebelDeckPins::kCcPayloadBytes] = {};
	uint8_t pinWriteLength_ = 0;
	bool pinWriteActive_ = false;
	uint32_t lastFaderSendAt_ = 0;
	uint8_t encoderState_ = 3;
	int8_t encoderAccum_ = 0;
	bool encoderButtonPrev_ = true;
	/** Debounce: the level seen now, and the level that has held long enough to mean it.
	 *  A push switch bounces, and the wobble of a detented shaft blips the switch while
	 *  the knob turns, which on the bench invented a press per revolution. */
	bool encoderButtonRaw_ = true;
	bool encoderButtonStable_ = true;
	uint32_t encoderButtonRawChangedAt_ = 0;
	/** Edge interrupt: the ISR decodes every transition, so a detent cannot be lost
	 *  while the loop is drawing the screen. The loop only drains this. */
	/** Ask for a diagnostics repaint, at a rate a person can read. */
	void requestDiagnosticsRepaint();
	uint32_t lastDiagnosticsRepaintAt_ = 0;
	/** Every region of every view remembers what it last drew. A page that repaints
	 *  itself in full each time a value moves is a flash, however fast the bus, so a
	 *  view paints only the cells whose text or bar actually changed. */
	static constexpr uint8_t kCellSlots = 70;
	struct CellText { char text[40]; };
	CellText cells_[kCellSlots] = {};
	int16_t cellValues_[kCellSlots] = {};
	bool menuPanelDrawn_ = false;
	/** The window the menu was last drawn with, so a scroll repaints the list once. */
	int8_t menuStartDrawn_ = -1;
	bool splashDrawn_ = false;
	/** True when the text differs from what is on the glass (and records the new text). */
	bool cellChanged(uint8_t slot, const char *text);
	/** Clear a region and print into it, only if its text changed. */
	void paintCell(uint8_t slot, int16_t x, int16_t y, int16_t w, int16_t h, uint16_t colour, const char *text);
	/** Repaint a bar's column, only if its value changed. */
	void paintBar(uint8_t slot, int16_t x, int16_t y, int16_t w, int16_t h, uint8_t value, uint16_t colour);
	/** The same idea, filled left to right, for a level meter. */
	void paintMeter(uint8_t slot, int16_t x, int16_t y, int16_t w, int16_t h, uint8_t value, uint16_t colour);
	void invalidateCells();

	/** The diagnostics page compares each row with what is already on the glass and
	 *  draws only the rows that changed: a full repaint of a live page always flickers,
	 *  however fast the bus is. Invalidated whenever the screen is cleared. */
	uint16_t diagKeypadMask_ = 0xFFFF;
	/** The top status strip is drawn on every render too, so it is cached for the same
	 *  reason: comparing text is cheaper than flashing a band of the panel. */
	char statusLineCache_[32] = {};
	bool lastSelfTestBadge_ = false;
	void attachEncoderInterrupts();
	bool encoderInterrupts_ = false;
	/** The pins the interrupt is armed on now, so a move can disarm the old ones. */
	uint8_t encoderIntPinA_ = 255;
	uint8_t encoderIntPinB_ = 255;
	volatile int8_t encoderEdgeAccum_ = 0;
	volatile uint8_t encoderEdgeState_ = 3;
	/** Which way the last detent went, and whether the knob has since turned back. The
	 *  corner where the direction reverses consumes one transition to bounce and
	 *  hysteresis, so the first detent after it needs one quadrant fewer. */
	int8_t lastDetentSign_ = 0;
	bool reversalArmed_ = false;
	bool encoderLongPressFired_ = false;
	uint32_t encoderPressStartedAt_ = 0;
	uint16_t localFaderFiltered_[3] = {0};
	bool slaveOnline_ = false;
	bool usbWasMounted_ = false;
	bool obsLinkActive_ = false;
	bool obsStateKnown_ = false;
	bool muteFeedbackKnown_[6] = {false};
	bool keypadFeedbackKnown_[16] = {false};
	bool faderFeedbackKnown_[6] = {false};
	bool sceneFeedbackKnown_ = false;
	bool liveFeedbackKnown_ = false;
	bool recordingFeedbackKnown_ = false;
	bool micFeedbackKnown_ = false;
	bool selfTestMode_ = false;
	uint8_t lastSlaveHeartbeat_ = 0;
	uint32_t lastSlaveSeenAt_ = 0;
	uint32_t lastMidiSeenAt_ = 0;
	uint16_t slavePollErrors_ = 0;
	// Worst loop time since boot and the number of loops, shown on the Diag view.
	uint32_t loopMaxUs_ = 0;
	uint32_t frames_ = 0;
	// Raw range seen per local fader, for spotting a dirty or dead track.
	uint16_t faderMin_[3] = {65535, 65535, 65535};
	uint16_t faderMax_[3] = {0, 0, 0};
	// Live telemetry: the host's lease, when it last refreshed it, when we last
	// spoke, and the two counters that make a snapshot meaningful.
	bool telemetryOn_ = false;
	uint32_t telemetryRequestedAt_ = 0;
	uint32_t lastTelemetryAt_ = 0;
	uint8_t telemetrySeq_ = 0;
	int16_t telemetryTurns_ = 0;
	uint8_t whiteLedMask_ = 0;
	// Lamp test: a leased override of the LED outputs, for proving six lamps on a
	// carrier that has no faders to mirror. Zero mask with `active` unset is the
	// normal path.
	bool lampTestActive_ = false;
	uint32_t lampTestAt_ = 0;
	uint8_t lampTestMask_ = 0;
	bool needsFullRedraw_ = true;
	// Idle screensaver: last time anything was touched, and whether the panel
	// is currently blanked so the blank is drawn once instead of every loop.
	uint32_t lastActivityAt_ = 0;
	bool screenBlanked_ = false;
	ViewId lastRenderedView_ = ViewId::Mixer;
	bool lastRenderedMenuOpen_ = false;
	bool hasRenderedMainUi_ = false;
};

} // namespace RebelDeck

#include <algorithm>
#include <cstring>
#include <functional>
#include <map>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>
#include "Arduino.h"
#include "Wire.h"
#include "Adafruit_NeoPixel.h"
#include "hardware/sync.h"
#define private public
#include "rebeldeck_slave.h"
#undef private
// MSVC lacks GCC's packed attribute; apply it only to the wire/type declarations.
#ifdef _MSC_VER
#pragma pack(push, 1)
#endif
#include "rebeldeck_types.h"
#ifdef _MSC_VER
#pragma pack(pop)
#endif
#include "rebeldeck_config.h"
#include "rebeldeck_validation.h"
#include "rebeldeck_slave.cpp"

using namespace RebelDeck;
namespace Host {
uint32_t now = 0;
int adcBits = 10;
std::vector<std::pair<unsigned, int>> adcReads;
unsigned modes[64] {};
unsigned levels[64] {};
bool keys[16] {};
bool buttons[6] {};
bool irqEnabled = true;
std::vector<uint32_t> irqStack;
unsigned irqSaves = 0, irqRestores = 0, unconditionalEnables = 0;
bool rowDrivenHigh = false;
bool rowOutputBeforeLowLatch = false;
bool rowLowLatchSet[64] {};
bool overlappingRowOutputs = false;
bool conflictingRowDrivers = false;
unsigned columnSamples = 0;
std::vector<unsigned> digitalReads;
std::map<unsigned, int> genericLevels;
void reset() {
    now = 0;
    adcBits = 10;
    adcReads.clear();
    std::fill(std::begin(modes), std::end(modes), INPUT);
    std::fill(std::begin(levels), std::end(levels), LOW);
    std::fill(std::begin(keys), std::end(keys), false);
    std::fill(std::begin(buttons), std::end(buttons), false);
    irqEnabled = true;
    irqStack.clear();
    irqSaves = irqRestores = unconditionalEnables = 0;
    rowDrivenHigh = false;
    rowOutputBeforeLowLatch = overlappingRowOutputs = conflictingRowDrivers = false;
    std::fill(std::begin(rowLowLatchSet), std::end(rowLowLatchSet), false);
    columnSamples = 0;
    digitalReads.clear();
    genericLevels.clear();
    Wire = TwoWire {};
    g_command = SlaveCommandPacket {};
    g_slave = nullptr;
    g_strip.onPixel = nullptr;
}
void require(bool condition, const char *message) {
    if (!condition) throw std::runtime_error(message);
}
}
TwoWire Wire;
uint32_t millis() { return Host::now; }
void delay(unsigned ms) { Host::now += ms; }
void delayMicroseconds(unsigned) {}
void analogReadResolution(int bits) { Host::adcBits = bits; }
int analogRead(unsigned pin) {
    Host::adcReads.emplace_back(pin, Host::adcBits);
    return (1 << Host::adcBits) - 1;
}
void checkRowDrive(unsigned pin) {
    for (unsigned row : Config::kKeypadRowPins)
        if (pin == row && Host::modes[row] == OUTPUT && Host::levels[row] == HIGH)
            Host::rowDrivenHigh = true;
    unsigned outputs = 0;
    for (unsigned row : Config::kKeypadRowPins) outputs += Host::modes[row] == OUTPUT;
    if (outputs > 1) Host::overlappingRowOutputs = true;
    for (unsigned col = 0; col < 4; ++col) {
        bool high = false, low = false;
        for (unsigned row = 0; row < 4; ++row) {
            unsigned rowPin = Config::kKeypadRowPins[row];
            if (Host::keys[row * 4 + col] && Host::modes[rowPin] == OUTPUT) {
                high |= Host::levels[rowPin] == HIGH;
                low |= Host::levels[rowPin] == LOW;
            }
        }
        if (high && low) Host::conflictingRowDrivers = true;
    }
}
void pinMode(unsigned pin, unsigned mode) {
    for (unsigned row : Config::kKeypadRowPins) if (row == pin) {
        if (mode == OUTPUT && !Host::rowLowLatchSet[pin]) Host::rowOutputBeforeLowLatch = true;
        if (mode == INPUT) Host::rowLowLatchSet[pin] = false;
    }
    Host::modes[pin] = mode;
    checkRowDrive(pin);
}
void digitalWrite(unsigned pin, unsigned level) {
    Host::levels[pin] = level;
    Host::rowLowLatchSet[pin] = level == LOW;
    checkRowDrive(pin);
}
int digitalRead(unsigned pin) {
    Host::digitalReads.push_back(pin);
    for (unsigned col = 0; col < 4; ++col) if (pin == Config::kKeypadColPins[col]) {
        ++Host::columnSamples;
        for (unsigned row = 0; row < 4; ++row) {
            unsigned rowPin = Config::kKeypadRowPins[row];
            if (Host::keys[row * 4 + col] && Host::modes[rowPin] == OUTPUT && Host::levels[rowPin] == LOW) return LOW;
        }
        return HIGH;
    }
    for (unsigned i = 0; i < 6; ++i) if (pin == Config::kButtonPins[i]) return Host::buttons[i] ? LOW : HIGH;
    // Pins the table has moved to, which no compiled-in list knows about.
    const auto it = Host::genericLevels.find(pin);
    if (it != Host::genericLevels.end()) return it->second;
    return HIGH;
}
void noInterrupts() { Host::irqEnabled = false; }
void interrupts() { Host::irqEnabled = true; ++Host::unconditionalEnables; }
uint32_t save_and_disable_interrupts() {
    uint32_t status = Host::irqEnabled ? 0U : 1U;
    Host::irqStack.push_back(status);
    Host::irqEnabled = false;
    ++Host::irqSaves;
    return status;
}
void restore_interrupts(uint32_t status) {
    Host::require(!Host::irqStack.empty(), "restore must pair with an IRQ save");
    Host::require(Host::irqStack.back() == status, "must restore the exact prior PRIMASK");
    Host::irqEnabled = (status & 1U) == 0;
    Host::irqStack.pop_back();
    ++Host::irqRestores;
}

void adc_before_initial_sample() {
    SlaveApp app;
    app.setupInputs();
    Host::require(Host::adcReads.size() == 3, "initial samples missing");
    for (unsigned i = 0; i < 3; ++i) {
        Host::require(Config::kSlaveFaderPins[i] == 26 + i, "ADC mapping must remain GPIO26/27/28");
        Host::require(Host::adcReads[i].second == 12, "first ADC sample must use 12-bit resolution");
        Host::require(Host::adcReads[i].first == Config::kSlaveFaderPins[i], "fader pin mapping changed");
        Host::require(app.faderFiltered_[i] == 4095, "initial fader full scale must be 4095");
    }
    app.readFaders();
    app.onDataRequested();
    SlaveStatePacket state {};
    Host::require(Wire.written.size() == sizeof(state), "state packet length changed");
    std::memcpy(&state, Wire.written.data(), sizeof(state));
    for (unsigned i = 0; i < 3; ++i) Host::require(state.faders[i] == 4095, "fader wire sample lost 12-bit scale");
}

void keypad_setup_high_impedance() {
    for (unsigned row : Config::kKeypadRowPins) Host::levels[row] = HIGH;
    SlaveApp app;
    app.setupInputs();
    for (unsigned row : Config::kKeypadRowPins)
        Host::require(Host::modes[row] == INPUT, "idle keypad rows must be high-impedance INPUT");
    Host::require(!Host::rowDrivenHigh, "setup must never drive a keypad row HIGH");
    for (unsigned col : Config::kKeypadColPins)
        Host::require(Host::modes[col] == INPUT_PULLUP, "keypad columns must retain pull-ups");
}

void keypad_same_column_safe_and_debounced() {
    SlaveApp app;
    app.setupInputs();
    Host::keys[1] = Host::keys[13] = true;
    auto scan = [&]() {
        app.readKeypad();
        Host::require(!Host::conflictingRowDrivers, "same-column keys must not connect HIGH and LOW row outputs");
        Host::require(!Host::rowDrivenHigh, "inactive rows must never drive HIGH");
        Host::require(!Host::overlappingRowOutputs, "only one row may be driven at a time");
        Host::require(!Host::rowOutputBeforeLowLatch, "LOW latch must be written BEFORE enabling row OUTPUT");
        for (unsigned row : Config::kKeypadRowPins)
            Host::require(Host::modes[row] == INPUT, "all rows must float again after every scan");
    };
    scan();
    Host::require(app.lastKeypadMask_ == 0, "keys must not debounce immediately");
    Host::now += Config::kKeypadDebounceMs - 1;
    scan();
    Host::require(app.lastKeypadMask_ == 0, "keys must respect the full debounce interval");
    ++Host::now;
    scan();
    const uint16_t mask = uint16_t((1U << 1) | (1U << 13));
    Host::require(app.lastKeypadMask_ == mask, "both same-column keys must debounce independently");
    app.onDataRequested();
    SlaveStatePacket packet {};
    std::memcpy(&packet, Wire.written.data(), sizeof(packet));
    Host::require(packet.keypadMask == mask, "both keys must reach the unchanged wire packet");
    Host::keys[1] = Host::keys[13] = false;
    scan();
    Host::require(app.lastKeypadMask_ == mask, "release must also debounce");
    Host::now += Config::kKeypadDebounceMs;
    scan();
    Host::require(app.lastKeypadMask_ == 0, "both released keys must clear");
    Host::require(Host::columnSamples == 5 * 16, "each scan must sample all sixteen keys");
}

SlaveCommandPacket command(uint32_t color, uint8_t brightness = 255) {
    return SlaveCommandPacket {brightness, 100, uint8_t(RgbMode::StaticColor), 12, 0, color};
}

bool sameCommand(const SlaveCommandPacket &a, const SlaveCommandPacket &b) {
    return std::memcmp(&a, &b, sizeof(a)) == 0;
}

void queueCommand(const SlaveCommandPacket &packet) {
    const auto bytes = reinterpret_cast<const uint8_t *>(&packet);
    Wire.received.assign(bytes, bytes + sizeof(packet));
}

void sendCommand(SlaveApp &app, const SlaveCommandPacket &packet) {
    queueCommand(packet);
    app.onCommandReceived(sizeof(packet));
}


void command_clamps_rather_than_dropping_everything() {
    // A speed outside the effect range used to make the slave ignore the whole packet,
    // so the mode and the brightness froze with it. The mode must arrive regardless.
    SlaveApp app;
    sendCommand(app, command(0x00ff0000, 240));
    SlaveCommandPacket fast {200, 100, uint8_t(RgbMode::Effects), 100, 0, 0x00204060};
    sendCommand(app, fast);
    Host::require(g_command.effectSpeed == kEffectSpeedMax, "an out-of-range speed must be clamped, not fatal");
    Host::require(g_command.rgbMode == uint8_t(RgbMode::Effects), "and the mode must still arrive");
    Host::require(g_command.brightness == 200, "along with the brightness");

    SlaveCommandPacket slow {120, 100, uint8_t(RgbMode::Ripple), 0, 0, 0};
    sendCommand(app, slow);
    Host::require(g_command.effectSpeed == 0, "zero is a speed: the slowest effect, not an error");
    Host::require(g_command.rgbMode == uint8_t(RgbMode::Ripple), "and the ripple still arrives");
}


void a_moved_strip_is_rebuilt_on_its_new_pin() {
    // The strip is an output the table can move: setPin re-points the driver, so a
    // rewired strip lights up on the next frame instead of demanding a reflash.
    SlaveApp app;
    SlavePinsPacket packet {};
    packet.tag = kSlavePinsTag;
    packet.revision = 0x1234;
    packet.pins[0] = 26; packet.pins[1] = 27; packet.pins[2] = 28;      // faders
    for (uint8_t i = 0; i < 6; ++i) packet.pins[3 + i] = uint8_t(10 + i); // buttons
    for (uint8_t i = 0; i < 4; ++i) packet.pins[9 + i] = uint8_t(2 + i);  // rows
    for (uint8_t i = 0; i < 4; ++i) packet.pins[13 + i] = uint8_t(6 + i); // cols
    packet.pins[17] = 21;                                                 // the strip, moved
    Wire.received.assign(reinterpret_cast<const uint8_t *>(&packet),
                         reinterpret_cast<const uint8_t *>(&packet) + sizeof(packet));
    const unsigned beginsBefore = g_strip.begins;
    app.onPinsReceived(sizeof(packet));
    Host::require(g_strip.pin == 21, "the strip must move to the pin the table names");
    Host::require(g_strip.begins > beginsBefore, "and the output must be re-armed");
    Host::require(app.pinsRevision_ == 0x1234, "the table must be adopted");
}

void command_staged_until_complete() {
    SlaveApp app;
    const auto old = command(0x00ff0000, 240);
    const auto next = command(0x000000ff, 16);
    sendCommand(app, old);
    Host::require(sameCommand(g_command, old), "valid baseline command must be accepted");
    queueCommand(next);
    unsigned bytesRead = 0;
    Wire.afterRead = [&]() {
        ++bytesRead;
        Host::require(sameCommand(g_command, old), "published command must remain unchanged until ALL bytes have been staged");
    };
    app.onCommandReceived(sizeof(next));
    Wire.afterRead = nullptr;
    Host::require(bytesRead == sizeof(next), "the complete packet must be consumed");
    Host::require(sameCommand(g_command, next), "a complete valid command must publish exactly once");
}

void command_rejects_incomplete_and_extra_bytes() {
    SlaveApp app;
    const auto old = command(0x00123456, 96);
    const auto next = command(0x00abcdef, 17);
    sendCommand(app, old);
    const auto bytes = reinterpret_cast<const uint8_t *>(&next);
    for (int reported = -1; reported <= 11; ++reported) {
        for (unsigned available = 0; available <= 11; ++available) {
            if (reported == sizeof(next) && available == sizeof(next)) continue;
            app.masterLinked_ = false;
            app.lastMasterSeenAt_ = 7;
            Host::now = 100;
            Wire.received.clear();
            for (unsigned i = 0; i < available; ++i) Wire.received.push_back(bytes[i % sizeof(next)]);
            app.onCommandReceived(reported);
            Host::require(sameCommand(g_command, old), "reported/available length mismatch must not publish any command bytes");
            Host::require(!app.masterLinked_ && app.lastMasterSeenAt_ == 7, "rejected packet must not refresh the valid-command link state");
            Host::require(Wire.received.empty(), "rejected packets must be drained");
        }
    }
    sendCommand(app, next);
    Host::require(sameCommand(g_command, next), "a valid command after rejected traffic must still succeed");
}

void command_field_validation_and_legal_boundaries() {
    SlaveApp app;
    const auto old = command(0x00ff0000, 96);
    for (unsigned field = 0; field < 4; ++field) {
        for (unsigned value = 0; value <= 255; ++value) {
            sendCommand(app, old);
            auto candidate = command(0x000000ff, 17);
            candidate.activeMask = 0xa55a;
            bool valid = true;
            switch (field) {
                case 0: candidate.rgbMode = uint8_t(value); valid = value <= kRgbModeMax; break;
                case 1: candidate.powerLimitPercent = uint8_t(value); valid = value <= 100; break;
                case 2: candidate.effectSpeed = uint8_t(value); valid = value <= kEffectSpeedMax; break;
                case 3: candidate.brightness = uint8_t(value); break;
            }
            Host::require(isValidSlaveCommand(candidate) == valid, "shared validator must honor every byte-valued field boundary");
            app.masterLinked_ = false;
            app.lastMasterSeenAt_ = 7;
            Host::now = 100;
            sendCommand(app, candidate);
            // A field this build cannot use is clamped, and the rest of the command still
            // arrives. Dropping the whole packet for one out-of-range speed froze the mode
            // and the brightness with it - the strip stopped responding to everything.
            SlaveCommandPacket expected = candidate;
            if (expected.rgbMode > kRgbModeMax) expected.rgbMode = uint8_t(RgbMode::StaticColor);
            if (expected.powerLimitPercent > 100) expected.powerLimitPercent = 100;
            if (expected.effectSpeed > kEffectSpeedMax) expected.effectSpeed = kEffectSpeedMax;
            Host::require(sameCommand(g_command, expected), "an out-of-range field must be clamped, never fatal");
            Host::require(app.masterLinked_, "and the master counts as linked either way");
            Host::require(app.lastMasterSeenAt_ == 100U, "a consumable command refreshes the link timestamp");
            Host::require(Wire.received.empty(), "validated or rejected packet must be fully consumed");
            (void)old;
        }
    }
}

void the_palette_follows_the_master() {
    SlaveApp app;
    // Until the master says otherwise the compiled red and green stand in.
    auto cmd = command(0x00123456, 40);
    cmd.rgbMode = uint8_t(RgbMode::ObsStatus);
    cmd.activeMask = 0x0001;
    sendCommand(app, cmd);
    app.renderRgb();
    Host::require(g_strip.colors[Config::kKeyToLedIndex[0]] == kObsKeyActiveColors[0],
                  "without a palette the compiled colours are what the effect shows");

    // Half one: every key base blue. Half two: every key active white.
    SlavePalettePacket base {};
    base.tag = kSlavePaletteTag;
    base.half = kPaletteBaseHalf;
    for (unsigned key = 0; key < 16; ++key) {
        base.rgb[key * 3 + 0] = 0x00;
        base.rgb[key * 3 + 1] = 0x00;
        base.rgb[key * 3 + 2] = 0xff;
    }
    SlavePalettePacket active = base;
    active.half = kPaletteActiveHalf;
    for (unsigned key = 0; key < 16; ++key) {
        active.rgb[key * 3 + 0] = 0x00;
        active.rgb[key * 3 + 1] = 0xff;
        active.rgb[key * 3 + 2] = 0xff;
    }
    for (auto *packet : {&base, &active}) {
        Wire.received.assign(reinterpret_cast<uint8_t *>(packet),
                             reinterpret_cast<uint8_t *>(packet) + sizeof(*packet));
        app.onCommandReceived(sizeof(*packet));
        Host::require(Wire.received.empty(), "a palette packet must be consumed whole");
    }

    cmd.activeMask = 0x0001;
    sendCommand(app, cmd);
    app.renderRgb();
    Host::require(g_strip.colors[Config::kKeyToLedIndex[0]] == 0x0000ffff,
                  "an active key shows the master's active colour");
    Host::require(g_strip.colors[Config::kKeyToLedIndex[1]] == 0x000000ff,
                  "an inactive key shows the master's base colour");
}

void rgb_frame_uses_one_immutable_command() {
    SlaveApp app;
    app.rippleMask_ = 0x8421;
    for (unsigned mode = 0; mode <= 4; ++mode) {
        auto old = command(0x0065a987, 240);
        old.rgbMode = uint8_t(mode);
        old.powerLimitPercent = 80;
        old.effectSpeed = 4;
        old.activeMask = 0xa55a;
        auto next = command(0x00123456, 17);
        next.rgbMode = uint8_t(mode == 1 ? RgbMode::ObsStatus : RgbMode::StaticColor);
        next.powerLimitPercent = 33;
        next.effectSpeed = 31;
        next.activeMask = 0x5aa5;
        sendCommand(app, old);
        app.renderRgb();
        const auto oldColors = g_strip.colors;
        const auto oldBrightness = g_strip.brightness;
        sendCommand(app, next);
        app.renderRgb();
        const auto nextColors = g_strip.colors;
        const auto nextBrightness = g_strip.brightness;
        sendCommand(app, old);
        bool injected = false;
        g_strip.onPixel = [&](unsigned index) {
            if (!injected && index == Config::kKeyToLedIndex[0]) {
                injected = true;
                sendCommand(app, next);
            }
        };
        app.renderRgb();
        g_strip.onPixel = nullptr;
        Host::require(injected, "the receive callback must interleave during the actual frame");
        Host::require(g_strip.colors == oldColors && g_strip.brightness == oldBrightness, "an I2C command received mid-render must not mix mode/color/power/brightness within a frame");
        Host::require(sameCommand(g_command, next), "interleaved valid command must still publish for the next frame");
        app.renderRgb();
        Host::require(g_strip.colors == nextColors && g_strip.brightness == nextBrightness, "the next render must use the complete newly published command");
        Host::require(g_strip.colors[Config::kSacrificialLedIndex] == 0, "sacrificial LED must stay dark");
    }
}

void command_snapshot_preserves_irq_state() {
    SlaveApp app;
    for (bool enabled : {false, true}) {
        Host::irqEnabled = enabled;
        const unsigned saves = Host::irqSaves;
        const unsigned restores = Host::irqRestores;
        queueCommand(command(0x00123456));
        Wire.afterRead = [&]() {
            Host::require(Host::irqEnabled == enabled && Host::irqStack.empty(), "I2C reads must stay outside the publication critical section");
        };
        app.onCommandReceived(sizeof(SlaveCommandPacket));
        Wire.afterRead = nullptr;
        Host::require(Host::irqSaves == saves + 1 && Host::irqRestores == restores + 1, "command publication must have one short IRQ-preserving critical section");
        Host::require(Host::irqEnabled == enabled, "receive callback must preserve an already disabled IRQ state");
        g_strip.onPixel = [&](unsigned) {
            Host::require(Host::irqEnabled == enabled && Host::irqStack.empty(), "RGB rendering must run outside the snapshot critical section");
        };
        app.renderRgb();
        g_strip.onPixel = nullptr;
        Host::require(Host::irqSaves == saves + 2 && Host::irqRestores == restores + 2, "each render must take exactly one protected command snapshot");
        Host::require(Host::irqEnabled == enabled && Host::irqStack.empty(), "render must restore exact incoming IRQ state");
    }
    Host::require(Host::unconditionalEnables == 0, "never use unconditional interrupts() inside a callback or snapshot");
}

void request_snapshot_preserves_irq_state() {
    SlaveApp app;
    for (bool enabled : {false, true}) {
        Host::irqEnabled = enabled;
        app.faderFiltered_[0] = 4095;
        app.faderFiltered_[1] = 2048;
        app.faderFiltered_[2] = 17;
        app.buttons_[0] = app.buttons_[5] = true;
        app.keypad_[0] = app.keypad_[15] = true;
        const unsigned saves = Host::irqSaves;
        const unsigned restores = Host::irqRestores;
        const uint8_t heartbeat = app.heartbeat_;
        Wire.beforeWrite = [&]() {
            Host::require(Host::irqEnabled == enabled && Host::irqStack.empty(), "Wire.write must run outside the input snapshot critical section");
            std::fill(std::begin(app.faderFiltered_), std::end(app.faderFiltered_), 0);
            std::fill(std::begin(app.buttons_), std::end(app.buttons_), false);
            std::fill(std::begin(app.keypad_), std::end(app.keypad_), false);
        };
        app.onDataRequested();
        Wire.beforeWrite = nullptr;
        Host::require(Host::irqSaves == saves + 1 && Host::irqRestores == restores + 1, "request must capture inputs and heartbeat in one IRQ-preserving snapshot");
        Host::require(Host::irqEnabled == enabled && Host::irqStack.empty(), "request callback must preserve exact incoming PRIMASK");
        Host::require(Wire.written.size() == sizeof(SlaveStatePacket), "response ABI must remain ten bytes");
        SlaveStatePacket response {};
        std::memcpy(&response, Wire.written.data(), sizeof(response));
        Host::require(response.faders[0] == 4095 && response.faders[1] == 2048 && response.faders[2] == 17, "Wire.write must send the captured faders, not later input values");
        Host::require(response.buttonsMask == 0x21 && response.keypadMask == 0x8001, "response must capture all button/keypad bits");
        Host::require(response.heartbeat == heartbeat && app.heartbeat_ == uint8_t(heartbeat + 1), "heartbeat must advance once per response");
    }
    Host::require(Host::unconditionalEnables == 0, "request callback must never unconditionally enable IRQs");
}

void command_read_faults_do_not_publish() {
    SlaveApp app;
    const auto old = command(0x00123456, 96);
    const auto next = command(0x00abcdef, 17);
    for (unsigned fault = 0; fault < 3; ++fault) {
        sendCommand(app, old);
        app.masterLinked_ = false;
        app.lastMasterSeenAt_ = 7;
        Host::now = 100;
        queueCommand(next);
        if (fault == 0) Wire.received[5] = -1;
        unsigned reads = 0;
        Wire.afterRead = [&]() {
            ++reads;
            if (fault == 1 && reads == 5) Wire.received.clear();
            if (fault == 2 && reads == 10) Wire.received.push_back(77);
        };
        app.onCommandReceived(sizeof(next));
        Wire.afterRead = nullptr;
        Host::require(sameCommand(g_command, old), "failed read, mid-read truncation or trailing byte must not publish");
        Host::require(!app.masterLinked_ && app.lastMasterSeenAt_ == 7, "read faults must not refresh the link");
        Host::require(Wire.received.empty(), "read faults must drain leftover bytes");
    }
    sendCommand(app, next);
    Host::require(sameCommand(g_command, next), "a valid command after read faults must still succeed");
}

void callback_wiring_and_ripple_visuals_preserved() {
    SlaveApp app;
    app.setup();
    Host::require(Wire.receiveCallback && Wire.requestCallback, "setup must register both real Wire callbacks");
    auto packet = command(0);
    packet.rgbMode = uint8_t(RgbMode::Ripple);
    queueCommand(packet);
    Host::irqEnabled = false;
    Wire.receiveCallback(sizeof(packet));
    Host::require(!Host::irqEnabled && sameCommand(g_command, packet), "registered receive callback must publish without enabling IRQs");
    Host::irqEnabled = true;
    Host::keys[0] = true;
    app.readKeypad();
    Host::now += Config::kKeypadDebounceMs;
    app.readKeypad();
    app.updateRipple();
    app.renderRgb();
    Host::require(g_strip.colors[Config::kKeyToLedIndex[0]] == 0x003040ff, "Ripple must preserve its existing pressed-key color");
    for (unsigned key = 1; key < Config::kKeypadLedCount; ++key)
        Host::require(g_strip.colors[Config::kKeyToLedIndex[key]] == 0, "Ripple must preserve the existing non-propagating visual");
    for (unsigned frame = 1; frame < Config::kRippleFrames; ++frame) {
        app.readKeypad();
        app.updateRipple();
        app.renderRgb();
    }
    Host::require(app.keypad_[0] && g_strip.colors[Config::kKeyToLedIndex[0]] == 0, "held-key Ripple must retain its frame-based expiry");
    Host::irqEnabled = false;
    Wire.requestCallback();
    Host::require(!Host::irqEnabled, "registered request callback must preserve IRQ disable");
    SlaveStatePacket response {};
    Host::require(Wire.written.size() == sizeof(response), "registered request must write ten bytes");
    std::memcpy(&response, Wire.written.data(), sizeof(response));
    Host::require(response.keypadMask == 1 && response.faders[0] == 4095, "registered request must return debounced keys and 12-bit faders");
    for (unsigned row : Config::kKeypadRowPins)
        Host::require(Host::modes[row] == INPUT, "rows must stay high-impedance through RGB and Wire work");
}


// The aggregator aliases kKeyToLedIndex and kKeypadNotes onto the generated
// tables. A wrong alias lights the wrong column or sends the wrong note, and no
// compiler warning says so.
void keypad_map_comes_from_generated_header() {
    static const uint8_t expected[16] = {1, 2, 3, 4, 8, 7, 6, 5, 9, 10, 11, 12, 16, 15, 14, 13};
    for (uint8_t i = 0; i < 16; ++i) {
        Host::require(Config::kKeyToLedIndex[i] == expected[i],
                      "keypad LED map lost the serpentine order");
        Host::require(Config::kKeyToLedIndex[i] != 0,
                      "pixel 0 is the sacrificial booster and cannot be assigned to a key");
        Host::require(Config::kKeypadNotes[i] == uint8_t(36 + i),
                      "keypad notes must come from the generated table");
    }
}

// Two cases, one per world, registered at run time because the generated constants
// are `constexpr bool` and the preprocessor cannot see them. Together they prove the
// gate: a build with a keypad reads a held matrix, a build without one reads nothing.
void keypad_scan_reads_a_held_matrix() {
    SlaveApp app;
    app.setupInputs();
    for (unsigned i = 0; i < 16; ++i) Host::keys[i] = true;
    app.readKeypad();
    Host::now += Config::kKeypadDebounceMs + 1;
    app.readKeypad();
    Host::require(app.lastKeypadMask_ == 0xFFFF, "a build with a keypad must see a fully held matrix");
}

void keypad_silent_when_not_fitted() {
    SlaveApp app;
    app.setupInputs();
    for (unsigned i = 0; i < 16; ++i) Host::keys[i] = true;
    app.readKeypad();
    Host::now += Config::kKeypadDebounceMs + 1;
    app.readKeypad();
    Host::require(app.lastKeypadMask_ == 0, "a build without a keypad must report no keys, however the pins read");
    for (unsigned i = 0; i < 16; ++i)
        Host::require(!app.keypad_[i], "no key may be reported held");
    app.onDataRequested();
    SlaveStatePacket packet {};
    std::memcpy(&packet, Wire.written.data(), sizeof(packet));
    Host::require(packet.keypadMask == 0, "and the wire packet must say the keypad is quiet");
}


// --- Board 1 pins come from the master ---------------------------------------
SlavePinsPacket pinsPacket(uint16_t revision) {
    SlavePinsPacket packet {};
    packet.tag = kSlavePinsTag;
    packet.revision = revision;
    for (unsigned i = 0; i < 3; ++i) packet.pins[i] = Config::kSlaveFaderPins[i];
    for (unsigned i = 0; i < 6; ++i) packet.pins[3 + i] = Config::kButtonPins[i];
    for (unsigned i = 0; i < 4; ++i) packet.pins[9 + i] = Config::kKeypadRowPins[i];
    for (unsigned i = 0; i < 4; ++i) packet.pins[13 + i] = Config::kKeypadColPins[i];
    return packet;
}

void sendPins(SlaveApp &app, SlavePinsPacket packet) {
    const auto bytes = reinterpret_cast<const uint8_t *>(&packet);
    Wire.received.assign(bytes, bytes + sizeof(packet));
    app.onCommandReceived(sizeof(packet));
}

void pins_from_the_master_repoint_the_buttons() {
    SlaveApp app;
    app.setup();
    Host::require(Host::modes[Config::kButtonPins[0]] == INPUT_PULLUP,
                  "the compiled pins must be configured when nothing has arrived");
    auto packet = pinsPacket(0x1234);
    for (unsigned i = 0; i < 6; ++i) packet.pins[3 + i] = uint8_t(20 + i);
    const auto oldCommand = g_command;
    sendPins(app, packet);
    Host::require(app.pinsRevision_ == 0x1234, "the packet's revision must be adopted");
    Host::require(Host::modes[20] == INPUT_PULLUP, "the new button pin must be configured as a pull-up input");
    Host::require(sameCommand(g_command, oldCommand), "a pin packet must never be applied as a command");
    Host::digitalReads.clear();
    Host::genericLevels[20] = LOW;
    app.readButtons();
    bool sawNewPin = false;
    for (unsigned pin : Host::digitalReads) {
        if (pin == 20) sawNewPin = true;
        Host::require(pin != Config::kButtonPins[0], "the compiled button pin must no longer be polled");
    }
    Host::require(sawNewPin, "the buttons must be read from the new pins");
}

void pins_packet_is_refused_when_it_cannot_be_driven() {
    SlaveApp app;
    app.setup();
    sendPins(app, pinsPacket(0x0abc));
    const uint16_t adopted = app.pinsRevision_;

    auto badPin = pinsPacket(0x1111);
    badPin.pins[3] = 40;                       // past the end of the header
    sendPins(app, badPin);
    Host::require(app.pinsRevision_ == adopted, "a pin past the header must be refused");

    auto badFader = pinsPacket(0x2222);
    badFader.pins[0] = 12;                     // not an ADC pin
    sendPins(app, badFader);
    Host::require(app.pinsRevision_ == adopted, "a fader off the ADC pins must be refused");

    auto duplicate = pinsPacket(0x3333);
    duplicate.pins[4] = duplicate.pins[3];     // two buttons on one pin
    sendPins(app, duplicate);
    Host::require(app.pinsRevision_ == adopted, "two components on one pin must be refused");

    auto wrongTag = pinsPacket(0x4444);
    wrongTag.tag = 0x7a;
    sendPins(app, wrongTag);
    Host::require(app.pinsRevision_ == adopted, "a packet that is not a pin table must be ignored");
}

void state_reports_the_pin_signature_in_use() {
    SlaveApp app;
    app.setup();
    sendPins(app, pinsPacket(0x5678));
    app.onDataRequested();
    SlaveStatePacket response {};
    Host::require(Wire.written.size() == sizeof(response), "the state packet keeps its size");
    std::memcpy(&response, Wire.written.data(), sizeof(response));
    Host::require(response.pinsRevision == 0x5678,
                  "the slave must echo the table signature so the master stops re-sending it");
}


void speed_reads_as_speed_not_as_delay() {
    // Reported from the bench: 0 was an error, 1 worked and anything past 40 stopped, and
    // the numbers ran backwards - a higher number meant a slower effect. The scale is now
    // a percentage of speed, and every consumer reads the same mapping.
    using RebelDeck::effectPeriodMs;
    using RebelDeck::kEffectSlowestMs;
    using RebelDeck::kEffectFastestMs;
    Host::require(effectPeriodMs(0) == kEffectSlowestMs, "zero must be the slowest effect, not an error");
    Host::require(effectPeriodMs(100) == kEffectFastestMs, "a hundred must be the fastest");
    uint32_t previous = effectPeriodMs(0);
    for (uint8_t speed = 1; speed <= 100; ++speed) {
        const uint32_t period = effectPeriodMs(speed);
        Host::require(period <= previous, "a higher speed must never be a longer period");
        previous = period;
    }
    // Out of range is clamped by the same function the setter uses.
    Host::require(effectPeriodMs(200) == kEffectFastestMs, "a speed past the range clamps to the fastest");
}

int main(int argc, char **argv) {
    static_assert(sizeof(SlaveCommandPacket) == 10, "command packet ABI must remain ten bytes");
    // Twelve since the pin signature joined it: the master has to know which table the
    // slave is driving, and a length the slave can tell apart from a command keeps the
    // dispatch honest.
    static_assert(sizeof(SlaveStatePacket) == 12, "state packet ABI is twelve bytes");
    static_assert(sizeof(SlavePinsPacket) == 21, "the pin packet is 21 bytes: tag, revision, 18 pins");
    std::vector<std::pair<std::string, std::function<void()>>> tests {
        {"adc_before_initial_sample", adc_before_initial_sample},
        {"pins_from_the_master_repoint_the_buttons", pins_from_the_master_repoint_the_buttons},
        {"pins_packet_is_refused_when_it_cannot_be_driven", pins_packet_is_refused_when_it_cannot_be_driven},
        {"state_reports_the_pin_signature_in_use", state_reports_the_pin_signature_in_use},
        {"keypad_map_comes_from_generated_header", keypad_map_comes_from_generated_header},
        {"command_staged_until_complete", command_staged_until_complete}, {"command_clamps_rather_than_dropping_everything", command_clamps_rather_than_dropping_everything}, {"a_moved_strip_is_rebuilt_on_its_new_pin", a_moved_strip_is_rebuilt_on_its_new_pin},
        {"command_rejects_incomplete_and_extra_bytes", command_rejects_incomplete_and_extra_bytes},
        {"command_field_validation_and_legal_boundaries", command_field_validation_and_legal_boundaries},
        {"the_palette_follows_the_master", the_palette_follows_the_master},
        {"rgb_frame_uses_one_immutable_command", rgb_frame_uses_one_immutable_command},
        {"command_snapshot_preserves_irq_state", command_snapshot_preserves_irq_state},
        {"request_snapshot_preserves_irq_state", request_snapshot_preserves_irq_state},
        {"command_read_faults_do_not_publish", command_read_faults_do_not_publish},
        {"speed_reads_as_speed_not_as_delay", speed_reads_as_speed_not_as_delay},
    };
    // A build without a keypad has no matrix to read, so the cases that drive one
    // only exist where it does. The one case that runs instead proves the gate.
    if constexpr (kFeatureSlaveKeypad) {
        tests.emplace_back("keypad_scan_reads_a_held_matrix", keypad_scan_reads_a_held_matrix);
        tests.emplace_back("keypad_setup_high_impedance", keypad_setup_high_impedance);
        tests.emplace_back("keypad_same_column_safe_and_debounced", keypad_same_column_safe_and_debounced);
        tests.emplace_back("callback_wiring_and_ripple_visuals_preserved", callback_wiring_and_ripple_visuals_preserved);
    } else {
        tests.emplace_back("keypad_silent_when_not_fitted", keypad_silent_when_not_fitted);
    }
    unsigned passed = 0, failed = 0;
    for (const auto &test : tests) {
        bool selected = argc == 1;
        for (int i = 1; i < argc; ++i) selected |= test.first == argv[i];
        if (!selected) continue;
        Host::reset();
        try { test.second(); ++passed; std::cout << "PASS " << test.first << '\n'; }
        catch (const std::exception &error) { ++failed; std::cout << "FAIL " << test.first << ": " << error.what() << '\n'; }
    }
    std::cout << "SUMMARY " << passed << " passed, " << failed << " failed\n";
    return failed || passed == 0 ? 1 : 0;
}

#include <cstddef>
#include <cstring>
#include <iostream>
#include <stdexcept>

#include <EEPROM.h>
#include "rebeldeck_config.h"
#include "rebeldeck_contract.h"
#include "rebeldeck_preset.h"
#include "rebeldeck_validation.h"

using namespace RebelDeck;

struct LegacyData {
    uint32_t magic;
    uint16_t version;
    uint8_t lastPreset;
    uint8_t reserved;
    PresetImage presets[4];
};
static_assert(sizeof(PresetImage) == 48, "version1 preset layout must remain stable");
static_assert(sizeof(LegacyData) == 200, "version1 image must remain 200 bytes");
// Twelve since the slave began echoing the pin-table signature: the master needs to
// know which table board 1 is driving before it stops re-sending one.
static_assert(sizeof(SlaveStatePacket) == 12, "state wire protocol is 12 bytes");
static_assert(sizeof(SlavePinsPacket) == 21, "pin wire protocol is 21 bytes: tag, revision, 18 pins");
static_assert(sizeof(SlaveCommandPacket) == 10, "command wire protocol must stay 10 bytes");

void require(bool condition, const char *message) {
    if (!condition) throw std::runtime_error(message);
}

uint8_t &midiId(MidiMap &map, unsigned id) {
    if (id < 6) return map.faderCc[id];
    if (id < 12) return map.buttonNotes[id - 6];
    if (id < 28) return map.keypadNotes[id - 12];
    if (id < 32) return map.sceneNotes[id - 28];
    if (id == 32) return map.streamStatusNote;
    if (id == 33) return map.recordStatusNote;
    return map.micMuteStatusNote;
}

LegacyData validLegacy() {
    LegacyData image {};
    image.magic = Config::kPresetMagic;
    image.version = 1;
    image.lastPreset = 3;
    for (uint8_t slot = 0; slot < 4; ++slot) {
        auto &p = image.presets[slot];
        p.displayBrightness = static_cast<uint8_t>(slot * 61);
        p.rgbBrightness = static_cast<uint8_t>(255 - slot * 61);
        p.rgbPowerLimitPercent = static_cast<uint8_t>(slot * 33);
        p.effectSpeed = static_cast<uint8_t>(1 + slot * 13);
        p.rgbMode = static_cast<RgbMode>(slot);
        p.startupView = static_cast<ViewId>(slot);
        p.staticColor = 0x00123400U + slot;
        p.midiMap.channel = static_cast<uint8_t>(1 + slot * 5);
        for (auto &id : p.midiMap.faderCc) id = static_cast<uint8_t>(slot * 31);
        for (auto &id : p.midiMap.buttonNotes) id = static_cast<uint8_t>(127 - slot);
        for (auto &id : p.midiMap.keypadNotes) id = static_cast<uint8_t>(slot + 20);
        for (auto &id : p.midiMap.sceneNotes) id = static_cast<uint8_t>(slot + 70);
        p.midiMap.streamStatusNote = 127;
        p.midiMap.recordStatusNote = 0;
        p.midiMap.micMuteStatusNote = slot;
    }
    return image;
}

void malformedLegacyRecovers() {
    const auto check = [](const LegacyData &image) {
        EEPROM.reset();
        EEPROM.seed(image);
        PresetStore store;
        store.begin();
        require(store.data().lastPreset == 0, "invalid image must select safe default slot");
        for (const auto &preset : store.data().presets) {
            require(preset.midiMap.channel == Config::kDefaultMidiChannel,
                    "header-valid corrupt legacy channel must recover to defaults");
            require(preset.startupView == ViewId::Mixer,
                    "header-valid corrupt legacy startup view must recover to defaults");
        }
    };
    for (unsigned slot = 0; slot < 4; ++slot) {
        for (uint8_t invalid : {uint8_t(0), uint8_t(17), uint8_t(255)}) {
            auto image = validLegacy(); image.presets[slot].midiMap.channel = invalid; check(image);
        }
        for (uint8_t invalid : {uint8_t(101), uint8_t(255)}) {
            auto image = validLegacy(); image.presets[slot].rgbPowerLimitPercent = invalid; check(image);
        }
        for (uint8_t invalid : {uint8_t(0), uint8_t(41), uint8_t(255)}) {
            auto image = validLegacy(); image.presets[slot].effectSpeed = invalid; check(image);
        }
        for (uint8_t invalid : {uint8_t(kRgbModeMax + 1), uint8_t(255)}) {
            auto image = validLegacy(); image.presets[slot].rgbMode = static_cast<RgbMode>(invalid); check(image);
        }
        for (uint8_t invalid : {uint8_t(4), uint8_t(255)}) {
            auto image = validLegacy(); image.presets[slot].startupView = static_cast<ViewId>(invalid); check(image);
        }
        // All MIDI identifiers, not just the first item of each array.
        for (unsigned id = 0; id < 35; ++id) {
            auto image = validLegacy();
            auto &map = image.presets[slot].midiMap;
            midiId(map, id) = 128;
            check(image);
        }
    }
}


void sharedValidationBoundaries() {
    auto preset = validLegacy().presets[0];
    require(isValidPreset(preset), "valid zero-brightness/zero-power preset must be accepted");
    require(isValidMidiMap(preset.midiMap), "valid duplicate MIDI identifiers must be accepted");
    for (unsigned value = 0; value <= 255; ++value) {
        auto p = preset;
        p.displayBrightness = p.rgbBrightness = static_cast<uint8_t>(value);
        require(isValidPreset(p), "all byte brightness values must be accepted");
        p = preset; p.midiMap.channel = static_cast<uint8_t>(value);
        require(isValidMidiMap(p.midiMap) == (value >= 1 && value <= 16), "MIDI channel range");
        p = preset; p.rgbPowerLimitPercent = static_cast<uint8_t>(value);
        require(isValidPreset(p) == (value <= 100), "preset power range");
        p = preset; p.effectSpeed = static_cast<uint8_t>(value);
        require(isValidPreset(p) == (value >= 1 && value <= 40), "preset speed range");
        p = preset; p.rgbMode = static_cast<RgbMode>(value);
        require(isValidPreset(p) == (value <= kRgbModeMax), "preset RGB mode range");
        p = preset; p.startupView = static_cast<ViewId>(value);
        require(isValidPreset(p) == (value <= 3), "preset view range");
    }
    SlaveCommandPacket command {};
    command.effectSpeed = 1;
    require(isValidSlaveCommand(command), "zero-brightness/zero-power command must be accepted");
    for (unsigned value = 0; value <= 255; ++value) {
        auto c = command; c.brightness = static_cast<uint8_t>(value);
        require(isValidSlaveCommand(c), "all command brightness bytes must be accepted");
        c = command; c.powerLimitPercent = static_cast<uint8_t>(value);
        require(isValidSlaveCommand(c) == (value <= 100), "command power range");
        c = command; c.effectSpeed = static_cast<uint8_t>(value);
        require(isValidSlaveCommand(c) == (value >= 1 && value <= 40), "command speed range");
        c = command; c.rgbMode = static_cast<uint8_t>(value);
        require(isValidSlaveCommand(c) == (value <= kRgbModeMax), "command RGB mode range");
    }
    command.activeMask = 0xffff;
    command.staticColor = 0xffffffff;
    require(isValidSlaveCommand(command), "mask and color bit patterns are not restricted");
    for (const auto &p : validLegacy().presets) {
        SlaveCommandPacket produced {p.rgbBrightness, p.rgbPowerLimitPercent,
            static_cast<uint8_t>(p.rgbMode), p.effectSpeed, 0xffff, p.staticColor};
        require(isValidSlaveCommand(produced), "every valid migrated slot produces an accepted command");
    }
}

uint32_t crc32(const uint8_t *bytes, std::size_t length) {
    uint32_t crc = 0xffffffffU;
    for (std::size_t i = 0; i < length; ++i) {
        crc ^= bytes[i];
        for (unsigned bit = 0; bit < 8; ++bit)
            crc = (crc >> 1) ^ ((crc & 1U) ? 0xedb88320U : 0U);
    }
    return ~crc;
}

PersistentData version2Image(LegacyData legacy) {
    PersistentData image {};
    std::memcpy(&image, &legacy, sizeof(legacy));
    image.version = 2;
    // A version 2 record stored its checksum where the config revision now sits.
    image.configRevision = crc32(reinterpret_cast<const uint8_t *>(&image),
                                 offsetof(PersistentData, configRevision));
    return image;
}

PersistentData version3Image(LegacyData legacy, uint32_t configRevision) {
    PersistentData image {};
    std::memcpy(&image, &legacy, sizeof(legacy));
    image.version = 3;
    image.configRevision = configRevision;
    // Version 3 stored its checksum at offset 204 - inside what is now the pin
    // table - so it is written there directly, exactly as the old layout did.
    const uint32_t sum = crc32(reinterpret_cast<const uint8_t *>(&image), 204);
    std::memcpy(reinterpret_cast<uint8_t *>(&image) + 204, &sum, sizeof(sum));
    return image;
}

PinTable configPins() {
    PinTable p {};
    p.displayCs = kBoard0DisplayCs; p.displayDc = kBoard0DisplayDc; p.displayRst = kBoard0DisplayRst;
    p.displaySck = kBoard0DisplaySck; p.displayMosi = kBoard0DisplayMosi; p.displayBl = kBoard0DisplayBlk;
    p.displayRotation = kBoard0DisplayRotation;
    p.encoderA = kBoard0EncoderPinA; p.encoderB = kBoard0EncoderPinB; p.encoderButton = kBoard0EncoderPinBtn;
    for (unsigned i = 0; i < 3; ++i) { p.masterFaders[i] = kBoard0FaderPins[i]; p.slaveFaders[i] = kBoard1FaderPins[i]; }
    for (unsigned i = 0; i < 6; ++i) {
        p.masterLeds[i] = kBoard0LedPins[i]; p.slaveLeds[i] = kBoard1LedPins[i]; p.slaveButtons[i] = kBoard1ButtonPins[i];
    }
    for (unsigned i = 0; i < 4; ++i) { p.keypadRows[i] = kBoard1KeypadRowPins[i]; p.keypadCols[i] = kBoard1KeypadColPins[i]; }
    p.masterWs2812 = kBoard0Ws2812Pin; p.slaveWs2812 = kBoard1Ws2812Pin;
    p.i2cSda = kI2cSdaPin; p.i2cScl = kI2cSclPin;
    return p;
}

void versionThreeMigratesWithTheTableSeeded() {
    require(kPreviousPresetLayoutVersion == 3, "the previous layout must be version 3");
    auto legacy = validLegacy();
    legacy.presets[2].displayBrightness = 10;
    legacy.presets[2].midiMap.faderCc[0] = 99; // a user customisation the migration must keep
    EEPROM.reset();
    EEPROM.seed(version3Image(legacy, REBELDECK_CONFIG_REVISION));
    PresetStore migrated;
    migrated.begin();
    auto expected = legacy; // version 3 -> 4 keeps every other prefix byte
    expected.version = kPresetLayoutVersion;
    const PinTable expectedPins = configPins();
    require(migrated.data().version == kPresetLayoutVersion, "a verified version 3 image must become version 4");
    require(std::memcmp(&migrated.data(), &expected, sizeof(expected)) == 0,
            "migration must preserve every preset byte, custom map included");
    require(std::memcmp(&migrated.data().pins, &expectedPins, sizeof(PinTable)) == 0,
            "migration must seed the pin table from the generated headers");
    require(migrated.data().pinsRevision == crc32(reinterpret_cast<const uint8_t *>(&expectedPins), sizeof(PinTable)),
            "the seeded table must carry its own checksum");
    require(migrated.data().configRevision == REBELDECK_CONFIG_REVISION,
            "a matching config revision must survive the append");
    EEPROM.commitCalls = EEPROM.flashWrites = EEPROM.putCalls = 0;
    PresetStore rebooted;
    rebooted.begin();
    require(EEPROM.commitCalls == 0 && EEPROM.putCalls == 0, "a migrated image must not be rewritten on the next boot");
    require(std::memcmp(&rebooted.data().pins, &expectedPins, sizeof(PinTable)) == 0, "and must keep its table");
}

void aDamagedTableIsReseededNotTrusted() {
    EEPROM.reset();
    EEPROM.seed(version3Image(validLegacy(), REBELDECK_CONFIG_REVISION));
    PresetStore store;
    store.begin();
    auto damaged = store.data();
    damaged.pins.slaveButtons[3] = 12;              // a pin that disagrees with the headers
    damaged.checksum = crc32(reinterpret_cast<const uint8_t *>(&damaged), offsetof(PersistentData, checksum));
    EEPROM.seed(damaged);                            // the image verifies; only the table does not
    PresetStore rebooted;
    rebooted.begin();
    const PinTable expected = configPins();
    require(std::memcmp(&rebooted.data().pins, &expected, sizeof(PinTable)) == 0,
            "a table that fails its own checksum must be re-seeded from the headers, not believed");
    require(std::memcmp(rebooted.data().presets, damaged.presets, sizeof(damaged.presets)) == 0,
            "re-seeding the table must not disturb the presets");
    require(EEPROM.commitCalls >= 1, "the re-seeded table must be persisted");
}

void resetPinsToConfigUsesTheHeaders() {
    EEPROM.reset();
    EEPROM.seed(version3Image(validLegacy(), REBELDECK_CONFIG_REVISION));
    PresetStore store;
    store.begin();
    store.pins().slaveButtons[0] = 21;   // what a runtime edit would do
    require(store.save(), "a valid edit must persist");
    PresetStore edited;
    edited.begin();
    require(edited.pins().slaveButtons[0] == 21, "a saved edit must survive a reboot");
    edited.resetPinsToConfig();
    const PinTable expected = configPins();
    require(std::memcmp(&edited.pins(), &expected, sizeof(PinTable)) == 0,
            "the reset must take the compile-time pins again, whatever was stored");
    edited.begin();
    require(edited.pins().slaveButtons[0] == kBoard1ButtonPins[0], "and it must still be that after a reboot");
}

void validLegacyMigratesExactlyOnce() {
    require(kPresetLayoutVersion == 4, "current schema must be version 4");
    require(offsetof(PersistentData, pins) == sizeof(LegacyData),
            "the pin table starts exactly where the version 3 image stopped");
    require(sizeof(PersistentData) == 260, "version 4 image must remain 260 bytes");
    require(crc32(reinterpret_cast<const uint8_t *>("123456789"), 9) == 0xcbf43926U,
            "test CRC must match the standard CRC-32 check vector");
    for (uint8_t slot = 0; slot < Config::kPresetCount; ++slot) {
        auto legacy = validLegacy();
        legacy.lastPreset = slot;
        legacy.reserved = 0xa5;
        legacy.presets[1].rgbBrightness = 0;
        legacy.presets[3].rgbMode = RgbMode::ObsStatus;
        EEPROM.reset();
        EEPROM.seed(version2Image(legacy));
        PresetStore migrated;
        migrated.begin();
        auto expected = legacy;
        expected.version = kPresetLayoutVersion;
        require(std::memcmp(&migrated.data(), &expected, sizeof(expected)) == 0,
                "migration must preserve every legacy slot, custom map, zero and selection");
        require(EEPROM.commitCalls == 1 && EEPROM.flashWrites == 1,
                "migration must persist exactly once");
        require(std::memcmp(EEPROM.flash.data(), &expected, sizeof(expected)) == 0,
                "migration must persist the preserved legacy prefix");
        uint32_t storedChecksum = 0;
        std::memcpy(&storedChecksum, EEPROM.flash.data() + offsetof(PersistentData, checksum), sizeof(storedChecksum));
        require(storedChecksum == crc32(EEPROM.flash.data(), offsetof(PersistentData, checksum)),
                "migration must protect the complete header and all payload bytes with CRC-32");
        EEPROM.commitCalls = EEPROM.flashWrites = EEPROM.putCalls = 0;
        const auto durable = EEPROM.flash;
        PresetStore rebooted;
        rebooted.begin();
        require(std::memcmp(&rebooted.data(), &migrated.data(), sizeof(PersistentData)) == 0,
                "version 2 reboot must preserve all persisted fields");
        require(EEPROM.commitCalls == 0 && EEPROM.flashWrites == 0 && EEPROM.putCalls == 0,
                "valid version 2 boot must not write or commit");
        require(EEPROM.flash == durable, "valid reboot must leave EEPROM bytes untouched");
    }
}

void requireDefaults(const PresetStore &store) {
    require(store.data().magic == Config::kPresetMagic && store.data().version == kPresetLayoutVersion &&
            store.data().lastPreset == 0, "recovery must select a valid version 4 default image");
    require(store.data().configRevision == REBELDECK_CONFIG_REVISION,
            "recovered defaults must carry the current config revision");
    for (const auto &p : store.data().presets) {
        require(isValidPreset(p), "recovered default payload must be valid");
        require(p.displayBrightness == 180 && p.rgbBrightness == 96 &&
                p.rgbPowerLimitPercent == 30 && p.effectSpeed == 12 &&
                p.rgbMode == RgbMode::Ripple && p.startupView == ViewId::Mixer &&
                p.staticColor == 0x00101010U, "recovery must restore every default setting");
        const auto &map = p.midiMap;
        require(map.channel == Config::kDefaultMidiChannel &&
                std::memcmp(map.faderCc, Config::kFaderCc, sizeof(map.faderCc)) == 0 &&
                std::memcmp(map.buttonNotes, Config::kButtonNotes, sizeof(map.buttonNotes)) == 0 &&
                std::memcmp(map.keypadNotes, Config::kKeypadNotes, sizeof(map.keypadNotes)) == 0 &&
                std::memcmp(map.sceneNotes, Config::kSceneFeedbackNotes, sizeof(map.sceneNotes)) == 0 &&
                map.streamStatusNote == Config::kStreamStatusNote &&
                map.recordStatusNote == Config::kRecordStatusNote &&
                map.micMuteStatusNote == Config::kMicMuteStatusNote, "recovery must restore all default MIDI mappings");
    }
    require(store.data().checksum == crc32(reinterpret_cast<const uint8_t *>(&store.data()),
                                          offsetof(PersistentData, checksum)),
            "recovered default image must have a matching checksum");
}

void version2CorruptionRecovers() {
    EEPROM.reset();
    EEPROM.seed(validLegacy());
    PresetStore migrated;
    migrated.begin();
    const auto original = EEPROM.flash;
    for (std::size_t offset = 0; offset < sizeof(PersistentData); ++offset) {
        for (unsigned bit = 0; bit < 8; ++bit) {
            EEPROM.reset();
            EEPROM.flash = original;
            EEPROM.flash[offset] ^= static_cast<uint8_t>(1U << bit);
            PresetStore store;
            store.begin();
            requireDefaults(store);
            require(EEPROM.commitCalls == 1 && EEPROM.flashWrites == 1,
                    "corrupt image must be replaced once");
            const auto durable = EEPROM.flash;
            PresetStore rebooted;
            rebooted.begin();
            requireDefaults(rebooted);
            require(EEPROM.flash == durable && EEPROM.commitCalls == 1,
                    "repaired image must reboot without further writes");
        }
    }
}

void invalidSaveDoesNotWrite() {
    EEPROM.reset();
    EEPROM.seed(validLegacy());
    PresetStore store;
    store.begin();
    const auto valid = store.data();
    const auto durable = EEPROM.flash;
    const auto check = [&](const PersistentData &invalid) {
        store.data() = invalid;
        const unsigned puts = EEPROM.putCalls, commits = EEPROM.commitCalls;
        store.save();
        require(EEPROM.putCalls == puts && EEPROM.commitCalls == commits && EEPROM.flash == durable,
                "invalid in-memory data must not reach EEPROM or commit");
        require(std::memcmp(&store.data(), &invalid, sizeof(invalid)) == 0,
                "rejected save must not silently modify the caller's data");
    };
    auto invalid = valid; invalid.magic ^= 1U; check(invalid);
    invalid = valid; invalid.version = 1; check(invalid);
    invalid = valid; invalid.version = 2; check(invalid);
    invalid = valid; invalid.version = 5; check(invalid);
    invalid = valid; invalid.lastPreset = 4; check(invalid);
    invalid = valid; invalid.lastPreset = 255; check(invalid);
    for (unsigned slot = 0; slot < 4; ++slot) {
        invalid = valid; invalid.presets[slot].midiMap.channel = 0; check(invalid);
        invalid = valid; invalid.presets[slot].midiMap.channel = 17; check(invalid);
        invalid = valid; invalid.presets[slot].rgbPowerLimitPercent = 101; check(invalid);
        invalid = valid; invalid.presets[slot].effectSpeed = 0; check(invalid);
        invalid = valid; invalid.presets[slot].effectSpeed = 41; check(invalid);
        invalid = valid; invalid.presets[slot].rgbMode = static_cast<RgbMode>(kRgbModeMax + 1); check(invalid);
        invalid = valid; invalid.presets[slot].startupView = static_cast<ViewId>(4); check(invalid);
        for (unsigned id = 0; id < 35; ++id) {
            invalid = valid;
            auto &map = invalid.presets[slot].midiMap;
            midiId(map, id) = 255;
            check(invalid);
        }
    }
}


void saveReportsFailureAndRetry() {
    EEPROM.reset();
    EEPROM.seed(validLegacy());
    PresetStore store;
    store.begin();
    const auto previous = EEPROM.flash;
    store.currentPreset().displayBrightness ^= 1U;
    EEPROM.failCommit = true;
    const unsigned commits = EEPROM.commitCalls;
    require(!store.save(), "failed EEPROM commit must return false");
    require(EEPROM.commitCalls == commits + 1 && EEPROM.flash == previous,
            "non-writing commit failure must leave the prior durable bytes intact");
    require(store.data().checksum == crc32(reinterpret_cast<const uint8_t *>(&store.data()),
                                          offsetof(PersistentData, checksum)),
            "failed commit must retain the checksummed runtime image for retry");
    EEPROM.failCommit = false;
    require(store.save(), "retry must report successful commit");
    require(std::memcmp(EEPROM.flash.data(), &store.data(), sizeof(PersistentData)) == 0,
            "successful retry must persist the full intended image");
    PresetStore rebooted;
    rebooted.begin();
    require(std::memcmp(&rebooted.data(), &store.data(), sizeof(PersistentData)) == 0,
            "successfully retried custom data must survive reboot");
    const auto durable = EEPROM.flash;
    const unsigned successfulCommits = EEPROM.commitCalls;
    store.currentPreset().midiMap.channel = 0;
    require(!store.save(), "invalid payload must return false");
    require(EEPROM.flash == durable && EEPROM.commitCalls == successfulCommits,
            "invalid save must not attempt a commit");
}

void allMidiIdentifierByteBoundaries() {
    for (unsigned id = 0; id < 35; ++id) {
        for (unsigned value = 0; value <= 255; ++value) {
            auto map = validLegacy().presets[0].midiMap;
            midiId(map, id) = static_cast<uint8_t>(value);
            require(isValidMidiMap(map) == (value <= 127), "every MIDI identifier must use the full 0..127 range");
        }
    }
}

void checksumValidMalformedPayloadRecovers() {
    PersistentData valid {};
    const auto legacy = validLegacy();
    std::memcpy(&valid, &legacy, sizeof(legacy));
    valid.version = kPresetLayoutVersion;
    const auto check = [&](PersistentData invalid) {
        invalid.checksum = crc32(reinterpret_cast<const uint8_t *>(&invalid),
                                offsetof(PersistentData, checksum));
        EEPROM.reset();
        EEPROM.seed(invalid);
        PresetStore store;
        store.begin();
        requireDefaults(store);
        require(EEPROM.flashWrites == 1, "CRC-valid malformed record must be replaced");
    };
    auto p = valid; p.magic ^= 1U; check(p);
    for (uint16_t version : {uint16_t(0), uint16_t(1), uint16_t(kPresetLayoutVersion + 1), uint16_t(0xffff)}) {
        p = valid; p.version = version; check(p);
    }
    for (uint8_t index : {uint8_t(4), uint8_t(255)}) {
        p = valid; p.lastPreset = index; check(p);
    }
    for (unsigned slot = 0; slot < 4; ++slot) {
        p = valid; p.presets[slot].midiMap.channel = 0; check(p);
        p = valid; p.presets[slot].midiMap.channel = 17; check(p);
        p = valid; p.presets[slot].rgbPowerLimitPercent = 101; check(p);
        p = valid; p.presets[slot].effectSpeed = 0; check(p);
        p = valid; p.presets[slot].effectSpeed = 41; check(p);
        p = valid; p.presets[slot].rgbMode = static_cast<RgbMode>(kRgbModeMax + 1); check(p);
        p = valid; p.presets[slot].startupView = static_cast<ViewId>(4); check(p);
        for (unsigned id = 0; id < 35; ++id) {
            p = valid; midiId(p.presets[slot].midiMap, id) = 128; check(p);
        }
    }
}

void blankBootAndResetPersistDefaults() {
    EEPROM.reset();
    PresetStore store;
    store.begin();
    requireDefaults(store);
    require(EEPROM.commitCalls == 1 && EEPROM.flashWrites == 1, "blank EEPROM must initialize once");
    PresetStore rebooted;
    rebooted.begin();
    requireDefaults(rebooted);
    require(EEPROM.commitCalls == 1, "default image reboot must not commit");
    store.currentPreset().midiMap.channel = 16;
    require(store.save(), "valid customized preset must save before reset");
    store.resetToDefaults();
    requireDefaults(store);
    PresetStore resetBoot;
    resetBoot.begin();
    requireDefaults(resetBoot);
    require(EEPROM.flashWrites == 3, "reset must persist defaults after a custom save");
}

void selectionAndCustomSaveSurviveReboot() {
    EEPROM.reset();
    EEPROM.seed(validLegacy());
    PresetStore store;
    store.begin();
    for (uint8_t slot = 0; slot < Config::kPresetCount; ++slot) {
        store.loadPreset(slot);
        require(&store.currentPreset() == &store.data().presets[slot], "loadPreset must select its requested slot");
        const PresetStore &readOnly = store;
        require(&readOnly.currentPreset() == &readOnly.data().presets[slot], "const currentPreset must use the selected slot");
        store.currentPreset().rgbBrightness = 0;
        store.currentPreset().rgbPowerLimitPercent = 0;
        store.currentPreset().displayBrightness = 0;
        store.currentPreset().midiMap.channel = 16;
        for (unsigned id = 0; id < 35; ++id) midiId(store.currentPreset().midiMap, id) = 127;
        require(store.save(), "valid zero values and duplicate custom MIDI IDs must save");
        const auto expected = store.data();
        PresetStore rebooted;
        rebooted.begin();
        require(std::memcmp(&rebooted.data(), &expected, sizeof(expected)) == 0,
                "selection, zeros and custom maps must survive reboot");
    }
    for (unsigned index = 4; index <= 255; ++index) {
        store.loadPreset(static_cast<uint8_t>(index));
        store.setLastPreset(static_cast<uint8_t>(index));
        require(store.data().lastPreset == 3, "invalid preset selectors must leave the current slot alone");
    }
    store.setLastPreset(1);
    require(store.data().lastPreset == 1 && store.save(), "valid setLastPreset must remain compatible");
}

void migrationCommitFailureRetriesOnReboot() {
    EEPROM.reset();
    const auto legacy = validLegacy();
    EEPROM.seed(version2Image(legacy));
    const auto original = EEPROM.flash;
    EEPROM.failCommit = true;
    PresetStore failed;
    failed.begin();
    auto expected = legacy;
    expected.version = kPresetLayoutVersion;
    require(std::memcmp(&failed.data(), &expected, sizeof(expected)) == 0,
            "failed migration commit must retain valid migrated runtime settings");
    require(EEPROM.flash == original && EEPROM.flashWrites == 0, "non-writing migration failure must retain legacy flash");
    EEPROM.failCommit = false;
    PresetStore rebooted;
    rebooted.begin();
    require(std::memcmp(&rebooted.data(), &failed.data(), sizeof(PersistentData)) == 0,
            "next boot must retry and persist the same migrated settings");
    require(EEPROM.flashWrites == 1 && EEPROM.commitCalls == 2, "migration retry must perform one successful write");
}

void tornCommitRecoversInsteadOfClaimingAtomicity() {
    for (std::size_t prefix = 1; prefix < sizeof(PersistentData); ++prefix) {
        EEPROM.reset();
        EEPROM.seed(validLegacy());
        PresetStore store;
        store.begin();
        store.currentPreset().rgbBrightness ^= 1U;
        EEPROM.failCommit = true;
        EEPROM.prefixOnFailure = prefix;
        require(!store.save(), "torn commit must report failure");
        EEPROM.failCommit = false;
        EEPROM.prefixOnFailure = 0;
        PresetStore rebooted;
        rebooted.begin();
        requireDefaults(rebooted);
        const auto durable = EEPROM.flash;
        const unsigned commits = EEPROM.commitCalls;
        PresetStore repaired;
        repaired.begin();
        requireDefaults(repaired);
        require(EEPROM.flash == durable && EEPROM.commitCalls == commits,
                "recovery after simulated partial write must remain durable");
    }
}

void configRevisionReappliesMappings() {
    EEPROM.reset();
    PresetStore seed;
    seed.begin(); // persists the defaults for the config this build was generated from
    require(EEPROM.flashWrites == 1, "seed boot must persist the default image once");

    // Simulate an image written by an older config: user tuning intact,
    // mappings stale, revision different.
    auto image = seed.data();
    image.presets[0].displayBrightness = 42;
    image.presets[2].rgbMode = RgbMode::StaticColor;
    image.presets[3].midiMap.channel = 9;
    image.presets[3].midiMap.faderCc[0] = 77;
    image.configRevision = REBELDECK_CONFIG_REVISION ^ 1UL;
    image.checksum = crc32(reinterpret_cast<const uint8_t *>(&image), offsetof(PersistentData, checksum));
    EEPROM.reset();
    EEPROM.seed(image);

    PresetStore store;
    store.begin();
    require(EEPROM.commitCalls == 1, "a changed config revision must persist the re-applied mappings exactly once");
    require(store.data().configRevision == REBELDECK_CONFIG_REVISION, "boot must stamp the current revision");
    require(store.data().presets[0].displayBrightness == 42, "re-apply must not touch user brightness");
    require(store.data().presets[2].rgbMode == RgbMode::StaticColor, "re-apply must not touch the RGB mode");
    require(store.data().presets[3].midiMap.channel == Config::kDefaultMidiChannel,
            "re-apply must restore the configured MIDI channel");
    require(std::memcmp(store.data().presets[3].midiMap.faderCc, Config::kFaderCc, sizeof(Config::kFaderCc)) == 0,
            "re-apply must restore the configured fader CCs");

    const auto durable = EEPROM.flash;
    const unsigned commits = EEPROM.commitCalls;
    PresetStore rebooted;
    rebooted.begin();
    require(EEPROM.flash == durable && EEPROM.commitCalls == commits,
            "a matching config revision must boot without writing");
}

void version1IsNotTrusted() {
    // Version 1 has no checksum, so a valid image and a corrupted version 3 whose
    // version byte flipped 3 -> 1 look identical. It must reset, never be adopted.
    EEPROM.reset();
    EEPROM.seed(validLegacy());
    PresetStore store;
    store.begin();
    requireDefaults(store);
    require(EEPROM.commitCalls == 1 && EEPROM.flashWrites == 1,
            "an untrusted version 1 image must be replaced exactly once");
    PresetStore rebooted;
    rebooted.begin();
    requireDefaults(rebooted);
    require(EEPROM.commitCalls == 1, "the recovered image must reboot without further writes");
}

int main() {
    unsigned passed = 0, failed = 0;
    const auto test = [&](const char *name, void (*run)()) {
        try { run(); ++passed; std::cout << "PASS " << name << '\n'; }
        catch (const std::exception &error) { ++failed; std::cout << "FAIL " << name << ": " << error.what() << '\n'; }
    };
    test("malformed legacy payload recovers safely", malformedLegacyRecovers);
    test("shared validators enforce byte boundaries", sharedValidationBoundaries);
    test("a verified version 2 image migrates and boots without writes", validLegacyMigratesExactlyOnce);
    test("an unverifiable version 1 image resets to defaults", version1IsNotTrusted);
    test("every single-bit version 2 corruption recovers safely", version2CorruptionRecovers);
    test("invalid save never writes EEPROM", invalidSaveDoesNotWrite);
    test("version 3 migrates with the table seeded", versionThreeMigratesWithTheTableSeeded);
    test("a damaged table is re-seeded, not trusted", aDamagedTableIsReseededNotTrusted);
    test("reset pins takes the compile-time table", resetPinsToConfigUsesTheHeaders);
    test("save reports commit failure and permits retry", saveReportsFailureAndRetry);
    test("every MIDI identifier enforces all byte boundaries", allMidiIdentifierByteBoundaries);
    test("matching checksum does not bypass payload validation", checksumValidMalformedPayloadRecovers);
    test("blank boot and reset persist checksummed defaults", blankBootAndResetPersistDefaults);
    test("preset selection and custom zero values survive save and reboot", selectionAndCustomSaveSurviveReboot);
    test("failed migration commit is retried on reboot", migrationCommitFailureRetriesOnReboot);
    test("a changed config revision re-applies mappings but not user tuning", configRevisionReappliesMappings);
    test("simulated torn commits recover defaults without atomicity claims", tornCommitRecoversInsteadOfClaimingAtomicity);
    std::cout << "SUMMARY " << passed << " passed, " << failed << " failed\n";
    return failed ? 1 : 0;
}

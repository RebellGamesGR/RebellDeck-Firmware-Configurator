#pragma once
#include <array>
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <stdexcept>

// Byte-level EEPROM model: writes mark dirty only when bytes differ; commit
// persists the buffer. Never accesses hardware, USB, or the user's real EEPROM.
struct TestEeprom {
    std::array<uint8_t, 2048> flash {};
    std::array<uint8_t, 2048> buffer {};
    bool dirty = false;
    bool failCommit = false;
    std::size_t prefixOnFailure = 0;
    unsigned commitCalls = 0;
    unsigned flashWrites = 0;
    unsigned putCalls = 0;

    void reset() {
        flash.fill(0xff);
        buffer = flash;
        dirty = false;
        failCommit = false;
        prefixOnFailure = 0;
        commitCalls = flashWrites = putCalls = 0;
    }
    void begin(std::size_t size) {
        if (size > flash.size()) throw std::runtime_error("EEPROM capacity exceeded");
        buffer = flash;
        dirty = false;
    }
    template <typename T> void get(int offset, T &value) const {
        const auto start = static_cast<std::size_t>(offset);
        if (start + sizeof(T) > buffer.size()) throw std::runtime_error("EEPROM get out of bounds");
        std::memcpy(&value, buffer.data() + start, sizeof(T));
    }
    template <typename T> void put(int offset, const T &value) {
        ++putCalls;
        const auto start = static_cast<std::size_t>(offset);
        if (start + sizeof(T) > buffer.size()) throw std::runtime_error("EEPROM put out of bounds");
        if (std::memcmp(buffer.data() + start, &value, sizeof(T)) != 0) {
            std::memcpy(buffer.data() + start, &value, sizeof(T));
            dirty = true;
        }
    }
    bool commit() {
        ++commitCalls;
        if (!dirty) return true;
        if (failCommit) {
            if (prefixOnFailure) {
                flash.fill(0xff);
                std::copy_n(buffer.begin(), prefixOnFailure, flash.begin());
                ++flashWrites;
            }
            return false;
        }
        flash = buffer;
        dirty = false;
        ++flashWrites;
        return true;
    }
    template <typename T> void seed(const T &value) {
        std::memcpy(flash.data(), &value, sizeof(T));
        buffer = flash;
    }
};
inline TestEeprom EEPROM;

#pragma once
#include <stddef.h>
#include <stdint.h>
#include <deque>
#include <functional>
#include <vector>
struct TwoWire {
    std::deque<int> received;
    std::vector<uint8_t> written;
    std::function<void()> afterRead;
    std::function<void()> beforeWrite;
    void (*receiveCallback)(int) = nullptr;
    void (*requestCallback)() = nullptr;
    void setSDA(unsigned) {}
    void setSCL(unsigned) {}
    void begin(unsigned) {}
    void onReceive(void (*cb)(int)) { receiveCallback = cb; }
    void onRequest(void (*cb)()) { requestCallback = cb; }
    int available() { return static_cast<int>(received.size()); }
    int read() {
        if (received.empty()) return -1;
        int value = received.front();
        received.pop_front();
        if (afterRead) afterRead();
        return value;
    }
    size_t write(const uint8_t *bytes, size_t size) {
        if (beforeWrite) beforeWrite();
        written.assign(bytes, bytes + size);
        return size;
    }
};
extern TwoWire Wire;

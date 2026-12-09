#pragma once
#include <stdint.h>
#include <functional>
#include <vector>
#define NEO_GRB 1
#define NEO_KHZ800 2
struct Adafruit_NeoPixel {
    std::vector<uint32_t> colors;
    uint8_t brightness = 0;
    unsigned shows = 0;
    std::function<void(unsigned)> onPixel;
    unsigned pin = 0;
    unsigned begins = 0;
    Adafruit_NeoPixel(unsigned n, unsigned p, unsigned) : colors(n, 0), pin(p) {}
    void setPin(unsigned p) { pin = p; }
    void begin() { ++begins; }
    void clear() { for (auto &color : colors) color = 0; }
    void setBrightness(uint8_t value) { brightness = value; }
    void setPixelColor(unsigned index, uint32_t color) {
        colors.at(index) = color;
        if (onPixel) onPixel(index);
    }
    void show() { ++shows; }
    uint32_t ColorHSV(uint16_t hue) { return uint32_t(hue) << 8; }
    uint32_t gamma32(uint32_t color) { return color; }
};

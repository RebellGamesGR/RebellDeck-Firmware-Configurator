#pragma once
#include <cstdint>
#include <cstddef>
#include <cstdlib>
#include <cstring>
#include <algorithm>
#include <vector>
#include <deque>
#include <array>
#include <cstdio>
#include <iostream>
#include <string>
using byte=uint8_t;
struct __FlashStringHelper {};
#define F(x) reinterpret_cast<const __FlashStringHelper *>(x)
#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define LED_BUILTIN 25
#ifdef _MSC_VER
#define __attribute__(x)
#endif
inline uint32_t fakeNow=1000;
inline std::array<int,40> fakeDigital{};
inline std::array<int,40> fakeAnalog{};
inline int fakeReadBits=10;
inline uint32_t millis(){return fakeNow;}
// micros() is used for loop-time diagnostics; the host has no clock, so it mirrors millis.
inline uint32_t micros(){return fakeNow * 1000u;}
inline void delay(uint32_t n){fakeNow+=n;}
inline void delayMicroseconds(uint32_t){}
inline void pinMode(int,int){}
inline int digitalRead(int p){return fakeDigital[p];}
inline void digitalWrite(int p,int v){fakeDigital[p]=v;}
inline int analogRead(int p){return fakeReadBits < 12 ? fakeAnalog[p] >> (12-fakeReadBits) : fakeAnalog[p];}
inline void analogReadResolution(int b){fakeReadBits=b;}
inline void analogWrite(int,int){}
inline void analogWriteFreq(int){}
inline void analogWriteRange(int){}
inline long map(long x,long a,long b,long c,long d){return (x-a)*(d-c)/(b-a)+c;}
struct FakeSerial{void begin(int){}};
inline FakeSerial Serial;

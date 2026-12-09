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
// A pin outside the array is a real defect that only shows on a platform with container
// assertions: the deck would index past the end of its own table. Check it here so the
// host suite fails the same way CI does, with the pin named.
inline void checkPin(int p){ if(p<0||p>=int(fakeDigital.size())) throw std::out_of_range("pin " + std::to_string(p) + " is not a GPIO"); }
inline void pinMode(int p,int){checkPin(p);}
inline int digitalRead(int p){checkPin(p);return fakeDigital[p];}
inline void digitalWrite(int p,int v){checkPin(p);fakeDigital[p]=v;}
inline int analogRead(int p){checkPin(p);return fakeReadBits < 12 ? fakeAnalog[p] >> (12-fakeReadBits) : fakeAnalog[p];}
inline void analogReadResolution(int b){fakeReadBits=b;}
// The host has no interrupts. attachInterrupt records what the firmware asked for and
// the handler it passed, so a case can prove the deck armed an edge interrupt on the
// right pin *and then call the handler* - which is the code an edge really runs.
inline int fakeInterruptPin = -1;
inline int fakeInterruptMode = -1;
inline void (*fakeInterruptHandler)() = nullptr;
inline void attachInterrupt(int pin, void (*handler)(), int mode){
	fakeInterruptPin = pin;
	fakeInterruptMode = mode;
	fakeInterruptHandler = handler;
}
inline void detachInterrupt(int){ fakeInterruptPin = -1; fakeInterruptHandler = nullptr; fakeInterruptMode = -1; }
inline int digitalPinToInterrupt(int pin){ return pin; }
inline void noInterrupts(){}
inline void interrupts(){}
constexpr int CHANGE = 3;
constexpr int RISING = 1;
constexpr int FALLING = 2;
inline void analogWrite(int,int){}
inline void analogWriteFreq(int){}
inline void analogWriteRange(int){}
inline long map(long x,long a,long b,long c,long d){return (x-a)*(d-c)/(b-a)+c;}
struct FakeSerial{void begin(int){}};
inline FakeSerial Serial;

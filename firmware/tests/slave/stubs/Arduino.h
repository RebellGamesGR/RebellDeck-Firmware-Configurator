#pragma once
#include <stddef.h>
#include <stdint.h>
#ifdef _MSC_VER
#define __attribute__(x)
#endif
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define HIGH 1
#define LOW 0
#define LED_BUILTIN 25
uint32_t millis();
void delay(unsigned);
void delayMicroseconds(unsigned);
void pinMode(unsigned, unsigned);
void digitalWrite(unsigned, unsigned);
int digitalRead(unsigned);
int analogRead(unsigned);
void analogReadResolution(int);
void noInterrupts();
void interrupts();

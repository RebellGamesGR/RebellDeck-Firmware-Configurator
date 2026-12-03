#pragma once
#include <stdint.h>
// RP2040 PRIMASK semantics: zero means IRQs enabled, one means disabled.
uint32_t save_and_disable_interrupts();
void restore_interrupts(uint32_t status);

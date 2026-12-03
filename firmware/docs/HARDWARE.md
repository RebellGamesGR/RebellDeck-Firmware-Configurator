# Hardware reference

Confirmed configuration of the RebellDeck v2 controller, as built, bench-verified, and hardware-validated by the owner. This file records what the boards actually are, matching the physical prototype.

## Validation Status

Physical dual-RP2040 hardware testing on bench confirmed operational stability across all subsystems:
- I2C bus communications, packet scanning, and slave telemetry.
- ST7789V2 display rendering and SPI drive.
- Diode-backed 4x4 keypad matrix scanning and chord detection.
- WS2812 17-pixel LED strip rendering at 3.3V logic level over short trace.
- 20-pulse rotary encoder detent stepping and quadrature state machine.
- Analog fader slider and rotary pot reading with noise filter capacitors.

## Boards

Two Raspberry Pi Pico boards, RP2040, on a carrier PCB labelled **PCB Rev A**. The master is the USB MIDI device; the slave carries the keypad, buttons and additional faders. Both run the same Arduino-Pico core revision pinned in `platformio.ini`.

## Power

The master is powered from the host USB port. The slave takes power from the master's VBUS pin (physical pin 40) into its own VSYS pin (physical pin 39), with a dedicated common ground wire between the boards.

Consequence worth remembering: the slave has no regulator isolation from that rail, so do not plug a USB cable into the slave while the master is powering it. One five-volt source at a time.

## Inter-board link

I2C at address `0x24`, four hundred kilohertz, on GP0 (SDA) and GP1 (SCL) on both boards, with four-point-seven-kilo-ohm pull-ups fitted on the carrier PCB. The firmware sets these pins explicitly before `begin`, so the wiring and the code agree.

Ten-byte state packet slave-to-master, ten-byte command packet master-to-slave, polled every eight milliseconds with a two-hundred-and-fifty-millisecond loss timeout. Common ground is a dedicated wire, not the PCB's shared plane alone.

## Master pin map

| Function | GPIO |
| --- | --- |
| I2C SDA / SCL | 0 / 1 |
| Encoder A / B / button | 2 / 3 / 4 |
| White LEDs, six | 6, 7, 8, 9, 10, 11 |
| TFT backlight PWM | 12 |
| TFT chip select | 13 |
| TFT data/command | 14 |
| TFT reset | 15 |
| TFT clock (SCL) | 18 |
| TFT data (SDA/MOSI) | 19 |
| Faders 1-3 | 26, 27, 28 |

The display is an ST7789V2 at 240 by 280, driven at three-point-three volts, rotated in firmware for landscape. No touch controller. Chip select is wired to GP13, not tied low. The backlight runs at twenty kilohertz PWM.

## Slave pin map

| Function | GPIO |
| --- | --- |
| I2C SDA / SCL | 0 / 1 |
| Keypad rows, four | 2, 3, 4, 5 |
| Keypad columns, four | 6, 7, 8, 9 |
| Buttons, six | 10, 11, 12, 13, 14, 15 |
| WS2812 data | 16 |
| Faders 4-6 | 26, 27, 28 |

The keypad is a four-by-four matrix with a diode in series with every key, driven directly from the Pico pins with no buffer. The diodes mean two keys in the same column cannot bridge opposing row drivers; the firmware also floats unselected rows between scans. Columns carry pull-ups.

The WS2812 chain is seventeen pixels at five volts from VBUS, with LED zero sacrificial and the sixteen keypad pixels remapped for the serpentine PCB trace order. Signal comes straight from GP16 at three-point-three volts over a very short on-board trace and has been bench-tested working on this PCB. Brightness is limited in firmware so the chain never runs at full white.

## Encoder

An incremental module with an integrated push switch, twenty pulses per revolution, with on-board ten-kilo-ohm pull-ups and RC filtering. The firmware decodes the full quadrature cycle and emits one UI step per detent (`kEncoderQuadrantsPerDetent`).

The module's supply pin feeds those pull-ups, so the safe rail is three-point-three volts. If a given build's knob rotates the wrong way, swap `kEncoderPinA` and `kEncoderPinB` in `include/rebeldeck_config.h` rather than reversing the wiring.

## Faders

Six ten-kilo-ohm linear potentiometers: one rotary for the first channel, five sliders for the rest. Filter capacitors are fitted for noise. The calibration range in firmware is 64 to 4030 raw counts at twelve-bit resolution, and both roles select twelve-bit sampling before their first read.
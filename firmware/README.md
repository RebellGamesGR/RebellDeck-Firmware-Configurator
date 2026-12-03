# RebellDeck v2 Firmware

## Beta hardening

The `beta` branch contains audit-driven software fixes, host regression tests, and confirmed hardware validation on dual RP2040 physical boards. The default branch is unchanged. Read [beta changes and migration notes](docs/BETA_NOTES.md) before flashing; downgrading old firmware after the new preset migration resets saved presets. The original [audit report](docs/AUDIT_2026-11-25.md) is kept for reference, and the confirmed hardware configuration is recorded in [docs/HARDWARE.md](docs/HARDWARE.md).

This controller specifically targets **[nhielost/obs-midi-mg](https://github.com/nhielost/obs-midi-mg)**. Follow the [tested-source integration recipe](docs/OBS_MIDI_MG.md): configure separate Input and Output Bindings, press-only note toggles, continuous CC ranges and 127/0 feedback. USB connection alone does not establish synchronised OBS state.

PlatformIO + Arduino-Pico firmware scaffold for a dual-RP2040 OBS MIDI controller designed around the `obs-midi-mg` plugin.

## Build targets

- `master`: USB MIDI device, display/UI, white LED feedback, I2C master
- `slave`: keypad/buttons/faders scan, WS2812 rendering, I2C slave

## Quick start: compile and use

1. Install **Python 3** and **PlatformIO Core** on Windows:
   - `pip install platformio`
2. Open this repo in a terminal at the project folder.
3. Build the master firmware:
   - `python -m platformio run -e master`
4. Build the slave firmware:
   - `python -m platformio run -e slave`
5. Connect one Pico in **BOOTSEL** mode and copy the generated file:
   - master Pico: `.pio\build\master\firmware.uf2`
   - slave Pico: `.pio\build\slave\firmware.uf2`
6. Flash `master` to the Pico that has the display, encoder, white LEDs, local faders, and USB connection.
7. Flash `slave` to the Pico that has the keypad, 6 buttons, WS2812 LEDs, and the extra 3 faders.
8. Power both boards, connect the master Pico to the PC by USB, and open OBS with the `obs-midi-mg` plugin configured for the RebellDeck MIDI device.
9. For first bring-up, hold the encoder button during boot to enter **self-test mode**, then use **View 4** to verify faders, buttons, keypad, and slave I2C link.

If you want to change USB name, MIDI notes/CCs, scene labels, or pin assignments, edit `include/rebeldeck_config.h` and rebuild both targets.

Current default TFT wiring on the master Pico is: **RES GP15**, **DC GP14**, **CS GP13**, **BLK GP12**, **SCL GP18**, **SDA/MOSI GP19**. The current panel setup is **240x280**, rotated **90 degrees CCW** in firmware for the device orientation, with a **20 kHz** PWM backlight drive to reduce visible flicker.

## Default mappings

- Faders 1-6 -> CC `21-26`
- Buttons 1-6 -> Notes `60-65`
- 4x4 keypad -> Notes `36-51`
- Scene feedback -> Notes `52-55`
- Stream/rec/mic status -> Notes `70-72`
- Default MIDI channel -> `1`

## Code-configurable settings

Edit `include/rebeldeck_config.h` to change:

- splash text
- USB manufacturer/product/serial strings
- PCB revision label
- custom scene labels
- default note/CC values
- display timing and role pin maps
- keypad LED routing order (`kKeyToLedIndex`)
- white LED routing order (`kWhiteLedToFaderIndex`)
- fader calibration / pickup thresholds / OBS startup grace timeout
- encoder detent decoding (`kEncoderQuadrantsPerDetent`)

## Views

1. Mixer view: levels + mute state
2. OBS status view: active scene label + live/rec/mic state
3. Channel detail view
4. Bring-up diagnostics view: I2C/slave heartbeat, raw fader readings, button state, keypad grid

## Menu behavior

Long-press the encoder button for 3 seconds to open the config menu.

Current software-side menu items:

- MIDI learn placeholder slot
- MIDI channel
- startup view
- detail-view selected channel
- preset slot selection
- display brightness
- RGB brightness
- RGB power limit
- RGB mode
- RGB effect speed
- save current preset to selected slot
- load selected preset slot
- factory reset to defaults

Extra UX behavior:

- rotate encoder outside the menu to switch the 4 screen views
- short-press encoder on **View 3** to cycle the selected fader channel
- preset loads immediately re-apply brightness, RGB mode, effect speed, startup view, MIDI channel, and persist the selected startup preset
- preset loads and factory reset clear cached OBS feedback/pickup state before new mappings become active
- preset saves clone the current working configuration into the selected preset slot
- holding the encoder button during boot enters **self-test mode**

## Bring-up behavior added

- software-smoothed fader input on both Picos
- configurable fader calibration ranges in `rebeldeck_config.h`
- pickup mode for faders after external MIDI changes
- debounce for the 6 slave buttons and 4x4 keypad
- slave heartbeat + master-side I2C timeout/error tracking
- dedicated diagnostics screen for hardware verification
- incoming feedback can now be interpreted from both Note and CC messages for status/key states
- keypad WS2812 output is remapped in firmware for the current serpentine PCB trace order
- sacrificial-first WS2812 signal booster chains are supported by keeping LED 0 unused and shifting the 16 keypad LEDs in firmware
- each Pico onboard LED lights when the master-slave I2C link is active
- OBS state stays latched after valid feedback; until feedback is known, white LEDs stay idle and keypad RGB falls back to a neutral color
- slave-owned faders are suppressed until the first valid slave packet arrives, preventing boot-time zero sends
- status icon row shows USB, OBS, slave link, preset, and self-test state
- slave Pico runs a short startup LED animation so the chain order is visible immediately

### Suggested first hardware test order

1. Flash `master` to the USB-connected Pico and `slave` to the second Pico.
2. Confirm the splash screen appears, then rotate the encoder to **View 4**.
3. Move all six faders and confirm raw and mapped values change.
4. Press the 6 buttons and confirm the button bit display updates.
5. Press keypad keys and confirm the 4x4 diagnostics grid lights correctly.
6. Verify the slave heartbeat increments and the slave stays **ONLINE**.
7. If needed, adjust fader min/max calibration constants in `rebeldeck_config.h`.

## Self-test mode

Hold the **encoder button during boot** to force the controller into self-test mode:

- boots directly into the diagnostics view
- suppresses normal MIDI transmission
- white LEDs mirror the 6 physical buttons
- keypad RGB uses direct pressed/not-pressed status

This is the safest mode for first hardware validation before OBS integration.

## Notes

- The project uses a shared codebase with separate PlatformIO environments for master and slave firmware.
- USB identity strings are set in code during startup so the Windows-visible device name can be customized from `rebeldeck_config.h`.
- Scene names are code-configurable labels; the OBS plugin still sends standard MIDI state messages, not text metadata.
- The beta closes the reproduced software findings, but real-board and OBS integration checks remain open. These include encoder conditioning/direction, physical fader endpoints, keypad protection/ghosting, RGB/I2C stress, USB reconnect, and preset power-loss recovery. See the linked beta notes; a successful build or host suite is not hardware release approval.

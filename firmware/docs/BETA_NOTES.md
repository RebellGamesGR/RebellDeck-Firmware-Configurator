# Beta hardening notes

This branch fixes the November 25, 2026 audit snapshot, `3beb7058ec2cfafecece5e5b64323fc0e0e8dc75`, without merging into `firmware-v2-enhancements`. Both boards should use matching beta builds. No board has been flashed by the automated checks.

## Confirmed software findings addressed

F01: both roles select 12-bit ADC resolution before their first fader samples.

F02: MIDI soft-thru is disabled, including while self-test receives host messages.

F03: outgoing notes retain their original channel/number. Mapping/preset changes release old owners and suppress already-held inputs until release. Failed note-off enqueueing remains pending for retry.

F04: slave loss neutralises pressed inputs, invalidates remote faders, releases outstanding notes and redraws link state. Recovery does not replay a held input as a fresh press.

F05: USB writes use packet enqueue acceptance, update sent caches only on success, and resynchronise faders on mounting. Physical USB/backpressure tests remain outstanding.

F07: unmapped/wrong-channel feedback cannot mark OBS state known. Mute, scene, live, recording and microphone UI validity is tracked separately; incoming level feedback is not immediately echoed.

F08: every stored field is validated. Version 2 adds CRC-32 and migrates valid version 1 presets. Invalid/checksum-corrupt images recover to defaults. Slave commands are length/read/field validated before publication.

F09: the status string has sufficient capacity for the preset number.

F10: pickup recognises sampled target crossings as well as proximity, without fabricating crossings from an uninitialised slave fader.

F11: MIDI intake performs up to 64 bounded parser reads per polling slice instead of one.

F06 was not a confirmed defect: neutral RGB fallback before feedback is documented policy and is preserved. Ripple's existing local-blink behaviour is also preserved.

## Additional safeguards

Inactive keypad rows are high-impedance; only the selected row drives LOW and all rows float between scans. This removes the opposing-output drive pattern in the host model, but does not prove the actual matrix schematic or electrical safety. Ghosting/protection still needs board-specific validation.

RGB frames use one interrupt-safe command snapshot. Complete command publication and response snapshots restore the prior IRQ state. The packet ABI remains ten bytes in both directions.

The platform revision and resolved libraries are pinned. Encoder rotation is decoded as a full quadrature cycle, so one detent produces exactly one UI step; the twenty-pulse module fitted to this board previously advanced two entries per click. `kEncoderQuadrantsPerDetent` holds the count for a different part. GitHub Actions builds both roles and runs all three host suites. Build artifacts have been validated both via automated CI and through physical bench testing on dual-RP2040 hardware by the owner.

## Preset migration and downgrade warning

Valid version 1 images retain all slots, selected preset, custom MIDI mappings and valid zero brightness/power values. Version 2 appends an integrity checksum. An already valid version 2 boot does not rewrite EEPROM.

CRC detects damage and allows safe-default recovery. It does not provide two-copy transactional preservation during a physical power failure. Automatic migration/default writes and menu saves still require hardware validation.

**Downgrading to the old firmware resets presets:** its version 1 loader rejects version 2 data. Record custom settings before testing if downgrade matters. Changing compiled defaults alone does not replace valid stored presets; use factory reset deliberately if the new defaults are intended.

## Not closed by host tests

The installed Arduino-Pico Wire RX/STOP backlog schedule is still a hardware-timing candidate. Invalid shifted commands are rejected by the beta's validator, but valid-looking corrupt data cannot be excluded without a protected protocol. Do not describe command validation or an RGB snapshot as an I2C transport fix.

Real ADC endpoints/noise, encoder bounce/direction, keypad current/ghosting, sustained RGB/I2C traffic, USB enumeration/reconnection, OBS action/feedback bindings, and true flash power-loss recovery remain untested on boards.

The encoder button still relies on the existing input handling and any hardware conditioning. A noisy synthetic trace can generate multiple clicks; bench validation and a dedicated debounce change remain follow-up work.

The [obs-midi-mg setup recipe](OBS_MIDI_MG.md) explains separate command/feedback bindings, 127/0 Boolean polarity, press-only toggles, scene/keypad separation, and the lack of an automatic full-state startup handshake.

A project licence and final release approval remain owner decisions. No licence was selected on the user's behalf.

## Running the checks

Install PlatformIO Core 6.1.19 and a host C++17 compiler (g++ on Linux, or MSVC Build Tools on Windows). Then run from the repository root:

```text
python -m platformio run -e master -e slave
python scripts/test_master.py
python scripts/test_preset.py
python scripts/test_slave.py
```

The master suite uses the real resolved MIDI Library with inert USB/Wire/display boundaries. Preset and slave suites exercise real production methods with inert EEPROM/GPIO/IRQ adapters. Windows packet syntax adapters preserve the target wire layout; no test opens a native MIDI port or launches OBS.

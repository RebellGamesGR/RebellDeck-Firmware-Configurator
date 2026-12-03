# Feature flags

The configurator's Advanced step writes one `constexpr bool kFeature…` per flag
into `include/rebeldeck_common_config.h`. Nine of them change what the firmware
does; the rest are per-component duplicates that the component steps already
decide, so the firmware never reads them.

## What each behavioural flag removes

| Flag | Gate | Behaviour when `false` |
| --- | --- | --- |
| `boot_animation` | `render()`, `setup()` | Straight to the mixer; no splash hold on boot |
| `display_menu_system` | `render()`, `updateButtonHold()` | Long press opens nothing; the overlay is never drawn |
| `eeprom_persistence` | `PresetStore::begin()` | Presets live for the run only, nothing is read from or written to EEPROM |
| `encoder_navigation` | `updateEncoder()` | Knob edges are ignored entirely |
| `idle_screensaver` | `render()` | The panel never blanks after `kScreensaverIdleMs` |
| `led_feedback` | `syncWhiteLeds()` | LED pins are driven low instead of following state |
| `midi_input` | `readMidi()` | Nothing is parsed; no OBS feedback, scene name or fader pickup |
| `midi_output` | `sendMidiMessage()` | Nothing is sent; `syncMidi()` cannot advance its sent-caches |
| `obs_integration` | `applyBooleanFeedback()`, `markFeedbackSeen()` | Incoming status messages do not paint mute/LED/scene state |

Activity that counts as "user touched the deck" — encoder detents, the encoder
button, master faders, and any slave button or keypad press — refreshes
`lastActivityAt_`, which is what wakes a blanked panel.

## Proving the gates

`scripts/test_master.py --feature NAME=off` copies `include/*.h` to a build-local
directory and flips one constant before compiling, so the host harness runs
against a genuinely different build. `scripts/test_features.py` drives it: for
each flag it rebuilds with that flag off and runs the matching case, then builds
once with all nine off.

Each case asserts *"behaviour equals the constant"*, not a fixed expectation, so
it passes in both worlds only if the firmware really reads the flag. A missing
gate shows up as a failure instead of a bench surprise.

`scripts/test_capabilities.py` then checks the other direction: a flag the
manifest claims (`features.<name>: true`) must name its `kFeature…` constant in
`src/`, with comments stripped first — a comment is not a gate.

## Adding a flag

1. Add the key to the generator's feature block and to `contract/capabilities.json`.
2. Gate the subsystem with `if constexpr (::kFeatureX)`.
3. Add a host case asserting behaviour follows the constant.
4. Add the flag to `CASES` in `scripts/test_features.py` and to `REQUIRED_GATES`
   in `scripts/test_capabilities.py`.
5. Move `features.<key>` from `config_ignored` to `config_honoured`, which is
   what makes the configurator show it as wired.

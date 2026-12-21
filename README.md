# RebellDeck

A DIY MIDI controller for OBS and audio mixing: six faders, six buttons with indicator lamps, a
sixteen-key keypad with addressable lights, a rotary encoder and a small colour screen — running
on two RP2040 boards that plug in over USB and appear to the computer as a MIDI device.

There is no driver and no background service. To OBS it is simply a MIDI control surface, and any
MIDI-speaking program can use it the same way.

---

## What it is

RebellDeck is a **control surface**, not a keyboard. Every control sends a MIDI message; whatever
receives those messages decides what they do.

- **Six faders**, smoothed, each able to send CC or pitch bend. Any fader can be inverted on its
  own from the app, and the OBS profile drives volume in decibels so the travel is even across the
  whole throw.
- **Six buttons**, each with a white LED beside it. The lamp follows the mute state of whatever
  that button controls, so you can see what is live without looking at the screen.
- **Sixteen keys** in a 4x4 pad, with an addressable RGB pixel above each one.
- **One rotary encoder** for walking through views and settings.
- **A 240x280 colour screen** showing the mixer, channel detail, diagnostics and a settings menu,
  so the deck is usable without the computer.
- **Settings stored on the deck**: screen and lamp brightness, the LED power ceiling, the effect
  and its speed, all adjustable from the screen or from the desktop app.

You describe your hardware in the app, it writes the firmware for it, and it flashes it. There is
no code to edit.

## How it works

Two boards, each with a job.

- **Master board** — the USB device. It drives the display, reads the encoder and three faders,
  drives the six white lamps, and is the board that talks to the computer.
- **Slave board** — reads the other three faders, the six buttons and the sixteen keys, and drives
  the RGB pixels.

They talk to each other over a short two-wire link: the master sends what should be shown, the
slave sends back what has been pressed or moved. If the slave is missing or unflashed the master
still runs — its own faders, encoder and screen keep working, and the screen says the second board
is absent rather than pretending it is there.

Over USB the deck is a class-compliant MIDI device named by the product string in its
configuration, `RebellDeck v2` by default. Only the master appears to the computer, which is why
one cable is enough.

## Hardware you need

- **Two RP2040 or RP2350 boards** — Raspberry Pi Pico, Pico 2, or a compatible clone.
- **One ST7789 display**, 240x280, SPI, with a backlight pin.
- **Six slide potentiometers**, 10 kOhm, linear.
- **One rotary encoder** with push button, 20 detents per revolution.
- **Six momentary buttons** and **six LEDs** with resistors.
- **One 4x4 matrix keypad**, with a diode per key if you want several keys held at once.
- **One 16-pixel WS2812 strip or ring**, 5 V.
- Wire, a 5 V supply for the LEDs, and a panel to mount it all in.

The default configuration uses the pin numbers of the reference build. If you wire differently,
change the numbers in the app's pin editor and the firmware follows.

### Hold-to-activate keys and action blink

Each keypad key (1–16) can be given a **hold time** in whole seconds (0–5): the key only acts
once it has been held that long, and letting go before then sends nothing. Set it under
**Slave Keypad Matrix Config → Hold to Activate** (0 = Instant). Typical use: give the keys that
toggle Streaming and Recording a 2–3 second hold, so an accidental push can neither start nor
stop a broadcast. The extra buttons always act at once.

Each keypad key can also **blink while its action is active**, under **Slave Keypad Matrix
Config → Blink on Active**: 0 keeps a solid active colour, 0.5 blinks twice a second and 1 blinks
once a second, alternating between the key's base and active colours; the blink stops the moment
the action goes inactive. Both timings are compiled into the deck firmware, so they behave the
same through obs-midi-mg and over the WebSocket bridge — generate headers and flash after
changing them.

## Installing the app

Download from the [Releases page](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases).
Version 3.0 is the Tauri build, replacing the earlier Electron app; everything the app needs
(the generator, the bundled firmware project, PlatformIO and on Windows a private Python) is
inside the installer.

- **Windows** — `RebellDeck-Configurator-Setup-<version>.exe`: the installer, with a Start menu
  entry and an uninstaller.
- **Linux** — `RebellDeck-Configurator-<version>-x86_64.deb`
  (`sudo apt install ./RebellDeck-Configurator-<version>-x86_64.deb`; needs `python3` and
  `python3-venv` for the firmware toolchain) or `RebellDeck-Configurator-<version>-x86_64.AppImage`
  (`chmod +x` and run; newer distributions need `libfuse2`).
- **macOS (Apple silicon) — beta** — `RebellDeck-Configurator-<version>-aarch64.dmg`. The build
  is not code-signed (the first time, right-click the app and choose Open) and has not yet been
  verified on Apple hardware; Windows and Linux are the tested 3.0 platforms.

Start it and pick the layout closest to your build, or begin from scratch. If the previous
(Electron) build of the app was installed on the same computer, the first start offers to import
its configuration, OBS bindings, transport choice and zoom — the old app is left untouched and
can be uninstalled afterwards.

The app checks for updates from the About dialog (GitHub release feed, signed installer) and
installs the new version when you restart. Nothing is downloaded until you ask.

The first flash does two things on its own: it creates a private PlatformIO environment under
the app's data folder — no `sudo`, nothing installed system-wide — and PlatformIO then downloads
the RP2040 compiler for your machine. That first run needs an internet connection and a minute
of patience; later flashes are offline and immediate.

If a Windows build stops with a dialog headed **`arm-none-eabi-ar.exe - Bad Image`** naming
`libdep.a` (error `0xc000012f`), that is a PlatformIO RP2040 toolchain quirk: the toolchain ships
a static linker plugin in the folder `ar` loads plugins from. The app moves that one file aside
(`lib/bfd-plugins/libdep.a` → `lib/bfd-plugins-disabled/libdep.a`, nothing is deleted) before it
builds and says so in the build log; a PlatformIO used outside the app can be fixed the same way.

If the deck is not detected when you press Build & Flash, add this rule so your user may talk to
the board in bootloader mode without root:

```
# /etc/udev/rules.d/60-rebelldeck.rules
SUBSYSTEM=="usb", ATTRS{idVendor}=="2e8a", MODE="0666"
```

then `sudo udevadm control --reload-rules && sudo udevadm trigger`, and replug the board.

## Flashing the deck

1. Unplug the board, hold its **BOOTSEL** button, plug it back in. It appears as a USB drive.
2. In the app press **Build & Flash** and choose that drive. The firmware is written for the
   hardware you described and copied over.
3. Replug the board. Do the same for the second one.
4. The screen shows the boot screen, then the mixer.

If the screen stays dark, the app shows the identity report of what it can see — the firmware
version the deck is actually running. That is the quickest way to tell "the flash did not take"
from "the feature is broken".

## Using the app

The window has a step down the left, the step's own controls in the middle, and a live drawing of
your deck on the right that fills in as you choose parts. Nothing is saved until you export the
configuration, and nothing reaches the deck until you flash it.

- **Architecture** — one board or two. A single-board deck works; the second board is what adds
  the extra faders, the buttons and the keypad.
- **Master and Slave Components** — which parts exist on each board. Everything after this adapts
  to what you choose here.
- **Master Display, Encoder, Faders, Discrete LEDs; Slave Faders, WS2812 Strip, Keypad Matrix,
  Extra Buttons** — the pins and behaviours for each part, one step each.
- **Key Labels** — in the Keypad step, sixteen short names for your keys (eleven characters). The
  deck's keypad map shows the label, else the scene that key's note selects, else the note.
- **Advanced** — MIDI channel, inversion per fader, and the rest of what used to live in the
  deck's own menu.
- **Build & Flash** — writes the firmware for the hardware you described and copies it to a board
  in bootloader mode. **Read deck** reports what the deck is actually running, which is the
  quickest way to tell a failed flash from a broken feature.
- **Live View** — what the deck sees: fader positions, button states, which board answered.

The buttons along the bottom of the middle column export what you have built: the **configuration**
itself as JSON, a printable **wiring sheet**, and an **obs-midi-mg profile** with every control
already bound. **Pin Editor** shows what the deck is driving and lets you change it, including
reading the deck's own table back so you can move a real deck onto a new configuration without
guessing.

### Deck settings

The settings that live on the deck rather than in the build, so they survive a reflash: MIDI
channel, the view the deck opens on, how long before the screen sleeps, display and lamp
brightness, the LED power ceiling, and the light effect and its speed.

**Read from deck** asks the deck for its current values; **Send to deck** writes what is on screen.
Both are honest when no deck answers, and say so rather than waiting.

### Profiles

Four of these settings sets live in the deck at once, in four slots. Each slot holds the whole
picture — brightness of screen and lamps, the power ceiling, the effect, its speed and colour, the
startup view, and the MIDI channel with the control mappings and per-fader inversion. So a profile
is a complete way for the deck to behave, not an overlay on top of the current one.

They do **not** hold what you build: pins, which parts exist, key labels and OBS bindings come
from a flash and an export. A profile only changes how a running deck behaves.

Load one, change anything above it, save it back into a slot:

1. Open **Deck settings** and press **Load** on a slot. The app asks the deck for that profile and
   the dialog fills in with what it holds.
2. Change whichever settings you want — brightness, effect, startup view, channel.
3. Press **Save here** on the slot you want those values in. That slot becomes the one in use, and
   the list marks it.

For a second profile, load the second slot, adjust, and save it. Each slot keeps its own answer,
and the same two verbs exist on the deck itself, as Save Preset and Load Preset in its settings
menu.

A worked pair, which is what most decks end up with:

- **Slot 1, "dark room".** Screen brightness 30, lamps 25, effect Breath at speed 8, colour a deep
  amber, startup view Mixer. Comfortable at night without a glowing rectangle in your eye.
- **Slot 2, "daylight".** Screen 90, lamps 80, effect OBS status, startup view Keypad. Readable in
  a lit room, and the pad shows what OBS is actually doing.

Then switching is two presses instead of walking a menu with a knob, and both profiles survive a
reflash.

One caution: a profile is a snapshot, not a layer. Loading one over unsaved changes discards them,
so save what matters before you load.

## Making it work with OBS

The deck sends MIDI; OBS needs a translator, and the usual one is
[obs-midi-mg](https://github.com/nhielost/obs-midi-mg).

1. Install the plugin and open OBS. Under **Tools -> obs-midi-mg setup -> Devices**, `RebellDeck v2`
   must be listed with its **input opened** — and its **output enabled** as well, or the deck can
   never light a lamp.
2. Press the **OBS** button in the configurator and import the file it saves. Every control is
   already bound to the exact channel, controller and note the firmware sends.
3. Point each binding at something of yours: a fader wants an audio source, a button wants a scene
   or a source to toggle. The export cannot know your scene collection.

Faders exported since 2.0.2 drive volume and follow the fader, and since 2.7.0 they ask the plugin
for **decibels over a ninety-decibel throw** rather than a percentage. Percentage there means the
slider position mapped straight onto amplitude: half the travel is only six decibels down, so the
top half of a fader barely changes anything and the bottom centimetre falls into silence. If you
imported a profile exported before 2.7.0, re-export it — the change lives in the export.

Every button and every key also carries a **lamp companion** — an output binding that watches the
source you pick and sends back the feedback the deck needs to light the right lamp or pixel.

The deck also announces itself every two seconds as controllers 63 and 64 on channel 16. That is
how the configurator finds it unasked; nothing needs to be bound to it.

### If something does not work

- **Nothing happens at all.** The binding is not matching. In the plugin, a field's mode button
  cycles Fixed, list and range; a fader needs **range** on both the message and the action.
- **OBS logs "a volume could not be selected".** The action references the wrong field — it must
  reference the value field, the fourth one the plugin walks.
- **A lamp stays dark.** Either the device is not enabled for output, or the lamp binding's
  condition is Fixed instead of a list ordered false, then true.
- **A keypad pixel never lights.** The strip must be in the **OBS** effect; only that mode draws
  per-key state.

The deck's diagnostics screen and the app's status panel show what the deck believes: fader
positions, button states, which board answered, and the version running.

## What changed since version 2

Version two was the Electron build. Everything that was deferred from it is now in 3.0
(the `v4` rewrite's plan and acceptance criteria live in
[docs/ROADMAP-v4-tauri.md](docs/ROADMAP-v4-tauri.md)):

- **WebSocket control — alongside obs-midi-mg, not instead of it.** The deck reaches OBS through
  the plugin exactly as before, or directly over OBS's WebSocket server, driven by the same
  mapping. A new installation is asked which transport it wants; the app stays in the system tray
  so the deck keeps working with the window closed.
- **macOS build (Apple silicon, unsigned) — beta** — the first start needs right-click → Open; not yet verified on Apple hardware.
- **Auto-update.** The About dialog checks the release feed; the update downloads only when asked
  and installs when you choose to restart. Nothing is downloaded in the background.
- **Off Electron, onto Tauri.** The shell is Rust + the system web view: the Windows installer is
  17 MB instead of ~80 MB, MIDI is native (no Web MIDI), and the bridge, the lamps and the
  WebSocket client run in Rust.

## Schematics

**Coming soon.** The panel layout, the wiring between the two boards and the LED supply will be
published here as printable sheets once this build is finalised. Until then the pin editor in the
app is the authoritative wiring reference — it lists every pin the firmware uses.

## Release notes

The latest releases are below; the full list is in
[docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md). The
[releases page](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases) carries
**v3.0.0** (latest) and **v2.8.2**; every other version remains in the repository as a git tag.

## What's New in v3.0.0

The first stable release of the 3.0 line. **Windows and Linux are the tested platforms; the
macOS build is beta** — unsigned and not yet verified on Apple hardware. Downloads:
`RebellDeck-Configurator-Setup-3.0.0.exe` (Windows), `RebellDeck-Configurator-3.0.0-x86_64.deb`
and `…-x86_64.AppImage` (Linux), `RebellDeck-Configurator-3.0.0-aarch64.dmg` (macOS, beta).

- **The Tauri app replaces Electron.** The Windows installer is 17 MB instead of ~80 MB, MIDI is
  native, and the tray bridge, the lamps and the WebSocket client run in Rust. The earlier
  Electron build is retired; first start offers to import its configuration, bindings, transport
  choice and zoom.
- **Two transports, one mapping.** obs-midi-mg exactly as in 2.8.2, or direct over OBS's
  WebSocket server (OBS 28–33, obs-websocket 5.x — discovery reads the settings and password OBS
  wrote, including OBS 29's `global.ini`, and never writes into OBS's config). A new install is
  asked which transport it wants; an existing one stays on MIDI. The bridge lives in the system
  tray, so the deck keeps working with the window closed.
- **Hold-to-activate** for every keypad key and extra button, 0–5 whole seconds, compiled into the
  firmware — give the Streaming and Recording keys a 2–3 second hold and an accidental push can
  neither start nor stop a broadcast. Works the same through obs-midi-mg and the WebSocket bridge.
  The deck now reports its firmware version properly: this release reports **3.0.0**.
- **Fader volume −90 dB to 0 dB** on both transports (re-export an existing obs-midi-mg profile to
  pick it up).
- **Auto-update** checks the release feed (signed with the update signing key), downloads only
  when asked, and restarts into the new version on Windows, AppImage and .deb.
- **Linux**: OBS 29 / obs-websocket 5.1 discovery, AppImage child processes get a clean
  environment, the generator and PlatformIO run in the app's private toolchain environment
  (`python3-venv` needed), `.deb` and AppImage installs update and restart.
- **Windows**: the app parks the PlatformIO toolchain's `libdep.a` aside before a build, fixing
  the `arm-none-eabi-ar.exe - Bad Image` dialog (0xc000012f).
- **UI**: real URLs for each step (`#/obs`, …) and the last step remembered across launches; OBS
  diagnostics and the both-outputs preview live inline on the OBS page; the Live Hardware Preview
  board cards no longer overlap the GPIO Pin Usage Overview at 1280×800.

Known at 3.0.0: the macOS build is beta (see above); the deck-as-navigator and the rest of the
`App.tsx` split continue in 3.x; the updater has not been exercised against a deliberately broken
build — every download is verified against the update signing key before it is installed.

## What's New in v2.8.2

Two steps tidied, nothing else touched.

- **The fader calibration sits with the ADC settings.** Min Raw ADC and Max Raw ADC were at the bottom
  of both fader steps, below the pin grid and the invert section, which put two numbers that describe
  the ADC as far from the ADC fields as the page allowed. They now follow ADC Resolution directly, in
  a two-by-two block, with one line saying what the span does — the build maps it onto the full 0 to
  127 range.
- **The two boards now use the same words.** The slave step called its ADC field *ADC Bits* and its
  calibration *Cal Min* and *Cal Max* while the master said *ADC Resolution (bits)*, *Min Raw ADC* and
  *Max Raw ADC*. Same fields, same names, either board.

**Nothing to flash** — this is the window only.

## What's New in v2.8.1

A pass over the window with the app open and the panel inspected, rather than over the code. Four
things were wrong and none of them showed up in a test.

- **Exports saved as junk.** Export, Wiring and OBS wrote their file through the browser's own
  downloader, which in Electron leaves a UUID with a `.tmp` extension in Downloads — the file is
  there, complete, and useless. All three now ask where to put the file and write it themselves.
- **The bottom bar cut off its own buttons.** At an ordinary window width the row — Export,
  Import, Wiring, OBS, Undo, Redo, Pin Editor, Deck Settings, then Back and Next — ran past the
  edge of the pane, and Back and Build & Flash were the parts clipped. The row wraps now.
- **Settings showed numbers instead of names.** The trigger of every dropdown printed its raw
  value: `0` instead of *Mixer*, `3` instead of *Ripple*. The select now knows what each value is
  called and shows the name, following the choice.
- **A stray escape in the architecture cards.** The separator between chip count and board count
  was written as the text `•` rather than a bullet, and printed exactly that.

**Flash both boards** if you are updating from 2.8.0 — the firmware is unchanged apart from its
version string, so the app alone is enough for the first three.

## What's New in v2.8.0

The four deck profiles are in the app now, and they can be edited from it.

- **Deck settings has a Profiles list**: the four slots, by the names in your configuration, with
  the one in use marked. Two buttons each: Load, and Save here.
- **Load** asks the deck for that profile and the dialog refreshes to show what it holds — so
  editing is: load a profile, change anything above, save it back. The same two steps as the
  deck's own menu, without walking a menu with a knob.
- **Save here** writes the values on screen into that slot and makes it the one in use, which is
  exactly what the deck's Save Preset does.

The settings frame carries the slot and now a command — nothing, save, or load — so the app can
do both verbs over the same control changes. Thirteen values and a checksum.

**Flash both boards.**

## What's New in v2.7.2

The keypad map page, corrected — four faults the panel showed that the suite could not.

- **Keys can be named.** `slave.keypad.labels` in the configuration: up to sixteen short names,
  edited in the Keypad step. The page shows the name, else the scene that note selects, else
  the note itself — because what a key *does* is decided in OBS and the deck can only be told.
- **A key that is down says so.** The cell fills with the key's active colour and reads DOWN,
  and a press now asks for a repaint at all — before, nothing asked, so nothing changed.
- **The selector no longer leaves ghosts.** The cursor ring is drawn outside the cell border and
  the cell is cleared two pixels wider before it is drawn, so walking the pad no longer paints
  a museum of rings.
- **Leaving the page no longer blends into the mixer.** Opening or closing a service page is a
  change of screen, exactly as changing view is, so the panel is wiped before the mixer draws.

**Flash both boards**, then name your keys in the app and rebuild.

## Credits

Built on the Raspberry Pi Pico SDK, PlatformIO, Tauri and React, with Heart/TFT_eSPI for the
panel and Adafruit NeoPixel for the lights. OBS integration depends on
[obs-midi-mg](https://github.com/nhielost/obs-midi-mg) by nhielost.

## License

**Proprietary — all rights reserved.** Copyright (c) 2026 RebellDeck.

No licence is granted to use, copy, modify, merge, publish, distribute, sublicense or sell this
software or its source code, in whole or in part, except with the prior written permission of the
copyright holder. The source code is public for transparency and issue reporting; viewing it does
not grant those rights. The installer's End User License Agreement is
`configurator/build-resources/LICENSE.txt`.

Third-party components keep their own licences: Tauri (MIT/Apache-2.0), React (MIT), Node.js (MIT),
PlatformIO (Apache-2.0), Python (PSF), the Arm GNU Toolchain (GPLv3 with the runtime exception),
the Raspberry Pi Pico SDK (BSD-3-Clause), Heart/TFT_eSPI and Adafruit NeoPixel (their own
licences), and the npm dependencies in `configurator/package-lock.json`.

Releases published earlier (up to and including v2.8.2) carried the MIT licence that the
installer EULA held at that time; that grant continues to apply to those already-published
copies. Version 3.0.0 and every release after it is under the terms above.

# Release notes

Every release of RebellDeck, newest first. The latest releases are also at the bottom of the
[README](../README.md); the rest live here so the front page stays readable.

Each entry lists what changed and, where it matters, what a user has to do — re-export a profile,
reflash a board, or nothing at all.

The releases page carries **v3.0.0** (latest) and **v2.8.2**; every other version remains in the
repository as a git tag.

---

## v3.1.1 — stable (2026-12-20)

- **Fixed: a configuration saved by 3.0.x failed validation in 3.1.0** with "Additional
  properties are not allowed ('hold_seconds' was unexpected)". The old defaults carried the
  retired `hold_seconds` on the master board's buttons as well as the slave's; the 3.1.0
  loader migration only stripped the slave copy, so the validator rejected the file. Both
  boards are now cleaned on load (autosave, import and templates), and the migration test
  covers a 3.0.x configuration with both. App-only change: no reflash needed for it. Firmware
  reports 3.1.1 (the next flash picks up the version string; the blink code is unchanged from
  3.1.0).

## v3.1.0 — stable (2026-12-20)

Two changes to the keypad, both compiled into the firmware — **generate headers and flash the
boards again** after updating. The deck reports firmware **3.1.0**. Assets and platforms as in
3.0.0: Windows and Linux installers (AppImage, .deb), the macOS `.dmg` still marked beta, signed
update feed rolled forward on the 3.0.0 release so existing installs are offered 3.1.0.

- **Action-colour blink on the keypad (new).** Each keypad key takes a blink time under
  **Slave Keypad Matrix Config → Blink on Active** (`slave.keypad.blink_seconds`, 16 values):
  0 = no blink (solid active colour, as before), 0.5 = twice a second, 1 = once a second. While a
  key's action is active its pixel alternates between the active colour and the base colour
  (every 250 ms for 0.5 s, every 500 ms for 1 s); when the action goes inactive the blink stops
  and the key shows the base colour. It runs on the slave board that draws the pixels, so it is
  identical through obs-midi-mg and the WebSocket bridge. Existing configurations (all zeros)
  keep their revision; a blink time adds a `keypad_blink` part.
- **Hold-to-activate is keypad-only now.** The delay on the six extra buttons is removed —
  buttons act at once again. `slave.buttons.hold_seconds` is gone from the schema and the app;
  a configuration saved with a button hold still loads (the field is dropped on load). The keypad
  hold is unchanged.

## v3.0.0 — stable (2026-12-20)

The first stable release of 3.0. **Windows and Linux are the tested platforms; the macOS build is
marked beta** (unsigned, not yet verified on Apple hardware — the About dialog shows a "macOS
beta" badge there). Assets: `RebellDeck-Configurator-Setup-3.0.0.exe` (+ `.sig`),
`RebellDeck-Configurator-3.0.0-x86_64.deb` (+ `.sig`),
`RebellDeck-Configurator-3.0.0-x86_64.AppImage` (+ `.sig`),
`RebellDeck-Configurator-3.0.0-aarch64.dmg`, `…-aarch64.app.tar.gz` (+ `.sig`) and
`tauri-latest.json` (the update feed). Firmware reports **3.0.0**, and every earlier release's
update feed points at 3.0.0, so existing installs are offered the stable build.

- **The Tauri app replaces Electron.** The Windows installer is 17 MB instead of ~80 MB, MIDI is
  native, and the tray bridge, the lamps and the WebSocket client run in Rust. The earlier
  Electron build is retired; first start offers to import its configuration, bindings, transport
  choice and zoom.
- **Two transports, one mapping.** obs-midi-mg exactly as in 2.8.2, or direct over OBS's
  WebSocket server (OBS 28–33, obs-websocket 5.x — discovery reads the settings and password OBS
  wrote, including OBS 29's `global.ini`, and never writes into OBS's config). A new install is
  asked which transport it wants; an existing one stays on MIDI. The bridge lives in the system
  tray.
- **Hold-to-activate** for every keypad key and extra button, 0–5 whole seconds, compiled into the
  firmware — give the Streaming and Recording keys a 2–3 second hold and an accidental push can
  neither start nor stop a broadcast. Works the same through obs-midi-mg and the WebSocket bridge.
- **Fader volume −90 dB to 0 dB** on both transports (re-export an existing obs-midi-mg profile to
  pick it up).
- **Signed auto-update** that checks the feed, downloads only when asked and restarts into the new
  version on Windows, AppImage and .deb. The feed carries installer-specific entries so a `.deb`
  install gets the `.deb` (pkexec password prompt) and an AppImage install gets the AppImage.
- **Linux**: AppImage child processes get a clean environment (the launcher's `PYTHONHOME` used to
  leak into `python3`); the generator and PlatformIO run in the app's private toolchain venv,
  created on first use with PlatformIO and jsonschema (Debian needs `python3-venv`); OBS 29.0.2 /
  obs-websocket 5.1.0 discovery via `global.ini` verified on Debian 12 with auth on.
- **`--selftest` / `--version`**: the report waits for the first OBS fetch; `--version` prints the
  build and exits (the selftest needs a display on Linux).
- **Electron-profile import** exercised against a real profile: the dialog found the configuration
  and the transport, and importing switched the app to that configuration and transport.
- **Windows build fix**: `arm-none-eabi-ar.exe - Bad Image` naming `libdep.a` (0xc000012f) — the
  app moves the PlatformIO toolchain's `libdep.a` aside to `lib/bfd-plugins-disabled/` before a
  build (nothing is deleted).
- **UI**: real URLs for each step (`#/obs`, …) and the last step remembered across launches; OBS
  diagnostics and the both-outputs preview live inline on the OBS page; the Live Hardware Preview
  board cards no longer overlap the GPIO Pin Usage Overview at 1280×800.

Open in 3.x: deck-as-navigator, rest of the `App.tsx` split, a broken-build update rollback
exercise, macOS verification.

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

## What's New in v2.7.1

Two things removed rather than added.

- **The fader curve option is gone.** The deck now reports the position it measures and shapes
  nothing: loudness belongs to whatever consumes the value, and the OBS export asks the plugin
  for decibels. Keeping a second curve in the deck would have applied it on top of that one.
  Old configurations that still carry `curve: audio` load and are ignored, so nothing breaks.
- **The retired status page is gone from the firmware**, along with the test that called it —
  its job was folded into the mixer's footer when the pages were consolidated.

**Flash both boards** for the removed page.

## What's New in v2.7.0

The faders now move loudness, not amplitude, and a resting fader is silent on the wire.

- **Volume in decibels.** The export asked the plugin for percentage, and percentage there means
  the *slider position mapped straight onto amplitude*: half the travel is only six decibels
  below full, so the top half of the fader barely changes anything, and the bottom centimetre
  falls into silence. Measured on a real deck: controller 69 and 70 became 0.543 and 0.551 of
  amplitude. The export asks for decibels over a sixty decibel throw now — even loudness across
  the whole travel, half a decibel a step.
- **A resting fader no longer chatters.** One deck sent 358 messages in three minutes with
  nobody touching it, because a fader resting between two steps dithers across the boundary.
  A one-count step is ignored, except at the ends of the travel where it means silence or full
  scale.

**Re-export the OBS profile** from the app and import it again — that is where the decibel
change lives. **Flash both boards** for the fader to stop chattering.

## What's New in v2.6.2

The same loss, in the reply the app reads the firmware from.

The deck reports its version over control changes, twenty nibbles framed by a marker. Measured
on a real board it sent **ten of them**, so the app received half a version and said it could not
recognise the firmware. Everything the deck transmits now goes through one ordered queue — the
identity report, the acknowledgements, the pin table, the settings and the colour halves — so a
reply can never be truncated, and never has another reply's packets slipped between its own.

**Flash both boards.**

## What's New in v2.6.1

Two faults found by talking to the desk itself rather than to a simulator.

- **Long replies were being half lost.** The deck wrote ninety-seven packets into the USB FIFO
  in one burst and the transport dropped most of them: a colour read came back as forty-eight
  bytes out of ninety-six, which the editor reads as silence. Replies are queued and pumped a
  few packets per loop now, waiting when the FIFO is full. The pin table and the settings reply
  use the same path, so both were affected and both are fixed.
- **The desk could still open on one fader.** A chattering switch can squeeze a click out during
  the first seconds after power-on. The first frame of the main UI is now the last word: if it
  is about to draw the focus page and nothing else is open, it draws the six channels.

Measured on a real deck before and after: the colour read answered with 48 of 96 bytes before
this release.

**Flash both boards.**

## What's New in v2.6.0

The screen no longer sleeps unless you tell it to, and the app can now set everything the deck's
own menu can.

- **Screen sleep is a setting**, in CONFIG and in the app: Never, one, five, fifteen, thirty or
  sixty minutes. The default is Never — a panel that blanks while a streamer is watching it
  reads as a crash. The old "Detail Ch" row in CONFIG became this one, since the knob's cursor
  replaced it.
- **The app's deck settings now cover the whole list**: MIDI channel, startup view, display
  brightness, LED brightness, power ceiling, RGB mode, effect speed, base colour, screen sleep
  and preset slot. Choosing a different preset slot loads that preset, exactly as the menu does.
- **Startup view offers the two pages that exist** — mixer or focus — instead of four, one of
  which no longer existed.

**Flash both boards.** The boot screen shows the firmware version, so if it does not read
v2.6.0 after flashing, the flash did not take.

## What's New in v2.5.0

The knob's button is a deliberate gesture now, and the deck starts where it should.

- **A click is held for a second.** Anything shorter than one thousand milliseconds is the
  shaft settling or contact chatter, and it is refused. Menus stay on the three second press,
  so a short press does nothing, a one second press is a click, and a three second press opens
  or closes CONFIG. This is the honest fix for a detented encoder whose switch chatters for
  most of a second while it spins down — no debounce window can tell that from a finger, but a
  hold can.
- **Power-on lands on the mixer.** A deck that booted onto FADER 1 looked like it had failed to
  start; the six channels are what the panel is for. The startup-view setting still applies
  when a preset is loaded by hand.
- **The bring-up page and the keypad map close on the same held click**, so there is one rule
  for the whole deck rather than a different one per page.

**Flash both boards.**

## What's New in v2.4.3

Colour writes now reach the deck, and there is a button that says so.

Two defects, both mine, both invisible to the tests I had written:

- **The palette answered the wrong channel.** A MIDI library reports channels one to sixteen;
  the deck compared the status byte's low nibble against fifteen, so every colour read and
  every colour write was quietly dropped. The tests called the handler directly with the same
  wrong number, so they agreed with the bug. A new case posts raw MIDI the way the transport
  does, and fails if the number is ever wrong again.
- **A build with MIDI input switched off ignored colours entirely.** Pin writes and the
  telemetry lease were exempted from that gate because they are configuration; colours are
  configuration too, and were not. They are now.

**Write to deck** sits beside **Read from deck** and sends all sixteen keys at once, which is
also the quickest way to confirm the link without hunting for a colour that changed.

**Flash both boards** — the deck side is what changed.

## What's New in v2.4.2

The knob no longer clicks by itself.

A detented encoder squeezes its own push switch in passing when the shaft is turned, so a deck
that read the switch level saw a press and a release for every rotation — pages changed while
nobody was pressing anything.

Two guards, both in software:

- **A press that begins within sixty milliseconds of a detent is the turning**, not a decision.
  Its release cannot act, and it cannot grow into a long press either.
- **A press shorter than twelve milliseconds is contact chatter** and is refused outright,
  whatever the shaft is doing.

A deliberate click, a deliberate long press and the menu all behave exactly as before, and the
turn itself is unchanged. If your encoders are particularly noisy, say so and I will add a
setting to disable the push switch entirely — but try this first, because it costs nothing.

**Flash both boards.**

## What's New in v2.4.1

The colour editor has swatches.

Ten ready-made colours, one row for the off colour and one for the on colour: off-black, red,
amber, green, cyan, blue, purple, pink, warm white and white. One click sets the selected key's
colour and writes it to the deck like any other pick — the swatch currently in use is ringed, so
you can see at a glance what a key is set to.

Nothing about the protocol changed; the swatches are six-nibble colours like the pickers.

**No flash needed for the colours themselves**, but this build carries the same firmware as
2.4.0, so a board already on 2.4.0 can stay as it is.

## What's New in v2.4.0

A keypad map, because sixteen unlabelled keys are sixteen guesses.

- **CONFIG → Keypad Map** shows the pad as it is laid out: key number, the note each key sends,
  and the scene name where the key is a scene key. The key OBS says is selected is filled with
  its own active colour — the one you chose in the editor — and the rest are outlined in their
  base colours, so the page and the strip always agree.
- **The knob walks the map**, one key per detent, with the current key outlined; a click or a
  long press closes it and returns to the mixer.
- **It repaints only when something it shows has changed**, so it is not another page strobing
  on the panel.

**Flash both boards.**

## What's New in v2.3.0

Two of the four pages were doing very little, and the knob was doing the wrong job.

- **The knob is a selector.** Turning it walks the six channels instead of flipping pages; the
  channel it is on is marked on the mixer, and its number lights. A click opens the focus page
  for that channel and a click closes it again. A long press still opens CONFIG.
- **The status page is folded into the mixer.** The scene name and the streaming, recording and
  microphone flags are one line of the footer now, and only when OBS has actually said
  something — otherwise it says so rather than inventing a scene.
- **Diagnostics moved into CONFIG** as the last entry, and closes on a click or a long press.
  A bring-up page is a service page: it repainted four times a second and was one careless
  turn away from the mixer.
- **The focus page is the detail page with a reason to exist**: the big number, the meter, the
  mute state and the pickup warning for the channel the knob selected.

A preset saved with the old Status or Diagnostics page as its startup view now starts on the
mixer; nothing else about presets changed.

**Flash both boards.** The bring-up page is still reachable from CONFIG if you need it.

## What's New in v2.2.0

The OBS colours live on the deck now.

- **No flash to change them.** Picking a colour writes it to the deck, which applies it to the
  effect at once and keeps it in its own EEPROM block. The next power-up brings it back.
- **The configuration seeds, the deck keeps.** A deck that has never been told otherwise still
  takes the colours from the configuration when it is flashed — so a fresh board arrives
  looking the way the file says, and then belongs to whoever tunes it.
- **"Read from deck" reads what is really there**, because it now asks the deck rather than
  reconstructing from the file.
- **Two protocol details**: each colour channel travels as two nibbles in both directions, and
  the palette is a separate EEPROM block with its own checksum, so it can never be confused
  with a preset image from an older layout.

**Flash both boards once.** After that, colour changes need no flash at all.

## What's New in v2.1.2

The colour editor can now read the deck.

- **A "Read from deck" button** beside the 4x4 grid asks the deck which colours it is running
  and takes them into the configuration, so a reflash or a machine change no longer means
  re-picking sixteen colours by hand.
- **The deck answers over the same transport it is asked on**: two halves of sixteen keys,
  each channel sent as two nibbles because a control change carries seven bits and a colour
  has eight. Truncating would have drifted a little on every round trip.
- **It is read-only.** Nothing is written to the deck; the button fills the configuration, and
  "apply to all keys" and the pickers still decide what gets flashed.

The reserved control channel keeps it clear of the plugin's record and pause feedback, which
share the preset channel. A test drives the whole conversation against a fake port and compares
the control numbers with the firmware's own header, so the two copies cannot drift apart.

**Flash both boards** for the read to be answered.

## What's New in v2.1.1

A press no longer lights a key by itself.

v2.0.8 made the pad select whatever key you pressed, so a key that switched a scene went green
without waiting for OBS. It bought that scene feedback at a price: every binding whose state
comes from somewhere else — a mute, a recording, a pause — was contradicted the instant you
touched its key, and the lamp showed the press rather than the truth. The selection is gone; the
lamps show only what OBS reports, which the plugin does send for mute, record, pause and scene
when its output status is enabled.

Everything from 2.0.9 and 2.1.0 is unchanged.

**Flash both boards.**

## What's New in v2.1.0

The OBS effect's colours are yours now.

- **A 4x4 editor on the strip page.** Pick a key, set the colour it shows while its state is
  off and the one it shows while it is on, then apply to that key — or to all sixteen at once.
  Defaults are the old red and green, so nothing changes until you change it.
- **The colours travel with the configuration.** The generator emits two tables the slave
  indexes by key number, and the firmware reads them in the OBS effect instead of the two
  hardcoded values.
- **A test proves the whole path**: schema, generator, and the fallback for a configuration
  that predates the editor — which still produces red and green rather than black.

Colours take effect on the next flash, like every other pin and colour in the configuration.
The picker edits the configuration, not the deck's live memory.

**Flash both boards** to see new colours.

## What's New in v2.0.9

Three corrections to the OBS export, each one a fault that only appeared on a real deck.

- **A press range no longer includes zero.** A release arrives as note-on with velocity zero, so
  a range of 0..127 matched *both* edges of every press: a Toggled action fired twice and landed
  where it started, and its lamp blinked instead of staying lit. Buttons and keys now match
  1..127. Faders and the encoder keep 0..127, because their zero is the bottom of the travel.
- **MIDI thru is off.** The export had it on, meaning every note the deck sent was echoed back
  to the deck. The deck took its own echo as feedback, so a lamp followed the button rather than
  the mute.
- **Lamp conditions read false then true.** The list order is what turns the state into a
  velocity; true first mapped "muted" to velocity zero, which reads as unmuted.

Also: keypad companions are typed as Note On rather than Note Off, and a lamp's message carries
its value in the controller field when the keypad sends controllers. The suite pins all of it —
it refuses a press range that includes zero, a fixed condition, a reversed list, a thru route,
and a lamp range narrower than 0..127.

## What's New in v2.0.8

The keypad in the OBS effect behaves like a scene pad: pressing a key selects it, so that key
goes green and its neighbours go red.

It could not work before. The deck waited to be told which key was active, and the plugin's
scene-switch action fires only when the scene *matches* — it never reports a scene going away.
So a key that switched a scene stayed red for ever, however correct the binding. The deck now
selects the key it saw pressed, and OBS feedback still corrects it if it disagrees.

**Flash the master**, and set the strip's effect to OBS in Deck Settings — that is the only mode
that draws per-key state at all.

## What's New in v2.0.7

Linux.

- **AppImage and `.deb`.** The app now builds for Linux from the same tree: the AppImage is a
  single executable, the `.deb` installs with a menu entry. Neither carries the Windows Python —
  that runtime moved into the Windows bundle, where it belongs.
- **The toolchain follows the platform.** Windows keeps its bundled interpreter. Linux and macOS
  use the system `python3` and create a private PlatformIO environment under the app's data
  folder on the first flash — no sudo, nothing installed system-wide — which then downloads the
  rp2040 compiler for that machine. The first flash needs a network; later ones do not.
- **Paths joined one way.** A dozen places built paths with a backslash, which works on Windows
  and fails everywhere else. They are all joined with `/` now, and a test refuses to let a
  backslash separator back in.
- **Continuous integration builds the Linux artifacts on Ubuntu**, because an AppImage cannot be
  produced from Windows without a container and because the thing we ship has to be built where
  it runs.

## What's New in v2.0.6

A portable copy: one file, no installation.

- **`RebellDeck-Configurator-Portable-2.0.6.exe`** runs from wherever it sits — a folder, a USB
  stick, a network share. It carries the same compiler and board tooling as the installer, so it
  flashes a deck from a machine that has never seen a toolchain.
- **Its data lives beside it.** Settings, the zoom preference and the PlatformIO cache go into a
  `data` folder next to the executable instead of the user profile, so the stick carries your
  setup between machines and leaves nothing behind. A read-only location falls back to the normal
  profile rather than refusing to start.
- **It never updates itself.** An updater install would write into the temporary extraction
  folder and vanish; the portable copy says so plainly and asks to be replaced by a newer
  download instead.
- Verified by launching the built file: it created its `data` folder beside itself, started its
  bundled Python, and reported PlatformIO 6.2.0 from inside the package.

## What's New in v2.0.5

One muted channel lit two lamps. The lamp table was written as one, two, three, one, two,
three — six lamps sharing three channels — so muting the first channel lit lamp one and lamp
four, and channel four never had a lamp of its own. It is now one to one: lamp one follows
channel one, and so on.

Found on the bench the moment the lamps worked at all, and guarded by a case that mutes
channel one and asserts the mask is 0x01 rather than 0x09.

**Flash the master** for this one; the slave is unchanged.

## What's New in v2.0.4

The keypad's sixteen pixels, wired the same way the six white lamps are.

- **Every key gets a lamp companion.** An output binding that watches a source and sends the
  key's own note (or controller, for a keypad mapped to CC) back to the deck, velocity mapped
  from the condition's state. Sixteen extra bindings in an export, source left empty.
- **The strip has to be in the OBS effect** for the per-key state to be drawn at all: in that
  mode each key is green when its state is on and red when it is off. Any other effect owns
  the strip and the state is not shown — that is the firmware's rule, not the plugin's.
- Verified: the profile suite counts one companion per control, checks that keypad companions
  use the Key Map's notes rather than base plus index, and that a CC-mapped keypad puts the
  lamp value in the controller field rather than a velocity that does not exist.

**Reflash both boards** only if you want them to report 2.0.4; the firmware is unchanged.

## What's New in v2.0.3

The lamps. They never lit, because two things were missing and neither announces itself.

- **The device was exported as input-only.** `active` is a bitmask — one input, two output,
  three both — and the export wrote one. The plugin opened the deck's port, took every press,
  and answered nothing. It now asks for both directions.
- **Every button gets a lamp binding.** An output binding that watches the mute of a source and
  sends the button's own note back, velocity zero for unmuted and one hundred twenty-seven for
  muted. The source is left empty, like the press bindings: only you know which source a button
  owns.
- **The condition must be a list, ordered false then true.** A fixed condition stores no value,
  and the plugin quietly falls back to velocity zero while logging "a velocity could not be
  selected". The export writes the list, and the suite fails if that ordering ever changes.
- Verified on the deck: button one toggles alerts, and the first white LED follows the source's
  mute state, read from the board's own telemetry rather than by eye.

**Reflash both boards** only to keep the version stamps together; the firmware is unchanged.

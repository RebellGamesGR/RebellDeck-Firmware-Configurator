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

- **Six faders**, smoothed, with a configurable curve, each able to send CC or pitch bend. Any
  fader can be inverted on its own from the app.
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

## Installing the app

1. Download from the
   [Releases page](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases/latest).
   Take whichever suits you:

   - `...-Setup-<version>.exe` — the usual installer, with a Start menu entry and an uninstaller
   - `...-Setup-<version>.msi` — the same, for managed or silent installs
   - `...-Portable-<version>.exe` — one file, no installation: put it on a stick and run it

2. If you took an installer, run it. It needs nothing else — the compiler and the board tooling
   are inside it.
3. If you took the portable one, put it wherever you like and run it. It keeps its settings and
   its PlatformIO cache in a `data` folder beside itself, so the stick carries your setup, and
   it never updates itself: to upgrade, replace the file with a newer download.
4. Start it and pick the layout closest to your build, or begin from scratch.

### On Linux

Two packages are published: a `.deb` for Debian and Ubuntu, and an AppImage that runs anywhere.

- **Debian/Ubuntu**: `sudo apt install ./RebellDeck-Configurator-<version>.deb`. The package pulls
  in `python3` and `python3-venv`, which the firmware toolchain needs.
- **AppImage**: `chmod +x RebellDeck-Configurator-<version>.AppImage` and run it. Newer
  distributions need `libfuse2` installed for an AppImage to mount itself.

The first flash does two things on its own: it creates a private PlatformIO environment under
the app's data folder — no `sudo`, nothing installed system-wide — and PlatformIO then downloads
the RP2040 compiler for your machine. That first run needs an internet connection and a minute
of patience; later flashes are offline and immediate.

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

Faders exported since 2.0.2 drive volume and follow the fader. Every button and every key also
carries a **lamp companion** — an output binding that watches the source you pick and sends back
the feedback the deck needs to light the right lamp or pixel.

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

## Roadmap — what is deliberately not in version 2

Version two is the stable, supported release. Three things are agreed and deferred to 3.0, in
this order:

- **WebSocket control.** Today the deck reaches OBS through obs-midi-mg. A WebSocket path, the
  same one OBS itself speaks, will become the second and perhaps the preferred method, so a
  user need not install a MIDI plugin to drive the desk.
- **An unsigned macOS build.** Windows and Linux ship today; macOS needs its own target and a
  signing story, and it is the piece that cannot be tested on the development machine.
- **Auto-update.** The app checks the release feed at startup and offers the new version; it
  does not download or install on its own (`autoDownload` and `autoInstallOnAppQuit` are both
  off). Full auto-update — download, verify, install — arrives with 3.0.

## Schematics

**Coming soon.** The panel layout, the wiring between the two boards and the LED supply will be
published here as printable sheets once this build is finalised. Until then the pin editor in the
app is the authoritative wiring reference — it lists every pin the firmware uses.

## Release notes

The last three are below. Everything earlier is on the
[releases page](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases); every tag
is still in the repository.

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
## Credits

Built on the [RebellDeck](https://github.com/RebellGamesGR/RebellDeck) firmware base, the Raspberry Pi
Pico SDK, PlatformIO, Electron and React. OBS integration depends on
[obs-midi-mg](https://github.com/nhielost/obs-midi-mg) by nhielost.

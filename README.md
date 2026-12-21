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

### Hold-to-activate keys and buttons

Each keypad key (1–16) and each extra button (1–6) can be given a **hold time** in whole seconds
(0–5): the key only acts once it has been held that long, and letting go before then sends
nothing. Set it under **Slave Keypad Matrix Config → Hold to Activate** and **Slave Extra Buttons
Config → Hold to Activate** (0 = Instant). The timing is compiled into the deck firmware, so it
behaves the same through obs-midi-mg and over the WebSocket bridge — generate headers and flash
after changing it. Typical use: give the keys that toggle Streaming and Recording a 2–3 second hold, so an accidental push can neither start nor stop a broadcast while everything else stays instant.

## Installing the app

Download from the [Releases page](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases).
Version 3.0 is the Tauri build (the previous Electron build ended at v3.0.0-beta.12); everything
the app needs (the generator, the bundled firmware project, PlatformIO and on Windows a private
Python) is inside the installer.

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

### The previous Electron build (legacy)

The Electron build stays available at the
[v3.0.0-beta.12 release](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases/tag/v3.0.0-beta.12)
as `RebellDeck-Configurator-Setup-3.0.0-beta.12.exe` (+ `.msi`, portable `.exe`, Linux AppImage
and `.deb`). That release page is kept for that one download. It is where the Electron build
ends: it is not rebuilt for newer versions and no longer receives updates. New installations
should use the Tauri build above.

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

The last three are below; every release back to the first is in
[docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md). The
[releases page](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases) keeps
three downloads — **v3.0.0** (latest), the legacy Electron build at **v3.0.0-beta.12**, and
**v2.8.2**; every other release remains in the repository as a git tag.

## What's New in v3.0.0

The first stable release of the 3.0 line. **Windows and Linux are the tested platforms; the
macOS build is beta** — unsigned and not yet verified on Apple hardware. Downloads:
`RebellDeck-Configurator-Setup-3.0.0.exe` (Windows), `RebellDeck-Configurator-3.0.0-x86_64.deb`
and `…-x86_64.AppImage` (Linux), `RebellDeck-Configurator-3.0.0-aarch64.dmg` (macOS, beta).

- **The Tauri app replaces Electron.** The Windows installer is 17 MB instead of ~80 MB, MIDI is
  native, and the tray bridge, the lamps and the WebSocket client run in Rust. The Electron build
  ended at v3.0.0-beta.12 and no longer receives updates; first start offers to import its
  configuration, bindings, transport choice and zoom.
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

## What's New in v3.0.0-beta.25

A run of Linux fixes found by installing the Tauri build on a real Debian 12 machine (OBS 29,
KDE Plasma), each one reproduced there before it was fixed:

- **AppImage: the generator works.** The AppImage launcher pointed `PYTHONHOME` and the path
  variables into the mounted image and the system `python3` inherited them; child processes now
  get a clean environment.
- **Debian's `python3` has no `jsonschema`.** The generator, header generation and PlatformIO now
  run in the app's private toolchain environment (created once on first use, with PlatformIO and
  jsonschema in it).
- **Updates install and the app restarts.** On Linux the updater replaced the files and left the
  old process running; it now restarts into the new version. A `.deb` install is offered the
  `.deb` (installer-specific feed entries; it asks for the administrator password via pkexec).
- **OBS 29 (obs-websocket 5.1) is discovered too.** That version keeps its settings in
  `global.ini` under `[OBSWebSocket]` rather than `plugin_config/obs-websocket/config.json`;
  discovery falls back to it and connected on the VM (OBS 29.0.2, obs-websocket 5.1.0, auth on).
- **`--selftest`** waits for the first OBS fetch before writing its report and `--version` prints
  the build.
- **Live Hardware Preview** no longer overlaps on a 1280×800 window: the board cards scroll inside
  themselves and the GPIO Pin Usage Overview sits below them.

## What's New in v3.0.0-beta.17

- **The Tauri build is now the app.** One download per platform, everything inside: the deck
  configurator with its four workspaces, OBS over WebSocket (bridge and lamp feedback in Rust),
  native MIDI without Web MIDI, the Python generator with live validation, Build & Flash with
  PlatformIO 6.2.0, and a signed self-updater (check, download, install on restart).
- **Bring your setup over from the previous app** on first start (configuration, OBS bindings,
  transport, zoom) — the old app is not touched.
- **Smaller and built on every push by GitHub Actions**: Windows installer 16 MB (was ~105 MB),
  Linux `.deb` ~7 MB, AppImage ~82 MB, macOS `.dmg` ~6 MB.
- **Headless live report** for support: `rebelldeck-configurator --selftest out.json`.
- The previous Electron build (`v3.0.0-beta.12`) stays on its release page as the legacy download.

## What's New in v3.0.0-beta.10

U2, second part: a Get started checklist for new owners, and the keypad map shows what each key
actually does.

- **Get started checklist** at the top of the content: four plain steps — choose your boards, set
  up your controls, connect OBS and decide what each control does, build and flash the firmware.
  Each tick is derived from the configuration itself, so it cannot be stale; clicking a row opens
  the workspace that answers it, and Hide remembers the choice. Once all four are done the
  checklist disappears on its own. In MIDI mode "connect OBS" needs only the transport choice
  (obs-midi-mg does the answering); in WebSocket mode it needs at least one mapped control.
- **The keypad map now says what each key does.** Under each key's note and pixel, the OBS action
  bound to it is shown the way the OBS page names it, with its target: "Scenes · Switch Scene —
  Lobby", "Hotkeys · Activate Predefined Hotkey — Soundboard: 'AGHHHHHH!'", "Recording · Pause
  Status", "No action (LED only)" for a lamp-only key — and nothing for an unbound key.

## What's New in v3.0.0-beta.9

U2, first part: a status bar and a tidier toolbar, plus the three readability fixes the UI gate
measured.

- **Status bar at the bottom of the window:** the app version, the OBS link with its transport
  ("OBS 33.0.3 · WebSocket direct", or "OBS not connected" with an amber dot), the deck on USB
  (its firmware once the identity has been read, its port before that), and on the right whether
  the configuration is valid — or "Configuration invalid — click to see", which jumps to the
  message that says what is wrong.
- **The toolbar is down to what it is for:** Export, Import, Wiring, the OBS profile export, undo,
  redo, Pin Editor and Deck Settings. The OBS Outputs and OBS Link buttons are gone from it —
  both live on the OBS page now.
- **Readability:** unused preview GPIO numbers are no longer half transparent (measured 2.66:1),
  sidebar group headings are no longer 70% muted (measured 4.21:1), and the keypad map editor
  text is 10 px instead of 9.

## What's New in v3.0.0-beta.8

U1: OBS has its own page. Everything OBS was spread across is now in one place, the OBS workspace
in the sidebar.

- **OBS Link** card: whether the app is connected (OBS and obs-websocket versions when it is), the
  transport in use, how many scenes and sources OBS reports with the current program scene, and
  what the deck's MIDI is doing — "Listening to the deck on RebellDeck v2" in WebSocket mode, or
  that obs-midi-mg drives the deck in MIDI mode. A Refresh button and a jump to the full
  diagnostics dialog; the transport is changed in Deck Settings.
- **OBS Mapping** card: the same mapping editor as before (actions, LED per key, the
  Import obs-midi-mg profile button) with "Preview both outputs" beside it. It is no longer inside
  Advanced.
- **obs-midi-mg profile** card: the export switch, profile name and scene collection, with the
  plain-language note about what the export carries.
- **Advanced** now holds only the global settings (project metadata, I²C, presets, MIDI mapping,
  USB identity, feature toggles) and sits at the end of the Controls workspace.

## What's New in v3.0.0-beta.7

U0 of the UI reorganisation: the fourteen-step wizard is now grouped into four workspaces, and
every shell call in the window goes through one adapter.

- **Four workspaces in the sidebar — Deck, Controls, OBS, Build.** Deck holds Architecture and
  the board components; Controls holds every component's settings; OBS holds the OBS mapping
  page as it is today; Build holds Build & Flash and Live View. Each tab opens the first step of
  its workspace and the sidebar lists only that workspace's steps, with a one-line hint of what
  the workspace is for. Nothing inside the steps moved yet — that is U1 (one OBS page) and U2
  (deck as navigator, status bar, first-run checklist).
- **One door to the shell.** Every component now calls `lib/platform.ts` instead of
  `window.electron` directly; the Electron implementation forwards to the same preload bridge,
  so behaviour is identical, and the Tauri shell will implement the same object. A test fails
  the build if a component reaches around it.

## What's New in v3.0.0-beta.6

Under the hood, the first piece of the v4 work: the deck's MIDI can now be carried by a native
service instead of the page (the Rust `rebelldeck-midi` sidecar), selected by a setting that is
off by default — nothing changes on screen or in behaviour for anyone who does not turn it on.
It exists because Linux's WebKitGTK has no Web MIDI, which the Tauri shell needs, and it is
already measured against the real deck: ports listed, identity read (firmware, contract,
revision, features), notes and SysEx received, LED notes sent.

## What's New in v3.0.0-beta.5

A4: an obs-midi-mg profile can now be imported into the mapping, edited once and rendered back
out to either transport — and the obs-midi-mg export now writes every LED the mapping knows, not
just a mute placeholder.

- **Import obs-midi-mg profile…** sits at the top of Advanced → OBS Mapping. Pick the
  `obs-midi-mg-config.json` the plugin exported: each input binding becomes the control's action
  (volume, mute, scene switch, stream, record, pause, replay buffer status/save, virtual camera,
  studio mode, hotkey with its group) and each output binding becomes that control's LED — the
  same controls, the same lamps, now in one mapping. Source and scene UUIDs are resolved against
  the connected OBS; a UUID that cannot be resolved is reported, never guessed.
- **Before anything changes you get the report:** how many controls, actions and LEDs came in,
  how many rows the profile had disabled or empty, which rows are *not translated yet* (bind
  those by hand: filters, scene-item visibility/lock, screenshot, custom settings), which rows
  *are not for this configuration* (a MIDI message no control of the deck sends), and what to
  check (missing targets, inverted lamp conditions, duplicate controls). **Apply — replace this
  mapping** commits it; **Discard** leaves the mapping untouched.
- **The obs-midi-mg export now writes real LED conditions.** Each button and keypad key exports
  the condition its LED actually follows, in the plugin's own shape: mute (0x1302, source UUID),
  scenes (0x1102 live + scene UUID), streaming (0x0101), recording (0x0201), pause (0x0281),
  replay buffer (0x0401), virtual camera (0x0301), studio mode (0x1001). A lamp the plugin has no
  event condition for, or an unbound control, keeps the 2.8.x mute placeholder. Tested round
  trip: importing the owner's 50-binding profile yields 21 controls/actions and 14 LEDs, and
  every input action re-exports with its original plugin id and target UUID.

## What's New in v3.0.0-beta.4

A5: RebellDeck now lives in the system tray, and the bridge keeps running with the window closed.

- **Closing the window hides it.** The bridge, the deck input and the LED feedback continue while
  RebellDeck sits in the tray — the tick in the tray icon is the app still working. Launching the
  app again (or clicking its icon) brings the window back instead of starting a second copy.
- **Tray menu:** a status line (OBS connected / version, or why it is not connected) and the
  transport in use on top, then Open RebellDeck, a **Start at login** checkbox, and a real
  **Quit RebellDeck**. Clicking the tray icon opens the window.
- **The mapping is a file the app reads itself** (`userData/obs-mapping.json`). It is written as
  the mapping changes, so the bridge has its targets and the LEDs their states from the moment
  the app starts — even at login, in the tray, with no window ever opened.
- **Start at login is opt-in** (tray menu or Deck Settings → Startup & tray). It launches the app
  in the tray with `--hidden`; on Windows the Run entry is written with the executable path
  properly quoted, on Linux as an XDG autostart file, on macOS as a login item.
- **One instance.** A second launch while the app is in the tray shows the running window.

## What's New in v3.0.0-beta.3

A3: in WebSocket mode the deck now shows OBS's state — lamps, keypad and the mixer's mute column.

- **The lamps follow the source.** When a session connects the bridge reads each bound source's
  mute with `GetInputMute` and the program scene with `GetCurrentProgramScene`, paints every
  bound control, then follows `InputMuteStateChanged`. A button bound to `Sources · Mute Status`
  gets a note on its own number: 127 while the source is muted, 0 when it is not — the deck's own
  rule, so the white lamp and the mixer's mute box follow it. The lamp of a source whose state
  could not be read stays *unknown* rather than being told a guess.
- **The keypad follows the program scene.** Every key bound to `Scenes · Switch Scene` is
  compared with the program scene on each `CurrentProgramSceneChanged`: the key whose scene is
  live is on (its active colour), every other bound key is off (its base colour). One comparison
  per program change, no studio mode, and the colours are still the per-key pair stored on the
  deck.
- **Every button and key has its own LED choice, like the plugin's output binding.** The
  **LED shows** selector lists all twenty OBS outputs the deck can show: streaming, recording,
  recording pause, virtual camera, replay buffer, studio mode and its preview scene, the program
  scene (Scene Switched / Scene status change), a scene item's visibility or lock, a source's
  mute, monitoring or media playback, a filter's visibility, and the current transition, profile
  or scene collection — each with its own target when it needs one (e.g. Keypad 14 can follow
  Music's mute while Keypad 15 follows your "Fade to Color" transition). It defaults to the
  action's own state. Quiet one-offs — Replay Buffer Saved, Screenshot Taken — flash the LED for
  a third of a second. A LED shows a state, not a number: volume, sync offset, transforms and
  custom settings are not offered, and the two scale-filtering rows plus the experimental
  hotkey-activated event have no WebSocket surface at all.
- **The obs-midi-mg profile export now carries real actions for more of the mapping:** the
  hotkey action (the plugin's 0x1601 with the hotkey name and group, so Keypad 9 exports as your
  Soundboard hotkey, not a placeholder), Save Replay Buffer, Replay Buffer Status, Virtual Camera
  Status and Studio Mode Status.
- **Hotkeys carry their group.** `Hotkeys · Activate Predefined Hotkey` takes an optional
  Hotkey group, sent as `TriggerHotkeyByName`'s `contextName`.
- **Volume events are seen, not painted.** `InputVolumeChanged` is subscribed and counted, but
  the faders have no motors, so the deck is not told anything about OBS's volume — the mixer's
  fader rows remain the user's hands.
- **One driver owns feedback at a time.** Switching to the MIDI transport hands the deck back to
  obs-midi-mg: the bridge stops sending notes and refuses deck control messages while MIDI is
  selected. Switching back repaints from the state already tracked. Nothing in the MIDI path
  changed.
- **OBS Link shows the feedback card:** the driver owning the lamps, how many buttons and keys
  are controlled, notes sent, the last note with its reason, and the tracked state (program
  scene, each source's mute).
- **Reconnect repaints everything:** a new session re-reads the state and resends every
  controlled control, changed or not, because the deck may have been power-cycled meanwhile.

**Not yet:** the tray (A5) and profile import (A4). **Nothing to reflash** is needed for this
one; the deck side of feedback is its existing lamp and keypad rules.

## What's New in v3.0.0-beta.2

A2: the bridge now drives the deck, and one mapping renders both OBS transports.

- **OBS Mapping (Advanced step).** One row per control — master and slave faders, the six buttons,
  the sixteen keys; the encoder is deck-only and has no row. Each row picks an action from the
  79-entry parity catalog (led by the four that matter: source volume, mute, scene switch, media)
  and the target form is generated from the action: a source name with the live scene/source
  names offered while connected, a filter name beside its source, a scene item id and axis for
  transforms, the media action, JSON for custom settings. Nothing is sent for a binding whose
  target is incomplete, and the row says which field is missing.
- **Both outputs, shown side by side (OBS Outputs).** The same binding renders the obs-midi-mg
  profile and the WebSocket bridge config. With OBS connected the profile carries real actions —
  Volume (dB), Mute Status, Scene switch, Streaming / Recording / Pause toggles — with source and
  scene **UUIDs filled in from OBS** (the plugin matches UUIDs, not names); everything the plugin
  template does not cover stays its placeholder action for you to pick after import. The bridge
  config lists, per control, the request type, the value range and a concrete example request.
- **The deck drives OBS in WebSocket mode.** The renderer hears the deck's MIDI (Web MIDI) and
  forwards each control message; the bridge in the main process plans the op-6 request from the
  mapping and sends it on the live connection. Faders send volume in decibels (ninety across the
  travel, as the MIDI profile does), buttons and keys fire on the press only (a release never
  double-toggles), fader-bound toggles fire once on the rising edge, and switches follow the
  middle of the travel. Every message is counted in OBS Link → Bridge: answered, failed, or
  ignored (unbound, a release, no edge), with the last request named.
- **Nothing changes for the MIDI transport.** An unmapped config exports the 2.8.2 profile byte
  for byte, the config revision does not move when the OBS mapping changes, and the generator
  never reads the `obs` block.
- **Schema:** a new optional top-level `obs` block with `bindings[]` (`control`, `action`,
  `target { name, filter, field, itemId, min, max }`); the shipped defaults and templates carry an
  empty list.

**Not yet:** feedback (A3 — lamps, keypad colours, the mixer from OBS events), the tray (A5), and
profile import (A4). **Nothing to reflash** unless you want the deck to report 3.0.2.

## What's New in v3.0.0-beta.1

Version 3 begins: the app can now reach OBS a second way — directly over OBS's WebSocket server —
and the first thing it does is ask which way you want, instead of deciding for you. The MIDI path
through obs-midi-mg is untouched and still the default for an existing setup.

- **First run asks.** A new install gets one question: *MIDI through obs-midi-mg* or *WebSocket
  direct*, with a "Remember this choice" box. Nothing is pre-picked for a new install; an existing
  2.8 install is pre-answered as MIDI; an answer that was not remembered is asked again next
  launch. The same switch is in **Deck Settings → OBS connection** (saved in the app, never on the
  deck). If obs-midi-mg is installed and WebSocket is chosen, the app warns that two drivers would
  fight over the lamps and asks you to switch the deck off in the plugin.
- **The OBS WebSocket link lives in the app.** The main process speaks obs-websocket v5: the
  Hello/Identify handshake with the challenge response, integer request ids answered by id, an
  event subscription, and reconnect with back-off that keeps what it already read marked stale
  instead of blanking the screen. Requests re-read OBS's settings first, so enabling the server in
  OBS while the app is open just works.
- **Discovery never writes to OBS.** The app reads OBS's own
  `obs-studio/plugin_config/obs-websocket/config.json` (`%APPDATA%` on Windows) and connects with
  the password OBS wrote — you never type it. If the server is off, the diagnostics panel shows the
  steps to switch it on in OBS; the app does not edit your OBS configuration.
- **OBS Link diagnostics** (footer button, and from Deck Settings). Shows the transport in use, the
  connection state with the exact reason when it cannot connect, the OBS version and obs-websocket
  version (33.0.3 / 5.7.6 on the bench), scene count and names, source (input) count with kinds, the
  program scene and its item count, event counters — and the list of request types the connected
  OBS actually supports (from `GetVersion` → `availableRequests`, 151 on 5.7.6; there is no
  `DescribeRequest`). That list also settles the six VERIFY rows of `docs/PLUGIN-PARITY.md` at run
  time: four are covered by polling an advertised request, and SceneItems · Scale Filtering has no
  WebSocket surface at all.
- **New dependency:** `ws` (bundled into the main process; nothing extra to install).

**Not yet in this beta:** the WebSocket path does not drive the deck yet (the mapping model and
both emitters are A2, feedback is A3). One driver at a time is chosen and shown, not yet enforced
by the bridge. **Nothing to reflash for this beta** unless you want the deck to report 3.0.1 — the
firmware is unchanged apart from its identity stamp.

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

Built on the Raspberry Pi Pico SDK, PlatformIO, Electron and React, with Heart/TFT_eSPI for the
panel and Adafruit NeoPixel for the lights. OBS integration depends on
[obs-midi-mg](https://github.com/nhielost/obs-midi-mg) by nhielost.

## License

**Proprietary — all rights reserved.** Copyright (c) 2026 RebellDeck.

No licence is granted to use, copy, modify, merge, publish, distribute, sublicense or sell this
software or its source code, in whole or in part, except with the prior written permission of the
copyright holder. The source code is public for transparency and issue reporting; viewing it does
not grant those rights. The installer's End User License Agreement is
`configurator/build-resources/LICENSE.txt`.

Third-party components keep their own licences: Electron (MIT), React (MIT), Node.js (MIT),
PlatformIO (Apache-2.0), Python (PSF), the Arm GNU Toolchain (GPLv3 with the runtime exception),
the Raspberry Pi Pico SDK (BSD-3-Clause), Heart/TFT_eSPI and Adafruit NeoPixel (their own
licences), and the npm dependencies in `configurator/package-lock.json`.

Releases published before this change (v2.8.2 and the v3.0.0-beta.1 and beta.2 prereleases)
carried the MIT licence that the installer EULA held at that time; that grant continues to
apply to those already-published copies. Everything from v3.0.0-beta.3 onward is under the terms
above.

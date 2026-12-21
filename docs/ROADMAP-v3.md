# RebellDeck 3.0 — the roadmap

> Status: shipped as **v3.0.0** on 2026-12-20 — Windows and Linux stable, the macOS build marked
> beta. This document is kept as the plan of record; what actually shipped is in the README and
> [RELEASE-NOTES.md](RELEASE-NOTES.md).

Version three is about **choosing how the deck reaches OBS, instead of being told**. Today a working
desk is the configurator, obs-midi-mg and OBS, and the middle one is where nearly every support
question has come from: the port is held by a plugin, bindings fail silently in its field model, and
a lamp that does not light is three plugins deep in the chain.

3.0 keeps that path and adds a second one that needs no plugin at all — both driven by the same
mapping, written once. It also makes the app keep itself current and runs on the third platform.

---

## What is in 3.0

| Workstream | What it delivers | Why now |
| --- | --- | --- |
| **A. Two transports, one mapping** | The deck reaches OBS over its WebSocket *or* through obs-midi-mg, from one mapping | The largest and riskiest piece; everything else is smaller once it is done |
| **B. Full auto-update** | Download, verify, install, roll back | The app already checks the feed; finishing it is small next to A |
| **C. macOS build** | An unsigned dmg for arm64 and x64 | The only platform left, and the only one that needs a tester |
| **D. Hardening** | A short list of known rough edges | Fits in the gaps, and keeps the measured UI gate clean |

**Not in 3.0:** a Tauri rewrite (parked behind A — see the end), new hardware, WiFi on the deck,
cloud sync, or a second control surface.

---

## A. Two transports, one mapping

### Why

Every fixed defect we have documented for a user turned out to be plugin-shaped: a fader that
needed *range* on both the message and the action, a volume action referencing the wrong field, a
lamp condition that had to be a list rather than fixed, keys that only light in one RGB mode. All of
that is obs-midi-mg's model, not the deck's.

OBS has spoken WebSocket since v28 — the same protocol its own remote control and browser docks use.
Speaking it directly deletes the plugin, the setup page, and the class of bug where a correctly
built deck looks broken.

**And the plugin stays.** Both paths are supported in 3.0, by explicit choice:

- **MIDI (obs-midi-mg).** No background service, no WebSocket password to manage, and the only path
  available if someone has OBS's WebSocket server switched off. Everything that works today must
  keep working.
- **WebSocket (direct).** No plugin to install, lamps driven by OBS's own events rather than by
  hand-written companion bindings, and one place to configure a target.

The point of 3.0 is that the *mapping* is written once and rendered twice, not that one transport
wins.

### The rule that keeps them apart

Two drivers on one deck fight, and the visible symptom is lamps flickering between what the plugin
believes and what the bridge believes. So:

**One driver at a time, chosen explicitly.** A mode selector — *MIDI through obs-midi-mg* or
*WebSocket direct* — stored in the app's own settings, shown in the diagnostics panel, and refused
rather than guessed when it is unclear. The active driver alone owns feedback. The other may stay
installed; it is simply not driving.

### Phases

**A1 — transport, auth, discovery.** Speak the v5 protocol: hello, identify with challenge
response, request and response with ids, event subscription. OBS is on the same machine, so discovery
is local: read its websocket settings from the OBS profile on disk and connect with the password OBS
itself wrote. If the server is off, say how to turn it on — the app does not write into the user's
OBS configuration. Survive OBS restarting mid-show. *Deliverable:* a diagnostics panel reporting the
OBS version, scene and source counts, and the request types the connected OBS actually supports —
or the exact reason it could not connect.

**A2 — the mapping model, and two emitters.** A control's target is written once, transport-neutral:
a source's volume, a mute, a scene, a filter, a transition, a replay buffer, a group. From that one
model the app renders **two outputs** — an obs-midi-mg profile for the MIDI path, and a bridge config
for the WebSocket path — and shows both, so a user can see what each transport will do before
choosing. Faders stay source volume in decibels on both.

The model has to express all **79** entries the user's plugin exposes, not the four that a first
demo needs: a target is a thing, a field of that thing, and a value shape. Those entries, and what
WebSocket offers for each, are listed in [PLUGIN-PARITY.md](PLUGIN-PARITY.md) — with six marked
VERIFY, which A1's capability report settled against the running OBS 33.0.3 / obs-websocket 5.7.6
(`GetVersion.availableRequests`, 151 entries) and re-checks at run time rather than by guesswork.

**A3 — feedback, and who owns it.** Subscribe to mute, scene and volume events and drive the six
lamps, the sixteen pixels and the mixer screen from them — in WebSocket mode. In MIDI mode the
plugin keeps doing exactly what it does today, unchanged. Switching modes stops the other driver's
feedback rather than layering it.

The keypad follows **scene state**, because that is what the user's own build already does: its
**Scene status change** output reports each scene's status, and each key shows its base colour when
its scene is not live and its active colour when it is. So A3 is not only mute and volume — it is
also one scene-to-key comparison, on every program change, with the key's own two colours.

Studio mode is not used here, so "live" means the **program scene only**: one comparison per
program change, no preview handling, no ambiguity about which of two scenes a key is showing. If
someone asks for studio mode later it is a second comparison, not a redesign.

**Shipped in 3.0.0-beta.3.** `src/main/obs-feedback.ts` reads the bound sources' mute with
`GetInputMute` and the program scene on every new session (and whenever the mapping arrives on a
live one), follows `InputMuteStateChanged` and `CurrentProgramSceneChanged`, and emits a note on
each controlled control's own number (127 on, 0 off) only when its state changed — or everything
after a reconnect. The renderer plays those notes through `lib/deck-output.ts` on the deck's MIDI
output; the engine does nothing at all when the transport is MIDI, the bridge refuses deck
controls then, and switching back repaints from the tracked state. `InputVolumeChanged` is
subscribed and counted but deliberately not painted: the faders have no motors. The same
engine also paints recording, pause, streaming and replay-buffer state (`RecordStateChanged`,
`StreamStateChanged`, `ReplayBufferStateChanged`, initial reads with `GetRecordStatus` /
`GetStreamStatus` / `GetReplayBufferStatus`), and a binding whose action has no state of its own
carries an optional `lamp` naming the state its lamp follows (the editor's **Lamp shows**).
`hotkeys.trigger` gained an optional `group` → `contextName`. The LED side became the full output catalogue: `LED_STATES` in `obs-mapping.ts` (20 rows — every steady or momentary output OBS can watch, each with its own `lampTarget`), chosen independently per control with the editor's **LED shows** selector; momentary outputs flash for 350 ms. Proven live against OBS 33.0.3 /
obs-websocket 5.7.6 with the deck on the bench (telemetry showed lamp 1 light on the mute and
clear on the unmute; the program change moved the lit key; with the plugin switched off, lamp 2
lit alone on Microphone's mute). Tests: `tests/obs-feedback.test.cjs` plus a service-level
section in `tests/obs-client.test.cjs`.

**A4 — equivalence and migration.** Import an obs-midi-mg profile into the neutral model and render
it straight back out, so an existing setup can be edited once and then used either way. Report
honestly what could not be mapped: filters, transitions and plugin-specific actions.

**Shipped in 3.0.0-beta.5.** `shared/obs-profile-import.ts`: `importObsMidiMgProfile(profile, ctx)`
reads the plugin's collections — input bindings (type 0) become the control's action, output
bindings (type 1) become the same control's LED by matching the MIDI message (CC 16560 / Note
16528, 1-based channel) against `controlMessages(config)`; UUIDs resolve through the caller's
uuid → name maps from the connected OBS (`App.tsx` builds `obsImportResolve` from the snapshot).
Translated set: volume 0x1301, mute 0x1302, scene switch 0x1101, streaming 0x0101, recording
0x0201, pause 0x0281, replay buffer 0x0401/0x0481, virtual camera 0x0301, studio mode 0x1001/0x1002,
hotkey 0x1601 (name + group); LEDs: mute, scenes live, streaming, recording, pause, replay buffer,
virtual camera, studio mode. An LED equal to the action's default is not stored as an override; a
lamp different from the default is stored as `lamp` + `lampTarget`; an output with no input becomes
`none.action` (LED-only). Untranslated action ids (filters 0x1501, scene items 0x1201/0x1202,
screenshot 0x1111, …) are reported as *not translated yet — bind these by hand*, unmatched
messages as *not for this configuration*, unresolved UUIDs / inverted `[true,false]` conditions /
duplicate controls as warnings. UI: Import button + report panel in `ObsMappingEditor.tsx` with
Apply (replaces) / Discard. Export: `obs-profile.ts` `lampAction()` writes the verified plugin
condition for each LED instead of the mute placeholder when the mapping knows one (unbound or
untranslatable LED keeps the 2.8.x placeholder). Proved on the owner's real 50-binding profile
(`tests/fixtures/obs-midi-mg-rebell-profile.json`): 21 controls, 21 actions, 14 LEDs, 8 disabled,
7 empty, zero warnings; the 21 input actions round-trip to the same plugin ids and UUIDs; live in
the dev build through the real file dialog: report panel read "21 controls: 21 actions, 14 LEDs ·
8 disabled in the profile · 7 empty", Apply rewrote `userData/obs-mapping.json` to 21 bindings
(Keypad 3 → `replaybuffer.save` with `replaybuffer.statusChanged`), row text confirmed in the UI.
Test: `tests/obs-profile-import.test.cjs` (in `npm test`).

**A5 — running it, from the tray.** The bridge is the app itself, and the app lives in the system
tray: closing the window hides it, and the deck keeps working. One process, one thing to install,
one place to see whether it is connected. The tray menu carries the status line, the transport in
use, a way to open the window, and a real Quit. Autostart at login is opt-in.

**Shipped in 3.0.0-beta.4.** `main/index.ts`: a `Tray` (icon from `resources/icon.png`, shipped
via `extraResources` in the common and Windows lists) whose menu is rebuilt on every status
change — status line, transport, Open RebellDeck, Start at login, Quit RebellDeck; `close` on the
window is intercepted and hides it (`isQuitting` set by `before-quit` lets File → Quit and the
tray's Quit through); `requestSingleInstanceLock` + `second-instance` bring the window back;
the mapping is written to `userData/obs-mapping.json` by `bridge:configure` and read by
`applyMapping(readStoredMapping(), false)` at startup, so the bridge and the LEDs work with no
window at all; `--hidden` launches straight into the tray (used by autostart). Autostart is
written directly as an `HKCU\...\Run` value named `RebellDeck Configurator` whose data is `"<exe>" --hidden` (quoted)
on Windows (Electron's own `setLoginItemSettings` leaves the path unquoted, which breaks an
install path with spaces), an XDG `.desktop` on Linux, `setLoginItemSettings` on macOS.
Deck Settings has a Startup & tray box. Proven live on the dev build: WM_CLOSE hides the window
(0 visible windows, CDP target alive), OBS still streaming feedback lines into the log while
hidden (Music mute → `button.4 on`), a second launch re-shows the single window; an autostart
toggle wrote `"…electron.exe" --hidden`, read back true, and cleared cleanly; `--hidden` start
left 0 windows visible with the bridge connected. Test: `tests/tray-mode.test.cjs`.

**A0 — the first run asks.** A new install is asked which transport to use — MIDI through
obs-midi-mg, or WebSocket direct — with a *remember this* box that makes the choice stick, and the
same switch in Deck settings for later. Nothing is guessed: an install that never answered shows the
question again rather than picking for the user.

### Acceptance

- With obs-midi-mg uninstalled, a fresh user connects to OBS, binds three faders and a row of keys,
  and sees the lamps follow — in under five minutes, without opening OBS's settings.
- **With the plugin and nothing else**, the exported profile behaves exactly as it does in 2.8.2 —
  same messages, same lamps, same volume in decibels.
- Switching modes is two clicks, survives a restart, and never leaves both drivers owning the lamps.
- Pulling the USB cable mid-scene loses nothing in either mode.

## B. Full auto-update

The app checks the release feed at startup today and offers the new version; it deliberately does
not download or install. Finishing it means download, verify, install, and a way back.

- **B1 — install in place**, Windows NSIS and Linux AppImage and deb. The portable build stays
  manual on purpose: it lives on a stick and must never touch itself.
- **B2 — unsigned, and honest about it.** No certificate for 3.0: an OV certificate costs more per
  year than this project earns, so every download is unsigned, SmartScreen warns once per version,
  and the app says so plainly — in the update dialog and in the README — instead of leaving the user
  to wonder. What replaces a signature is provable provenance: a published SHA256 for every asset,
  and builds that come from the tagged commit in CI, so anyone can compare the file they downloaded
  with the file that was built.
- **B3 — release plumbing.** Per-arch feed, release notes in the dialog, a changelog link, a
  channel so a bad build can be pulled for new users without deleting the release, and the checksum
  file as a first-class asset.
- **B4 — safety.** Keep the previous installer, and if a newly installed build fails to start
  twice, offer the previous version in the update dialog rather than leaving the user to find a
  download page.

### Acceptance

A 2.8.x install updates itself to 3.0 with one prompt and no terminal on Windows and on Linux, and
a deliberately broken build rolls back to the previous one without the user editing anything.

---

## C. macOS

The app is Electron and the firmware is PlatformIO, so macOS is a target and a QA problem rather
than a rewrite.

- **C1 — build unsigned, on a real macOS runner.** arm64 and x64 dmg, with the right-click-open
  path documented. The build of record runs on GitHub's macOS runner so it is reproducible from the
  tagged commit; a self-hosted runner on the user's own machine is the option for repeat builds
  without spending minutes.
- **C2 — flashing.** UF2 copy to `/Volumes/RPI-RP2` (the mechanism already exists for Windows
  drives), PlatformIO under macOS with a python3 that exists on a clean machine, and serial
  permission notes for the identity read.
- **C3 — the tester exists.** A Hackintosh, which is macOS in userland and kernel extensions both,
  so Electron, PlatformIO and the USB stack behave as they do on Apple hardware with one caveat:
  GPU and power management are less predictable, and a failure there is the machine, not the app. It
  cannot be the runner of record, but it is the only honest way to answer "does it launch and flash
  on a Mac" before release.

### Acceptance

On a Mac that is not the development machine: the app launches, generates headers, flashes both
boards, reads the identity back, and the deck appears to OBS through the new WebSocket path.

---

## D. Hardening — small, and do them as they come

- Three known contrast failures in the measured UI gate: preview GPIO numbers (2.66:1), sidebar
  group headings (4.21:1), keypad map editor text (9 px).
- The keypad map could show what a key *does* when an exported OBS profile is imported, instead of
  only the label.
- Build & Flash should remember which board was flashed last and say which drive disappeared.
- Deck settings should say when a read failed and the values on screen are stale, not only when no
  deck answers at all.

---

## Sequence

1. **Milestone 1 — the bridge speaks.** A0, A1 and A2. A first run that asks which transport to use,
   a deck that sets volume and mutes a source over WebSocket, and the same mapping exporting both
   files so the MIDI path is provably untouched.
2. **Milestone 2 — the bridge behaves.** A3 and A5. Lamps follow OBS in WebSocket mode, still follow
   the plugin in MIDI mode, the app hides in the tray and keeps the deck working with the window
   closed, reconnect is boring.
3. **Milestone 3 — equivalence and release.** A4, then B. An existing profile can be edited once and
   used either way, and the app maintains itself.
4. **Milestone 4 — the third platform.** C, with a tester in the loop from the start.

D runs throughout and is never the reason a milestone slips.

### Sizes, as estimates rather than promises

| Item | Size | Note |
| --- | --- | --- |
| A0 the first-run question | small | A dialog, a stored preference, and a switch in settings |
| A1 transport and discovery | medium | Protocol is documented; auth and reconnect are the fiddly parts |
| A2 mapping model and two emitters | medium to large | Touches the schema, the wizard, and both exports |
| A3 feedback | small | Event subscription plus the existing lamp paths |
| A4 equivalence and migration | medium | Depends how much of a profile can be translated honestly |
| A5 tray mode | small to medium | Tray icon and menu per platform; the Linux tray is the awkward one |
| B auto-update | small | Mostly plumbing; unsigned updates need no certificate work |
| C macOS | medium | Little code, a lot of not-being-able-to-test |
| D hardening | small, in pieces | — |

---

## Risks

- **OBS protocol drift.** OBS adds request types between versions. Pin the protocol version, detect
  capability at connect, and never assume a request exists.
- **Migration is the feature.** Users who have a working obs-midi-mg setup will not switch for
  elegance. If A4 is weak, A is a second option rather than a replacement.
- **Unsigned software, accepted.** Auto-update without a signature trains users to click through
  warnings, and that cost is paid on purpose. Checksums and reproducible builds mitigate it without
  curing it; if SmartScreen starts generating support questions, Trusted Signing is cheap enough to
  revisit in 3.1.
- **A service is a new failure mode.** Two processes that must both be running is worse than one,
  so service mode has to be invisible when it works and loud when it does not.
- **Two transports can drift.** An export that renders from a shared model is only as good as the
  test that compares the two renderings; without it the MIDI path rots quietly while the new one is
  in the sun. The equivalence test in A4 is what keeps both honest, and it runs on every commit.
- **Support gets harder before it gets easier.** "Which mode are you in?" becomes the first
  question, so the diagnostics panel must answer it without being asked.

---

## Decisions taken

| # | Question | Answer | What it changes |
| --- | --- | --- | --- |
| 1 | Windows signing | **None for 3.0** — a certificate costs more than it earns right now | B ships unsigned, with published checksums and a stated warning; see B2 |
| 2 | Which transport a new install uses | **Asked on first run**, remembered if the user asks, changeable in settings | New A0; the transport is a setting, never a guess |
| 3 | Where the bridge runs | **The app, in the system tray** — one process, window closed, bridge alive | A5 is tray work, not a service: simpler, and one fewer failure mode |
| 4 | Keypad colours | **Per key, chosen by the user**, exactly as now | The editor stays; each key's base and active colour follow the state it names |
| 5 | macOS | **Available, as a Hackintosh** | C1 keeps the build of record on a real runner; C3 has a tester, with its caveats written down |
| 6 | Where OBS runs | **The same machine as the app** | A1 is local-only: no host field, no remote auth. The setting exists but stays unshown until someone needs it |
| 7 | OBS's WebSocket switched off | **Ask the user**, never edit their OBS config | A1 detects it and shows the steps; the app does not write into `obs-studio` |
| 8 | Feature scope | **Parity with the user's own plugin build** — 79 entries (6 VERIFY rows settled in A1) | A2's model is shaped for the whole list, not four targets; the list is `docs/PLUGIN-PARITY.md` |
| 9 | Both drivers installed | **Warn, and ask which one to use** | The mode switch is a question with a consequence explained, not a silent preference |
| 10 | The encoder | **Deck control only** — never an OBS target | Nothing to map; it keeps walking the deck's own screens |

Three of these make the release smaller: no signing work, no second binary, no new colour model. The
rest shape A1 and A2 before the first line of code exists.

---

## What access would help, and what it changes

Two machines were offered — the Mac and a Linux box — and both are useful in different ways.

- **The Linux box, as a self-hosted runner.** The AppImage and deb are built on Ubuntu in CI today,
  a few hosted minutes each run. A runner registered on that machine with the label
  `self-hosted-linux` turns those into local builds: faster, free, and it can also run the firmware
  host suites under a real Linux toolchain instead of only under Windows. Needed: either SSH access
  to install and register it, or a runner registration token and four commands run by hand.
- **The Mac, as a hardware-in-the-loop tester.** A Hackintosh cannot be the build of record, but it
  answers the questions no runner can: does the dmg launch, does PlatformIO find a toolchain, does
  flashing over `/Volumes/RPI-RP2` work, does the deck appear to OBS through the new path. Needed: a
  build for that arch, a deck, and ten minutes with someone at the keyboard.
- **Nothing is blocked while waiting.** A0, A1, A2, A3, B and D proceed without either machine. Only
  C3 and the firmware-on-Linux check wait for access, and neither is on the critical path.

---

## Parked: the Tauri migration

After A, and only after A. **Now planned in `docs/ROADMAP-v4-tauri.md`** (T0–T6, plus
track U for the UI reorganisation); the note below is kept for the reasoning it recorded.

The installer is 101 MB, almost all of it Electron's Chromium; Tauri would land nearer 10 MB with a
faster start and less memory. It waits because the deck is reached through Web MIDI with sysex,
which Linux's WebKitGTK does not provide — so MIDI would have to move into Rust first.

That is the same native-transport work A1 does. Doing A first turns the port into a smaller job
with the hardware risk already retired, instead of doubling it. **Do not start Tauri for installer
size alone.**

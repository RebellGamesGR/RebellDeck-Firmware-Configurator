# RebellDeck 3.0 — the roadmap

Version three is about **not needing three programs**. Today a working desk is the configurator,
obs-midi-mg and OBS, and the middle one is where nearly every support question has come from: the
port is held by a plugin, bindings fail silently in its field model, and a lamp that does not light
is three plugins deep in the chain.

3.0 removes that middle program, makes the app keep itself current, and runs on the third platform.

---

## What is in 3.0

| Workstream | What it delivers | Why now |
| --- | --- | --- |
| **A. WebSocket control** | The deck drives OBS over OBS's own WebSocket, with no MIDI plugin | The largest and riskiest piece; everything else is smaller once it is done |
| **B. Full auto-update** | Download, verify, install, roll back | The app already checks the feed; finishing it is small next to A |
| **C. macOS build** | An unsigned dmg for arm64 and x64 | The only platform left, and the only one that needs a tester |
| **D. Hardening** | A short list of known rough edges | Fits in the gaps, and keeps the measured UI gate clean |

**Not in 3.0:** a Tauri rewrite (parked behind A — see the end), new hardware, WiFi on the deck,
cloud sync, or a second control surface.

---

## A. WebSocket control

### Why

Every fixed defect we have documented for a user turned out to be plugin-shaped: a fader that
needed *range* on both the message and the action, a volume action referencing the wrong field, a
lamp condition that had to be a list rather than fixed, keys that only light in one RGB mode. All
of that is obs-midi-mg's model, not the deck's.

OBS has spoken WebSocket since v28 — the same protocol its own remote-control and browser docks
use. Speaking it directly deletes the plugin, the setup page, and the class of bug where a
correctly built deck looks broken.

### What "control" means here

The deck sends MIDI over USB; OBS accepts requests over WebSocket. A **bridge** sits between them:
it reads the deck's MIDI, turns each control into an OBS request, and subscribes to OBS events so
the lamps and the keypad's status show what OBS is actually doing.

### Phases

**A1 — transport, auth, discovery.** Speak the v5 protocol: hello, identify with challenge
response, request/response with ids, event subscription. Find OBS without asking: read its
websocket settings from the OBS profile on disk, and connect with the password OBS itself wrote.
Survive OBS restarting mid-show without losing the desk's state. *Deliverable:* a diagnostics panel
that reports the OBS version, scene count, source count — or the exact reason it could not connect.

**A2 — the mapping model.** Each control gets a target: a source's volume, a mute, a scene, a
filter, a transition, a replay buffer, a group. Faders become source volume in decibels (the same
sixty-decibel throw the MIDI export already asks for, so behaviour does not change). The mapping
lives in the configuration and exports with it, so a shared config carries its OBS targets.

**A3 — feedback.** Subscribe to mute, scene and volume events, and drive the six lamps, the
sixteen pixels and the mixer screen from them. This replaces the plugin's lamp-companion bindings
entirely; the deck's OBS-status mode becomes the default rather than a special case.

**A4 — migration.** Import an obs-midi-mg profile and translate what can be translated — source
volumes, mutes, scenes — then list what could not be: filters, transitions, plugin-specific
actions. A user with a working profile keeps working.

**A5 — running it.** Two modes, sharing one core: inside the app for a first setup, and as a small
background service so the deck works with the window closed. Service mode is opt-in, per user,
with autostart, and says clearly in the app whether it is running.

### Acceptance

With obs-midi-mg uninstalled, a fresh user connects to OBS, binds three faders and a row of keys,
and sees the lamps follow — in under five minutes, without opening OBS's settings. Pulling the USB
cable and plugging it back in during a scene change loses nothing.

---

## B. Full auto-update

The app checks the release feed at startup today and offers the new version; it deliberately does
not download or install. Finishing it means download, verify, install, and a way back.

- **B1 — install in place**, Windows NSIS and Linux AppImage and deb. The portable build stays
  manual on purpose: it lives on a stick and must never touch itself.
- **B2 — signing.** Without a Windows code-signing certificate every installer and every update
  shows SmartScreen, which teaches users to click through warnings. Decide: buy a certificate, use
  Azure Trusted Signing, or ship unsigned and say so plainly. **This is a decision, not a task.**
- **B3 — release plumbing.** Per-arch feed, release notes in the dialog, a changelog link, and a
  channel so a bad build can be pulled for new users without deleting the release.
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

- **C1 — build and sign-notarise nothing.** arm64 and x64 dmg, unsigned, with the documented
  right-click-open path, and a CI job on a macOS runner that proves the bundle is built from the
  current source.
- **C2 — flashing.** UF2 copy to `/Volumes/RPI-RP2` (the mechanism already exists for Windows
  drives), PlatformIO under macOS with a python3 that exists on a clean machine, and serial
  permission notes for the identity read.
- **C3 — a tester.** This cannot be verified on the development machine. It needs one person with a
  Mac, a deck and a cable, and a checklist of ten minutes of work.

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

1. **Milestone 1 — the bridge speaks.** A1 and A2. A deck that sets volume and mutes a source over
   WebSocket, in the app.
2. **Milestone 2 — the bridge behaves.** A3 and A5. Lamps follow OBS, the service runs without the
   window, reconnect is boring.
3. **Milestone 3 — migration and release.** A4, then B. A plugin user can move across, and the app
   maintains itself.
4. **Milestone 4 — the third platform.** C, with a tester in the loop from the start.

D runs throughout and is never the reason a milestone slips.

### Sizes, as estimates rather than promises

| Item | Size | Note |
| --- | --- | --- |
| A1 transport and discovery | medium | Protocol is documented; auth and reconnect are the fiddly parts |
| A2 mapping model | medium | Touches the schema, the wizard and the export |
| A3 feedback | small | Event subscription plus the existing lamp paths |
| A4 migration | small to medium | Depends how much of a profile can be translated honestly |
| A5 service mode | medium | Packaging, autostart, and a second thing that can fail |
| B auto-update | small | Mostly plumbing, plus the signing decision |
| C macOS | medium | Little code, a lot of not-being-able-to-test |
| D hardening | small, in pieces | — |

---

## Risks

- **OBS protocol drift.** OBS adds request types between versions. Pin the protocol version, detect
  capability at connect, and never assume a request exists.
- **Migration is the feature.** Users who have a working obs-midi-mg setup will not switch for
  elegance. If A4 is weak, A is a second option rather than a replacement.
- **Unsigned software.** Auto-update without signing trains users to ignore warnings; the decision
  in B2 should be made before B1 ships.
- **A service is a new failure mode.** Two processes that must both be running is worse than one,
  so service mode has to be invisible when it works and loud when it does not.

---

## Decisions wanted before work starts

1. **Windows signing:** buy a certificate, use Azure Trusted Signing, or ship unsigned with a
   warning? Everything in B depends on the answer.
2. **Bridge default:** service running in the background, or only while the app is open? The first
   is what a live show needs; the second is simpler to explain.
3. **Keypad colours:** keep the per-key base and active colours and map them to source states, or
   move to a colour per scene? The current editor assumes the first.
4. **macOS:** is there a Mac available to test on, or does this wait until there is?

---

## Parked: the Tauri migration

After A, and only after A.

The installer is 101 MB, almost all of it Electron's Chromium; Tauri would land nearer 10 MB with a
faster start and less memory. It waits because the deck is reached through Web MIDI with sysex,
which Linux's WebKitGTK does not provide — so MIDI would have to move into Rust first.

That is the same native-transport work A1 does. Doing A first turns the port into a smaller job
with the hardware risk already retired, instead of doubling it. **Do not start Tauri for installer
size alone.**

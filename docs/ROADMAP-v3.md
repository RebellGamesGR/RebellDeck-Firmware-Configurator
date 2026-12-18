# RebellDeck 3.0 — the roadmap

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
response, request and response with ids, event subscription. Find OBS without asking: read its
websocket settings from the OBS profile on disk and connect with the password OBS itself wrote.
Survive OBS restarting mid-show. *Deliverable:* a diagnostics panel reporting the OBS version, scene
and source counts — or the exact reason it could not connect.

**A2 — the mapping model, and two emitters.** A control's target is written once, transport-neutral:
a source's volume, a mute, a scene, a filter, a transition, a replay buffer, a group. From that one
model the app renders **two outputs** — an obs-midi-mg profile for the MIDI path, and a bridge config
for the WebSocket path — and shows both, so a user can see what each transport will do before
choosing. Faders stay source volume in decibels on both.

**A3 — feedback, and who owns it.** Subscribe to mute, scene and volume events and drive the six
lamps, the sixteen pixels and the mixer screen from them — in WebSocket mode. In MIDI mode the
plugin keeps doing exactly what it does today, unchanged. Switching modes stops the other driver's
feedback rather than layering it.

**A4 — equivalence and migration.** Import an obs-midi-mg profile into the neutral model and render
it straight back out, so an existing setup can be edited once and then used either way. Report
honestly what could not be mapped: filters, transitions and plugin-specific actions.

**A5 — running it.** Two modes for the bridge: inside the app for a first setup, and as a small
background service so the deck works with the window closed. Service mode is opt-in, per user, with
autostart, and the app says plainly whether it is running. MIDI mode needs neither.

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
   WebSocket, in the app — and the same mapping exporting both files, so the MIDI path is provably
   untouched.
2. **Milestone 2 — the bridge behaves.** A3 and A5. Lamps follow OBS in WebSocket mode, still follow
   the plugin in MIDI mode, the service runs without the window, reconnect is boring.
3. **Milestone 3 — equivalence and release.** A4, then B. An existing profile can be edited once and
   used either way, and the app maintains itself.
4. **Milestone 4 — the third platform.** C, with a tester in the loop from the start.

D runs throughout and is never the reason a milestone slips.

### Sizes, as estimates rather than promises

| Item | Size | Note |
| --- | --- | --- |
| A1 transport and discovery | medium | Protocol is documented; auth and reconnect are the fiddly parts |
| A2 mapping model and two emitters | medium to large | Touches the schema, the wizard, and both exports |
| A3 feedback | small | Event subscription plus the existing lamp paths |
| A4 equivalence and migration | medium | Depends how much of a profile can be translated honestly |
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
- **Two transports can drift.** An export that renders from a shared model is only as good as the
  test that compares the two renderings; without it the MIDI path rots quietly while the new one is
  in the sun. The equivalence test in A4 is what keeps both honest, and it runs on every commit.
- **Support gets harder before it gets easier.** "Which mode are you in?" becomes the first
  question, so the diagnostics panel must answer it without being asked.

---

## Decisions wanted before work starts

1. **Windows signing:** buy a certificate, use Azure Trusted Signing, or ship unsigned with a
   warning? Everything in B depends on the answer.
2. **Which mode a new install starts in:** MIDI through the plugin, because it is the proven path, or
   WebSocket, because it is the point of the release? Either way both are offered.
3. **Bridge default:** service running in the background, or only while the app is open? The first
   is what a live show needs; the second is simpler to explain.
4. **Keypad colours:** keep the per-key base and active colours and map them to source states, or
   move to a colour per scene? The current editor assumes the first.
5. **macOS:** is there a Mac available to test on, or does this wait until there is?

---

## Parked: the Tauri migration

After A, and only after A.

The installer is 101 MB, almost all of it Electron's Chromium; Tauri would land nearer 10 MB with a
faster start and less memory. It waits because the deck is reached through Web MIDI with sysex,
which Linux's WebKitGTK does not provide — so MIDI would have to move into Rust first.

That is the same native-transport work A1 does. Doing A first turns the port into a smaller job
with the hardware risk already retired, instead of doubling it. **Do not start Tauri for installer
size alone.**

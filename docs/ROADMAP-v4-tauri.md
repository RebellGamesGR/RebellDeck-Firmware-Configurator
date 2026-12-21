# RebellDeck v4 — Tauri migration and a re-organised UI

Status: **complete** — the rewrite shipped as **v3.0.0** on 2026-12-20 (Windows and Linux
stable; the macOS build marked beta). Written 2026-12-19 against the tree at `v3.0.0-build5` (`553dba4`).
T0, T1 and the first slice of T2 (the Tauri shell: window, commands, tray, single-instance, autostart, transport/zoom settings — stub placeholders for OBS/bridge/MIDI until the next slice) are in. The Rust project lives in
`C:/Users/agali/Documents/AI Projects/RebellDeck-Configurator Rust` (its own git repo, `main`),
not inside this one. This is the successor to the "Parked: the Tauri migration" note in
`docs/ROADMAP-v3.md`; A is now done, so the migration's precondition is settled.

Two tracks that can run side by side:

- **T** — Electron → Tauri: the same product, the same two transports, on a smaller shell.
- **U** — the UI reorganisation: renderer-only, startable now in Electron, carried into Tauri
  because the renderer source is the same.

The rule for both: **nothing is lost without a test that says so.** The 30 node suites, the
firmware host suites (79 master / 17 preset / 20 slave), `check_contract.py`, and the live
verification protocol (real OBS 33.0.3, obs-websocket 5.7.6, port 4455, auth on, deck on the
bench) are the net. A phase is done when those pass and the live checks are measured again, not
when the code compiles.

---

## 1. Where the code stands (measured, not estimated)

| Piece | Size | Notes |
| --- | --- | --- |
| Main process | ~2.5k lines TS | `index.ts` 875 (IPC, tray, autostart, single-instance, mapping file, updater), `obs-service.ts` 496, `obs-client.ts` 449, `obs-feedback.ts` 552, `obs-bridge.ts` 134, `obs-auth.ts` 17 |
| Shared logic | ~2.0k lines TS | `obs-mapping.ts` 1014 (catalog, LED catalogue, role/label/message tables, bridge config), `obs-transport.ts` 474, `obs-profile-import.ts` 305, `obs-ws-protocol.ts` 175 |
| Preload | 194 lines | 10 groups, 28 `ipcMain.handle` channels, 6 main→renderer event channels |
| Renderer | ~8.5k lines TS/TSX | `App.tsx` 2806; components: `ObsMappingEditor` 421, `DeckSettingsDialog` 493, `ObsDiagnosticsDialog` 481, `LiveView` 374, `PinEditor` 310, `ObsOutputsDialog` 236, `KeypadMap`, `PinEditorDialog`, `FirstRunDialog`, `DeviceReport`, `UpdateDialog`, `TemplateGallery`; libs: `pin-table` 503, `obs-profile` 412, `deck-settings` 357, `live-view` 263, `default-config`, `deck-input`, `deck-output`, `device-report`, `obs-colours-read`, `config-revision`, `download` |
| Electron coupling in the renderer | 51 `window.electron.*` call sites | 27 distinct methods, all through `preload/index.ts` |
| Web MIDI in the renderer | **7 libs** | `deck-input.ts` (control messages), `deck-output.ts` (LED notes), `deck-settings.ts`, `live-view.ts`, `device-report.ts` (SysEx identity), `pin-table.ts`, `obs-colours-read.ts` — every one calls `navigator.requestMIDIAccess` |
| Installer (build 5, Windows) | Setup **105.7 MB**, MSI 115.0 MB | signed: no (deliberate) |
| Unpacked app | **357 MB** | `exe` 181 MB (Chromium), `locales` 41 MB, `resources` 89 MB = **python runtime 58 MB** + `app.asar` 30 MB, `icudtl.dat` 10 MB, `libGLESv2.dll` 8 MB |
| Tests | 30 app suites + 79/17/20 firmware + contract | all green at build 5 |

### What Tauri actually buys (and what it does not)

The v3 note said "101 MB, almost all Chromium; Tauri would land nearer 10 MB". The first half is
right, the second is not, measured now: 58 MB of the 89 MB `resources` folder is the bundled
Python + PlatformIO runtime the firmware build needs on Windows, and it ships whatever the shell
is. Tauri removes Chromium's 181 MB exe and 41 MB of locales; the rest (python runtime, generator,
schema, firmware sources, the app's own JS assets and now a Rust binary) stays. Realistic numbers:

- unpacked ≈ **130 MB** (from 357 MB);
- installer ≈ **55–65 MB** (from 105.7 MB);
- start-to-window and idle memory drop (Chromium out of the process, no Node runtime);
- three WebViews instead of one Chromium: WebView2 (Windows), WebKitGTK (Linux), WKWebView (macOS)
  — that is the main new risk and the reason for U (the renderer stays plain React + Tailwind,
  tested against the strictest one, WebKitGTK).

If the only goal were installer size, the honest answer is "not worth it". The reason to do it is
the shell: no bundled Node, no Electron updater, native MIDI/serial/USB already in Rust, one
runtime for tray, hotkeys and flashing — and the deck's MIDI **must** move native anyway, because
WebKitGTK has no Web MIDI. So T0 is the same work the v3 note identified, and A1's OBS work made
it smaller.

---

## 2. Fixed decisions carried over (do not re-litigate)

- Both transports stay; obs-midi-mg keeps working exactly as in 2.8.2; one mapping renders both.
- OBS runs on the same machine as the app; discovery reads `%APPDATA%/obs-studio/plugin_config/obs-websocket/config.json`;
  the app never writes into the user's OBS config, and never switches the plugin off for them.
- The bridge is the app in the tray, not a service; closing the window hides it; Quit is real.
- Autostart is opt-in; a fresh install is asked which transport to use, an existing install is
  pre-answered MIDI.
- No code signing anywhere (Windows, macOS). No macOS signing or notarisation in v4 either.
- Encoder is deck-only. Keypad colours stay per key. Scene keys follow the program scene.
- The macOS runner of record is GitHub's; the Hackintosh is a tester, not the runner.
- Electron v3.0.x stays the shipping build until T5 passes; it is not deleted on the day Tauri
  works, it is kept as the fallback channel for at least one release.

---

## 3. Target architecture

```
rebelldeck/
  tauri/                 the new shell (Rust, Tauri v2)
    src-tauri/
      src/main.rs          app setup, window, tray, single instance, autostart, commands
      src/commands.rs      the 28 IPC channels as Tauri commands (same names, camelCase args)
      src/events.rs        the 6 main→renderer events as tauri::Emitter channels
      src/settings.rs      app-settings.json (transport + remembered), mapping file (obs-mapping.json)
      src/obs/             ws protocol (Hello/Identify/op6/op7/events), auth (sha256 challenge), client (tokio-tungstenite), service (request table, UUID maps)
      src/bridge/          deck input → OBS requests (the A2 bridge), target map from obs-mapping
      src/feedback/        OBS events → control LED state (the A3 engine), same state rules
      src/mapping/         the catalog: actions, 20 LED states, control refs/labels/messages, DEFAULT_LED, ledStateOf/ledTargetOf, render bridge config
      src/profile/         obs-midi-mg profile import (obs-profile-import.ts) + build profile (obs-profile.ts)
      src/midi/            midir: port scan ("RebellDeck" / v2 device), note/CC decode, note output, SysEx read → device report
      src/firmware/        generator (python spawn), PlatformIO resolve (bundled runtime on Windows, venv on Linux/macOS, pio on PATH), flash, UF2 copy (RPI-RP2 / Volumes/RPI-RP2), live view feed
      src/update/          feed parse, download, SHA-256 verify, install (NSIS silent / AppImage swap / deb), rollback record
  src/                   the renderer (unchanged React + Vite + Tailwind)
    lib/platform.ts        THE adapter: one interface, two implementations (electron preload | tauri invoke/listen)
    lib/midi.ts            one MIDI interface, two implementations (Web MIDI | native bridge via Tauri) — used by the 7 libs
  legacy/electron/       v3 main/preload kept until the Tauri build is the default (read-only reference)
```

### Why the renderer is not rewritten

`window.electron.*` is already a tiny, typed surface behind one file. U0 replaces it with
`lib/platform.ts` — same methods, same shapes — so every component keeps working while the backend
is swapped underneath. `platform.ts` has one implementation per shell; the Electron one wraps the
existing preload, the Tauri one wraps `invoke`/`listen`. A grep test fails the build if any
component calls `window.electron` or `window.__TAURI__` directly outside that file.

`lib/midi.ts` does the same for Web MIDI: the Electron implementation keeps `navigator.requestMIDIAccess`
today; the Tauri implementation forwards to the Rust MIDI thread (T0's crate) over Tauri commands
and events. The seven libs that call `requestMIDIAccess` today get this adapter one by one, each
with its own test.

### Keeping one definition of the mapping

The expensive part of this port is `obs-mapping.ts` (1014 lines) — the 79-row catalog, the 20 LED
states, the message arithmetic, the role rules — and `obs-feedback.ts` (552 lines). These must not
be re-derived in Rust by memory. Two guards:

1. **Golden vectors.** A generator script (`scripts/export-mapping-vectors.mjs`) runs the TS
   implementation over every catalog row, every LED state, every control ref of the shipped
   configs, every import/export fixture, and writes JSON into `tests/fixtures/vectors/`:
   `controlMessages(config)`, `controlLabel`, `decodeDeckMessage` for every message of every
   config, `renderBridgeConfig(config)` (full request JSON per value), `ledStateOf`/`ledTargetOf`
   for each binding shape, `normaliseObsMapping` cases, `importObsMidiMgProfile` fixtures (the
   owner's 50-binding profile plus the synthetic cases), `buildObsProfile` round-trip profiles.
   The Rust `mapping`/`profile` modules have tests that read **the same files** and must produce
   byte-identical output. Any beat of drift between the two implementations fails a test, not a
   user's LED.
2. **A differential harness in CI.** After the reset, one job runs the node suites and
   `cargo test` and then compares the two implementations' outputs over an extended random set
   (random configs × random bindings × random OBS events) so the fixtures cannot silently miss a
   branch.

### Protocol evidence for the OBS client

`obs-client.ts` is already proven against the live server; its Rust twin gets the same treatment:
`tests/fixtures/` gains captured frames from a real session (Hello, Identify challenge, op 6/7,
event JSON for each subscribed event), and the Rust client, run as a fake-server test, must answer
with the identical Identify payload and produce the identical request payloads the TS client does.
Live check is the same protocol as A1/A3: connect from the running Tauri app to OBS 33.0.3 on
4455 with auth on, list 151 request types, read the 5 scenes / 27 sources, toggle Music mute,
watch a note arrive.

---

## 4. Phases

Sizes are working sessions (half-days to a day) for one developer with the agent; each phase ends
with the suites and a measured live check, and is committed with its evidence in the docs.

### T0 — Native MIDI transport, still inside Electron (≈1–1.5)

The one piece the WebView change forces. Build `crates/rebelldeck-midi`: a small Rust binary
speaking line-delimited JSON over stdio (or a cdylib later):

- `ports` → list of MIDI ports matching the deck's product name;
- `in` → forward every note/CC on the deck's port (`{kind, channel, number, value, raw}`), decode
  left to `controlMessages` + `decodeDeckMessage` as today;
- `out` → send note on/off for LED feedback;
- `sysex` → send the identity request and parse the reply (current `device-report.ts` logic)
  including WS2812 colour read (`obs-colours-read.ts`).

Electron's `main/index.ts` spawns it and exposes it as a new IPC group `midi:*`. `lib/midi.ts` in
the renderer prefers `midi:*` behind a setting `nativeMidi` (default: off in T0, on in T4), falling
back to Web MIDI. Tests: `tests/midi-native.test.cjs` pins the protocol against a fake deck on a
virtual MIDI port (loopMIDI on Windows; `snd-virmidi` on Linux) — real hardware on the bench once
by hand: input note visible in log, LED note produced, identity answer printed. **This phase is
worth doing even if Tauri never ships:** it is what makes the bridge work without Web MIDI on
Linux.

Gate: same telemetry with native MIDI as with Web MIDI for the A2/A3 scripted checks (Music
volume, button mute lamp, keypad scene switch), on the real deck.

**Progress.** `crates/rebelldeck-midi` in the Rust project (commit `44885de`): a JSON-lines
stdio service with `ports`, `listen`/`stop`, `send` (note/cc), `sysex`, and `identity` (the
SysEx request with the 600/1500/2600 ms retries, accepting both the SysEx reply and the compact
CC report); the identity parser is a port of `device-report.ts` with the same vectors
(`cargo test`: 6 passed). Measured on the real deck, firmware 2.8.1: `ports` found input and
output "RebellDeck v2"; `identity` answered `{firmware 2.8.1, contract 2, revision 0x0A89B2A4,
9/9 features}`; `listen` produced 88 channel messages and 8 SysEx in 7.5 s (the 2-second announce
with the compact CC report over CC 0x3F/0x40); `send note 60 value 127` turned the deck's telemetry
to `leds=000001` and `value 0` back to `leds=000000`. **Done in 3.0.0-build6:** Electron main spawns it (`main/midi-native.ts`; `midi:status`,
`midi:setNative`, `midi:ports`, `midi:listen`, `midi:stop`, `midi:send`, `midi:sysex`,
`midi:identity` in `index.ts`, events on `midi:event`); `lib/midi.ts` is the renderer's one door
(`chooseMidiSource`, `openMidiInput`, `openMidiOutput`), used by `deck-input.ts` and
`deck-output.ts`; the `nativeMidi` flag lives in `app-settings.json` and is off unless true;
`tests/midi-native.test.cjs` fakes `window.electron.midi` for the adapter and smoke-tests the
real binary when it is built. Live on the dev build: the sidecar started from the app
(`…/RebellDeck-Configurator Rust/target/release/rebelldeck-midi.exe`), `midi.identity` answered
firmware 2.8.1, and the full feedback chain ran through it — Music mute in OBS → main
`feedback: button.4 on` → renderer → `lib/midi.ts` → sidecar `send note 0 64 127` → deck
telemetry `leds=010000`, then back to `000000` on unmute.

**Left in T0:** the A2/A3 comparison table for the *input* path with physical key presses (the
sidecar's listen was running and receiving the deck's telemetry; no key was pressed by hand),
`device-report.ts`/`live-view.ts`/`pin-table.ts`/`deck-settings.ts`/`obs-colours-read.ts` still
use Web MIDI directly (they move onto `lib/midi.ts` in T4), and the sidecar is not yet shipped in
the installer (packaged builds look for `resources/native/rebelldeck-midi.exe`, staged then).

### T1 — Contract freeze and the platform adapter (≈0.5–1)

- Enumerate the 28 IPC channels and 6 events into `src/renderer/src/lib/platform.ts` with types
  and JSDoc; generate the Electron and Tauri bindings from that one table.
- Add `scripts/check-platform-surface.mjs` to the test chain: fails if a component touches
  `window.electron` directly, if a channel exists in one shell and not the other, or if the
  vector fixture set is stale.
- Golden-vector exporter as in §3.1; committed under `tests/fixtures/vectors/`.
- A contract test that runs the exporter and compares with the committed files (so a changed
  rule is a deliberate diff, like `check_contract.py` does for the firmware).

Gate: every suite green, no behaviour change in Electron, `git diff` on the vectors is empty.

**Progress (3.0.0-build11):** `scripts/export-mapping-vectors.mjs` (`npm run vectors`) bundles the
TS reference with esbuild and writes `tests/fixtures/vectors/mapping-vectors.json`: per shipped
config `controlMessages`, `controlRefs`, `controlLabels` and decode cases (note on 127, value 0,
unknown note → null); every catalog action's label, sample target and `renderRequests` for
0/64/127; all 20 `LED_STATES` with labels and required fields; `ledStateOf`/`ledTargetOf` cases
including the legacy lamp ids; seven `normaliseObsMapping` cases; the owner's profile through
`importObsMidiMgProfile` (mapping + report: 21/21/14/8/7); `renderBridgeConfig` and
`buildObsProfile` of a bound dual_pico config (12 bridge bindings, 51 profile bindings).
`tests/vectors.test.cjs` regenerates to a temp file and deep-compares with the committed copy
(plus sanity checks: 37 actions, 20 LEDs, 28 controls on dual_pico, `Keypad 16`, 51 profile
bindings). The direct-touch / preload-channel grep lives in `tests/ui-workspaces.test.cjs`
instead of a separate `check-platform-surface.mjs`. Rust side: schema recorded in the Rust
project's README; the Rust tests that consume it come with the mapping port (T2/T3).

### T2 — Tauri shell, Windows first (≈2–3)

- Tauri v2 app in `tauri/`, same Vite renderer build. Commands for: `dialog:*`, `shell:*`,
  `fs:*`, `app:getPaths/getAutostart/setAutostart/trayInfo/hideToTray`, `ui:getZoom/setZoom`,
  `transport:get/set/onChanged`, `settings` (app-settings.json), mapping file read/write.
- Window: close hides to tray (`isQuitting` from `RunEvent::ExitRequested`), tray menu rebuilt on
  status change (icon from `resources/icon.png`), single instance brings the window back,
  `--hidden`, autostart kept as our own code (Run key with quoted exe path, XDG file, login item).
- OBS: Rust `obs` module (protocol/auth/client/service) driven by the golden vectors; connect from
  the Tauri app to the live OBS 33.0.3 on 4455 auth-on; expose `obs:status/refresh/onStatus`.
- Renderer runs unchanged through `platform.ts` (Tauri binding) on WebView2.

Gate, measured live: tray reports "OBS connected · 33.0.3 · WebSocket bridge"; scenes/sources/
151 request types match the Electron numbers exactly; config and mapping files load in the same
places; window hides on WM_CLOSE and keeps working; second launch re-shows the window.

**Progress (first slice, after 3.0.0-build11):** `src-tauri/` in the Rust project (Tauri v2,
workspace member `rebelldeck-configurator`): `tauri.conf.json` (frontendDist `../ui` = the renderer
build, `withGlobalTauri`, window hidden until setup), `main.rs` with commands `app_get_paths`,
`app_get_autostart`, `app_set_autostart` (reg.exe, quoted `"<exe>" --hidden`), `app_tray_info`,
`app_hide_to_tray`, `fs_read_file`, `fs_write_file`, `dialog_open_file`, `dialog_save_file`
(tauri-plugin-dialog), `shell_open_external` (tauri-plugin-opener), `transport_get`,
`transport_set` (+ `transport:changed` event), `ui_get_zoom`, `ui_set_zoom` (CSS zoom + `ui:settings.json`),
and honest placeholders for obs/bridge/feedback/update/process/firmware/midi that answer
`null` / `{ok:false,error:"not ported yet"}` instead of pretending. Tray (Open /

Quit), close hides (`api.prevent_close()`), `tauri-plugin-single-instance` re-shows the window,
`--hidden` skips showing. `platform.ts` now has the Tauri branch (`isTauriShell`, `call(cmd)`,
`listen(name)` via `window.__TAURI__.core.invoke` / `.event.listen`; Electron path untouched).
Built with `cargo build -p rebelldeck-configurator` (15 MB debug exe) and run with
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9227`; via CDP: title
"RebellDeck Configurator", `window.__TAURI__` present, `app_get_paths` → userData
`%APPDATA%/com.rebelldeck.configurator`, version 3.0.0-build11, platform "windows";
`transport_get` → `{transport:null, effective:null, existingInstall:false}`; `transport_set`
websocket/true answered `{effective:"websocket", remembered:true}` and wrote app-settings.json;
the renderer rendered the full UI (workspaces Deck/Controls/OBS/Build, checklist, first-run
question). `ui-workspaces.test.cjs` section 7 pins the Tauri branch and checks every invoked
command exists in main.rs when the sibling repo is present (skipped in CI).
**OBS client in Rust (done):** `src-tauri/src/obs.rs` — discovery reads OBS's own
`obs-websocket/config.json` (APPDATA on Windows, platform paths elsewhere; never writes);
`compute_auth` (sha256/base64 challenge), Hello → Identify (eventSubscriptions 2047, auth when
asked) → Identified, op 6/7 requests with string ids, op 5 events counted (and
`CurrentProgramSceneChanged` updates the program scene), one reconnecting session (3 s connect
timeout, 2 s back-off, phases idle/identifying/connected/reconnecting/unavailable with reasons
obs-not-running / server-disabled / config-missing / needs-password / auth-failed / protocol /
timeout / closed, guidance title), first fetch = GetVersion, GetSceneList, GetCurrentProgramScene,
GetSceneItemList, GetInputList → ObsSnapshot JSON in the renderer's shape; `ObsService::{request,
refresh}` for later bridge use; commands `obs_status` / `obs_refresh` + `obs:status` events.
Measured live from the Tauri window over CDP (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`): phase
connected, attempts 1, sessions 1, discovery found port 4455 authRequired passwordAvailable,
OBS 33.0.3 / obs-websocket 5.7.6 / rpc 1 / platform windows, **151 availableRequests**, 5 scenes
[Recording, Repair, Game, Chat, Lobby], program Lobby (6 items), 27 sources; the OBS page read
"Connected · OBS 33.0.3 · obs-websocket 5.7.6 · WebSocket direct · 5 scenes · 27 sources ·
program: Lobby". Events total stayed 0 (nothing was changed in OBS on purpose).

**T3 slice 1 — mapping in Rust (done):** `src-tauri/src/mapping.rs` ports the TypeScript
mapping: the 37 bindable actions (id, label, shape, default range, required fields), `incomplete_fields`,
`range_for`, `scale_range`, `shape_boolean`, `render_requests` (every op-6 request JSON), `layout_of`,
`control_refs`, `control_label` (Master/Slave fader N, Button N, Keypad N), `control_messages`,
`decode_deck_message`. The exporter (`scripts/export-mapping-vectors.mjs`) now also writes each
action's `shape`, `thing`, `wsRequest`, `range` and `fields` (key, required, kind, choices) into the
vectors file (136.6 KB). `cargo test -p rebelldeck-configurator` reads the golden vectors: 3 tests
pass — every action renders the exact golden requests at 0/64/127; controlMessages / controlRefs /
controlLabels / all decode cases match for all four configs; known value shapes (−60…0 → −29.8 at
64).

**T3 slice 2 — bridge + native MIDI in the Tauri shell (done):** `src-tauri/src/bridge.rs`
(port of obs-bridge.ts: normalise_mapping → plan_binding → ObsService::request, per-control previous
value, executed/failed/ignored counters, last request as TS requestSummary text, lastIgnored),
`mapping.rs` gained support column + normalise_mapping/binding_for/plan_binding (5 plan tests);
`obs.rs` omits requestData for data-less requests. `crates/rebelldeck-midi` split into lib.rs
(`DeckMidi` + EventListener) + the same stdio bin (main.rs); src-tauri links it directly — no
sidecar: commands midi_status/ports/listen/stop/send/sysex/identity replace the stubs (identity
runs on the blocking pool via Arc<MidiBridge>); `midi:event` emits to the window. Commands
bridge_configure (persists obs-mapping.json in the app data dir) / bridge_status / bridge_deck +
an `obs_request` diagnostics command. **Measured live from the Tauri window (CDP, real OBS, bench
deck):** midi_status nativeMidi true running true; ports in/out RebellDeck v2; midi_identity →
firmware 2.8.1, revision 176796324, 9 features; midi_send note 40 127/0 ok (LED on the deck);
the real mapping (24 bindings from the renderer's config) pushed by the app itself; fader.4
(Music volume) value 0 → OBS reports -60 dB, value 64 → -29.8 dB, restored to the original
-22.2 dB read-back; button release skipped "release"; key.15 skipped "unbound"; counters
executed 2 failed 0; last "SetInputVolume(inputName=\"Music\" inputVolumeDb=-29.8)".

**T3 slice 3 — feedback engine in Rust (done, T3 complete):** `src-tauri/src/feedback.rs` is the
port of obs-feedback.ts: all 20 LED states, the 350 ms flash for Replay Buffer Saved / Screenshot
Taken, the desired-state rules, change-only emission, forced repaint on connect/mapping change,
the initial reads (GetInputMute per bound source, GetCurrentProgramScene, GetRecordState,
GetStreamStatus, GetVirtualCamStatus, GetReplayBufferStatus with 604 → false,
GetStudioModeEnabled, scene item enabled/locked, monitor type, media status, filter, transition,
profile, collection), the op-5 event switch (record pause rule: PAUSED keeps recording on; volume
events counted, never painted), ownership exclusive to the WebSocket transport, and the
FeedbackStatus snapshot. `obs.rs` gained `set_event_listener`. Wiring: `feedback:note` events to
the window, `bridge_configure` also pushes the mapping to feedback, `transport_set`/startup set
the owner, `feedback_status` real. `mapping.rs` gained LED_IDS, legacy lamp map, normalise_led_id,
led_state_of (default LEDs), led_target_of, feedback_controls. 11 Rust tests (2 feedback tests:
event rules + ownership). **Measured live (Tauri window, CDP, real OBS, bench deck):** initial
paint owner true, connected true, controlled 14, notesSent 14, programScene Lobby, muted map of
the six sources, recording/paused/streaming/replayBuffer false; real ToggleInputMute on Music →
button.4 note 127 "source Music muted" (notesSent 15), unmute → note 0 (16); two volume changes →
volumeEvents 2, notesSent unchanged 16, volume restored to −22.2 dB; transport flip to midi →
owner false, lastIgnored "feedback owned by obs-midi-mg (MIDI transport)", notesSent frozen;
back to websocket → owner true, repainted all 14 (notesSent 30), lastIgnored null.

**T3 complete. A2/A3 live table (Windows) — done, see `docs/LIVE-TABLE-v4.md`:** 6/6 faders
(Screen_Audio, Microphone, VoiceChat, Capture_Game, Music, alerts) drove OBS volume to −29.8 dB
at 64 and 0 dB at 127 and restored every original; 6/6 mute buttons toggled, release skipped,
restored, each with its feedback note; scenes Chat/Game/Recording switched and restored with
their LED notes (pressing the already-live scene is a no-op); counters executed 32, failed 0;
volume events counted and never painted. Not exercised by design on the owner's OBS:
recording, pause, replay save, streaming, soundboard hotkeys, the two flashes.

**T4 slice 1 — Windows NSIS bundle (done, see `docs/PACKAGING-v4.md`):** `npx --yes
@tauri-apps/cli@^2 build --bundles nsis` → `target/release/bundle/nsis/RebellDeck Configurator_3.0.0-build11_x64-setup.exe`
(2.50 MiB; Electron build 5 installer was ~80 MB), no sidecar, release exe 11.4 MB. Installed
silently per-user to `%LOCALAPPDATA%\RebellDeck Configurator` (+ Start Menu shortcut +
HKCU uninstall key); the installed release exe launched with the UI at 3.0.0-build11, connected
to OBS 33.0.3 / 5.7.6 (5 scenes, 27 sources), native MIDI available and listening, tray present;
`uninstall.exe /S` removed dir, shortcut and key and left the Electron install and its profile
untouched. `/D=` is not honoured by the Tauri NSIS script — it always installs per-user.

**Next in v4 — T4 remainder / T5:** migration from the Electron install (import config +
settings, remove the old app — the two installers do not replace each other), the updater when
Linux .deb/AppImage (no Docker/WSL on the Windows dev box → the Debian 12 box or a CI job),
macOS, optional MSI. **Update (2026-12-19):** the repository is public again and GitHub Actions
is running (every pushed commit is verified; the Linux AppImage/.deb are built by CI again), so
the updater and the CI-built Linux/macOS Tauri bundles are unblocked.

**Electron→Tauri migration (done, 2026-12-19):** `src-tauri/src/migration.rs` + commands
`migration_check` / `migration_import` / `migration_dismiss`, renderer `MigrationDialog` +
`platform.migration`. Reads the Electron profile read-only (`%APPDATA%\rebelldeck-configurator`,
`~/.config/...`, `~/Library/Application Support/...`): obs-mapping.json, app-settings.json,
ui-settings.json and the deck configuration from the Chromium localStorage LevelDB (a direct
parser for the write-ahead .log: 32 KiB blocks, CRC/length/type headers, reassembled WriteBatch
records, varint puts, localStorage value format byte 0=UTF-16LE / 1=Latin-1; raw JSON scan of
compacted .ldb blocks as a last resort). One-shot dialog on a fresh Tauri profile: Import copies
the mapping, fills the transport choice only where the Tauri settings are empty, copies the zoom,
seeds localStorage and reloads; Start fresh writes a marker. The Tauri shell also loads
`obs-mapping.json` at launch now (tray/`--hidden` start had an empty bridge before). Measured on
the real Electron profile: dialog offered "RebellDeck_v2 (dual_pico), 24 OBS bindings, Transport
OBS WebSocket, Zoom 115%"; Import → 5,577-byte config in localStorage, bridge 24 bindings,
feedback 14 controlled owner true, transport websocket remembered, zoom 115, OBS 33.0.3 connected,
dialog gone on the next launch.

**Build & Flash in the Tauri shell (2026-12-19):** `process_spawn` (pipes, stdin `input`,
  stdout/stderr streamed as `process:stdout`/`:stderr`, CREATE_NO_WINDOW, {code,stdout,stderr}) and
  `firmware_prepare_bundled` (copies resources/firmware to userData/bundled-firmware minus
  __pycache__/.pio/*.pyc) replace the stubs. `scripts/stage-resources.mjs` stages generator, schema,
  examples, contract/default-configs, firmware and the Windows python+PlatformIO runtime into
  `src-tauri/resources/` (gitignored, short local paths — NSIS fails on the >260 char paths inside
  the main repo's runtime; 43 MB → installer 15.57 MiB) and tauri.conf maps them to the same
  top-level layout Electron's extraResources used (resource_dir/generator, /runtime, …). Three bugs
  fixed while measuring the installed build: `fs_read_file` must be lossy UTF-8 like Node's
  readFileSync('utf-8') (the renderer probes for the binary python.exe with readFile); Tauri's
  `\\?\` verbatim resource_dir prefix must be stripped because the renderer's joinPath uses `/`
  (verbatim paths reject forward slashes → ENOENT everywhere); `app_get_paths.platform` must use
  Node spellings (`win32`/`darwin`) — "windows" made the renderer take the Linux branch and run
  system python3, which lacks jsonschema ("jsonschema not installed"). Measured on the installed
  build 13 NSIS build (OBS 33.0.3, deck 2.8.1): status bar read "Configuration valid"; Build page
  "Generate Headers Now" → "Headers generated at …/generated_headers_…" with all five headers on
  disk (bundled python + generator, stdin config through process_spawn); "Use Bundled Firmware" →
  userData/bundled-firmware with "Contract v2 matches — 19 features supported"; bundled python
  -m platformio --version → PlatformIO Core 6.2.0. Not exercised: the actual PlatformIO compile +
  upload (needs BOOTSEL on the deck — would flash the owner's board). Update checks
  (update_state/check/download/install) are still the honest idle stubs.

**GitHub housekeeping + docs pass (2026-12-20, after v3.0.0):** release list trimmed per the
  owner's "short list" rule — 20 intermediate release pages deleted (`gh release delete -y`, tags
  kept): v3.0.0-build1, .2, .11, .17–.32 and v2.0.0 (superseded as the last milestone by v2.8.2).
  Kept: **v3.0.0** (Latest, 10 assets), **v3.0.0-build12** (Prerelease — the legacy Electron
  download linked from the README), **v2.8.2** (last 2.x stable). 131 git tags remain. Docs:
  README release-notes intro, RELEASE-NOTES intro wording,
  DEBIAN-LIVE-TABLE §1 rewritten for the 3.0.0 asset names (garbled build 12/build 25 sentence
  fixed), PACKAGING-v4 "Final 3.0.0 bundles" sizes (exe 16.6 MiB, deb 7.1 MiB, AppImage 81.5 MiB,
  dmg 5.7 MiB, app.tar.gz 5.6 MiB, feed 4,751 B), LIVE-TABLE-v4 + ROADMAP-v3 status notes.

**HOTFIX v3.1.1 (2026-12-20):** owner installed 3.1.0 and the banner read "The generator rejects
  this configuration — Additional properties are not allowed ('hold_seconds' was unexpected)".
  Root cause: the 3.0.0 defaults seeded `hold_seconds` into BOTH `master.buttons` and
  `slave.buttons`; `dropRetiredButtonHold` only stripped `slave.buttons`, so a saved config's
  `master.buttons.hold_seconds` survived and the tightened schema rejected it. Fix: the migration
  loops `['master','slave']`; hold-delay test now builds model.ts with esbuild, runs
  mergeOntoDefaults on a 3.0.x-shaped config (both button holds + keypad hold) and validates the
  result. App-only fix — no reflash needed; version 3.1.1 (kFirmwarePatch 1, deck reports 3.1.1 on
  the next flash). Released stable; feed rolled to v3.1.0 and v3.0.0.

**Keypad action blink + hold keypad-only (2026-12-20, v3.1.0):** owner asked for a last v3 feature:
per-keypad-key blink of the action colour while the action is active — 0 solid active, 0.5 = two
blinks a second (250 ms half period), 1 = one a second (500 ms) — and to remove the hold delay
from the extra buttons (hold and blink keypad-only). Implemented: schema `keypad.blink_seconds`
(enum 0/0.5/1, maxItems 16) and buttons `hold_seconds` removed; generator `keypad_blink_seconds`
(quantised 0/0.5/1), emits `kBoard{0,1}KeypadBlinkHalfMs[16]` (0/250/500 ms), no button hold
table; revision parts `keypad_hold` (keypad only) + `keypad_blink` (only when non-zero; app and
generator agree, shipped revision 0x5D6D3595 unchanged); config header `kKeypadBlinkHalfMs[16]`,
`kButtonHoldMs[6]` and button hold state gone from master.{cpp,h} (buttons syncNote directly);
slave.cpp ObsStatus draws blink (active/base alternating on millis(), `halfMs == 0` solid, inactive
key base colour); default-config/exported defaults carry `blink_seconds` zeros and no buttons
hold; `dropRetiredButtonHold` in app/model.ts strips a saved `slave.buttons.hold_seconds` on load
(autosave + mergeOntoDefaults) since the schema rejects it; App.tsx "Blink on Active" section (16
selects, select values "0"/"0.5"/"1", testids keypad-blink-N), buttons hold section removed;
capabilities.json `slave.keypad.blink_seconds` replaces `slave.buttons.hold_seconds`; tests:
hold-delay rewritten keypad-only, new keypad-blink test (32 suites). Verified: npm test exit 0 32
PASS, typecheck clean, renderer build, `pio run -e slave` and `-e master` SUCCESS with the new
code. Firmware version 3.1.0 (kFirmwareMajor 3, kFirmwareMinor 1, patch 0). Not hardware-tested
(needs a flash). Release v3.1.0 stable after CI; feed rolled to v3.0.0.

**STABLE RELEASE v3.0.0 (2026-12-20):** owner asked whether 3.0 was ready and decided the macOS
  build stays marked **beta** (not yet tested on Apple hardware). Readiness: app suites 31 PASS,
  Rust tests 16, firmware host + vendor green, CI green, bench flash + hold-to-activate verified
  by the owner on Windows, Linux AppImage/.deb verified on the Debian 12 VM incl. OBS 29 and the
  Electron-profile import. Released as a non-prerelease `v3.0.0`: tauri.conf/Cargo 3.0.0,
  updater endpoint v3.0.0, kFirmwarePatch 0 (deck reports 3.0.0), 10 assets, 7-key feed, feed
  rolled forward onto every older release tag so earlier installs are offered 3.0.0; About dialog shows
  a "macOS beta" badge on darwin (UpdateDialog + update-flow assertions); README and
  docs/RELEASE-NOTES carry the stable entry and mark macOS beta in the download list.
  Deferred to 3.x (non-blocking): deck-as-navigator, rest of the App.tsx split, broken-build
  update rollback exercise, macOS verification.

**Firmware version label (2026-12-20, build 32):** owner flashed the hold build and Check Deck
  read "firmware 3.0.12" although the firmware was new. Root cause: `firmware/include/rebeldeck_identity.h`
  kFirmwarePatch was pinned by `tests/firmware-version.test.cjs` to `configurator/package.json`,
  which is the frozen Electron build 12 version — so it stayed 12 through all Tauri builds. Fix:
  test now reads the shipped version in `v4/src-tauri/tauri.conf.json`, checks Cargo.toml agrees,
  kFirmwarePatch = 32 (build number). Hold-to-activate verified working on the owner's bench
  (real decks, both boards flashed). Release discipline: bump kFirmwarePatch with the build number
  on every release — the firmware-version test fails CI otherwise.

**Windows build fix (2026-12-20, build 30):** owner's Build & Flash on Windows popped
  "arm-none-eabi-ar.exe - Bad Image … toolchain-rp2040-earlephilhower/lib/bfd-plugins/libdep.a …
  0xc000012f". Known PlatformIO/earlephilhower wart (binutils 2.43.1 mingw `ar` tries to load the
  static libdep.a as a plugin). Verified locally: moving libdep.a out of bfd-plugins made
  `pio run -e master` succeed (RAM 9.0%, Flash 6.7%, UF2 built) — also the first real-toolchain
  compile of the hold code. App fix: Tauri command `repair_windows_toolchain` →
  `repair_toolchain_at(core_dir)` (PLATFORMIO_CORE_DIR or ~/.platformio; moves to
  lib/bfd-plugins-disabled, never deletes; Rust unit test), wired in platform.pio.repairToolchain
  and called at the top of ensureToolchain's win32 branch with a build-log note;
  tests/win-toolchain.test.cjs. Generators' headers left in firmware/include broke a suite
  ("generated headers must not be committed") — removed them; note when testing pio locally.
  Release build 30 out after CI.

**User features (2026-12-20, build 28/build 29):** (a) fader volume range −60…0 dB → **−90…0 dB**
  in obs-mapping.ts (range, note), obs-profile.ts (OBS_VOLUME_MIN_DB, comments), Rust mapping.rs
  mirror + tests, vectors re-exported, tests updated (obs-mapping 64 → −44.6, 0 → −90;
  obs-profile-import min −90), README text. (b) **Hold-to-activate** per keypad key and extra
  button, whole seconds 0–5: schema (keypad_config.hold_seconds maxItems 16, buttons_config
  maxItems 6, items integer 0..5), default-config (zero arrays; contract/default-configs
  re-exported; revision unchanged since zero holds add no part), config-revision.ts +
  generator/cli.py mirror (`keypad_hold`/`button_hold` parts only when any non-zero; verified
  app == generator on hold configs), generator emits kBoard{0,1}KeypadHoldSeconds[16] /
  kBoard{0,1}ButtonHoldSeconds[6], rebeldeck_config.h derives kButtonHoldMs[6]/kKeypadHoldMs[16],
  master.cpp gates syncNote with MasterApp::heldLongEnough(down, holdMs, since, met) per button/key
  (reset on setupState/setSlaveOnline; release before threshold sends nothing), master.h arrays
  buttonHoldSince_/Met_, keypadHoldSince_/Met_. UI: "Hold to Activate" sections in slave_keypad
  (16 Key N · hold selects) and slave_buttons (6 Button N · hold selects), 0 = "Instant"; VM
  build 29 screenshot shows the 4×4 grid rendering cleanly. Contract capabilities.json lists both
  paths honoured. tests/hold-delay.test.cjs (schema bounds, generator tables, revision parity,
  firmware logic strings, UI) added to the suite. CI 50598820740 green including firmware-host
  (master.cpp compiled with the new logic); releases build 28/build 29 out, feeds rolled forward.
  Not exercised on hardware: an actual held key sending after its delay (needs the bench deck).

**UI track resumed (2026-12-20, build 26/build 27):** (a) deep links — `app/routing.ts`
  (hashToken/stepHash/resolveHash) + App wiring: hash applied once on start, mirrored with
  history.replaceState on every step change, hashchange listener, and the last step remembered in
  localStorage `rebelldeck.route` so a fresh window reopens there (build 27); `tests/ui-routing.test.cjs`
  in the suite (compile via esbuild like ui-workspaces). (b) OBS page finished — diagnostics is now
  `ObsDiagnosticsPanel` rendered inline in an "OBS link diagnostics" card toggled by the existing
  "OBS Link & diagnostics" button (no modal; the dialog frame remains for the Deck Settings path);
  both outputs are `ObsOutputsPanel` tabs inline under the mapping editor ("Preview both outputs"
  heading kept); App no longer mounts ObsOutputsDialog. (c) App.tsx partial split — pure model
  helpers moved to `app/model.ts` (matchesConfigPath, firmwareIgnores, PinUse/collectPinUses/
  findPinConflicts, mergeOntoDefaults, buildWiringSheet, ValidationState/cleanValidatorMessage,
  display/i2c/voltage/pixel/rotation consts); App.tsx 2856 → ~2676 lines, the step JSX bodies and
  build/flash handlers stay (tests recovery-build/deck-settings/titlebar slice App.tsx around
  those). (d) VM verified on Debian 12: build 27 opens on Architecture first (no route stored),
  clicking the OBS tab lands on OBS 7/10; the outputs show as inline tabs "obs-midi-mg profile /
  WebSocket bridge config" with "Connected to OBS — targets resolved to UUIDs"; clicking
  "OBS Link & diagnostics" renders the diagnostics card inline (a parity row "Filters · Custom
  Filter Settings Changed Output — poll via GetSourceFilter — available on this OBS" visible at
  the bottom of the panel above the obs-midi-mg profile card); quit + relaunch reopens on OBS
  (7/10) with OBS 29.0.2 still connected and Configuration valid. Both released (build 27 latest,
  feeds on build 12-26 rolled forward). Still open in the U track: the rest of the App.tsx split
  (workspace components), and U2's deck drawing as a click-to-navigate surface.

**Visual pass + migration test on the VM (2026-12-20, build 25):** (a) Live Hardware Preview at
  1280x800: board cards were content-height inside the row so the GPIO box painted over them;
  fixed by bounding cards (flex column wrapper min-h-0, card h-full min-h-0 overflow-hidden,
  component list min-h-0 overflow-y-auto, summary shrink-0) — VM screenshot confirms clean
  layout. (b) Migration exercised with a REAL Electron profile: ran legacy
  RebellDeck-Configurator-3.0.0-build12.AppImage on the VM, picked WebSocket direct + Single Pico,
  quit; wiped Tauri data (kept toolchain); build 25 first-run dialog listed Configuration
  “RebellDeck_v2” (single_pico) + Transport OBS WebSocket; Import switched the app to Single Pico
  and transport websocket; obs-mapping.json copied; migration.json sources [obs-mapping.json,
  app-settings.json, configuration]. (c) README: legacy Electron paragraph corrected (no longer
  updates), v2 "roadmap" section rewritten as "What changed since version 2", What's New build 25
  entry added, build 11 dropped to keep three; docs/RELEASE-NOTES.md gained a 3.0 entry.
  Remaining before v4.0.0: bench items (flash both boards from Tauri app; deliberately broken
  update rollback), macOS Hackintosh pass/screenshots, U-track leftovers (App.tsx split, hash
  routing, OBS diagnostics dialog absorption, outputs tabs, deck-as-navigator), promote release
  out of prerelease.

**Linux OBS on the VM (2026-12-20, build 23/build 24):** installed OBS 29.0.2.1 + obs-websocket 5.1.0
  from Debian's archive and ran the live table against it. Findings: (1) obs-websocket 5.1.x
  ignores plugin_config/obs-websocket/config.json — its settings live in global.ini [OBSWebSocket]
  (FirstLoad/ServerEnabled/ServerPort/AlertsEnabled/AuthRequired/ServerPassword); the plugin source
  shows Config::GetConfigStore = obs_frontend_get_global_config(). Discovery now falls back to that
  section when config.json is absent (build 24, parse_legacy_global_ini, 2 unit tests) and reports
  "found" with no config.json present. (2) selftest snapshotted at phase=connected before the first
  fetch returned → nulls on a slow box; build 23 waits for obs.version + 500 ms. (3) GUI OBS page on
  the VM: "Connected · OBS 29.0.2 · obs-websocket 5.1.0", "1 scene · 1 source · program: Scene",
  status bar "OBS 29.0.2 · no transport chosen". Report (build 24): connected, discovery found,
  port 4455, availableRequests 141 (OBS 33: 151), scenes 1, programScene "Scene", sources 1,
  eventsTotal 0, feedback.connected true controlled 0, validation ok via toolchain python, midi
  identity error (no deck; "Midi Through" port present). Both released with feeds rolled forward.
  Not exercised: live events/bridge bindings on Linux (needs a mapped deck or a second scene).

**v3.0.0-build22 + VM verification (2026-12-19):** added `--version`/`-V` (prints version, exits
  before GTK init — needed because headless `--version` of build 21 panicked at "Failed to initialize
  GTK"). VM access resolved: the VM is at **192.168.2.4** (not .7), user jarvis. What was done on
  the VM for testing: installed `xdotool`, `scrot`, `python3-venv`; enabled SDDM autologin
  (`/etc/sddm.conf.d/10-autologin.conf`, Session=plasma → X11) so the GUI could be driven over
  SSH; set kscreenlockerrc Autolock=false/Timeout=0 (Plasma 5.27 still locked once — the screen
  lock prompt is unlocked by xdotool type + Return). Verified on the VM: (a) AppImage build 21 →
  build 22 updater: after "Restart and install" the AppImage file at the same path was rewritten to
  the build 22 bytes (sha256 29fbf440… = release asset), pid changed 2153 → 3685, window shows
  3.0.0-build22, profile kept; (b) .deb build 21 → build 22: KDialog askpass "Enter your password to
  install the update:", dpkg Version 3.0.0-build21 → 3.0.0-build22, `/usr/bin/… --version` →
  3.0.0-build22, app restarted itself; (c) toolchain: ensureToolchain created
  ~/.local/share/com.rebelldeck.configurator/toolchain (platformio 6.2.0, jsonschema 4.26.0,
  toolchain.ready) → notice gone, status bar "Configuration valid"; (d) `--selftest` needs an X
  display on Linux (GTK init panics headless, exit 101): validation ok:true, python =
  …/toolchain/bin/python3, obs unavailable (no OBS on the VM), midi identity error (no deck).
  Release v3.0.0-build22 (10 assets, 7-key feed); feeds build 12/17/18/19/20/21 roll forward.
  Note: AppImage update rewrites the file in place and keeps its filename (build 21 name now
  contains build 22 bytes); a fresh download has the proper name.

**v3.0.0-build21 — Linux/macOS updater did not restart after install (owner, VM):** Tauri's
  `Update::install()` on AppImage/deb/mac replaces files on disk and returns — no relaunch (Electron
  `quitAndInstall` did it; NSIS on Windows still exits the app and relaunches itself, so Windows was
  fine). `update_install` now publishes `restarting` and calls `app.request_restart()` on
  `#[cfg(not(windows))]` after a successful install. UpdateDialog gained a `restarting` state, the
  install button awaits install(), copy now says the update signing key (not latest.yml) and drops
  "About 105 MB"; tests/update-flow.test.cjs assertion updated to the new wording (first CI run
  50537960054 was red on it; 50538640116 green). Release v3.0.0-build21 (10 assets, 7-key feed);
  feeds on build 20/19/18/17/12 roll forward. VM 192.168.2.7: ping ok, 3389 open (krdp), TCP 22
  times out from the dev box — SSH not reachable yet; asked owner to enable openssh-server / allow
  port 22. Verified locally: cargo check, typecheck, npm test, CI all green; Linux restart behaviour
  to confirm on VM.

**v3.0.0-build20 — Linux/macOS generator needs jsonschema (2026-12-19):** after the AppImage env
  fix the system python3 ran and reported "jsonschema not installed" — Debian's python3 has no
  jsonschema package; Windows was fine (bundled runtime). Fix in the renderer: `ensureToolchain(paths,
  say)` replaces the ad-hoc python choice at all three generator call sites (live validation,
  handleBuild, handleRecovery): Windows → bundled runtime; Linux/macOS → private venv
  userData/toolchain (created once via `python3 -m venv` + `pip install --upgrade platformio
  jsonschema`, stamped with toolchain.ready; single-flight promise shared with resolvePlatformIO
  which now delegates to it). Selftest prefers userData/toolchain/bin/python3 when it exists.
  Requires python3-venv on Debian. Renderer rebuilt; Electron package version stays build 12 (legacy).
  CI 50535353077 green; release v3.0.0-build20 (10 assets, feed via make-release-feed = 7 keys);
  feeds on build 12/17/18/19 roll forward to build 20. Verified on Windows: typecheck/build, npm test,
  cargo tests; Linux behaviour for the owner to confirm on Debian 12.

**Linux .deb updater fix (2026-12-19, feed only):** owner's deb install of build 18 showed
  "invalid updater binary format" after downloading. Cause: Tauri's updater picks the manifest entry
  `{os}-{arch}-{installer}` (e.g. `linux-x86_64-deb`) first and falls back to `linux-x86_64`; the
  bundle marker is compile-time (deb binary → install_deb verifies a .deb and runs dpkg via pkexec;
  AppImage binary → install_appimage verifies ELF/gz). Our feed had only `linux-x86_64` pointing at
  the AppImage, so a .deb install downloaded the AppImage and refused it. Fix: feed now carries all
  installer-specific keys — windows-x86_64-nsis, windows-x86_64, linux-x86_64-appimage,
  linux-x86_64, linux-x86_64-deb (.deb + .deb.sig), darwin-aarch64-app, darwin-aarch64 — and
  `v4/scripts/make-release-feed.mjs <version> <tag> <assets-dir> [out]` builds the complete feed
  from the collected release assets (verified byte-identical keys/urls/sigs to the uploaded one).
  Uploaded to releases build 19, build 18, build 17, build 12 (each URL checked: deb key present).
  Windows updater confirmed working by the owner (build 18 → build 19). Debian .deb update install
  (pkexec password prompt) still to be confirmed by the owner.

**Hotfix v3.0.0-build19 — AppImage broke the generator (owner's Debian 12 test, 2026-12-19):**
  banner "Python path configuration:". Cause: the Tauri Linux AppImage wrapper (`AppRun.wrapped`,
  linuxdeploy) exports `PYTHONHOME=<mount>/usr/`, `PYTHONPATH`, `PATH`, `LD_LIBRARY_PATH`,
  `XDG_DATA_DIRS`, `PERL5LIB`/`QT_PLUGIN_PATH`/`GTK_*` pointing into the mount (seen via `strings`
  on AppRun.wrapped extracted with 7-Zip from the AppImage) — children inherit it, so system
  `python3` looked for its stdlib in the mount and died in init with "Python path configuration:".
  Fix in `run_process`: `sanitize_appimage_env` (Linux only) — if APPIMAGE or APPDIR set, drop
  PYTHONHOME/PYTHONPATH/PYTHONSTARTUP/PYTHONUSERBASE/PYTHONDONTWRITEBYTECODE/PERLLIB/QT_PLUGIN_PATH/
  GSETTINGS_SCHEMA_DIR and filter mount entries out of LD_LIBRARY_PATH/PATH/XDG_DATA_DIRS/
  GI_TYPELIB_PATH/GIO_MODULE_DIR/GTK_PATH; applied before explicit options.env. Linux unit test
  `appimage_env_tests::appimage_wrapper_variables_are_stripped` passed in CI (14 tests on Linux
  run 50531968752). Released v3.0.0-build19 (10 assets); feeds on build 12/17/18 roll forward.
  The .deb was never affected. Still unverified by the owner on Debian: build 19 AppImage selftest.

**Hotfix v3.0.0-build18 — the CI-built Windows installer had a broken bundled Python (2026-12-19):**
  owner's screenshot: "jsonschema not installed". Root cause: `.gitignore`'s `*.py[cod]`, `build/`
  and `.vscode/` had kept 33 payload files of `configurator/build-resources/runtime/python` out
  of git (every top-level `.pyd` incl. `_ctypes`/`unicodedata`/`_ssl`, pip's
  `_internal/operations/build/*`, PlatformIO's `tpls/vscode/.vscode/*.tpl`) — present in the local
  working tree (local builds fine) but absent in a fresh CI checkout, so the CI-staged runtime was
  1482/1515 files and the embedded python could not import jsonschema (also `import attr` →
  unicodedata). Fix: .gitignore negations `!configurator/build-resources/runtime/` + `/**` followed
  by re-ignoring `runtime/**/__pycache__/` and `runtime/**/*.pyc`; the 33 files are committed
  (`f7ad4e9`); `git archive` count = 1515 files / 24 .pyd. Verified: installing the CI build 18
  Setup (17,456,101 bytes vs build 17's 16,371,083) gives 21 .pyd in runtime/python and `--selftest`
  validation ok code 0 with the bundled python. Released v3.0.0-build18 (10 assets); the
  tauri-latest.json asset on v3.0.0-build17 AND on v3.0.0-build12 now advertises build 18 (URLs on
  the build 18 tag) — verified: installed build 17 update_check → available 3.0.0-build18.
  Lesson: a fresh-checkout resource count check belongs in CI (`stage-resources.mjs` could compare
  against expected) — never trust "works locally" for ignored payload.

**T6 — the default switch (2026-12-19), Tauri 3.0.0-build17:** the Tauri build is the app now.
  CI collects each platform's bundle into `v4/dist-tauri/` under its release name
  (`RebellDeck-Configurator-Setup-<v>.exe`, `…-<v>-x86_64.AppImage/.deb`, `…-<v>-aarch64.dmg`,
  `…-aarch64.app.tar.gz`, each with `.sig`; the Windows job still writes `tauri-latest.json`).
  Tauri version 3.0.0-build17, updater endpoint moved to the `v3.0.0-build17` release feed.
  README: "Installing the app" is Tauri-first (Windows exe, Linux deb/AppImage, macOS Apple-silicon
  dmg), the Electron build is documented as the legacy download at v3.0.0-build12 with its own
  latest.yml; new "What's New in v3.0.0-build17". Release `v3.0.0-build17` (prerelease) carries the
  Tauri assets for Windows/Linux/macOS + the three-platform feed; Electron 3.0.0-build12 stays as
  the legacy release. The Electron app (configurator/ package, build 12) is no longer bumped; the
  Tauri version is the app version from here on. **Released:** CI run 50520986279 green,
  release v3.0.0-build17 (prerelease, tag pushed) with 10 assets — Setup exe + .sig (15.6 MB),
  AppImage 81.5 MB + .sig, .deb 7.1 MB + .sig, aarch64 dmg 5.6 MB, app.tar.gz + .sig, and the
  three-platform tauri-latest.json (URLs on the v3.0.0-build17 tag). Verified by installing the
  release exe: version 3.0.0-build17, OBS connected 33.0.3, update_check → current. The old v3.0.0-build12
  release keeps the Electron + Tauri-preview assets; its tauri-latest.json still points at build 16
  so Tauri previews update to build 16 and then, via the new endpoint, to build 17.

**`--selftest` headless report (2026-12-19), Tauri 3.0.0-build16:** a command-line flag that
  starts the shell hidden, waits up to 20 s for OBS, asks the deck identity, runs the generator over
  the shipped config (`python3` on Linux/macOS, bundled runtime on Windows), writes JSON to the
  given path (or data_dir/selftest.json) and exits — the Debian 12 live table becomes one command
  (docs/DEBIAN-LIVE-TABLE-v4.md). Measured on Windows: version build 16, obs connected 33.0.3/5.7.6
  151 requests 5 scenes Lobby 27 sources, feedback owner true connected 14 controlled notesSent 14,
  bridge 24 bindings (mapping file loaded at launch), midi identity 2.8.1 rev 176796324, validation
  ok code 0 via bundled python. CI rebuilt build 16 for all three platforms (run 50518763130 green) and the release assets were replaced:
the Tauri build 16 set (Setup exe + .sig, Linux AppImage/.deb + sigs, macOS dmg/app.tar.gz + sigs,
three-platform `tauri-latest.json`) is on v3.0.0-build12, build 15 Tauri assets removed. The Debian 12
run is now one command for the owner: install the .deb (or run the AppImage), then
`rebelldeck-configurator --selftest /tmp/rd-selftest.json` and paste the JSON.

**v4 folded into the repository + CI (2026-12-19):** the separate Rust project moved to `v4/`
  (history stayed in the old local repo; `target/`, `keys/`, `src-tauri/resources/` gitignored);
  `frontendDist` now points at `../configurator/out/renderer` (no `ui/` copy), staged resources
  script + mapping tests use in-repo paths (`../../tests/fixtures/vectors/…`, `../../contract/…`).
  Found while moving: the Rust vector tests had been silently *skipped* before because the old
  sibling-relative path was one level too high — `vectors_path()` now asserts the file exists; and
  the exporter wrote `required: f.required !== false` for fields where TS uses truthiness, so
  `min`/`max` were wrongly marked required (36 of 37 actions rendered before; fixed to
  `Boolean(f.required)`, vectors regenerated, all 13 Rust tests pass against them).
  Platform overrides `tauri.linux.conf.json` / `tauri.macos.conf.json` drop the Windows runtime
  resource (and macOS adds `icons/icon.icns`, generated); base `bundle.createUpdaterArtifacts`
  true. New CI jobs `tauri-windows` (nsis, signed, writes `tauri-latest.json` via
  `v4/scripts/make-feed.mjs`), `tauri-linux` (deb + appimage on ubuntu-22.04 with webkit2gtk-4.1),
  `tauri-macos` (app + dmg on macos-latest) — each builds the renderer, stages firmware +
  resources, runs `cargo test`, builds, uploads artifacts. Secret `TAURI_SIGNING_PRIVATE_KEY`
  set from the local key. CI fixes along the way: Windows/macOS runners had no python `jsonschema`
  for export-defaults (setup-python + pip install), `alsa-sys` needs `libasound2-dev` on Linux, and
  the runtime resource must live ONLY in `tauri.windows.conf.json` (platform configs merge into
  the base — a linux override listing fewer resources does not remove one; the base conf lists
  resources without runtime, the windows conf adds it). **Run 50513727806 green: all three Tauri
  jobs built** (Windows NSIS 16 MB signed + feed, Linux AppImage 82 MB + .deb 7 MB, macOS aarch64
  dmg 5.7 MB + app.tar.gz). Artifacts uploaded to release v3.0.0-build12 as
  `RebellDeck-Configurator-Tauri-3.0.0-build15-{x86_64.AppImage,x86_64.deb,aarch64.dmg,aarch64.app.tar.gz}`
  with their `.sig`, the CI-built Windows setup (clobbered over the local one), and a three-platform
  `tauri-latest.json`. The old sibling "RebellDeck-Configurator Rust" directory was moved into v4/
  (its local git history stays in the reflog of the removed .git — commits 44885de…c8035a8).

**Update flow in the Tauri shell (2026-12-19):** `tauri-plugin-updater` v2 wired in: plugin init,
  `updater:default` capability, `plugins.updater` in tauri.conf (minisign pubkey, endpoint
  https://github.com/RebellGamesGR/.../releases/download/v3.0.0-build12/tauri-latest.json — note the
  org is **RebellGamesGR**, double l; a one-letter typo gives "Could not fetch a valid release JSON"),
  windows installMode passive. Commands update_state/check/download/install replace the stubs with
  the Electron state machine: idle → checking → available{version} | current{version} | error{message}
  → downloading{percent} (throttled per whole percent) → ready{version} → install (NSIS runs and the
  app exits/relaunches). Events on `update:state`; `describe_update_error` maps network / signature
  / 404 / first line ≤240 chars. Signing: `npx @tauri-apps/cli@^2 signer generate --ci -w keys/tauri-signing.key -p ""`
  (keys/ gitignored — CI will need TAURI_SIGNING_PRIVATE_KEY as a secret), sign with
  `npx tauri signer sign -f keys/tauri-signing.key -p "" <installer>` → .sig goes into the feed's
  platforms.windows-x86_64.signature. Feed asset `tauri-latest.json` + installer live on release
  v3.0.0-build12. **Measured live:** installed 3.0.0-build14 → check → events checking, available
  3.0.0-build15 → download → 0..100% (204 events because a second listener was registered), ready →
  install → installer replaced the exe and relaunched it → ProductVersion 3.0.0-build15, config
  5,577 bytes and 24 bindings / 14 feedback controls kept, check → current 3.0.0-build15.
  Pitfall: in Python never `open(p,'w').write(open(p).read()...)` — the w-open truncates first (it
  emptied Cargo.toml once; `git checkout -- src-tauri/Cargo.toml` restored it, then re-add the
  updater dep if the checkout predates it). UpdateDialog still says "About 105 MB" (Electron copy).

**App icon (2026-12-19):** replaced the old cyan list glyph with a control-surface icon — dark
squircle, 2×2 keypad pads (top-left and bottom-right lit cyan→violet, the diagonal reading as a
control mapped to its lamp) and one wide fader with a pale knob. Generated with Pillow at 1024
(supersampled) into Electron `build-resources/icon.{png,ico}` and Tauri `icons/{32x32,128x128,
128x128@2x,icon}.png + icon.ico`; tauri.conf.json lists the whole set.

### T3 — Bridge and feedback in Rust (≈2–3)

- `mapping` + `bridge` + `feedback` ported with vector tests (`cargo test` reading the same JSON).
- GTK/WebKitGTK build on the Debian box, native MIDI on (T0 crate).
- Gateway: the A2/A3 scripted live checks

  | Check | Expected |
  | --- | --- |
  | Fader 5 mid-travel | Music −26.22 dB → −29.8 dB, restored to −26.22 |
  | Button 5 press (Music) | Music muted; LED note `button.4 on — source Music muted` in the log; telemetry `leds=010000`; press again → `000000` |
  | Keypad scene key | Game → Lobby → Game; notes emitted on the key's own number, 127 on / 0 off |
  | Multi-keypad LED state | recording + pause → both notes 127 through a pause, pause note back to 0 on resume, record stays 127 until stop |
  | Transport handoff | switch to MIDI → owner false, 0 notes; back → repaint |
  | Hidden window | mute changed in OBS while hidden → note logged, window never shown |

Gate: the table passes on the Tauri Windows build and the Tauri Linux build with the real deck.
Any row failing is a parity bug, not a known difference.

### T4 — Firmware plumbing on the Tauri shell (≈1.5–2)

- `firmware` group: generator spawn against the bundled python (`resources/runtime/python` on
  Windows; system python3 / venv `toolchain` on Linux), `firmware:prepareBundled`, PlatformIO
  resolve identical to today's `resolvePlatformIO`, build & flash sequence (master then slave),
  UF2 mounting detection (drive letters on Windows, `/Volumes/RPI-RP2` on macOS, `RPI-RP2` block
  device / udisks path on Linux), output streaming, live view from the native MIDI feed,
  device report over SysEx.
- `process:spawn` becomes a Rust command with the same `{code, stdout, stderr}` answer and the
  same `process:stdout/stderr` events, so the renderer's Build & Flash code needs no rewrite.

Gate: Build & Flash of the current config from the Tauri app produces both UF2s and flashes both
boards over BOOTSEL; Live View shows the keys the dashboard sees; device report reads identity;
`firmware` version check passes after flashing 3.0.5.

### T5 — Packaging, updates, migration (≈1.5–2)

- Bundles: Windows NSIS + MSI; Linux AppImage and deb (webkit2gtk-4.1, libayatana-appindicator or
  GTK status icon fallback — record the distro deps in the README); macOS dmg comes with C's runner.
  Windows WebView2: runtime present on Win11; offer the evergreen bootstrapper for old Win10.
- Update logic in Rust (not `tauri-plugin-updater` — it requires signed updates; ours are not
  signed): read `latest.yml` / `SHA256SUMS` from the release, download with progress, verify the
  SHA-256, run the installer silently (NSIS `/S`), keep the previous installer, mark
  `pending-start`, and if two launches fail offer the previous version. This is B's logic once,
  in one place.
- **Data migration.** Before T5, ship one Electron 3.x point release that also writes
  `userData/rebelldeck.config.json` (the active config) beside the existing files. The Tauri app
  on first run reads that file, `app-settings.json` and `obs-mapping.json`; if absent it offers
  "Import configuration…" (the file the Export button already produces). Chromium's LevelDB is
  never parsed.
- Installer: Tauri NSIS installer uses a different app id — migrate the user's data, remove the
  Electron install (or let the user keep both during the transition), keep the desktop shortcut name.

Gate: a 3.0.x install on the user's Debian box updates/installs to the Tauri build with its
config; a deliberately broken build rolls back to the previous one without editing anything.

### T6 — Make it the default, keep the way back (≈1)

- Tauri becomes the release asset on Windows and Linux for a `-tauri` preview channel; Electron 3.0.x
  stays published as fallback for one release cycle and the README says so.
- Collect findings from the user's real Debian install and Hackintosh; fix; then Electron assets
  are dropped from the next release and `legacy/` is deleted with the last tag that contains it.

Total estimate: **8–11 sessions**, most of it T2–T3. If T2 stalls on WebKitGTK rendering, the
escape hatch is already allowed by the architecture: ship Tauri on Windows (WebView2) and keep
Electron on Linux until the renderer is clean under WebKitGTK — the same renderer source, two
shells, chosen per platform at packaging time.

---

## 5. Risk register

| Risk | Where it bites | Mitigation |
| --- | --- | --- |
| Web MIDI missing in WebKitGTK | Linux MIDI | T0 native MIDI first, inside Electron |
| WebView CSS/JS differences (scrollbars, `backdrop-filter`, `color-mix`, font metrics, `structuredClone`, ResizeObserver quirks) | the UI | WebKitGTK is the reference for the renderer gate; visual check on the Debian box each U phase; avoid bleeding-edge CSS |
| Two definitions of the mapping drift | actions, LEDs, labels | golden vectors from TS run in `cargo test`; differential random harness in CI |
| obs-websocket auth/Hello details differ in Rust | connection | captured frames as fixtures; live check on 33.0.3 every phase |
| Tray differences (Wayland, macOS menubar) | close-to-tray, menu | window close handler independent of the tray; tray optional where the platform refuses; test on Debian GNOME |
| Unsigned updates vs Tauri's signed updater | auto-update | own updater module (§T5), SHA-256 from the release, honest dialog |
| Installer size still ~60 MB because of python runtime | expectation | measured in §1; optionally slim the runtime later (separate decision) |
| User data loss across the switch | config, mapping, settings | config JSON mirror written by a 3.x Electron release; import fallback; never parse LevelDB |
| Regression while both shells exist | everything | one renderer source, one platform interface, one vector fixture set, the 30+ suites gate every commit |
| GitHub Actions limit blocked CI (resolved: repo public since 2026-12-19, CI green again) | verification | all phases are locally verifiable on Windows + the Debian box; CI re-runs them when it returns; macOS waits for the runner |

---

## 6. Track U — the UI reorganisation

### What is wrong today

The app is a linear wizard of **14 steps** in five sidebar groups (Setup, Components, Master
settings…, Slave settings…, Finish) with these facts from the code:

- Settings that belong to different jobs share one "Advanced" step: I²C, MIDI mapping, feature
  flags **and the OBS Mapping editor** (its 28 control rows, LED pickers, import panel and the
  "Preview both outputs" button) all live in it.
- OBS is spread over four places: the Advanced step (mapping), the "OBS Link" dialog (connection
  + feedback diagnostics), the "OBS Outputs" dialog (both outputs preview), and the first-run
  transport question. The user changes transport, mapping and diagnostics in three different
  places.
- The footer alone carries Export, Import, Wiring, OBS, undo, redo, Pin Editor and Deck Settings;
  the top bar carries step count, four text sizes, Preview and the version.
- The "next/back" wizard forces a path: someone who only wants to change one key's OBS target has
  to pass through Architecture and Components to reach the row.
- The deck has a live visual (LiveView, preview mock) but it is a destination at the end of the
  wizard, not a way to navigate.

### Target information architecture

Four workspaces, a persistent status bar, a project bar for file-level actions. The guided wizard
survives only as an optional first-run checklist.

```
┌ status:  RebellDeck 3.0.0   ● OBS connected · 33.0.3 · WebSocket bridge   ● Deck: RebellDeck v2 (fw 3.0.5)   [Deck Settings] [Updates]
├ workspaces ──────────────────────────────────────────────────────────────────────────────────────
│  DECK        (what the hardware is)
│    Architecture · Boards & components · Pins & wiring (Pin Editor inline + diagram) · Templates
│  CONTROLS    (what the controls do on the deck)
│    Display · Encoder · Master faders · Slave faders · Buttons · Keypad & map · Discrete LEDs ·
│    WS2812 colours · MIDI notes/CC table      — with the deck mock always visible, click = select
│  OBS         (one page, everything OBS)
│    Transport (MIDI / WebSocket) · Link & diagnostics · Mapping (28 rows) · LEDs per key ·
│    Import obs-midi-mg profile · Both outputs preview · Connection/Feedback cards
│  BUILD       (make it real)
│    Validation summary · Build & Flash (both boards) · Live View · Device report & firmware version
├ project bar:  Open · Save · Export config · Import config · Undo · Redo        validation chip ✗ 2  →
└
```

Design rules for the rebuild:

1. **One page per noun.** If it is about OBS it is on the OBS page; if it is about a pin it is
   on the Deck page. Dialogs are for one-shot confirms and pickers (Pin Editor dialog, Update,
   About, First Run), not for whole surfaces (OBS Link/OBS Outputs fold into the OBS page as
   cards/sections).
2. **Select on the deck.** The mock/live view becomes the navigator: click a key → its control
   row in Controls or its OBS mapping row opens. Same component reused in both workspaces.
3. **Progressive disclosure.** Rare settings (I²C frequency, calibration thresholds, reset
   modes, advanced MIDI fields) sit behind "Advanced" disclosures within their own card, not in
   a global drawer.
4. **State is visible before it is asked.** Status bar: app version, OBS link (owner state,
   transport), deck on USB with firmware build. The same strings the tray uses (one source in
   the shared layer).
5. **Validation is an address.** The validation chip lists errors; each item scrolls/focuses the
   field. No "jump to step and hunt".
6. **One primary action per view.** Deck: nothing (autosaved). OBS: "Apply & repaint" only when
   needed. Build: "Build & Flash Both Boards".
7. **Consistent density.** One size scale (fix the 9 px keypad text and the two contrast failures
   from D as part of U2); the UI scale control stays, moved into Deck Settings → Appearance.
8. **First run is a checklist,** not a mode: Architecture → Components → Controls → OBS →
   Build. Once past it the checklist collapses to a 5-dot progress indicator.

### U phases (renderer-only, do them in Electron now)

- **U0 — foundations (≈1):** `platform.ts` adapter (T1's renderer half); split `App.tsx` into
  `app/AppShell.tsx` + `workspaces/{Deck,Controls,Obs,Build}/*` + `state/useConfig.ts` +
  `state/useOBS.ts`; routing by workspace (no wizard gate; wizard state only for first run).
  URL-less, hash-based so a reload lands on the same workspace. No visual redesign yet; tests:
  component render smoke via the existing suite pattern + grep tests.

**Progress (first slice, 3.0.0-build7):** `lib/platform.ts` is the renderer's one shell door
(hooks `hasShell()` for the download fallback; every `window.electron.*` call in `App.tsx` and the
four dialogs that had one replaced by `platform.*`; `lib/midi.ts` and `lib/download.ts` on it too).
`app/workspaces.ts`: `workspaceOf(stepId)` → `deck|controls|obs|build` (`arch`,
`master_components`, `slave_components` → Deck; `master_*`/`slave_*` settings → Controls;
`advanced` → OBS until U1; `build`, `live` → Build) and `stepsInWorkspace()`. `App.tsx` sidebar
has a four-tab `tablist` (aria-label `Workspace: <label>`), a hint line and only the active
workspace's steps; clicking a tab jumps to its first step. `tests/ui-workspaces.test.cjs` (pure
map tests, the no-`window.electron`-leak grep, preload-channel wrapping, sidebar pins);
`tray-mode.test.cjs` updated for the adapter. Measured live: tabs read Deck → nav
Architecture/Master Components/Slave Components; Controls → 8 settings steps; OBS → Advanced with
the OBS Mapping card; Build → Build & Flash + Live View; screenshot `shot-u0-workspaces.png`.
**Still to do for U0's "split"**: `App.tsx` is still one 2800-line file — the named module split
(`AppShell`, `state/useConfig`, `state/useOBS`, per-workspace files) and hash routing are not
done yet; the steps render exactly as before.
- **U1 — the OBS page (≈1–1.5):** fold `ObsMappingEditor`, `ObsOutputsDialog`, the OBS Link and
  Feedback cards from `ObsDiagnosticsDialog` into one page with three sections (Connection &
  transport, Mapping, Outputs preview & diagnostics); import panel stays at the top of Mapping;
  both output previews become tabs instead of a modal.

**Progress (3.0.0-build8):** `components/ObsWorkspace.tsx` is the OBS page, reached as its own
step (`id: 'obs'`, label OBS, order 12 of 15) in the OBS workspace. Three cards: **OBS Link**
(live status pill "Connected · OBS 33.0.3 · obs-websocket 5.7.6", transport label, scenes /
sources / program scene, deck-MIDI line from `deckInput`, Refresh, the diagnostics dialog button),
**OBS Mapping** (the editor + Preview both outputs + the WebSocket listening note) and
**obs-midi-mg profile** (export toggle, profile name, scene collection, explanation). The OBS
sections were removed from Advanced, which is now the last step of the Controls workspace
(project metadata, I²C, presets, MIDI mapping, USB identity, features). `workspaceOf('obs') →
'obs'`, `workspaceOf('advanced') → 'controls'`. `tests/ui-workspaces.test.cjs` pins the page and
the removal. Measured live: OBS page showed the connected status, "5 scenes · 27 sources ·
program: Lobby", "Listening to the deck on RebellDeck v2" (sidecar); Advanced showed Feature
Toggles and I²C and no OBS Mapping; screenshot `shot-u1-obs-page.png`. **Still open in U1:** the
diagnostics dialog is still a dialog (linked from the link card, not absorbed), the footer still
carries the OBS / OBS Outputs / OBS Link shortcuts, and the both-outputs preview is still a
dialog rather than tabs on the page.
- **U2 — deck as navigator, status bar, checklist (≈1–1.5):** deck mock as selection surface;
  status bar fed by trayInfo + obs status + device report; first-run checklist; validation chip
  with jump-to-field; fix the three contrast failures; keypad map shows imported actions
  (the D item).

**Progress (3.0.0-build9, first part):** `components/StatusBar.tsx` at the bottom — version,
OBS link + transport (from `obsSnapshot`/`transportInfo`), deck (device report firmware, else
`deckInput` ports, else "not checked"), and a validation chip (error → "Configuration invalid —
click to see", scrolls to `#validation-banner`; ok → "Configuration valid"; idle/checking/
unavailable states). Body layout is now a column (main row + status bar; `titlebar-clearance`
test updated for the `flex-col` class). Footer cleanup: the duplicate OBS Outputs and OBS Link
buttons removed (both live on the OBS page). D contrast fixes: preview unused pin numbers use
full `text-muted-foreground` (was /50), sidebar group headings full muted (was /70), KeypadMap
`text-[10px]` (was 9). Measured live: bar read "RebellDeck 3.0.0-build9 · OBS 33.0.3 ·
WebSocket direct · RebellDeck v2 on MIDI · Configuration valid"; footer list = Export, Import,
Wiring, OBS, undo, redo, Pin Editor, Deck Settings; screenshot `shot-u2-statusbar.png`.
**Progress (3.0.0-build10, second part):** `app/checklist.ts` — `checklistItems(input)` derives
four ticks from the configuration (deck always; controls = master and, on a dual deck, slave
components enabled; obs = transport chosen and, in WebSocket mode, at least one binding; build =
a finished build or the identity read answered) plus `checklistProgress`; `components/
OnboardingChecklist.tsx` renders "Get started · N of 4 done", each row a button that jumps to its
workspace via `goWorkspace`, Hide persisted in `localStorage['rebelldeck.checklist.hidden']`;
`App.tsx` shows it above the validation banner only while something is unticked. `KeypadMap.tsx`
now prints each key's OBS action (from `mappingOf`/`bindingFor` + `actionLabel` + target name)
under the key header, `data-testid="key-N-action"`. Tests in `ui-workspaces.test.cjs` section 6.
Measured live: checklist read "Get started 3 of 4 done", clicking "Set up your controls" landed on
Controls; the keypad step showed 12 captions — "Recording · Recording Status", "Recording · Pause
Status", "ReplayBuffer · Save Replay Buffer", "Streaming · Streaming Status", "Scenes · Switch
Scene — Lobby/Chat/Game/Recording", "Hotkeys · Activate Predefined Hotkey — Soundboard:
'AGHHHHHH!'". Screenshot `shot-u2-keypad-checklist.png`.
**Still to do in U2:** the deck drawing as a click-to-navigate surface (the mock lives in a
preview side panel; its click selects a board for the preview, not a step).
- **U3 — carried into Tauri:** visual gate on WebKitGTK at the Debian box; adjust CSS only where
  WebKit differs; screenshots attached per workspace.

U can start today because it touches no backend. It should land before T3 so the port and the
reorganisation do not overlap in the same files.

---

## 7. Order of work and decision gates

1. **U0** (now, Electron) — adapter + workspaces split. Gate: all suites, UI unchanged in
   screenshots except navigation.
2. **T0** (now, Electron) — native MIDI sidecar behind a flag. Gate: bench telemetry equal to
   Web MIDI; this also unblocks Linux CI tests.
3. **U1 + U2** — OBS page and deck-as-navigator. Gate: the OBS flow (connect → map → lamp) done on
   the OBS page alone; screenshots.
4. **T1** — contract + vectors. Gate: vectors committed, contract tests in the chain.
5. **T2 → T3** — Tauri shell + bridge/feedback on Windows, then Debian. Gate: the A2/A3 live table
   on both.
6. **T4** — build/flash/live/device report on Tauri. Gate: flash both boards from the Tauri app.
7. **U3** — WebKitGTK pass.
8. **T5 → T6** — release plumbing, migration, default switch. CI is available again (repo public,
   2026-12-19), so CI-backed Linux/macOS Tauri bundles and the updater can follow the migration.
   assets: tag v4.0.0-build1 from the tagged commit, Linux AppImage/deb, macOS dmg via C.

Things to decide when we get there, not now: whether the updated Linux python runtime stays
bundled or resolves to system python3; whether the Rust MIDI sidecar remains a separate process
in Tauri or becomes a crate linked into the shell; whether v3.0.x's Electron release is re-tagged
as LTS fallback.

---

## 8. Acceptance for v4.0.0

- Windows and Linux installers built from the tagged commit by CI; sizes recorded (target ≤ 70 MB
  installer, unpacked ≤ 150 MB).
- On the user's Debian 12 box and the Windows dev box, from a clean install: the app starts in the
  tray, asks the transport question, connects to live OBS 33.0.3 over WebSocket with auth, takes an
  imported obs-midi-mg profile, flashes both boards, and the deck's keys/lamps work — measured with
  the same scripted checks as A2/A3.
- The 30 app suites' equivalents (`cargo test` + the renderer suite + vectors contract) are green
  in CI, and the firmware suites are untouched and green.
- A 3.0.x install carries its configuration across without the user exporting anything.
- One deliberately broken build rolls back from the app, without the terminal.
- Screenshots of the four workspaces on Windows and Linux, and the same on macOS via the
  Hackintosh with its caveats recorded.

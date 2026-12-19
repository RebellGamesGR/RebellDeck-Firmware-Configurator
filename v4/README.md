# RebellDeck Configurator — v4 (Tauri + Rust)

The v4 rewrite of the app lives here, inside the main repository (see
`docs/ROADMAP-v4-tauri.md`): the Tauri shell (`src-tauri/`), the native MIDI crate
(`crates/rebelldeck-midi/`) and the scripts that stage the bundle resources and the updater feed
(`scripts/`). The renderer is the same `configurator` build (built with `npm run build` in
`../configurator`; `tauri.conf.json` points `frontendDist` at `../configurator/out/renderer`).

```
cd configurator && npm ci && npm run build && node scripts/export-defaults.mjs && node scripts/stage-firmware.mjs
node v4/scripts/stage-resources.mjs          # generator, schema, firmware, (runtime on Windows) into v4/src-tauri/resources
cd v4 && npx --yes @tauri-apps/cli@^2 build --bundles nsis     # or deb,appimage / app,dmg
```

The updater signing key is `keys/tauri-signing.key` (gitignored; CI uses the repository secret
`TAURI_SIGNING_PRIVATE_KEY`). The feed is `tauri-latest.json`, written by
`scripts/make-feed.mjs <installer> <version> <tag> <platform-key>`. CI builds all three platforms
(`tauri-windows`, `tauri-linux`, `tauri-macos` jobs in `../.github/workflows/ci.yml`).

## crates/rebelldeck-midi

The deck's native MIDI transport as a line-delimited JSON service on stdin/stdout — no Web MIDI,
so it works where WebKitGTK has none (Linux) and is the first crate the Tauri shell links.

```
cargo build --release
printf '{"id":1,"cmd":"ports"}\n' | target/release/rebelldeck-midi.exe
printf '{"id":2,"cmd":"identity","timeout_ms":6000}\n' | target/release/rebelldeck-midi.exe
```

| Request | Answer |
| --- | --- |
| `{"id":N,"cmd":"ports"}` | `{"id":N,"ok":true,"ports":{"inputs":[{name,connected,deck}],"outputs":[...]}}` — `deck` is true for a port whose name contains "rebell" or "deck" |
| `{"id":N,"cmd":"listen"}` | starts forwarding what the deck sends, as events (below); the reply is `{"ok":true,"listening":true}` |
| `{"id":N,"cmd":"stop"}` | stops listening and closes identity connections |
| `{"id":N,"cmd":"send","kind":"note"\|"cc","channel":0,"number":60,"value":127}` | sends on the deck-named output (else the first output) |
| `{"id":N,"cmd":"sysex","bytes":[240,125,82,68,1,247]}` | sends SysEx on the deck-named output(s) |
| `{"id":N,"cmd":"identity","timeout_ms":5000}` | sends the identity request, retries at 600/1500/2600 ms, accepts the SysEx reply or the compact CC report (CC 0x3F start, nibbles on CC 0x40, channel 16), answers `{"report":{"firmware","contract","revision","revisionHex","features","missing"},"device"}` |

Events, no `id`: `{"event":"message","kind":"note","channel":9,"number":10,"value":0,"raw":[...]}`,
`{"event":"sysex","bytes":[...]}`.

The identity parsing (`src/identity.rs`) is a port of
`configurator/src/renderer/src/lib/device-report.ts` and is pinned by the same vectors; the
compact report is what the firmware emits every two seconds as telemetry plus its `leds=` mask.

Measured against the real deck on the bench (firmware 2.8.1, contract 2, revision 0x0A89B2A4,
9/9 features): `ports` found input and output "RebellDeck v2"; `identity` answered in under a
second; `listen` saw 88 channel messages and 8 SysEx in 7.5 s (the 2-second announce with the
compact CC report); `send note 60 value 127` produced `leds=000001` in the deck's telemetry and
`value 0` returned it to `leds=000000`.

## src-tauri — the Tauri v2 shell (T2)

The same React renderer (`ui/` = the Electron renderer build) inside Tauri v2. Commands implement
the `lib/platform.ts` surface: app paths/autostart/tray, fs, dialogs (tauri-plugin-dialog), shell
open (plugin-opener), transport + zoom settings, single instance, tray with close-to-tray.
OBS is ported (`src/obs.rs`: discovery, challenge auth, Client, service snapshot — measured live against OBS 33.0.3); bridge/feedback/MIDI/updater answer honestly as not ported yet.

```
cargo build -p rebelldeck-configurator
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9227 target/debug/rebelldeck-configurator.exe
```

Re-stage the renderer after UI changes: copy `configurator/out/renderer` from the
RebellDeck-Firmware-Configurator repo over `ui/`.

## Golden vectors (T1 of docs/ROADMAP-v4-tauri.md)

The TypeScript reference exports `tests/fixtures/vectors/mapping-vectors.json` in the
RebellDeck-Firmware-Configurator repo (regenerate with `npm run vectors`, check with
`node tests/vectors.test.cjs`). The Rust mapping/feedback/bridge modules must produce the same
outputs from the same inputs:

- `controlMessages[config]`, `controlRefs[config]`, `controlLabels[config]`, `decode[]` — the
  control table and the MIDI message arithmetic;
- `actions[]` — id, label, sample `target`, and `renderRequests(spec, target, value)` for
  value 0, 64, 127 (the exact obs-websocket request JSON the bridge sends);
- `actions[].id` / `actionIds` — the catalogue order;
- `leds[]` — the 20 LED states: id, label, kind, fields; `lampResolution[]` — how a binding
  resolves to an LED and its target (legacy lamp ids included);
- `normalise[]` — input → `normaliseObsMapping(raw)` (legacy lamps normalised, unknown dropped);
- `import.result` — the owner's obs-midi-mg profile imported: mapping + report counts (21
  controls, 21 actions, 14 LEDs, 8 disabled, 7 empty);
- `bridge` — `renderBridgeConfig(boundConfig, fixedDate)` for a bound dual_pico config;
- `profile` — `buildObsProfile(boundConfig, fixedDate, nameToUuid)` (the obs-midi-mg file).

A Rust test reads this file (path via env `REBELLDECK_VECTORS` or the sibling repo default) and
compares every entry with the Rust implementation.

## License

**Proprietary — all rights reserved.** Copyright (c) 2026 RebellDeck.

No licence is granted to use, copy, modify, merge, publish, distribute, sublicense or sell this
software or its source code, in whole or in part, except with the prior written permission of the
copyright holder. The source is public for transparency and issue reporting; viewing it does not
grant those rights. Third-party crates keep their own licences (see `Cargo.lock`).

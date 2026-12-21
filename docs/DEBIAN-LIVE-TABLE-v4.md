# Debian 12 live table — v4 (Tauri) build

The Windows run lives in `docs/LIVE-TABLE-v4.md`. This is the Debian 12 run: install the Linux
Tauri build from the GitHub release, plug the deck in, have OBS running with its WebSocket server
enabled, and let the app write a headless report.

## 1. Get the app

Download from the [v3.0.0 release](https://github.com/RebellGamesGR/RebellDeck-Firmware-Configurator/releases/tag/v3.0.0)
(assets `RebellDeck-Configurator-3.0.0-x86_64.deb` / `…-x86_64.AppImage`). The table below was
recorded on the `3.0.0-build25` build; the same steps apply to 3.0.0, and the commands here use the
3.0.0 file names.

```
# .deb (Debian 12 x86_64) — pulls webkit2gtk 4.1 etc. from the archive
sudo apt install ./RebellDeck-Configurator-3.0.0-x86_64.deb

# or the AppImage (needs fuse: sudo apt install libfuse2)
chmod +x RebellDeck-Configurator-3.0.0-x86_64.AppImage
./RebellDeck-Configurator-3.0.0-x86_64.AppImage --selftest /tmp/rd-selftest.json
```

Runtime packages the .deb should pull: `libwebkit2gtk-4.1-0`, `libgtk-3-0`,
`libayatana-appindicator3-1` (tray), `libasound2` (MIDI). If `apt` refuses a missing dependency:
`sudo apt install -f`.

## 2. Run the report

With OBS open (WebSocket server on), the RebellDeck plugged in and no other copy running:

```
rebelldeck-configurator --selftest /tmp/rd-selftest.json
cat /tmp/rd-selftest.json
```

It starts the app with a hidden window (Linux still needs an X display for GTK: run it inside the
desktop session or under `xvfb-run`), waits up to 20 s for the OBS session, asks the deck for its identity,
runs the generator over the shipped `dual_pico` configuration with `python3`, writes the JSON and
exits. Paste the whole file back.

## 3. What a healthy report looks like (measured on Windows with OBS 33.0.3 + deck 2.8.1)

```json
{
  "selftest": 1,
  "version": "3.0.0-build25",
  "platform": "linux",
  "obs": { "phase": "connected", "obsVersion": "33.0.3", "webSocketVersion": "5.7.6", "scenes": 5, "sources": 27, "availableRequests": 151 },
  "feedback": { "owner": true, "connected": true, "controlled": 14 },
  "midi": { "inputs": ["RebellDeck v2"], "outputs": ["...", "RebellDeck v2"], "identity": { "ok": true, "firmware": "2.8.1", "revision": 176796324 } },
  "validation": { "ok": true, "code": 0, "python": "python3", "out": "Configuration validated: …/contract/default-configs/dual_pico.json" }
}
```

Since 3.0.0-build25 the app creates a private toolchain environment on first use
(`~/.local/share/com.rebelldeck.configurator/toolchain`, PlatformIO + jsonschema); validation and
builds run with it, so `validation.python` points at `.../toolchain/bin/python3` once prepared,
or `python3` before that. Debian needs `python3-venv` for it (`sudo apt install python3 python3-venv`).

## 4. Things the report cannot show (press them by hand, if you want the full table)

- feed the program-scene key: the OBS scene switches and the key's LED follows (a 300–600 ms delay
  after the switch is normal — the event arrives when the transition ends);
- faders: move one bound to a source's volume, it follows in OBS;
- mute buttons toggle and their lamp follows;
- recording / pause / replay buffer / streaming toggles and the four soundboard hotkeys — only when
  you want them active on that OBS.

## 5. If something fails

`--selftest` still writes the file with `"phase": "reconnecting"`/`"unavailable"` and a `reason`
(`obs-not-running`, `server-disabled`, `needs-password`, `auth-failed`, `closed`, `timeout`) and
`discovery.state` (`found` / `config-missing` / `server-disabled`) from
`~/.config/obs-studio/plugin_config/obs-websocket/config.json` (read only). That file plus
`~/.config/rebelldeck-configurator` (the Electron profile, for the migration dialog) are the two
inputs it reads. For an AppImage without fuse: `--appimage-extract-and-run`.

## 6. Verified on the Debian 12.15 VM (KDE Plasma, X11) — 2026-12-19

Machine: Debian 12.15, kernel 6.1, user `jarvis`, 1280×800 KDE Plasma (X11 session via SDDM).
No OBS and no deck on the VM, so the OBS/MIDI parts stay `unavailable`; the updater, the
toolchain and validation were exercised for real:

- **AppImage update build 21 → build 22**: About dialog → "Check for updates" ("Version
  3.0.0-build25 is available") → "Download the update" → "Restart and install". Before: pid 2153,
  AppImage sha256 `28e51062…` (build 21). After: pid 3685, the same file path now holds the
  build 22 bytes (sha256 `29fbf440…`, identical to the build 22 release asset), window shows
  `3.0.0-build25`, profile kept (Dual Pico, checklist 2/4).
- **.deb update build 21 → build 22** (`rebell-deck-configurator` package): prompts
  "Enter your password to install the update:" (KDialog askpass), `dpkg -s` goes 3.0.0-build21 →
  3.0.0-build25, `/usr/bin/rebelldeck-configurator --version` prints `3.0.0-build25`, the app
  restarts by itself into the new build, profile kept.
- **Toolchain**: with `python3-venv` installed the app created
  `~/.local/share/com.rebelldeck.configurator/toolchain` (platformio 6.2.0, jsonschema 4.26.0,
  stamped `toolchain.ready`); the notice disappeared and the status bar read "Configuration valid".
- **Selftest** (`--selftest /tmp/rd-selftest.json`, run inside the X session):
  `{"selftest": 1, "version": "3.0.0-build25", "platform": "linux", "validation": {"ok": true,
  "python": "/home/jarvis/.local/share/com.rebelldeck.configurator/toolchain/bin/python3"},
  "obs": {"phase": "unavailable"}, "bridge": {"bindings": 0, "executed": 0}, "feedback":
  {"connected": false}, "midi": {"identity": {"error": "the deck sent something that is…"}}}`.
- `--version` / `-V` prints the build version and exits without touching GTK (added build 22).

## 7. OBS on the VM — 2026-12-20 (OBS 29.0.2.1, obs-websocket 5.1.0, auth on, port 4455)

The VM had no OBS, so one was installed from Debian's archive (`sudo apt-get install obs-studio` →
**OBS 29.0.2.1-1+b1**, obs-websocket **5.1.0**, RPC 1). Two different things came out of this:

- **Where obs-websocket 5.1.x keeps its settings.** It does *not* create
  `~/.config/obs-studio/plugin_config/obs-websocket/config.json` (the file our discovery read on
  OBS 33); its settings live in `~/.config/obs-studio/global.ini` under `[OBSWebSocket]`
  (`FirstLoad`, `ServerEnabled`, `ServerPort`, `AlertsEnabled`, `AuthRequired`, `ServerPassword`).
  The app showed "Validation unavailable"-style discovery gaps until **3.0.0-build25**, which falls
  back to that section when `config.json` is absent (read-only; unit-tested). With the `[OBSWebSocket]`
  section set to `ServerEnabled=true`, `ServerPort=4455`, `AuthRequired=true`, `ServerPassword=…`
  and no `plugin_config/obs-websocket/` directory at all, the report reads `"discovery": "found"`.
- **`--selftest` race (fixed in 3.0.0-build23).** The report used to be written the instant the
  session registered as connected — before GetVersion / GetSceneList came back — so on the VM the
  OBS block was all nulls while the session was healthy. Now it also waits for the first fetch
  (and 500 ms for first events).

**GUI evidence (build 22 on the VM, OBS page):** OBS Link card green pill
`Connected · OBS 29.0.2 · obs-websocket 5.1.0`; `OBS scenes: 1 scene · 1 source · program: Scene`;
`Transport: Not chosen yet — ask in Deck Settings`; status bar `OBS 29.0.2 · no transport chosen`,
`Deck: not checked`, `Configuration valid`.

**Report (build 24, OBS 29.0.2, `config.json` absent — discovery from global.ini):**

```json
{
  "selftest": 1, "version": "3.0.0-build25", "platform": "linux",
  "obs": { "phase": "connected", "reason": null, "obsVersion": "29.0.2", "webSocketVersion": "5.1.0",
           "discovery": "found", "port": 4455, "availableRequests": 141, "scenes": 1,
           "programScene": "Scene", "sources": 1, "eventsTotal": 0 },
  "feedback": { "connected": true, "controlled": 0, "notesSent": 0, "owner": false },
  "bridge": { "bindings": 0, "executed": 0, "failed": 0, "ignored": 0 },
  "validation": { "ok": true, "python": "/home/jarvis/.local/share/com.rebelldeck.configurator/toolchain/bin/python3" },
  "midi": { "identity": { "ok": false, "error": "the deck sent something that is not this reply" },
            "inputs": ["Midi Through:Midi Through Port-0 14:0"], "listening": false }
}
```

OBS 29's `GetVersion` reports 141 request types (OBS 33 reports 151). The OBS 29 config was seeded
by writing `[OBSWebSocket]` into `global.ini` while OBS was stopped (the GUI dialog wrote the same
keys under a random password, which is how the password mismatch was found: obs-websocket logs close
code 4009 "Authentication failed"). Not exercised on the VM: live events (no second scene, no
transport/bindings) and the bridge/feedback with real bindings — those need a mapped deck.

## 8. Migration from the Electron build — 2026-12-20

Made a real Electron profile on the VM by running the legacy
`RebellDeck-Configurator-3.0.0-build12.AppImage` (Electron 3.0.0-build12): answered its first-run
question with **WebSocket direct** (→ `app-settings.json` `{"transport":"websocket"}`), then chose
**Single Pico (RP2040)** (→ localStorage `rebelldeck.config` with `single_pico` in
`Local Storage/leveldb/000003.log`), and quit it.

Wiped the Tauri data folder except `toolchain/`, started 3.0.0-build25:

- First-run dialog **"Bring over your setup?"** listed: `✓ Configuration “RebellDeck_v2”
  (single_pico)` and `✓ Transport: OBS WebSocket` — read from the real Electron profile, read-only.
- Clicking **→ Import my setup** switched the app to **Single Pico (RP2040)** (sidebar "1 Board
  Setup", preview "single pico — RP2040 (Pico 1) • Single Board"); status bar read
  `OBS 29.0.2 · WebSocket direct` and `Midi Through:Midi Through Port-0 14:0 on MIDI`;
  `Configuration valid`.
- Files: `obs-mapping.json` copied, `app-settings.json` → `{"remembered": false, "transport":
  "websocket"}`, `migration.json` → `{"imported":true,"sources":["obs-mapping.json",
  "app-settings.json","configuration"],"electronProfile":"/home/jarvis/.config/rebelldeck-configurator"}`.
  (`ui-settings.json` had not been written by the Electron app, so zoom was not part of this
  profile; the code path is the same as transport.)

## 9. Live Hardware Preview at 1280×800 (3.0.0-build25)

Build 24 screenshot: the GPIO Pin Usage Overview box was painted over the lower half of both board
cards (its heading collided with Faders / Keypad / Extra Buttons). Cause: the board cards grew to
their content height inside the board row instead of being bounded. Build 25 wraps each card in a
flex column (`min-h-0`) and the card fills it (`h-full min-h-0 overflow-hidden`), the component list
scrolls (`min-h-0 overflow-y-auto`), the summary is `shrink-0`. VM screenshot after: cards end
cleanly with internal scroll, GPIO box fully visible below, no overlap.

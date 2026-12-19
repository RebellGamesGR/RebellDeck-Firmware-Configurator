# Debian 12 live table — v4 (Tauri) build

The Windows run lives in `docs/LIVE-TABLE-v4.md`. This is the Debian 12 run: install the Linux
Tauri build from the GitHub release, plug the deck in, have OBS running with its WebSocket server
enabled, and let the app write a headless report.

## 1. Get the app

From the `v3.0.0-beta.12` prerelease page (assets `RebellDeck-Configurator-*` of the `v3.0.0-beta.22` release (from beta.17 the Tauri build is the app; earlier Tauri previews carried a `-Tauri-` prefix)):

```
# .deb (Debian 12 x86_64) — pulls webkit2gtk 4.1 etc. from the archive
sudo apt install ./RebellDeck-Configurator-3.0.0-beta.22-x86_64.deb

# or the AppImage (needs fuse: sudo apt install libfuse2)
chmod +x RebellDeck-Configurator-3.0.0-beta.22-x86_64.AppImage
./RebellDeck-Configurator-3.0.0-beta.22-x86_64.AppImage --selftest /tmp/rd-selftest.json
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
  "version": "3.0.0-beta.22",
  "platform": "linux",
  "obs": { "phase": "connected", "obsVersion": "33.0.3", "webSocketVersion": "5.7.6", "scenes": 5, "sources": 27, "availableRequests": 151 },
  "feedback": { "owner": true, "connected": true, "controlled": 14 },
  "midi": { "inputs": ["RebellDeck v2"], "outputs": ["...", "RebellDeck v2"], "identity": { "ok": true, "firmware": "2.8.1", "revision": 176796324 } },
  "validation": { "ok": true, "code": 0, "python": "python3", "out": "Configuration validated: …/contract/default-configs/dual_pico.json" }
}
```

Since 3.0.0-beta.22 the app creates a private toolchain environment on first use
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

- **AppImage update beta.21 → beta.22**: About dialog → "Check for updates" ("Version
  3.0.0-beta.22 is available") → "Download the update" → "Restart and install". Before: pid 2153,
  AppImage sha256 `28e51062…` (beta.21). After: pid 3685, the same file path now holds the
  beta.22 bytes (sha256 `29fbf440…`, identical to the beta.22 release asset), window shows
  `3.0.0-beta.22`, profile kept (Dual Pico, checklist 2/4).
- **.deb update beta.21 → beta.22** (`rebell-deck-configurator` package): prompts
  "Enter your password to install the update:" (KDialog askpass), `dpkg -s` goes 3.0.0-beta.21 →
  3.0.0-beta.22, `/usr/bin/rebelldeck-configurator --version` prints `3.0.0-beta.22`, the app
  restarts by itself into the new build, profile kept.
- **Toolchain**: with `python3-venv` installed the app created
  `~/.local/share/com.rebelldeck.configurator/toolchain` (platformio 6.2.0, jsonschema 4.26.0,
  stamped `toolchain.ready`); the notice disappeared and the status bar read "Configuration valid".
- **Selftest** (`--selftest /tmp/rd-selftest.json`, run inside the X session):
  `{"selftest": 1, "version": "3.0.0-beta.22", "platform": "linux", "validation": {"ok": true,
  "python": "/home/jarvis/.local/share/com.rebelldeck.configurator/toolchain/bin/python3"},
  "obs": {"phase": "unavailable"}, "bridge": {"bindings": 0, "executed": 0}, "feedback":
  {"connected": false}, "midi": {"identity": {"error": "the deck sent something that is…"}}}`.
- `--version` / `-V` prints the build version and exits without touching GTK (added beta.22).

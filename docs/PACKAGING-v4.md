# v4 packaging — Tauri Windows bundle (T4, first slice)

Built and measured on Windows 11 on 2026-12-19. This document is the first-slice measurement
(3.0.0-build11); the shipped 3.0.0 bundles are recorded at the end under "Final 3.0.0 bundles".

## The artifact

- `target/release/bundle/nsis/RebellDeck Configurator_3.0.0-build11_x64-setup.exe`, 2.50 MiB
  (2,618,334 bytes). A copy is in `C:\Users\agali\Downloads\`.
- Built with `npx --yes @tauri-apps/cli@^2 build --bundles nsis` from the Rust project,
  release profile (1 min 16 s compile), `productName` "RebellDeck Configurator",
  identifier `com.rebelldeck.configurator`, icon `src-tauri/icons/icon.ico`, frontend
  `ui/` = the same 3.0.0-build11 renderer build the Electron app serves (`diff -rq` clean).
- No sidecar: MIDI is linked in (`crates/rebelldeck-midi` as a library); the installer is
  the exe plus the uninstaller only.
- For comparison, the Electron build 5 installer was ~80 MB; this one is 2.5 MB.

## Measured install, run, uninstall

Installed silently with `setup.exe /S` on the dev box (the `/D=` override is not honoured by
the Tauri NSIS script; it always installs per-user):

| Step | Result |
| --- | --- |
| Files | `%LOCALAPPDATA%\RebellDeck Configurator\rebelldeck-configurator.exe` (11,370,496 bytes) + `uninstall.exe` |
| Shortcut | Start Menu `RebellDeck Configurator.lnk` |
| Registry | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\RebellDeck Configurator` |
| Existing Electron install | untouched (`%LOCALAPPDATA%\Programs\RebellDeck Firmware Configurator` and its shortcut and `%APPDATA%\rebelldeck-configurator` all stayed) |
| First launch of the installed exe | page `http://tauri.localhost/`, title "RebellDeck Configurator", version 3.0.0-build11 in the UI |
| Live OBS | connected to OBS 33.0.3 / obs-websocket 5.7.6, 5 scenes, 27 sources — the release build, not the debug one |
| Native MIDI | available true, nativeMidi true, listening true (RebellDeck v2) |
| Tray | `app_tray_info` present |
| Uninstall (`uninstall.exe /S`) | install dir, shortcut and registry key all gone; `%APPDATA%\rebelldeck-configurator` (Electron) untouched; Tauri's own app data kept |

## What this means for someone upgrading from the Electron app

For now both apps can be installed side by side: the Tauri installer calls itself
"RebellDeck Configurator" and installs under `%LOCALAPPDATA%\RebellDeck Configurator`,
while the Electron app is "RebellDeck Firmware Configurator" in
`%LOCALAPPDATA%\Programs\`. A real migration step (import the Electron profile's config and
settings, then remove the Electron install) is still to be designed — it belongs with the
updater work, because the two installers currently do not replace each other.

## Not in this bundle yet

- **Updater** — the repository is public again and GitHub Actions is green (2026-12-19), so
  this is unblocked. The plan stands: Tauri updater plugin with a signed manifest, SHA-256,
  previous-installer fallback after two failed starts.
- **Code signing** — none on Windows (owner decision).
- **Linux (.deb / AppImage)** — needs a Linux toolchain: no Docker and no WSL distro on this
  box, so this is for a CI job (ubuntu-latest: webkit2gtk-4.1, gtk-3, librsvg2, patchelf,
  libayatana-appindicator3, npm build of the renderer, then `npx @tauri-apps/cli build`) or the
  Debian 12 machine from source. The Debian 12 run of `docs/LIVE-TABLE-v4.md` follows the first
  Linux build.
- **macOS** — CI runner (available again); the Hackintosh is a tester only.
- **MSI (WiX)** — NSIS only for now; WiX can be added with `--bundles msi` when needed.

## Update 2026-12-19 — repository public, release build 12

The repository is public again and GitHub Actions is running on every push (the earlier
billing block is gone), so the release discipline is unchanged but the CI-built Linux pair is
back. `v3.0.0-build12` ships the new icon and, as an extra asset for testing, the Windows Tauri
NSIS installer (`RebellDeck-Configurator-Tauri-Setup-3.0.0-build12.exe`, 2.5 MB) beside the
seven Electron assets. The Tauri build is still an early preview to try, not the default. This version also
brings the Electron→Tauri migration (see ROADMAP-v4) — first-run import of configuration, OBS
bindings, transport and zoom from the old profile.

## Final 3.0.0 bundles (as published on the v3.0.0 release, 2026-12-20)

Measured from the release assets:

- `RebellDeck-Configurator-Setup-3.0.0.exe` (NSIS, Windows x86_64) — 17,450,726 bytes (16.6 MiB)
- `RebellDeck-Configurator-3.0.0-x86_64.deb` — 7,438,544 bytes (7.1 MiB)
- `RebellDeck-Configurator-3.0.0-x86_64.AppImage` — 85,445,112 bytes (81.5 MiB)
- `RebellDeck-Configurator-3.0.0-aarch64.dmg` — 5,996,904 bytes (5.7 MiB)
- `RebellDeck-Configurator-3.0.0-aarch64.app.tar.gz` — 5,895,414 bytes (5.6 MiB)
- `tauri-latest.json` — 4,751 bytes, seven keys (windows-x86_64-nsis, windows-x86_64,
  linux-x86_64-appimage, linux-x86_64, linux-x86_64-deb, darwin-aarch64-app, darwin-aarch64)

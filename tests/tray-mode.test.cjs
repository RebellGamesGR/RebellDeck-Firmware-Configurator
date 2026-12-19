// A5 — the app lives in the tray: closing hides it, the bridge outlives the window, the
// mapping is a file main reads by itself, and autostart is opt-in. These are source-level
// pins; the behaviour itself is exercised live through the running app (see README).

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const main = fs.readFileSync(path.join(ROOT, 'configurator', 'src', 'main', 'index.ts'), 'utf8')
const preload = fs.readFileSync(path.join(ROOT, 'configurator', 'src', 'preload', 'index.ts'), 'utf8')
const dialog = fs.readFileSync(path.join(ROOT, 'configurator', 'src', 'renderer', 'src', 'components', 'DeckSettingsDialog.tsx'), 'utf8')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'configurator', 'package.json'), 'utf8'))

// 1. The tray exists and its menu is the status line, the transport, open, autostart, quit.
assert.match(main, /import \{[^}]*\bTray\b[^}]*\} from 'electron'/, 'main imports Tray')
assert.match(main, /new Tray\(trayIconImage\(\)\)/, 'the tray is created from the app icon')
for (const label of ["'Open RebellDeck'", "'Quit RebellDeck'", "'Start at login'", 'Transport: WebSocket (built into the app)', 'Transport: MIDI (obs-midi-mg)']) {
  assert.ok(main.includes(label), `the tray menu carries ${label}`)
}
assert.match(main, /type: 'checkbox',\s*\n\s*checked: getAutostartEnabled\(\)/, 'the login item is a checkbox reflecting the real setting')
assert.ok(main.includes('setContextMenu('), 'the tray menu is rebuilt when the state changes')
assert.ok(main.includes('tray.setToolTip(`RebellDeck — ${status}`)'), 'the tooltip carries the status')

// 2. Closing the window hides it instead of ending the bridge.
assert.match(main, /mainWindow\.on\('close', \(event\) => \{\s*\n\s*if \(isQuitting \|\| !tray\) return\s*\n\s*event\.preventDefault\(\)\s*\n\s*hideWindowToTray\(\)/, 'close hides to tray unless quitting or no tray exists')
assert.match(main, /app\.on\('before-quit', \(\) => \{\s*\n\s*isQuitting = true/, 'a real quit sets isQuitting first')
assert.match(main, /window-all-closed[\s\S]{0,220}if \(process\.platform !== 'darwin' && !tray\) app\.quit\(\)/, 'window-all-closed still quits when there is no tray to live in')
assert.ok(main.includes("console.log('tray: window hidden; the bridge keeps running')"), 'hiding is logged for the live proof')

// 3. One copy: a second launch shows the running window, a hidden launch stays hidden.
assert.ok(main.includes('app.requestSingleInstanceLock()'), 'a single instance lock')
assert.match(main, /second-instance[\s\S]{0,80}showWindow\(\)/, 'a second launch opens the window instead of starting a second bridge')
assert.ok(main.includes("process.argv.includes('--hidden')"), 'autostart launches with --hidden')
assert.ok(main.includes('createWindow(!launchHidden)'), 'a hidden launch does not show a window')
assert.match(main, /if \(showOnReady\) mainWindow\?\.show\(\)/, 'ready-to-show respects the hidden launch')

// 4. The mapping is a file main reads itself, so the bridge runs with no window ever opened.
assert.ok(main.includes("'obs-mapping.json'"), 'the mapping file lives in userData')
assert.match(main, /function readStoredMapping\(\)/, 'main reads the mapping from disk')
assert.match(main, /function writeStoredMapping\(mapping/, 'and writes it on change')
assert.match(main, /applyMapping\(readStoredMapping\(\), false\)/, 'the stored mapping is applied at startup, before any window')
assert.match(main, /ipcMain\.handle\('bridge:configure', \(_, mapping\) => \{[\s\S]{0,200}applyMapping\(mapping, true\)/, 'the renderer push still works and persists the file')
assert.match(main, /function applyMapping\(raw: unknown, persist: boolean\)[\s\S]{0,400}obsFeedback\?\.setMapping\(normalised\)[\s\S]{0,200}obsBridge \? obsBridge\.setMapping\(normalised\)/, 'one place applies a mapping to both the bridge and the LEDs')

// 5. Autostart is opt-in and real on every platform.
assert.match(main, /ipcMain\.handle\('app:autostart', \(\) => getAutostartEnabled\(\)\)/, 'the renderer can read autostart')
assert.match(main, /ipcMain\.handle\('app:setAutostart', \(_, enabled\) => \{/, 'and change it')
assert.ok(main.includes("execFileSync('reg', ['add', WIN_RUN_KEY"), 'Windows writes the Run key itself (properly quoted path with --hidden)')
assert.ok(main.includes('`"${autostartExecutable()}" --hidden`'), 'the Run value quotes the executable and passes --hidden')
assert.ok(main.includes("'delete', WIN_RUN_KEY"), 'turning it off deletes the Run value')
assert.ok(main.includes('app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true, args: [\x27--hidden\x27] })'), 'macOS uses the login item with --hidden')
assert.ok(main.includes("'.config'") && main.includes("'autostart', 'rebelldeck-configurator.desktop'"), 'Linux writes the XDG autostart .desktop')
assert.ok(main.includes('X-GNOME-Autostart-enabled=true'), 'the Linux entry is a real enabled autostart file')

// 6. The renderer exposes it all and the settings dialog offers the switch.
for (const fn of ['getAutostart', 'setAutostart', 'trayInfo', 'hideToTray']) {
  assert.ok(preload.includes(`${fn}:`), `preload exposes app.${fn}`)
}
assert.ok(preload.includes("ipcRenderer.invoke('app:setAutostart', enabled)"), 'setAutostart reaches main')
// U0: components reach the shell through lib/platform.ts, never window.electron directly
assert.ok(dialog.includes('platform.app.getAutostart()'), 'Deck Settings reads autostart through the platform adapter')
assert.ok(dialog.includes('platform.app.setAutostart(next)'), 'Deck Settings toggles autostart through the platform adapter')
assert.ok(dialog.includes('Closing the window hides RebellDeck to the system tray'), 'the dialog says what closing the window does')

// 7. The tray icon ships with the packaged app on every platform.
const common = (pkg.build.extraResources || []).map((e) => e.to)
const win = (pkg.build.win?.extraResources || []).map((e) => e.to)
assert.ok(common.includes('icon.png'), 'icon.png is a common extra resource')
assert.ok(win.includes('icon.png'), 'and in the Windows list, which overrides the common one')
assert.ok(fs.existsSync(path.join(ROOT, 'configurator', 'build-resources', 'icon.png')), 'the icon file exists')

console.log('TRAY-MODE TEST: PASS')

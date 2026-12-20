// The auto-updater: what a user installs, and what they are told about it.
//
// The failure this guards is not "the update did not download" — that fails loudly.
// It is the update that installs itself without asking, or the dialog that implies a
// signature this build does not have. Both are one-line changes away, so both are
// pinned here.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const read = (file) => fs.readFileSync(path.join(APP, file), 'utf8')

const pkg = JSON.parse(read('package.json'))
const main = read('src/main/index.ts')
const preload = read('src/preload/index.ts')
const dialog = read('src/renderer/src/components/UpdateDialog.tsx')

// 1. electron-builder has to know where to publish, or it writes no latest.yml -----
const publish = (pkg.build.publish || [])[0]
assert.ok(publish, 'build.publish must name the feed electron-updater reads')
assert.strictEqual(publish.provider, 'github')
assert.strictEqual(publish.owner, 'RebellGamesGR', 'the owner the releases live under')
assert.strictEqual(publish.repo, 'RebellDeck-Firmware-Configurator')
assert.ok(pkg.dependencies['electron-updater'], 'the updater must be a runtime dependency, not a dev one')

// 2. Nothing downloads or installs without being asked ---------------------------
assert.match(main, /autoUpdater\.autoDownload = false/, 'a 105 MB download must never start on its own')
assert.match(main, /autoUpdater\.autoInstallOnAppQuit = false/, 'quitting must not silently install')
// The only quit is the explicit button.
const installHandlers = [...main.matchAll(/quitAndInstall\(([^)]*)\)/g)].map((m) => m[1].trim())
assert.deepStrictEqual(installHandlers, [''], 'quitAndInstall may only be called with no arguments, from the install handler')
assert.match(main, /ipcMain\.handle\('update:install'/, 'and only the install channel may reach it')
assert.ok(!/checkForUpdates\(\)[\s\S]{0,120}downloadUpdate/.test(main), 'a check must not start a download')

// 3. The launch check exists, and only where it can work -------------------------
assert.match(main, /setTimeout\(\(\) => \{ checkForUpdates\(\) \}/, 'the app must check once on launch')
assert.match(main, /if \(app\.isPackaged \|\| process\.env\.REBELDECK_UPDATE_URL\)/, 'a dev run has no app-update.yml to read')

// 4. The bridge carries all four, so the dialog cannot half-work -----------------
for (const channel of ['update:state', 'update:check', 'update:download', 'update:install']) {
  assert.ok(main.includes(channel), `the main process must handle ${channel}`)
}
assert.match(preload, /^ {2}update: \{/m, 'the update group is top-level in the preload')

// 4b. A failure must be a sentence, not a stack trace ---------------------------
assert.match(main, /function describeUpdateError/, 'updater errors must be made readable')
assert.match(main, /private repository/, 'the private-feed 404 must be explained, not dumped')
assert.ok(!/publishUpdateState\(\{ status: 'error', message: String\(/.test(main), 'no raw error text may reach the dialog')

// 5. What the dialog promises -----------------------------------------------------
assert.match(dialog, /Not code-signed/, 'the unsigned reality must be stated, not glossed')
assert.match(dialog, /verified with the update signing key/, 'and what actually protects the download named')
assert.match(dialog, /Restart and install/, 'the restart is a button, never automatic')
assert.ok(!/electron-updater/.test(dialog), 'the renderer must not reach for the updater itself')

// 6. The macOS build is marked beta (unsigned, not yet verified on Apple hardware) ------
assert.match(dialog, /macOS beta/, 'the About dialog carries a beta badge on macOS')
assert.match(dialog, /not yet verified on Apple hardware/, 'and says why it is beta')
assert.match(dialog, /paths\?\.platform === 'darwin'/, 'the badge is decided from the host platform')

console.log('update-flow: all assertions passed')

import { app, BrowserWindow, ipcMain, dialog, shell, session, Menu } from 'electron'
import { join, dirname, sep as pathSep } from 'path'
import { homedir } from 'os'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, cpSync } from 'fs'
import { spawn } from 'child_process'
import { ZOOM_PRESETS, DEFAULT_ZOOM_PERCENT, normaliseZoomPercent, stepZoomPercent, zoomFactor } from '../shared/ui-zoom'
import {
  effectiveTransport,
  firstRunDecision,
  isTransportMode,
  normaliseTransportSettings,
  obsPluginDirs,
  type TransportInfo,
  type TransportSettings,
} from '../shared/obs-transport'
import type { ObsSnapshot } from '../shared/obs-transport'
import { ObsService } from './obs-service'
import { ObsBridge } from './obs-bridge'
import { ObsFeedback } from './obs-feedback'
import { normaliseObsMapping } from '../shared/obs-mapping'
import { autoUpdater } from 'electron-updater'

const isDev = process.env.NODE_ENV === 'development'
const isPackaged = app.isPackaged

// Resolve resource paths for both dev and packaged (installer) modes
function getResourcesPath(): string {
  if (isPackaged) {
    // In packaged app, resources are in process.resourcesPath
    return join(process.resourcesPath)
  }
  // In dev, resources are at project root
  return join(__dirname, '../../..')
}

function getGeneratorPath(): string {
  return join(getResourcesPath(), 'generator')
}

function getSchemaPath(): string {
  return join(getResourcesPath(), 'schema')
}

function getExamplesPath(): string {
  return join(getResourcesPath(), 'examples')
}

// The text size is a per-user preference, not part of a configuration: it lives
// in the user's data directory, so it survives app updates and a reinstall, and
// two Windows accounts keep their own.
// A portable build runs from wherever it was unzipped, so its data has to live beside it:
// settings in one machine's user profile are not portable. electron-builder hands the launch
// directory over in this variable; if it is missing this is an installed copy and nothing
// changes. A directory we cannot write to falls back to the normal location rather than
// refusing to start.
const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
const isPortable = Boolean(portableDir)
if (portableDir) {
  const dataDir = join(portableDir, 'data')
  try {
    mkdirSync(dataDir, { recursive: true })
    app.setPath('userData', dataDir)
    // The bundled PlatformIO writes a cache; keep it on the stick instead of leaving a
    // hidden folder in the profile of every machine the stick is plugged into.
    if (!process.env.PLATFORMIO_CORE_DIR) process.env.PLATFORMIO_CORE_DIR = join(dataDir, 'platformio')
  } catch {
    /* read-only stick: stay on the default location */
  }
}

const zoomSettingsPath = () => join(app.getPath('userData'), 'ui-settings.json')

function readZoomPercent(): number {
  try {
    const raw = JSON.parse(readFileSync(zoomSettingsPath(), 'utf-8'))
    return normaliseZoomPercent(raw?.zoomPercent)
  } catch {
    // No file yet, or one we cannot parse: 100% is the honest default.
    return DEFAULT_ZOOM_PERCENT
  }
}

function writeZoomPercent(percent: number) {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(zoomSettingsPath(), JSON.stringify({ zoomPercent: percent }, null, 2), 'utf-8')
  } catch {
    /* a preference that cannot be saved must not stop the app from opening */
  }
}

let zoomPercent = DEFAULT_ZOOM_PERCENT

// ---- A0: the transport choice, and A1: the OBS WebSocket link -----------------
//
// The choice lives in the app's own user data (app-settings.json), never in a
// configuration and never in OBS's files. Whether an install is "existing" is
// decided once at startup from what a 2.x run left behind, before this version
// writes anything of its own: an existing install is pre-answered as MIDI so it
// keeps behaving exactly as 2.8.x did, while a fresh install is asked with
// nothing picked.

// Only files the 2.x app itself writes count: Chromium creates Preferences, Local
// Storage and the rest of its profile inside userData before the app is ready, so
// those are present in a brand-new profile too (measured: a fresh
// --user-data-dir had them by the first whenReady). These four, and the
// generated_headers_* working folders, are ours:
//   - app-settings.json: this version's own answer
//   - ui-settings.json: a text-size change in 2.0+
//   - bundled-firmware: a build from the bundled firmware
//   - .updaterId: a packaged 2.x copy whose update check ran
const EXISTING_INSTALL_FILES = ['app-settings.json', 'ui-settings.json', 'bundled-firmware', '.updaterId']
const APP_SETTINGS_FILE = 'app-settings.json'
const appSettingsPath = () => join(app.getPath('userData'), APP_SETTINGS_FILE)

function locationInput() {
  return { platform: process.platform, env: process.env as Record<string, string | undefined>, home: homedir() }
}

function readAppSettings(): TransportSettings {
  try {
    return normaliseTransportSettings(JSON.parse(readFileSync(appSettingsPath(), 'utf-8')))
  } catch {
    return { transport: null, remembered: false }
  }
}

function writeAppSettings(settings: TransportSettings) {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(appSettingsPath(), JSON.stringify(settings, null, 2), 'utf-8')
  } catch {
    /* a preference that cannot be saved must not stop the app */
  }
}

/** The marker a previous run of the app left in userData, or null for a fresh install. */
function existingInstallMarker(): string | null {
  const dir = app.getPath('userData')
  for (const name of EXISTING_INSTALL_FILES) {
    if (existsSync(join(dir, name))) return name
  }
  try {
    const generated = readdirSync(dir).find((entry) => entry.startsWith('generated_headers_'))
    if (generated) return generated
  } catch {
    /* no userData yet: certainly fresh */
  }
  return null
}

function obsMidiMgPluginPath(): string | null {
  for (const dir of obsPluginDirs(locationInput())) {
    const candidate = join(dir, 'obs-midi-mg')
    if (existsSync(candidate)) return candidate.replace(/\\/g, '/')
  }
  return null
}

let existingInstall = false
let existingInstallMarkerName: string | null = null
let transportSettings: TransportSettings = { transport: null, remembered: false }
let obsService: ObsService | null = null
let obsBridge: ObsBridge | null = null
let obsFeedback: ObsFeedback | null = null
let obsWasConnected = false
let obsStatus: ObsSnapshot | null = null

function transportInfo(): TransportInfo {
  const pluginPath = obsMidiMgPluginPath()
  return {
    transport: transportSettings.transport,
    remembered: transportSettings.remembered,
    effective: effectiveTransport(transportSettings, existingInstall),
    existingInstall,
    existingInstallMarker: existingInstallMarkerName,
    decision: firstRunDecision(transportSettings, existingInstall),
    pluginInstalled: pluginPath !== null,
    pluginPath,
  }
}

function broadcastTransport() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('transport:changed', transportInfo())
}

/**
 * The only path by which the text size changes — the toolbar control, a menu
 * item and startup all funnel through here, so the applied factor, the saved
 * value and what the renderer shows cannot drift apart.
 */
function applyZoom(percent: unknown, persist = true): number {
  zoomPercent = normaliseZoomPercent(percent)
  if (persist) writeZoomPercent(zoomPercent)
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(zoomFactor(zoomPercent))
    mainWindow.webContents.send('ui:zoomChanged', zoomPercent)
  }
  return zoomPercent
}

let mainWindow: BrowserWindow | null = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 720,
    titleBarStyle: 'hidden',
    // The app draws its own title bar, so the native menu bar stays out of the
    // way. It is still installed (Alt reveals it) because its items carry the
    // zoom and reload accelerators.
    autoHideMenuBar: true,
    titleBarOverlay: {
      color: '#1a1a2e',
      symbolColor: '#ffffff',
      height: 40,
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Applying the saved text size here, before the first paint, is what stops
      // the window opening at 100% and jumping to the user's size a frame later.
      zoomFactor: zoomFactor(zoomPercent),
    },
    icon: join(__dirname, '../../assets/icon.ico'),
    show: false,
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
    if (isDev) mainWindow?.webContents.openDevTools()
  })

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

/**
 * A menu exists for two reasons: the accelerators, and a second, familiar way to
 * change the text size. The menu bar itself is auto-hidden — the app draws its
 * own title bar — but menu accelerators keep working while it is hidden.
 *
 * Chromium's default zoom roles are deliberately absent: they set a zoom *level*
 * that this app would neither show nor save, so the two would disagree the moment
 * someone pressed Ctrl+=.
 */
function installMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: 'File', submenu: [{ role: 'quit' }] },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { label: 'Bigger Text', accelerator: 'CommandOrControl+=', click: () => applyZoom(stepZoomPercent(zoomPercent, +1)) },
          { label: 'Smaller Text', accelerator: 'CommandOrControl+-', click: () => applyZoom(stepZoomPercent(zoomPercent, -1)) },
          { label: 'Default Text Size', accelerator: 'CommandOrControl+0', click: () => applyZoom(DEFAULT_ZOOM_PERCENT) },
          { type: 'separator' },
          { role: 'reload' },
          { role: 'toggleDevTools' },
        ],
      },
    ])
  )
}

app.whenReady().then(() => {
  // Web MIDI is how the renderer asks the deck what it is running. Electron refuses
  // the request by default, and SysEx needs its own permission, so grant the MIDI
  // ones and nothing else.
  const allowMidi = (permission: string) => permission === 'midi' || permission === 'midiSysex'
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(allowMidi(String(permission))))
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowMidi(String(permission)))

  zoomPercent = readZoomPercent()
  // Decide "existing install" before this version writes anything of its own, and
  // read the transport choice the user may already have made.
  existingInstallMarkerName = existingInstallMarker()
  existingInstall = existingInstallMarkerName !== null
  transportSettings = readAppSettings()
  obsService = new ObsService({ log: (line) => console.log(line) })
  obsFeedback = new ObsFeedback({
    send: (requestType, requestData) => (obsService ? obsService.send(requestType, requestData) : Promise.resolve({ ok: false, code: -1, comment: 'no OBS service', data: null })),
    emitNote: (note) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('feedback:note', note)
    },
    log: (line) => console.log(line),
  })
  obsFeedback.setOwner(effectiveTransport(transportSettings, existingInstall) === 'websocket')
  obsService.onEvent((event) => obsFeedback?.onEvent(event))
  obsService.onStatus((snapshot) => {
    obsStatus = snapshot
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('obs:status', snapshot)
    // A3 — a fresh session repaints the deck: read the state it should show, then
    // send every controlled control. A lost connection stops feedback until it is back.
    if (snapshot.connection.phase === 'connected' && !obsWasConnected) {
      obsWasConnected = true
      void obsFeedback?.onConnected()
    } else if (snapshot.connection.phase !== 'connected' && obsWasConnected) {
      obsWasConnected = false
      obsFeedback?.onDisconnected()
    }
  })
  obsStatus = obsService.getSnapshot()
  obsBridge = new ObsBridge({
    send: (requestType, requestData) => (obsService ? obsService.send(requestType, requestData) : Promise.resolve({ ok: false, code: -1, comment: 'no OBS service' })),
    getConnected: () => Boolean(obsService && obsService.isConnected()),
    log: (line) => console.log(line),
  })
  createWindow()
  installMenu()
  setupUpdater()
  obsService.start()
  // A beta that can update itself should say so within the first minute, but not
  // while the window is still painting: eight seconds in, one check, no download.
  if (app.isPackaged || process.env.REBELDECK_UPDATE_URL) {
    setTimeout(() => { checkForUpdates() }, 8000)
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// IPC Handlers
ipcMain.handle('dialog:openFile', async (_, options) => {
  const result = await dialog.showOpenDialog(mainWindow!, options)
  return result
})

ipcMain.handle('dialog:saveFile', async (_, options) => {
  const result = await dialog.showSaveDialog(mainWindow!, options)
  return result
})

ipcMain.handle('shell:openExternal', async (_, url) => {
  await shell.openExternal(url)
})

// Run external command and stream output
ipcMain.handle('process:spawn', async (_, command, args, options = {}) => {
  return new Promise((resolve, reject) => {
    // `input` is not a spawn() option — it must be written to the child's stdin,
    // otherwise the child hangs or exits immediately with no data.
    const { input, ...spawnOptions } = options || {}
    const proc = spawn(command, args, {
      cwd: spawnOptions.cwd || process.cwd(),
      ...spawnOptions,
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''

    if (input !== undefined && proc.stdin) {
      proc.stdin.write(typeof input === 'string' ? input : String(input))
      proc.stdin.end()
    }

    proc.stdout?.on('data', (data) => {
      stdout += data.toString()
      mainWindow?.webContents.send('process:stdout', data.toString())
    })

    proc.stderr?.on('data', (data) => {
      stderr += data.toString()
      mainWindow?.webContents.send('process:stderr', data.toString())
    })

    proc.on('close', (code) => {
      resolve({ code, stdout, stderr })
    })

    proc.on('error', (err) => {
      reject(err)
    })
  })
})

// Get app paths
// The installer ships the firmware under resources/, inside Program Files. Every
// later step writes there (generated headers, the PlatformIO build), so hand the
// renderer a copy in the user's data directory instead.
ipcMain.handle('firmware:prepareBundled', async () => {
  const source = join(process.resourcesPath, 'firmware')
  const target = join(app.getPath('userData'), 'bundled-firmware')
  if (!existsSync(join(source, 'platformio.ini'))) {
    return { success: false, error: 'This build does not carry the firmware sources; select a folder manually.' }
  }
  try {
    rmSync(target, { recursive: true, force: true })
    cpSync(source, target, {
      recursive: true,
      filter: (src: string) =>
        !src.includes('__pycache__') && !src.endsWith('.pyc') && !src.includes(`${pathSep}.pio`),
    })
    return { success: true, path: target }
  } catch (err) {
    return { success: false, error: `Could not copy the bundled firmware: ${String(err)}` }
  }
})

// Text size. The renderer asks on mount so it shows what the window actually
// opened at, rather than assuming 100%.
ipcMain.handle('ui:getZoom', () => ({ percent: zoomPercent, presets: [...ZOOM_PRESETS] }))
ipcMain.handle('ui:setZoom', (_, percent) => ({ percent: applyZoom(percent) }))

// ---- Updates -----------------------------------------------------------------
//
// Nothing here is code-signed, so the installer is what SmartScreen meets — once.
// Updates after that are verified by the sha512 in latest.yml, not by a publisher
// certificate, and the UI says so rather than implying a signature that does not
// exist. Downloads are never started without being asked for: a 105 MB fetch on a
// metered connection is the user's decision, not ours.

type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current'; version: string }
  | { status: 'available'; version: string }
  | { status: 'downloading'; percent: number }
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string }

let updateState: UpdateState = { status: 'idle' }

function publishUpdateState(next: UpdateState) {
  updateState = next
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:state', next)
}

/**
 * The updater's own errors are enormous: a GitHub 404 arrives with every response
 * header, cookies included, wrapped in a message a user cannot act on. Say the one
 * thing that is true and actionable instead. The raw text stays in the log.
 */
function describeUpdateError(error: any): string {
  const raw = String(error?.message || error || '')
  if (raw.includes('releases.atom') && raw.includes('404')) {
    return 'The update feed could not be read: the releases are in a private repository, so the app cannot see them without credentials.'
  }
  if (/net::ERR_|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/i.test(raw)) {
    return 'No answer from the update server. Check the connection and try again.'
  }
  if (/sha512|checksum|digest/i.test(raw)) {
    return 'The downloaded file did not match its published checksum, so it was discarded.'
  }
  // Only the first line: the rest is a header dump, which belongs in a log.
  const firstLine = raw.slice(0, raw.indexOf(String.fromCharCode(10)) === -1 ? raw.length : raw.indexOf(String.fromCharCode(10)))
  return (firstLine || 'The update check failed.').slice(0, 240)
}

function setupUpdater() {
  // A packaged app reads build.publish from its own app-update.yml; a development
  // run has neither that file nor a version anyone could update to. The env
  // override exists so the check itself can be exercised against a local feed.
  // A portable copy updates by being replaced, never by installing over itself: an
  // electron-updater install would write into a temporary extraction folder and vanish.
  if (isPortable && !process.env.REBELDECK_UPDATE_URL) return
  const feedOverride = process.env.REBELDECK_UPDATE_URL
  if (!feedOverride && !app.isPackaged) return
  if (feedOverride) autoUpdater.setFeedURL({ provider: 'generic', url: feedOverride } as any)

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.on('checking-for-update', () => publishUpdateState({ status: 'checking' }))
  autoUpdater.on('update-available', (info: any) => publishUpdateState({ status: 'available', version: info.version }))
  autoUpdater.on('update-not-available', (info: any) => publishUpdateState({ status: 'current', version: info.version }))
  autoUpdater.on('download-progress', (progress: any) =>
    publishUpdateState({ status: 'downloading', percent: Math.max(0, Math.min(100, Math.round(progress.percent))) })
  )
  autoUpdater.on('update-downloaded', (info: any) => publishUpdateState({ status: 'ready', version: info.version }))
  autoUpdater.on('error', (error: any) => publishUpdateState({ status: 'error', message: describeUpdateError(error) }))
}

async function checkForUpdates(): Promise<UpdateState> {
  if (isPortable) {
    publishUpdateState({ status: 'idle' })
    return {
      status: 'idle',
      message: 'This is the portable copy: replace the folder with a newer download to update.',
    }
  }
  const feedOverride = process.env.REBELDECK_UPDATE_URL
  if (!feedOverride && !app.isPackaged) {
    publishUpdateState({ status: 'idle' })
    return { status: 'error', message: 'This is a development run; updates are checked by the installed app.' }
  }
  try {
    await autoUpdater.checkForUpdates()
  } catch (error: any) {
    // A missing network is an ordinary answer, not a crash: say why and stay idle.
    publishUpdateState({ status: 'error', message: describeUpdateError(error) })
  }
  return updateState
}

ipcMain.handle('update:check', () => checkForUpdates())
ipcMain.handle('update:state', () => updateState)
ipcMain.handle('update:download', async () => {
  try {
    await autoUpdater.downloadUpdate()
  } catch (error: any) {
    publishUpdateState({ status: 'error', message: describeUpdateError(error) })
  }
  return updateState
})
ipcMain.handle('update:install', () => {
  // Restarts into the new version. Deliberately the only place that quits.
  autoUpdater.quitAndInstall()
  return { ok: true }
})

ipcMain.handle('app:getPaths', () => {
  return {
    portable: isPortable,
    platform: process.platform,
    userData: app.getPath('userData'),
    temp: app.getPath('temp'),
    exe: app.getPath('exe'),
    resources: getResourcesPath(),
    generator: getGeneratorPath(),
    schema: getSchemaPath(),
    examples: getExamplesPath(),
    // The renderer prints this in the title bar: a beta the user can identify from
    // a screenshot, instead of a number they have to guess from the installer name.
    version: app.getVersion(),
  }
})

// File operations
ipcMain.handle('fs:readFile', async (_, filePath) => {
  try {
    const content = readFileSync(filePath, 'utf-8')
    return { success: true, content }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})

ipcMain.handle('fs:writeFile', async (_, filePath, content) => {
  try {
    writeFileSync(filePath, content, 'utf-8')
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})

// ---- A0 / A1 IPC ---------------------------------------------------------------

ipcMain.handle('transport:get', () => transportInfo())

ipcMain.handle('transport:set', (_, mode, remembered) => {
  if (!isTransportMode(mode)) throw new Error(`unknown transport: ${String(mode)}`)
  transportSettings = normaliseTransportSettings({ transport: mode, remembered: remembered === true })
  writeAppSettings(transportSettings)
  // A3 — one driver owns feedback: moving to MIDI hands the deck back to the plugin.
  obsFeedback?.setOwner(effectiveTransport(transportSettings, existingInstall) === 'websocket')
  broadcastTransport()
  return transportInfo()
})

ipcMain.handle('obs:status', () => {
  if (!obsService) return obsStatus
  return obsService.getSnapshot()
})

ipcMain.handle('obs:refresh', async () => {
  if (!obsService) return obsStatus
  return obsService.refresh()
})

// A2 — the bridge: the renderer pushes the active mapping and forwards the deck's
// control messages (it is the side that owns Web MIDI); the plan and the requests
// live here, next to the connection.
ipcMain.handle('bridge:configure', (_, mapping) => {
  if (!obsBridge) return null
  const normalised = normaliseObsMapping(mapping)
  obsFeedback?.setMapping(normalised)
  return obsBridge.setMapping(normalised)
})

ipcMain.handle('feedback:status', () => (obsFeedback ? obsFeedback.getStatus() : null))

ipcMain.handle('bridge:deck', async (_, control, value) => {
  if (!obsBridge) return { control: String(control), sent: 0, skipped: 'bridge not ready', ok: false }
  // One driver at a time: in MIDI mode obs-midi-mg owns the deck, so a control
  // message must not reach OBS through the bridge even if something forwards one.
  if (effectiveTransport(transportSettings, existingInstall) !== 'websocket') {
    return { control: String(control), sent: 0, skipped: 'MIDI transport: obs-midi-mg drives the deck', ok: false }
  }
  return obsBridge.handle(control, value)
})

ipcMain.handle('bridge:status', () => (obsBridge ? obsBridge.getStatus() : null))
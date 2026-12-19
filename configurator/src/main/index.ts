import { app, BrowserWindow, ipcMain, dialog, shell, session, Menu, Tray, nativeImage } from 'electron'
import { join, dirname, sep as pathSep } from 'path'
import { homedir } from 'os'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, cpSync, unlinkSync } from 'fs'
import { spawn, execFileSync } from 'child_process'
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
import { NativeMidi, readNativeMidiSetting, writeNativeMidiSetting } from './midi-native'
import { normaliseObsMapping, type ObsMapping } from '../shared/obs-mapping'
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
// T0 — the native MIDI sidecar (ports, listen, send, sysex, identity); asked for by lib/midi.ts
let nativeMidi: NativeMidi | null = null

function createWindow(showOnReady = true) {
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
    // A5: launched at login with --hidden — the app waits in the tray with no window.
    if (showOnReady) mainWindow?.show()
    if (isDev) mainWindow?.webContents.openDevTools()
  })

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // A5: closing hides to the tray; the bridge, the deck and the LEDs keep working.
  // Quit lives in the tray menu (and File → Quit), which sets isQuitting first.
  mainWindow.on('close', (event) => {
    if (isQuitting || !tray) return
    event.preventDefault()
    hideWindowToTray()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// ---- A5: the tray, a bridge that outlives the window, and autostart -------------------

let tray: Tray | null = null
let isQuitting = false
const launchHidden = process.argv.includes('--hidden')

/** The mapping file main reads itself: the bridge and the LEDs run with no window open. */
function mappingFile(): string {
  return join(app.getPath('userData'), 'obs-mapping.json')
}

function readStoredMapping(): ObsMapping {
  try {
    return normaliseObsMapping(JSON.parse(readFileSync(mappingFile(), 'utf-8')))
  } catch {
    return { bindings: [] }
  }
}

function writeStoredMapping(mapping: ObsMapping): void {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(mappingFile(), JSON.stringify(mapping, null, 2), 'utf-8')
  } catch {
    /* a mapping that cannot be saved must not stop the bridge */
  }
}

function applyMapping(raw: unknown, persist: boolean) {
  const normalised = normaliseObsMapping(raw)
  if (persist) writeStoredMapping(normalised)
  obsFeedback?.setMapping(normalised)
  const status = obsBridge ? obsBridge.setMapping(normalised) : null
  refreshTray()
  return status
}

function trayIconImage(): Electron.NativeImage {
  const candidates = [
    join(__dirname, '../../build-resources/icon.png'), // dev: configurator/build-resources
    join(process.resourcesPath, 'icon.png'), // packaged: resources/icon.png
  ]
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        const image = nativeImage.createFromPath(candidate)
        if (!image.isEmpty()) return image.resize({ width: 16, height: 16 })
      }
    } catch {
      /* try the next candidate */
    }
  }
  try {
    return nativeImage.createFromPath(app.getPath('exe')).resize({ width: 16, height: 16 })
  } catch {
    return nativeImage.createEmpty()
  }
}

function trayStatusLine(): string {
  const snapshot = obsService?.getSnapshot() || obsStatus
  const phase = snapshot?.connection?.phase || 'connecting'
  const detail = snapshot?.connection?.detail
  const obs =
    phase === 'connected'
      ? `OBS connected${snapshot?.obs?.version ? ` · ${snapshot.obs.version}` : ''}`
      : phase === 'reconnecting'
        ? 'OBS reconnecting…'
        : `OBS not connected${detail ? ` — ${detail}` : ''}`
  const transport = effectiveTransport(transportSettings, existingInstall) === 'websocket' ? 'WebSocket bridge' : 'MIDI via obs-midi-mg'
  return `${obs} · ${transport}`
}

function showWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(true)
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function hideWindowToTray(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide()
  console.log('tray: window hidden; the bridge keeps running')
}

function refreshTray(): void {
  if (!tray) return
  const websocket = effectiveTransport(transportSettings, existingInstall) === 'websocket'
  const feedback = obsFeedback?.getStatus()
  const status = trayStatusLine()
  const fed = websocket && feedback ? ` · ${feedback.controlled} LED${feedback.controlled === 1 ? '' : 's'} fed` : ''
  tray.setToolTip(`RebellDeck — ${status}`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: status + fed, enabled: false },
      { label: websocket ? 'Transport: WebSocket (built into the app)' : 'Transport: MIDI (obs-midi-mg)', enabled: false },
      { type: 'separator' },
      { label: 'Open RebellDeck', click: () => showWindow() },
      {
        label: 'Start at login',
        type: 'checkbox',
        checked: getAutostartEnabled(),
        click: (item) => {
          setAutostart(Boolean(item.checked))
          refreshTray()
        },
      },
      { type: 'separator' },
      {
        label: 'Quit RebellDeck',
        click: () => {
          isQuitting = true
          app.quit()
        },
      },
    ]),
  )
}

function createTray(): void {
  if (tray) return
  try {
    tray = new Tray(trayIconImage())
    tray.setToolTip('RebellDeck')
    tray.on('click', () => showWindow())
    tray.on('double-click', () => showWindow())
    refreshTray()
    console.log('tray: created')
  } catch (error: any) {
    // A desktop with no tray (some Linux sessions) must not lose the app: closing quits then.
    tray = null
    console.log(`tray: unavailable (${String(error?.message || error)})`)
  }
}

function linuxAutostartFile(): string {
  const base = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'autostart', 'rebelldeck-configurator.desktop')
}

// Windows autostart is written straight to the Run key: Electron's setLoginItemSettings
// leaves the executable path unquoted there, which breaks as soon as the install path
// has a space in it (ours does: "RebellDeck Firmware Configurator"). reg.exe gets the
// quoted command line, and --hidden tells the app to start in the tray with no window.
const WIN_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const WIN_AUTOSTART_NAME = 'RebellDeck Configurator'

function autostartExecutable(): string {
  // A portable copy must point at its own exe (the extraction folder is temporary).
  return process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe')
}

function getAutostartEnabled(): boolean {
  try {
    if (process.platform === 'linux') return existsSync(linuxAutostartFile())
    if (process.platform === 'win32') {
      execFileSync('reg', ['query', WIN_RUN_KEY, '/v', WIN_AUTOSTART_NAME], { stdio: 'ignore' })
      return true
    }
    if (process.platform === 'darwin') return Boolean(app.getLoginItemSettings().openAtLogin)
  } catch {
    /* missing = off */
  }
  return false
}

function setAutostart(enabled: boolean): boolean {
  try {
    if (process.platform === 'linux') {
      const file = linuxAutostartFile()
      if (enabled) {
        mkdirSync(dirname(file), { recursive: true })
        const executable = process.env.APPIMAGE || autostartExecutable()
        writeFileSync(
          file,
          `[Desktop Entry]\nType=Application\nName=RebellDeck Configurator\nComment=OBS bridge and deck configurator\nExec="${executable}" --hidden\nX-GNOME-Autostart-enabled=true\n`,
          'utf-8',
        )
      } else if (existsSync(file)) {
        unlinkSync(file)
      }
    } else if (process.platform === 'win32') {
      if (enabled) {
        execFileSync('reg', ['add', WIN_RUN_KEY, '/v', WIN_AUTOSTART_NAME, '/t', 'REG_SZ', '/d', `"${autostartExecutable()}" --hidden`, '/f'], { stdio: 'ignore' })
      } else {
        try {
          execFileSync('reg', ['delete', WIN_RUN_KEY, '/v', WIN_AUTOSTART_NAME, '/f'], { stdio: 'ignore' })
        } catch {
          /* already gone */
        }
      }
    } else if (process.platform === 'darwin') {
      app.setLoginItemSettings({ openAtLogin: enabled, openAsHidden: true, args: ['--hidden'] })
    }
  } catch (error: any) {
    console.log(`autostart: could not change (${String(error?.message || error)})`)
  }
  return getAutostartEnabled()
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

// A5 — one copy of the app. Launching it again (or clicking its icon) brings the window of
// the copy already running in the tray to the front instead of starting a second bridge.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showWindow()
  })
}

app.on('before-quit', () => {
  isQuitting = true
  nativeMidi?.dispose()
})

app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return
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
  // T0 — the native MIDI sidecar; started lazily on the first midi:* call.
  nativeMidi = new NativeMidi()
  nativeMidi.onEvent((event) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('midi:event', event)
  })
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
    refreshTray()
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
  // A5 — the mapping comes from the file main keeps, not only from the window: the bridge
  // has targets and LEDs before the renderer has even loaded, and keeps them with it closed.
  applyMapping(readStoredMapping(), false)
  createWindow(!launchHidden)
  createTray()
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
  // A5 — the window is hidden, not closed; if a window truly goes away with no tray to live
  // in, the app still exits like before.
  if (process.platform !== 'darwin' && !tray) app.quit()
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
  refreshTray()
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
  // A5: pushing the mapping also stores it, so the bridge runs from the file when no window exists.
  return applyMapping(mapping, true)
})

// A5 — tray and autostart
ipcMain.handle('app:autostart', () => getAutostartEnabled())

ipcMain.handle('app:setAutostart', (_, enabled) => {
  const value = setAutostart(Boolean(enabled))
  refreshTray()
  return value
})

ipcMain.handle('app:trayInfo', () => ({
  created: Boolean(tray),
  status: trayStatusLine(),
  autostart: getAutostartEnabled(),
  mappingFile: mappingFile(),
}))

ipcMain.handle('app:hideToTray', () => {
  hideWindowToTray()
  return true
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

// ---- T0: native MIDI (the deck without Web MIDI) -------------------------------------------
// Every call answers { ok, ... }; a missing sidecar is an answer, not a crash. The renderer's
// lib/midi.ts is the only caller. `midi:event` carries what the deck sends while listening.
ipcMain.handle('midi:status', () => (nativeMidi ? nativeMidi.status() : { available: false, exe: null, running: false, nativeMidi: false, lastError: 'not ready' }))
ipcMain.handle('midi:setNative', (_, enabled) => {
  writeNativeMidiSetting(enabled === true)
  return { nativeMidi: readNativeMidiSetting() }
})
ipcMain.handle('midi:ports', () => (nativeMidi ? nativeMidi.ports() : { ok: false, error: 'not ready' }))
ipcMain.handle('midi:listen', () => (nativeMidi ? nativeMidi.listen() : { ok: false, error: 'not ready' }))
ipcMain.handle('midi:stop', () => (nativeMidi ? nativeMidi.stop() : { ok: false, error: 'not ready' }))
ipcMain.handle('midi:send', (_, kind, channel, number, value) => (nativeMidi ? nativeMidi.send(kind, channel, number, value) : { ok: false, error: 'not ready' }))
ipcMain.handle('midi:sysex', (_, bytes) => (nativeMidi ? nativeMidi.sysex(bytes) : { ok: false, error: 'not ready' }))
ipcMain.handle('midi:identity', (_, timeoutMs) => (nativeMidi ? nativeMidi.identity(timeoutMs) : { ok: false, error: 'not ready' }))
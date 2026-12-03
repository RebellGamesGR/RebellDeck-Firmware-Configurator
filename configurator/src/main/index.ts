import { app, BrowserWindow, ipcMain, dialog, shell, session } from 'electron'
import { join, dirname, sep as pathSep } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync } from 'fs'
import { spawn } from 'child_process'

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

let mainWindow: BrowserWindow | null = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 720,
    titleBarStyle: 'hidden',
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

app.whenReady().then(() => {
  // Web MIDI is how the renderer asks the deck what it is running. Electron refuses
  // the request by default, and SysEx needs its own permission, so grant the MIDI
  // ones and nothing else.
  const allowMidi = (permission: string) => permission === 'midi' || permission === 'midiSysex'
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(allowMidi(String(permission))))
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowMidi(String(permission)))

  createWindow()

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

// Copy the prebuilt UF2 straight onto a board in BOOTSEL mode. The RPI-RP2 volume
// is identified by its marker file; the volume disappearing again is the board's
// only acknowledgement that it accepted the image. A packaged build carries the
// images in resources/uf2, a dev checkout in build-resources/uf2.
const uf2Dirs = (arch: string) => [
  join(process.resourcesPath, 'uf2', arch),
  join(getResourcesPath(), 'uf2', arch),
  join(getResourcesPath(), 'build-resources', 'uf2', arch),
]
const findUf2Dir = (arch: string) => uf2Dirs(arch).find((dir) => existsSync(dir)) || null

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const isBootsel = (root: string) => existsSync(join(root, 'INFO_UF2.TXT'))
const mountedDrives = (skip: Set<string>) => {
  for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`
    if (skip.has(root) || !isBootsel(root)) continue
    return root
  }
  return null
}

ipcMain.handle('firmware:flashUf2', async (_, arch: string, envs: string[]) => {
  const dir = findUf2Dir(arch)
  if (!dir) {
    return { success: false, error: `This build carries no prebuilt UF2 images for ${arch} (looked in ${uf2Dirs(arch).join(', ')}).` }
  }
  const missing = envs.filter((env) => !existsSync(join(dir, `${env}.uf2`)))
  if (missing.length) {
    return { success: false, error: `No prebuilt image for ${missing.join(', ')} in ${dir}.` }
  }

  const findDrive = () => {
    for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
      const root = `${letter}:\\`
      if (isBootsel(root)) return root
    }
    return null
  }

  const waitFor = async (appear: boolean, timeoutMs: number): Promise<string | true | null> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const found = findDrive()
      if (appear) {
        if (found) return found
      } else {
        if (!found) return true
      }
      await sleep(250)
    }
    return null
  }

  const copied: string[] = []
  for (const env of envs) {
    const target = await waitFor(true, 60000)
    if (!target) return { success: false, error: `No board appeared in BOOTSEL mode for ${env}.`, copied }
    try {
      cpSync(join(dir, `${env}.uf2`), join(target, 'firmware.uf2'))
    } catch (err) {
      return { success: false, error: `Could not write ${env}.uf2 to ${target}: ${String(err)}`, copied }
    }
    copied.push(env)
    const released = await waitFor(false, 30000)
    if (!released) {
      return {
        success: false,
        error: `${env}.uf2 was written to ${target} but the board did not reboot — unplug and replug it, or check the USB cable.`,
        copied,
      }
    }
  }
  return { success: true, copied }
})

ipcMain.handle('app:getPaths', () => {
  return {
    userData: app.getPath('userData'),
    temp: app.getPath('temp'),
    exe: app.getPath('exe'),
    resources: getResourcesPath(),
    generator: getGeneratorPath(),
    schema: getSchemaPath(),
    examples: getExamplesPath(),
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
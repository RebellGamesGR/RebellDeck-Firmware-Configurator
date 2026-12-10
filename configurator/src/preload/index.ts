import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('electron', {
  dialog: {
    openFile: (options: Electron.OpenDialogOptions) => ipcRenderer.invoke('dialog:openFile', options),
    saveFile: (options: Electron.SaveDialogOptions) => ipcRenderer.invoke('dialog:saveFile', options),
  },
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  },
  process: {
    spawn: (
      command: string,
      args: string[],
      options?: { cwd?: string; input?: string; env?: Record<string, string> }
    ) => ipcRenderer.invoke('process:spawn', command, args, options),
    onStdout: (callback: (data: string) => void) => {
      ipcRenderer.on('process:stdout', (_, data) => callback(data))
    },
    onStderr: (callback: (data: string) => void) => {
      ipcRenderer.on('process:stderr', (_, data) => callback(data))
    },
    removeListeners: () => {
      ipcRenderer.removeAllListeners('process:stdout')
      ipcRenderer.removeAllListeners('process:stderr')
    },
  },
  app: {
    getPaths: () => ipcRenderer.invoke('app:getPaths'),
  },
  // Text size, applied to the web contents by the main process and saved in the
  // user's data directory.
  ui: {
    getZoom: () => ipcRenderer.invoke('ui:getZoom'),
    setZoom: (percent: number) => ipcRenderer.invoke('ui:setZoom', percent),
    onZoomChanged: (callback: (percent: number) => void) => {
      ipcRenderer.on('ui:zoomChanged', (_, percent) => callback(percent))
    },
  },
  // Updates. The renderer asks for a check, and listens for the state the main
  // process publishes as the check, the download and the install progress.
  update: {
    state: () => ipcRenderer.invoke('update:state'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onState: (callback: (state: unknown) => void) => {
      ipcRenderer.on('update:state', (_, state) => callback(state))
    },
  },
  // Top-level, because the renderer calls window.electron.firmware.*. Keeping it
  // nested under `app` made every firmware call a TypeError at runtime.
  firmware: {
    prepareBundled: () => ipcRenderer.invoke('firmware:prepareBundled'),
  },
  fs: {
    readFile: (filePath: string) => ipcRenderer.invoke('fs:readFile', filePath),
    writeFile: (filePath: string, content: string) => ipcRenderer.invoke('fs:writeFile', filePath, content),
  },
})

export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current'; version: string }
  | { status: 'available'; version: string }
  | { status: 'downloading'; percent: number }
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string }

declare global {
  interface Window {
    electron: {
      dialog: {
        openFile: (options: Electron.OpenDialogOptions) => Promise<Electron.OpenDialogReturnValue>
        saveFile: (options: Electron.SaveDialogOptions) => Promise<Electron.SaveDialogReturnValue>
      }
      shell: {
        openExternal: (url: string) => Promise<void>
      }
      process: {
        spawn: (command: string, args: string[], options?: { cwd?: string; input?: string; env?: Record<string, string> }) => Promise<{ code: number; stdout: string; stderr: string }>
        onStdout: (callback: (data: string) => void) => void
        onStderr: (callback: (data: string) => void) => void
        removeListeners: () => void
      }
      app: {
        getPaths: () => Promise<{
          userData: string
          temp: string
          exe: string
          resources: string
          generator: string
          schema: string
          examples: string
          version: string
          // 'win32' | 'darwin' | 'linux': the renderer chooses its Python and PlatformIO by it.
          platform: string
          portable: boolean
        }>
      }
      ui: {
        getZoom: () => Promise<{ percent: number; presets: number[] }>
        setZoom: (percent: number) => Promise<{ percent: number }>
        onZoomChanged: (callback: (percent: number) => void) => void
      }
      update: {
        state: () => Promise<UpdateState>
        check: () => Promise<UpdateState>
        download: () => Promise<UpdateState>
        install: () => Promise<{ ok: boolean }>
        onState: (callback: (state: UpdateState) => void) => void
      }
      firmware: {
        prepareBundled: () => Promise<{ success: boolean; path?: string; error?: string }>
      }
      fs: {
        readFile: (filePath: string) => Promise<{ success: boolean; content?: string; error?: string }>
        writeFile: (filePath: string, content: string) => Promise<{ success: boolean; error?: string }>
      }
    }
  }
}
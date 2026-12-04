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
  // Top-level, because the renderer calls window.electron.firmware.*. Keeping it
  // nested under `app` made every firmware call a TypeError at runtime.
  firmware: {
    prepareBundled: () => ipcRenderer.invoke('firmware:prepareBundled'),
    flashUf2: (arch: string, envs: string[]) => ipcRenderer.invoke('firmware:flashUf2', arch, envs),
  },
  fs: {
    readFile: (filePath: string) => ipcRenderer.invoke('fs:readFile', filePath),
    writeFile: (filePath: string, content: string) => ipcRenderer.invoke('fs:writeFile', filePath, content),
  },
})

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
        }>
      }
      ui: {
        getZoom: () => Promise<{ percent: number; presets: number[] }>
        setZoom: (percent: number) => Promise<{ percent: number }>
        onZoomChanged: (callback: (percent: number) => void) => void
      }
      firmware: {
        prepareBundled: () => Promise<{ success: boolean; path?: string; error?: string }>
        flashUf2: (arch: string, envs: string[]) => Promise<{ success: boolean; copied?: string[]; error?: string }>
      }
      fs: {
        readFile: (filePath: string) => Promise<{ success: boolean; content?: string; error?: string }>
        writeFile: (filePath: string, content: string) => Promise<{ success: boolean; error?: string }>
      }
    }
  }
}
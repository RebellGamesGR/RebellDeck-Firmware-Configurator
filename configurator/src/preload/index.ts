import { contextBridge, ipcRenderer } from 'electron'
import type { TransportInfo, TransportMode, ObsSnapshot } from '../shared/obs-transport'
import type { BridgeStatus, FeedbackStatus } from '../shared/obs-mapping'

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
    // A5 — the tray and autostart: the app hides to the tray on close and can start with Windows.
    getAutostart: () => ipcRenderer.invoke('app:autostart'),
    setAutostart: (enabled: boolean) => ipcRenderer.invoke('app:setAutostart', enabled),
    trayInfo: () => ipcRenderer.invoke('app:trayInfo'),
    hideToTray: () => ipcRenderer.invoke('app:hideToTray'),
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
  // A0 — which transport reaches OBS (MIDI through obs-midi-mg, or WebSocket
  // direct). App-level settings, stored in userData, never on the deck.
  transport: {
    get: () => ipcRenderer.invoke('transport:get'),
    set: (mode: TransportMode, remember: boolean) => ipcRenderer.invoke('transport:set', mode, remember),
    onChanged: (callback: (info: TransportInfo) => void) => {
      ipcRenderer.on('transport:changed', (_, info) => callback(info))
    },
  },
  // A1 — the OBS WebSocket link, owned by the main process.
  // A2 — the bridge: the renderer hands over the active mapping and the deck's
  // control messages (Web MIDI lives in the page); main plans and sends the requests.
  bridge: {
    configure: (mapping: unknown) => ipcRenderer.invoke('bridge:configure', mapping),
    deck: (control: string, value: number) => ipcRenderer.invoke('bridge:deck', control, value),
    status: () => ipcRenderer.invoke('bridge:status'),
  },
  // A3 — feedback notes for the deck (lamps, keypad pixels, mixer mute column).
  feedback: {
    status: () => ipcRenderer.invoke('feedback:status'),
    onNote: (callback: (note: { control: string; velocity: number; reason: string }) => void) => {
      const listener = (_event: unknown, note: { control: string; velocity: number; reason: string }) => callback(note)
      ipcRenderer.on('feedback:note', listener)
      return () => {
        ipcRenderer.removeListener('feedback:note', listener)
      }
    },
  },
  // T0 — the native MIDI service (the deck without Web MIDI). lib/midi.ts is the only caller;
  // the service itself is the Rust sidecar with a JSON-lines protocol.
  midi: {
    status: () => ipcRenderer.invoke('midi:status'),
    setNative: (enabled: boolean) => ipcRenderer.invoke('midi:setNative', enabled),
    ports: () => ipcRenderer.invoke('midi:ports'),
    listen: () => ipcRenderer.invoke('midi:listen'),
    stop: () => ipcRenderer.invoke('midi:stop'),
    send: (kind: 'note' | 'cc', channel: number, number: number, value: number) => ipcRenderer.invoke('midi:send', kind, channel, number, value),
    sysex: (bytes: number[]) => ipcRenderer.invoke('midi:sysex', bytes),
    identity: (timeoutMs?: number) => ipcRenderer.invoke('midi:identity', timeoutMs),
    onEvent: (callback: (event: any) => void) => {
      const listener = (_e: unknown, event: any) => callback(event)
      ipcRenderer.on('midi:event', listener)
      return () => {
        ipcRenderer.removeListener('midi:event', listener)
      }
    },
  },
  obs: {
    status: () => ipcRenderer.invoke('obs:status'),
    refresh: () => ipcRenderer.invoke('obs:refresh'),
    onStatus: (callback: (snapshot: ObsSnapshot) => void) => {
      const listener = (_event: unknown, snapshot: ObsSnapshot) => callback(snapshot)
      ipcRenderer.on('obs:status', listener)
      // Returns the unsubscribe: a dialog opened twenty times must not leave
      // twenty listeners behind.
      return () => {
        ipcRenderer.removeListener('obs:status', listener)
      }
    },
  },
})

export interface MidiPortInfo {
  name: string
  connected: boolean
  deck: boolean
}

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
        /** A5: whether the app starts at login, and the tray's state for diagnostics. */
        getAutostart: () => Promise<boolean>
        setAutostart: (enabled: boolean) => Promise<boolean>
        trayInfo: () => Promise<{ created: boolean; status: string; autostart: boolean; mappingFile: string }>
        hideToTray: () => Promise<boolean>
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
      transport: {
        get: () => Promise<TransportInfo>
        set: (mode: TransportMode, remember: boolean) => Promise<TransportInfo>
        onChanged: (callback: (info: TransportInfo) => void) => void
      }
      obs: {
        status: () => Promise<ObsSnapshot | null>
        refresh: () => Promise<ObsSnapshot | null>
        onStatus: (callback: (snapshot: ObsSnapshot) => void) => () => void
      }
      bridge: {
        configure: (mapping: unknown) => Promise<BridgeStatus | null>
        deck: (control: string, value: number) => Promise<{ control: string; sent: number; skipped: string | null; ok: boolean }>
        status: () => Promise<BridgeStatus | null>
      }
      feedback: {
        status: () => Promise<FeedbackStatus | null>
        onNote: (callback: (note: { control: string; velocity: number; reason: string }) => void) => () => void
      }
      midi: {
        status: () => Promise<{ available: boolean; exe: string | null; running: boolean; nativeMidi: boolean; lastError: string | null }>
        setNative: (enabled: boolean) => Promise<{ nativeMidi: boolean }>
        ports: () => Promise<{ ok: boolean; error?: string; ports?: { inputs: MidiPortInfo[]; outputs: MidiPortInfo[] } }>
        listen: () => Promise<{ ok: boolean; error?: string; listening?: boolean }>
        stop: () => Promise<{ ok: boolean; error?: string }>
        send: (kind: 'note' | 'cc', channel: number, number: number, value: number) => Promise<{ ok: boolean; error?: string }>
        sysex: (bytes: number[]) => Promise<{ ok: boolean; error?: string }>
        identity: (timeoutMs?: number) => Promise<{ ok: boolean; error?: string; device?: string; report?: { firmware: string; contract: number; revision: number; revisionHex: string; features: string[]; missing: string[] } }>
        onEvent: (callback: (event: { event: 'message'; kind: 'note' | 'cc'; channel: number; number: number; value: number; raw: number[] } | { event: 'sysex'; bytes: number[] }) => void) => () => void
      }
    }
  }
}
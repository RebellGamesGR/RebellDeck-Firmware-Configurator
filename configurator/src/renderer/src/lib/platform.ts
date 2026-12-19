// U0/T1 — the platform adapter: the renderer's one door into the shell.
//
// Every component and lib reaches the shell through this file, never through
// window.electron or a Tauri API directly. The Electron implementation forwards to the
// preload bridge (window.electron.*); the Tauri implementation will be the same
// shape with invoke/listen — the components do not change when the shell does.
// tests/ui-workspaces.test.cjs fails the build if a component calls window.electron
// directly or if a method here is missing from the preload contract.

type ElectronBridge = Window['electron']

function bridge(): ElectronBridge {
  const api = (window as any)?.electron as ElectronBridge | undefined
  if (!api) throw new Error('The shell bridge is not available (window.electron is missing).')
  return api
}

export function hasShell(): boolean {
  return Boolean((window as any)?.electron)
}

export const platform = {
  dialog: {
    openFile: (options: Electron.OpenDialogOptions) => bridge().dialog.openFile(options),
    saveFile: (options: Electron.SaveDialogOptions) => bridge().dialog.saveFile(options),
  },
  shell: {
    openExternal: (url: string) => bridge().shell.openExternal(url),
  },
  process: {
    spawn: (
      command: string,
      args: string[],
      options?: { cwd?: string; input?: string; env?: Record<string, string> },
    ) => bridge().process.spawn(command, args, options),
    onStdout: (callback: (data: string) => void) => bridge().process.onStdout(callback),
    onStderr: (callback: (data: string) => void) => bridge().process.onStderr(callback),
    removeListeners: () => bridge().process.removeListeners(),
  },
  app: {
    getPaths: () => bridge().app.getPaths(),
    getAutostart: () => bridge().app.getAutostart(),
    setAutostart: (enabled: boolean) => bridge().app.setAutostart(enabled),
    trayInfo: () => bridge().app.trayInfo(),
    hideToTray: () => bridge().app.hideToTray(),
  },
  ui: {
    getZoom: () => bridge().ui.getZoom(),
    setZoom: (percent: number) => bridge().ui.setZoom(percent),
    onZoomChanged: (callback: (percent: number) => void) => bridge().ui.onZoomChanged(callback),
  },
  update: {
    state: () => bridge().update.state(),
    check: () => bridge().update.check(),
    download: () => bridge().update.download(),
    install: () => bridge().update.install(),
    onState: (callback: (state: any) => void) => bridge().update.onState(callback),
  },
  firmware: {
    prepareBundled: () => bridge().firmware.prepareBundled(),
  },
  fs: {
    readFile: (filePath: string) => bridge().fs.readFile(filePath),
    writeFile: (filePath: string, content: string) => bridge().fs.writeFile(filePath, content),
  },
  transport: {
    get: () => bridge().transport.get(),
    set: (mode: any, remember: boolean) => bridge().transport.set(mode, remember),
    onChanged: (callback: (info: any) => void) => bridge().transport.onChanged(callback),
  },
  obs: {
    status: () => bridge().obs.status(),
    refresh: () => bridge().obs.refresh(),
    onStatus: (callback: (snapshot: any) => void) => bridge().obs.onStatus(callback),
  },
  bridge: {
    configure: (mapping: unknown) => bridge().bridge.configure(mapping),
    deck: (control: string, value: number) => bridge().bridge.deck(control, value),
    status: () => bridge().bridge.status(),
  },
  feedback: {
    status: () => bridge().feedback.status(),
    onNote: (callback: (note: { control: string; velocity: number; reason: string }) => void) => bridge().feedback.onNote(callback),
  },
  midi: {
    status: () => bridge().midi.status(),
    setNative: (enabled: boolean) => bridge().midi.setNative(enabled),
    ports: () => bridge().midi.ports(),
    listen: () => bridge().midi.listen(),
    stop: () => bridge().midi.stop(),
    send: (kind: 'note' | 'cc', channel: number, number: number, value: number) => bridge().midi.send(kind, channel, number, value),
    sysex: (bytes: number[]) => bridge().midi.sysex(bytes),
    identity: (timeoutMs?: number) => bridge().midi.identity(timeoutMs),
    onEvent: (callback: (event: any) => void) => bridge().midi.onEvent(callback),
  },
}

export type Platform = typeof platform

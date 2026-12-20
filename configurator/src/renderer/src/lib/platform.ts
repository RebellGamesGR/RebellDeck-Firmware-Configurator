// U0/T1 — the platform adapter: the renderer's one door into the shell.
//
// Every component and lib reaches the shell through this file, never through
// window.electron or a Tauri API directly. Two implementations live behind the same
// methods: the Electron one forwards to the preload bridge (window.electron.*), and
// the Tauri one (T2) invokes the commands of src-tauri/src/main.rs and listens to
// its events through window.__TAURI__ (withGlobalTauri). Components do not change
// when the shell does.
// tests/ui-workspaces.test.cjs fails the build if a component calls window.electron
// directly or if a method here is missing from the preload contract.

type ElectronBridge = Window['electron']

function bridge(): ElectronBridge {
  const api = (window as any)?.electron as ElectronBridge | undefined
  if (!api) throw new Error('The shell bridge is not available (window.electron is missing).')
  return api
}

interface TauriGlobal {
  core: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<any> }
  event: { listen: (name: string, handler: (event: { payload: any }) => void) => Promise<() => void> }
}

function tauriGlobal(): TauriGlobal | null {
  const api = (window as any).__TAURI__ as TauriGlobal | undefined
  return api && api.core && typeof api.core.invoke === 'function' && api.event ? api : null
}

export function isTauriShell(): boolean {
  return !(window as any)?.electron && Boolean(tauriGlobal())
}

export function hasShell(): boolean {
  return Boolean((window as any)?.electron) || Boolean(tauriGlobal())
}

const call = (cmd: string, args?: Record<string, unknown>) => tauriGlobal()!.core.invoke(cmd, args)

/** Subscribe to a shell event; returns the synchronous unsubscribe the API promises. */
function listen(name: string, callback: (payload: any) => void): () => void {
  if (!isTauriShell()) return () => {}
  let unlisten: (() => void) | null = null
  let cancelled = false
  void tauriGlobal()!
    .event.listen(name, (event) => callback(event.payload))
    .then((stop) => {
      if (cancelled) stop()
      else unlisten = stop
    })
    .catch(() => {})
  return () => {
    cancelled = true
    if (unlisten) unlisten()
  }
}

export const platform = {
  dialog: {
    openFile: (options: Electron.OpenDialogOptions) =>
      isTauriShell() ? call('dialog_open_file', { options }) : bridge().dialog.openFile(options),
    saveFile: (options: Electron.SaveDialogOptions) =>
      isTauriShell() ? call('dialog_save_file', { options }) : bridge().dialog.saveFile(options),
  },
  shell: {
    openExternal: (url: string) => (isTauriShell() ? call('shell_open_external', { url }) : bridge().shell.openExternal(url)),
  },
  process: {
    spawn: (command: string, args: string[], options?: { cwd?: string; input?: string; env?: Record<string, string> }) =>
      isTauriShell() ? call('process_spawn', { command, args, options }) : bridge().process.spawn(command, args, options),
    onStdout: (callback: (data: string) => void) =>
      isTauriShell() ? listen('process:stdout', callback) : bridge().process.onStdout(callback),
    onStderr: (callback: (data: string) => void) =>
      isTauriShell() ? listen('process:stderr', callback) : bridge().process.onStderr(callback),
    removeListeners: () => {
      if (!isTauriShell()) bridge().process.removeListeners()
    },
  },
  app: {
    getPaths: () => (isTauriShell() ? call('app_get_paths') : bridge().app.getPaths()),
    getAutostart: () => (isTauriShell() ? call('app_get_autostart') : bridge().app.getAutostart()),
    setAutostart: (enabled: boolean) => (isTauriShell() ? call('app_set_autostart', { enabled }) : bridge().app.setAutostart(enabled)),
    trayInfo: () => (isTauriShell() ? call('app_tray_info') : bridge().app.trayInfo()),
    hideToTray: () => (isTauriShell() ? call('app_hide_to_tray') : bridge().app.hideToTray()),
  },
  ui: {
    getZoom: () =>
      isTauriShell()
        ? call('ui_get_zoom')
        : bridge().ui.getZoom(),
    setZoom: (percent: number) => (isTauriShell() ? call('ui_set_zoom', { percent }) : bridge().ui.setZoom(percent)),
    onZoomChanged: (callback: (percent: number) => void) =>
      isTauriShell() ? listen('ui:zoomChanged', callback) : bridge().ui.onZoomChanged(callback),
  },
  update: {
    state: () => (isTauriShell() ? call('update_state') : bridge().update.state()),
    check: () => (isTauriShell() ? call('update_check') : bridge().update.check()),
    download: () => (isTauriShell() ? call('update_download') : bridge().update.download()),
    install: () => (isTauriShell() ? call('update_install') : bridge().update.install()),
    onState: (callback: (state: any) => void) =>
      isTauriShell() ? listen('update:state', callback) : bridge().update.onState(callback),
  },
  firmware: {
    prepareBundled: () => (isTauriShell() ? call('firmware_prepare_bundled') : bridge().firmware.prepareBundled()),
  },
  fs: {
    readFile: (filePath: string) => (isTauriShell() ? call('fs_read_file', { path: filePath }) : bridge().fs.readFile(filePath)),
    writeFile: (filePath: string, content: string) =>
      isTauriShell() ? call('fs_write_file', { path: filePath, content }) : bridge().fs.writeFile(filePath, content),
  },
  // Windows build hygiene: move the Windows-incompatible libdep.a out of the PlatformIO
  // toolchain's bfd-plugins directory (see repair_windows_toolchain in v4 main.rs).
  pio: {
    repairToolchain: () =>
      isTauriShell()
        ? call('repair_windows_toolchain')
        : Promise.resolve({ ok: true, moved: false }),
  },
  transport: {
    get: () => (isTauriShell() ? call('transport_get') : bridge().transport.get()),
    set: (mode: any, remember: boolean) =>
      isTauriShell() ? call('transport_set', { mode, remember }) : bridge().transport.set(mode, remember),
    onChanged: (callback: (info: any) => void) =>
      isTauriShell() ? listen('transport:changed', callback) : bridge().transport.onChanged(callback),
  },
  obs: {
    status: () => (isTauriShell() ? call('obs_status') : bridge().obs.status()),
    refresh: () => (isTauriShell() ? call('obs_refresh') : bridge().obs.refresh()),
    onStatus: (callback: (snapshot: any) => void) =>
      isTauriShell() ? listen('obs:status', callback) : bridge().obs.onStatus(callback),
  },
  bridge: {
    configure: (mapping: unknown) => (isTauriShell() ? call('bridge_configure', { mapping }) : bridge().bridge.configure(mapping)),
    deck: (control: string, value: number) =>
      isTauriShell() ? call('bridge_deck', { control, value }) : bridge().bridge.deck(control, value),
    status: () => (isTauriShell() ? call('bridge_status') : bridge().bridge.status()),
  },
  feedback: {
    status: () => (isTauriShell() ? call('feedback_status') : bridge().feedback.status()),
    onNote: (callback: (note: { control: string; velocity: number; reason: string }) => void) =>
      isTauriShell() ? listen('feedback:note', callback) : bridge().feedback.onNote(callback),
  },
  migration: {
    /** v4: what the Electron profile on this machine holds, read-only. Tauri shell only. */
    check: () => (isTauriShell() ? call('migration_check') : Promise.resolve({ available: false })),
    import: () => (isTauriShell() ? call('migration_import') : Promise.resolve(null)),
    dismiss: () => (isTauriShell() ? call('migration_dismiss') : Promise.resolve(null)),
  },
  midi: {
    status: () => (isTauriShell() ? call('midi_status') : bridge().midi.status()),
    setNative: (enabled: boolean) => (isTauriShell() ? Promise.resolve({ nativeMidi: enabled }) : bridge().midi.setNative(enabled)),
    ports: () => (isTauriShell() ? call('midi_ports') : bridge().midi.ports()),
    listen: () => (isTauriShell() ? call('midi_listen') : bridge().midi.listen()),
    stop: () => (isTauriShell() ? call('midi_stop') : bridge().midi.stop()),
    send: (kind: 'note' | 'cc', channel: number, number: number, value: number) =>
      isTauriShell() ? call('midi_send', { kind, channel, number, value }) : bridge().midi.send(kind, channel, number, value),
    sysex: (bytes: number[]) => (isTauriShell() ? call('midi_sysex', { bytes }) : bridge().midi.sysex(bytes)),
    identity: (timeoutMs?: number) =>
      isTauriShell() ? call('midi_identity', { timeoutMs }) : bridge().midi.identity(timeoutMs),
    onEvent: (callback: (event: any) => void) =>
      isTauriShell() ? listen('midi:event', callback) : bridge().midi.onEvent(callback),
  },
}

export type Platform = typeof platform

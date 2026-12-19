// T0 — the native MIDI service.
//
// The deck's MIDI used to be reached only through Web MIDI in the page. Linux's
// WebKitGTK has no Web MIDI, and the Tauri shell replaces the page's MIDI with a
// native thread anyway, so the transport moves to a small Rust sidecar
// (crates/rebelldeck-midi in the sibling "RebellDeck-Configurator Rust" project):
// line-delimited JSON over stdin/stdout — ports, listen, send, sysex, identity.
//
// This module spawns it, keeps the request ids straight, forwards its events to the
// window, and remembers the user's setting (`nativeMidi` in app-settings.json, off
// by default during T0). When the sidecar is not built or not found, every call
// answers `{ ok: false, error }` and the renderer keeps using Web MIDI.
//
// The renderer's lib/midi.ts is the only consumer-facing surface; nothing else in
// main knows about MIDI ports.

import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

export interface NativeMidiStatus {
  /** a sidecar binary was found */
  available: boolean
  /** where it was found (for diagnostics) */
  exe: string | null
  /** the sidecar is running and listening */
  running: boolean
  /** the user's preference: use the native service instead of Web MIDI */
  nativeMidi: boolean
  /** last thing the sidecar said on stderr or an error, for diagnostics */
  lastError: string | null
}

export interface NativeMidiMessageEvent {
  event: 'message'
  kind: 'note' | 'cc'
  channel: number
  number: number
  value: number
  raw: number[]
}

export interface NativeMidiSysexEvent {
  event: 'sysex'
  bytes: number[]
}

export type NativeMidiEvent = NativeMidiMessageEvent | NativeMidiSysexEvent

interface Pending {
  resolve: (value: any) => void
  timer: NodeJS.Timeout
}

const SIDECAR_NAME = process.platform === 'win32' ? 'rebelldeck-midi.exe' : 'rebelldeck-midi'

/** Where the sidecar binary lives, or null when it has not been built. */
export function sidecarPath(): string | null {
  const candidates: string[] = []
  if (process.env.REBELLDECK_MIDI_EXE) candidates.push(process.env.REBELLDECK_MIDI_EXE)
  if (app.isPackaged) candidates.push(join(process.resourcesPath, 'native', SIDECAR_NAME))
  // dev: the sibling Rust project (the Tauri / Rust home) — release first, then debug
  const rust = join(app.getAppPath(), '..', '..', 'RebellDeck-Configurator Rust', 'target')
  candidates.push(join(rust, 'release', SIDECAR_NAME), join(rust, 'debug', SIDECAR_NAME))
  // a copy staged beside the configurator sources, if someone built it there
  candidates.push(join(app.getAppPath(), '..', 'native', SIDECAR_NAME))
  return candidates.find((candidate) => existsSync(candidate)) || null
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'app-settings.json')
}

/** The native-MIDI preference; off unless the user (or a test) turned it on. */
export function readNativeMidiSetting(): boolean {
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf-8'))
    return raw?.nativeMidi === true
  } catch {
    return false
  }
}

/** Write the preference without touching the transport fields beside it. */
export function writeNativeMidiSetting(enabled: boolean): boolean {
  try {
    let current: Record<string, unknown> = {}
    try {
      current = JSON.parse(readFileSync(settingsPath(), 'utf-8')) || {}
    } catch {
      /* a fresh install has no file yet */
    }
    current.nativeMidi = enabled === true
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(settingsPath(), JSON.stringify(current, null, 2), 'utf-8')
    return true
  } catch {
    return false
  }
}

export class NativeMidi {
  private proc: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private nextId = 1
  private pending = new Map<number, Pending>()
  private listeners = new Set<(event: NativeMidiEvent) => void>()
  private lastError: string | null = null

  private ensure(): ChildProcessWithoutNullStreams | null {
    if (this.proc && !this.proc.killed) return this.proc
    const exe = sidecarPath()
    if (!exe) {
      this.lastError = 'The native MIDI service has not been built yet (build rebelldeck-midi in the RebellDeck-Configurator Rust project).'
      return null
    }
    try {
      const proc = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      proc.stdout.setEncoding('utf-8')
      proc.stderr.setEncoding('utf-8')
      proc.stdout.on('data', (chunk: string) => this.onStdout(chunk))
      proc.stderr.on('data', (chunk: string) => {
        this.lastError = String(chunk).trim().slice(0, 300)
        console.log(`midi-native: ${this.lastError}`)
      })
      proc.on('error', (error: any) => {
        this.lastError = String(error?.message || error)
      })
      proc.on('exit', () => {
        this.proc = null
        for (const [id, pending] of this.pending) {
          clearTimeout(pending.timer)
          pending.resolve({ ok: false, error: 'the native MIDI service stopped' })
          this.pending.delete(id)
        }
      })
      this.proc = proc
      this.lastError = null
      console.log(`midi-native: started ${exe}`)
      return proc
    } catch (error: any) {
      this.lastError = String(error?.message || error)
      return null
    }
  }

  private onStdout(chunk: string) {
    this.buffer += chunk
    let index: number
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (!line) continue
      let message: any
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (typeof message.id === 'number' && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id)!
        this.pending.delete(message.id)
        clearTimeout(pending.timer)
        pending.resolve(message)
        continue
      }
      if (message.event) {
        for (const listener of this.listeners) {
          try {
            listener(message as NativeMidiEvent)
          } catch {
            /* one listener must not stop the others */
          }
        }
      }
    }
  }

  private request(payload: Record<string, unknown>, timeoutMs = 8000): Promise<any> {
    const proc = this.ensure()
    if (!proc) return Promise.resolve({ ok: false, error: this.lastError || 'native MIDI is not available' })
    const id = this.nextId++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        resolve({ ok: false, error: 'the deck service did not answer in time' })
      }, timeoutMs)
      this.pending.set(id, { resolve, timer })
      try {
        proc.stdin.write(`${JSON.stringify({ id, ...payload })}\n`)
      } catch (error: any) {
        clearTimeout(timer)
        this.pending.delete(id)
        resolve({ ok: false, error: String(error?.message || error) })
      }
    })
  }

  status(): NativeMidiStatus {
    return {
      available: !!sidecarPath(),
      exe: sidecarPath(),
      running: !!this.proc,
      nativeMidi: readNativeMidiSetting(),
      lastError: this.lastError,
    }
  }

  onEvent(listener: (event: NativeMidiEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  ports() {
    return this.request({ cmd: 'ports' })
  }

  listen() {
    return this.request({ cmd: 'listen' })
  }

  stop() {
    return this.request({ cmd: 'stop' })
  }

  send(kind: unknown, channel: unknown, number: unknown, value: unknown) {
    return this.request({ cmd: 'send', kind: String(kind), channel: Number(channel) || 0, number: Number(number) || 0, value: Number(value) || 0 })
  }

  sysex(bytes: unknown) {
    return this.request({ cmd: 'sysex', bytes: Array.isArray(bytes) ? bytes.map((b) => Number(b) & 0xff) : [] }, 4000)
  }

  identity(timeoutMs?: unknown) {
    const wait = Math.max(500, Math.min(15000, Number(timeoutMs) || 5000))
    return this.request({ cmd: 'identity', timeout_ms: wait }, wait + 1500)
  }

  dispose() {
    this.listeners.clear()
    try {
      this.proc?.kill()
    } catch {
      /* already gone */
    }
    this.proc = null
  }
}

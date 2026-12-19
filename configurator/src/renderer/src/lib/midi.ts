// T0 — one MIDI door for the renderer.
//
// Two implementations behind one interface: the page's Web MIDI (Chromium, WebView2,
// WKWebView) and the native service in Electron's main process — the Rust sidecar
// `rebelldeck-midi`, which needs no Web MIDI at all and is what Linux's WebKitGTK
// will use under Tauri. deck-input.ts and deck-output.ts talk to this file only;
// nothing else in the renderer knows which one is behind it.
//
// Which one is used: native when the user's setting (`nativeMidi`) is on and the
// service is available, or when the page has no Web MIDI at all and the service is
// there. Otherwise Web MIDI, exactly as before. During T0 the setting is off by
// default, so nothing changes for anyone who does not ask for it.

import { platform } from './platform'
export type MidiSource = 'webmidi' | 'native'

export interface MidiInputHandle {
  source: MidiSource
  ports: string[]
  reason: string | null
  stop: () => void
}

export interface MidiOutputHandle {
  source: MidiSource
  ports: string[]
  reason: string | null
  send: (bytes: number[]) => boolean
  stop: () => void
}

const looksLikeDeck = (port: any) => /rebell|deck/i.test(`${port?.name || ''} ${port?.manufacturer || ''}`)

export const NO_INPUT = 'No RebellDeck MIDI input is connected; the bridge is listening for one.'
export const NO_OUTPUT = 'No RebellDeck MIDI output is connected; feedback has nowhere to go.'

interface NativeMidiApi {
  status: () => Promise<{ available: boolean; exe: string | null; running: boolean; nativeMidi: boolean; lastError: string | null }>
  ports: () => Promise<{ ok: boolean; error?: string; ports?: { inputs: { name: string; connected: boolean; deck: boolean }[]; outputs: { name: string; connected: boolean; deck: boolean }[] } }>
  listen: () => Promise<{ ok: boolean; error?: string; listening?: boolean }>
  stop: () => Promise<{ ok: boolean; error?: string }>
  send: (kind: 'note' | 'cc', channel: number, number: number, value: number) => Promise<{ ok: boolean; error?: string }>
  onEvent: (callback: (event: any) => void) => () => void
}

function nativeApi(): NativeMidiApi | null {
  const api = (platform as any)?.midi as NativeMidiApi | undefined
  return api && typeof api.listen === 'function' ? api : null
}

/** Which MIDI backend this renderer should use right now. */
export async function chooseMidiSource(): Promise<{ source: MidiSource; reason: string | null }> {
  const webMidi = typeof (navigator as any)?.requestMIDIAccess === 'function'
  const api = nativeApi()
  let status: { available: boolean; nativeMidi: boolean; lastError?: string | null } | null = null
  if (api?.status) {
    try {
      status = await api.status()
    } catch {
      status = null
    }
  }
  if (status?.available && status?.nativeMidi) return { source: 'native', reason: null }
  if (!webMidi && status?.available) return { source: 'native', reason: null }
  if (!webMidi) return { source: 'webmidi', reason: status?.lastError || 'This build has no Web MIDI support and no native MIDI service.' }
  return { source: 'webmidi', reason: null }
}

async function openNativeInput(onBytes: (bytes: number[]) => void): Promise<MidiInputHandle> {
  const api = nativeApi()!
  const handle: MidiInputHandle = { source: 'native', ports: [], reason: null, stop: () => {} }
  const listed = await api.ports().catch(() => null)
  const inputs = listed?.ports?.inputs || []
  const deckInputs = inputs.filter((p) => p.deck)
  const chosen = deckInputs.length ? deckInputs : inputs
  const started = await api.listen().catch((error: any) => ({ ok: false, error: String(error?.message || error) }))
  if (!started?.ok) {
    handle.reason = started?.error || 'The native MIDI service could not start listening.'
    return handle
  }
  handle.ports = chosen.map((p) => p.name)
  if (handle.ports.length === 0) handle.reason = NO_INPUT
  const off = api.onEvent((event: any) => {
    if (event?.event !== 'message') return
    const status = ((event.kind === 'cc' ? 0xb0 : 0x90) | (Number(event.channel) & 0x0f)) & 0xff
    onBytes([status, Number(event.number) & 0x7f, Number(event.value) & 0x7f])
  })
  handle.stop = () => {
    try {
      off()
    } catch {
      /* already gone */
    }
    void api.stop().catch(() => {})
  }
  return handle
}

async function openWebInput(onBytes: (bytes: number[]) => void): Promise<MidiInputHandle> {
  const handle: MidiInputHandle = { source: 'webmidi', ports: [], reason: null, stop: () => {} }
  const request = (navigator as any)?.requestMIDIAccess
  if (typeof request !== 'function') {
    handle.reason = 'This build has no Web MIDI support, so the bridge cannot hear the deck.'
    return handle
  }
  let access: any
  try {
    access = await navigator.requestMIDIAccess({ sysex: false })
  } catch (error: any) {
    handle.reason = `Web MIDI is unavailable: ${String(error?.message || error)}.`
    return handle
  }
  const attached = new Map<any, (event: any) => void>()
  const attach = (port: any) => {
    if (attached.has(port)) return
    try {
      // Web MIDI hands ports over closed; opening is what makes onmidimessage fire.
      void port.open?.()
    } catch {
      /* a port that refuses to open simply never delivers */
    }
    const listener = (event: any) => {
      if (event?.data) onBytes(Array.from(event.data as ArrayLike<number>))
    }
    port.onmidimessage = listener
    attached.set(port, listener)
  }
  const refresh = () => {
    const inputs = [...(access.inputs?.values?.() || [])].filter((port: any) => looksLikeDeck(port) && port.state !== 'disconnected')
    for (const port of inputs) attach(port)
    handle.ports = [...attached.keys()].map((port: any) => port.name).filter(Boolean)
    // Forget ports that went away, so a replugged deck is re-attached cleanly.
    for (const [port] of attached) {
      if (port.state === 'disconnected') {
        try {
          port.onmidimessage = null
        } catch {
          /* gone */
        }
        attached.delete(port)
      }
    }
  }
  refresh()
  access.onstatechange = () => refresh()
  if (handle.ports.length === 0) handle.reason = NO_INPUT
  handle.stop = () => {
    try {
      access.onstatechange = null
    } catch {
      /* nothing to detach */
    }
    for (const port of attached.keys()) {
      try {
        port.onmidimessage = null
      } catch {
        /* port may already be gone */
      }
    }
    attached.clear()
  }
  return handle
}

export async function openMidiInput(onBytes: (bytes: number[]) => void): Promise<MidiInputHandle> {
  const { source, reason } = await chooseMidiSource()
  if (source === 'native') return openNativeInput(onBytes)
  const handle = await openWebInput(onBytes)
  if (reason && !handle.reason) handle.reason = reason
  return handle
}

async function openNativeOutput(): Promise<MidiOutputHandle> {
  const api = nativeApi()!
  const handle: MidiOutputHandle = { source: 'native', ports: [], reason: null, send: () => false, stop: () => {} }
  const listed = await api.ports().catch(() => null)
  const outputs = listed?.ports?.outputs || []
  const deckOutputs = outputs.filter((p) => p.deck)
  handle.ports = (deckOutputs.length ? deckOutputs : outputs).map((p) => p.name)
  if (handle.ports.length === 0) handle.reason = NO_OUTPUT
  handle.send = (bytes: number[]) => {
    if (!bytes || bytes.length < 3) return false
    const status = bytes[0] & 0xf0
    const kind = status === 0xb0 ? 'cc' : status === 0x90 || status === 0x80 ? 'note' : null
    if (!kind) return false
    const value = status === 0x80 ? 0 : bytes[2] & 0x7f
    void api.send(kind, bytes[0] & 0x0f, bytes[1] & 0x7f, value).catch(() => {})
    return true
  }
  return handle
}

async function openWebOutput(): Promise<MidiOutputHandle> {
  const handle: MidiOutputHandle = { source: 'webmidi', ports: [], reason: null, send: () => false, stop: () => {} }
  const request = (navigator as any)?.requestMIDIAccess
  if (typeof request !== 'function') {
    handle.reason = 'This build has no Web MIDI support, so feedback cannot reach the deck.'
    return handle
  }
  let access: any
  try {
    access = await navigator.requestMIDIAccess({ sysex: false })
  } catch (error: any) {
    handle.reason = `Web MIDI is unavailable: ${String(error?.message || error)}.`
    return handle
  }
  const outputs = () => [...(access.outputs?.values?.() || [])].filter((port: any) => looksLikeDeck(port) && port.state !== 'disconnected')
  const open = async () => {
    for (const port of outputs()) {
      try {
        await port.open?.()
      } catch {
        /* reported by the empty port list below */
      }
    }
    handle.ports = outputs().map((port: any) => port.name).filter(Boolean)
    handle.reason = handle.ports.length === 0 ? NO_OUTPUT : null
  }
  await open()
  access.onstatechange = () => {
    void open()
  }
  handle.send = (bytes: number[]) => {
    let ok = false
    for (const port of outputs()) {
      try {
        port.send(bytes)
        ok = true
      } catch {
        /* a closed port: try the next one */
      }
    }
    return ok
  }
  handle.stop = () => {
    try {
      access.onstatechange = null
    } catch {
      /* nothing to detach */
    }
  }
  return handle
}

export async function openMidiOutput(): Promise<MidiOutputHandle> {
  const { source, reason } = await chooseMidiSource()
  if (source === 'native') return openNativeOutput()
  const handle = await openWebOutput()
  if (reason && !handle.reason) handle.reason = reason
  return handle
}


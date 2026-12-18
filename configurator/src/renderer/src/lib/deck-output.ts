import { controlMessages, messageFor } from '../../../shared/obs-mapping'

/**
 * A3 — the deck's ears for feedback.
 *
 * In WebSocket mode the bridge in main decides what the deck should show (the
 * white lamps, the keypad pixels and the mixer's mute column); this side turns a
 * feedback note into the MIDI the firmware listens for — a note-on on the
 * control's own number and channel, velocity 127 for on and 0 for off, which is
 * the rule the deck's applyBooleanFeedback() implements. In MIDI mode this is
 * never started: obs-midi-mg owns the deck there.
 */

export interface DeckOutputHandle {
  send: (control: string, velocity: number) => boolean
  update: (config: any) => void
  stop: () => void
  ports: string[]
  sent: number
  reason: string | null
}

const looksLikeDeck = (port: any) => /rebell|deck/i.test(`${port?.name || ''} ${port?.manufacturer || ''}`)

export async function startDeckOutput(config: any): Promise<DeckOutputHandle> {
  const handle: DeckOutputHandle = { send: () => false, update: () => {}, stop: () => {}, ports: [], sent: 0, reason: null }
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

  let table = controlMessages(config)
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
    if (handle.ports.length === 0) handle.reason = 'No RebellDeck MIDI output is connected; feedback has nowhere to go.'
    else handle.reason = null
  }
  await open()
  access.onstatechange = () => {
    void open()
  }

  handle.update = (nextConfig: any) => {
    table = controlMessages(nextConfig)
  }

  handle.send = (control: string, velocity: number) => {
    const message = messageFor(table, control)
    if (!message) return false
    const status = (message.type === 'cc' ? 0xb0 : 0x90) | (message.channel & 0x0f)
    const value = Number(velocity) >= 64 ? 127 : 0
    let ok = false
    for (const port of outputs()) {
      try {
        port.send([status, message.number & 0x7f, value])
        ok = true
      } catch {
        /* a closed port: try the next one */
      }
    }
    if (ok) handle.sent += 1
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

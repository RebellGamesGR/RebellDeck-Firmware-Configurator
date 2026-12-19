import { controlMessages, messageFor } from '../../../shared/obs-mapping'
import { openMidiOutput, type MidiSource } from './midi'

/**
 * A3 — the deck's ears for feedback.
 *
 * In WebSocket mode the bridge in main decides what the deck should show (the
 * white lamps, the keypad pixels and the mixer's mute column); this side turns a
 * feedback note into the MIDI the firmware listens for — a note-on on the
 * control's own number and channel, velocity 127 for on and 0 for off, which is
 * the rule the deck's applyBooleanFeedback() implements. In MIDI mode this is
 * never started: obs-midi-mg owns the deck there.
 *
 * T0 — the port itself is lib/midi.ts's choice (Web MIDI in the page, or the
 * native sidecar); this file only turns a control into its three bytes.
 */

export interface DeckOutputHandle {
  send: (control: string, velocity: number) => boolean
  update: (config: any) => void
  stop: () => void
  ports: string[]
  sent: number
  reason: string | null
  source: MidiSource
}

export async function startDeckOutput(config: any): Promise<DeckOutputHandle> {
  let table = controlMessages(config)
  const midi = await openMidiOutput()
  const handle: DeckOutputHandle = {
    sent: 0,
    update: (nextConfig: any) => {
      table = controlMessages(nextConfig)
    },
    stop: () => midi.stop(),
    ports: midi.ports,
    reason: midi.reason,
    source: midi.source,
    send: (control: string, velocity: number) => {
      const message = messageFor(table, control)
      if (!message) return false
      const status = (message.type === 'cc' ? 0xb0 : 0x90) | (message.channel & 0x0f)
      const value = Number(velocity) >= 64 ? 127 : 0
      const ok = midi.send([status, message.number & 0x7f, value])
      if (ok) handle.sent += 1
      return ok
    },
  }
  return handle
}

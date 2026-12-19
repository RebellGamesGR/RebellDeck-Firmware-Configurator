import { controlMessages, decodeDeckMessage } from '../../../shared/obs-mapping'
import { openMidiInput, type MidiSource } from './midi'

/**
 * A2 — the deck's voice on its way to the bridge.
 *
 * The renderer is the side that listens to the deck's MIDI port; it decodes each
 * message to a control reference and a value using the same table the profile
 * exporter and the firmware generator use (shared/obs-mapping.ts) and forwards it
 * to the main process, where the bridge plans and sends the OBS requests. Nothing
 * here knows what OBS is; nothing in main knows what a MIDI port is.
 *
 * T0 — whether those bytes come from the page's Web MIDI or from the native sidecar
 * is lib/midi.ts's decision; this file only sees message bytes and a handle.
 */

export interface DeckInputHandle {
  /** what to call when the mapping changes without re-opening the port */
  update: (config: any) => void
  stop: () => void
  /** the port names that were opened, for the diagnostics line */
  ports: string[]
  reason: string | null
  /** 'webmidi' or 'native' — shown in diagnostics so the transport in use is visible */
  source: MidiSource
}

export async function startDeckInput(
  config: any,
  onControl: (control: string, value: number) => void,
): Promise<DeckInputHandle> {
  let table = controlMessages(config)
  const midi = await openMidiInput((bytes) => {
    const decoded = decodeDeckMessage(table, bytes)
    if (decoded) onControl(decoded.control, decoded.value)
  })
  return {
    update: (nextConfig: any) => {
      table = controlMessages(nextConfig)
    },
    stop: () => midi.stop(),
    ports: midi.ports,
    reason: midi.reason,
    source: midi.source,
  }
}

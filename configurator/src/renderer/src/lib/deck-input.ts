import { controlMessages, decodeDeckMessage } from '../../../shared/obs-mapping'

/**
 * A2 — the deck's voice on its way to the bridge.
 *
 * Web MIDI only exists in the page, so the renderer is the side that listens to the
 * deck's MIDI port; it decodes each message to a control reference and a value using
 * the same table the profile exporter and the firmware generator use
 * (shared/obs-mapping.ts) and forwards it to the main process, where the bridge plans
 * and sends the OBS requests. Nothing here knows what OBS is; nothing in main knows
 * what a MIDI port is.
 */

export interface DeckInputHandle {
  /** what to call when the mapping changes without re-opening the port */
  update: (config: any) => void
  stop: () => void
  /** the port names that were opened, for the diagnostics line */
  ports: string[]
  reason: string | null
}

const looksLikeDeck = (port: any) => /rebell|deck/i.test(`${port?.name || ''} ${port?.manufacturer || ''}`)

export async function startDeckInput(
  config: any,
  onControl: (control: string, value: number) => void,
): Promise<DeckInputHandle> {
  const handle: DeckInputHandle = { update: () => {}, stop: () => {}, ports: [], reason: null }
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

  let table = controlMessages(config)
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
      const decoded = decodeDeckMessage(table, event?.data)
      if (decoded) onControl(decoded.control, decoded.value)
    }
    port.onmidimessage = listener
    attached.set(port, listener)
  }

  const refresh = () => {
    const inputs = [...(access.inputs?.values?.() || [])].filter((port: any) => looksLikeDeck(port) && port.state !== 'disconnected')
    for (const port of inputs) attach(port)
    handle.ports = [...attached.keys()].map((port: any) => port.name).filter(Boolean)
    // Forget ports that went away, so a replugged deck is re-attached cleanly.
    for (const [port, listener] of attached) {
      if (port.state === 'disconnected') {
        try {
          port.onmidimessage = null
        } catch {
          /* gone */
        }
        attached.delete(port)
        void listener
      }
    }
  }

  refresh()
  access.onstatechange = () => refresh()
  if (handle.ports.length === 0) handle.reason = 'No RebellDeck MIDI input is connected; the bridge is listening for one.'

  handle.update = (nextConfig: any) => {
    table = controlMessages(nextConfig)
  }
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

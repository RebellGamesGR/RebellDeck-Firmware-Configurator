// Live view: the deck tells the host what it sees, ten times a second.
//
// The identity report answers "which firmware is this?". It cannot answer the
// question that follows a misbehaving button: did the deck see the press at all?
// A key that lights its LED but never sends a note is a different fault from a key
// that was never read, and from the host side the two look identical.
//
// The protocol lives in firmware/include/rebeldeck_telemetry.h — one header, both
// sides, pinned by tests/live-view.test.cjs. Both directions ride the channel
// message transport on channel 16, because that is the one Windows delivers on
// this hardware; the control numbers differ from the identity report's 0x3F/0x40
// so the two can interleave.
//
//   host -> deck : BF 3C 7F   start, and refresh the lease;  BF 3C 00  stop
//   deck -> host : BF 3D 7F   a snapshot starts here
//                  BF 41 <v>  one 7-bit value, fifteen of them
//
// The lease is what makes this safe: the deck stops 1.5 s after the last request,
// so a crashed or closed app cannot leave the board talking.

export const TELEMETRY_STATUS = 0xbf // channel 16
export const TELEMETRY_START_CC = 0x3c
export const TELEMETRY_MARKER_CC = 0x3d
export const TELEMETRY_DATA_CC = 0x41
export const TELEMETRY_START = 0x7f
export const TELEMETRY_STOP = 0x00
/** Lamp test: bits 0..5 drive the six white LEDs directly. */
export const TELEMETRY_LAMP_CC = 0x3e
export const LAMP_TEST_MASK = 0x3f

export const SNAPSHOT_BYTES = 15
/** Half the deck's 1500 ms lease, so a single dropped message is harmless. */
export const LEASE_REFRESH_MS = 500
/** What the deck is expected to produce; anything much slower reads as a fault. */
export const SNAPSHOT_INTERVAL_MS = 100

export type DeckFlags = {
  slaveOnline: boolean
  selfTest: boolean
  menuOpen: boolean
  obsLink: boolean
  encoder: boolean
  screenBlanked: boolean
  /** This deck answers the lamp test, so the panel may offer it. */
  lampTest: boolean
}

export type DeckSnapshot = {
  seq: number
  flags: DeckFlags
  buttons: boolean[]
  keypad: boolean[]
  faders: number[]
  faderValid: boolean[]
  /** Detents since the previous snapshot, negative for anticlockwise. */
  encoderDelta: number
  leds: boolean[]
}

const bits = (value: number, count: number): boolean[] =>
  Array.from({ length: count }, (_, index) => ((value >> index) & 1) === 1)

/** Decode the fifteen values that follow a marker. */
export function decodeSnapshot(values: ArrayLike<number>): DeckSnapshot | null {
  if (!values || values.length < SNAPSHOT_BYTES) return null
  const b = Array.from({ length: SNAPSHOT_BYTES }, (_, index) => values[index] & 0x7f)
  const keypad = b[3] | (b[4] << 7) | (b[5] << 14)
  return {
    seq: b[0],
    flags: {
      slaveOnline: (b[1] & 0x01) !== 0,
      selfTest: (b[1] & 0x02) !== 0,
      menuOpen: (b[1] & 0x04) !== 0,
      obsLink: (b[1] & 0x08) !== 0,
      encoder: (b[1] & 0x10) !== 0,
      screenBlanked: (b[1] & 0x20) !== 0,
      lampTest: (b[1] & 0x40) !== 0,
    },
    buttons: bits(b[2], 6),
    keypad: bits(keypad, 16),
    faders: b.slice(6, 12),
    faderValid: bits(b[14], 6),
    encoderDelta: b[12] - 64,
    leds: bits(b[13], 6),
  }
}

/**
 * Reassembles snapshots out of the message stream.
 *
 * A marker always starts a fresh buffer, so joining in the middle of a report, or
 * losing a message, costs one snapshot rather than producing a plausible lie. A
 * full buffer stops collecting until the next marker — one corrupt snapshot must
 * never shift every value into the wrong field.
 */
export function createSnapshotCollector() {
  let buffer: number[] | null = null
  return {
    push(data: ArrayLike<number>): DeckSnapshot | null {
      if (!data || data.length < 3 || data[0] !== TELEMETRY_STATUS) return null
      const control = data[1]
      const value = data[2]
      if (control === TELEMETRY_MARKER_CC) {
        buffer = []
        return null
      }
      if (control !== TELEMETRY_DATA_CC || !buffer) return null
      buffer.push(value & 0x7f)
      if (buffer.length < SNAPSHOT_BYTES) return null
      const complete = buffer
      buffer = null
      return decodeSnapshot(complete)
    },
    /** True while a partial snapshot is being assembled, for the "receiving" hint. */
    get receiving(): boolean {
      return buffer !== null
    },
  }
}

export type LiveViewSession = {
  device: string
  /** Refresh the lease by hand; the session also does this on its own interval. */
  refresh: () => void
  stop: () => void
  /** Drive the six white LEDs: bit 0..5 = lamp, 0 = back to the normal mapping. */
  lampTest: (mask: number) => void
}

export type LiveViewResult =
  | { ok: true; session: LiveViewSession }
  | { ok: false; reason: string; detail?: string }

export type LiveViewOptions = {
  onSnapshot: (snapshot: DeckSnapshot) => void
  /** Called once the stream is open, with what it is listening on. */
  onOpen?: (info: { device: string }) => void
  /** Injected in tests; the renderer passes undefined and Web MIDI is used. */
  requestMidiAccess?: () => Promise<any>
  refreshMs?: number
}

const looksLikeDeck = (port: any) => /rebell|deck/i.test(`${port?.name || ''} ${port?.manufacturer || ''}`)

/**
 * Open the deck, start the lease, and decode snapshots until `stop()`.
 *
 * Every failure is an ordinary one — no Web MIDI, permission refused, nothing
 * plugged in — so this returns a reason rather than throwing.
 */
export async function startLiveView(options: LiveViewOptions): Promise<LiveViewResult> {
  const requestAccess =
    options.requestMidiAccess || ((navigator as any)?.requestMIDIAccess?.bind(navigator) as any)
  if (typeof requestAccess !== 'function') {
    return { ok: false, reason: 'This build has no Web MIDI support, so it cannot listen to the deck.' }
  }

  let access: any
  try {
    access = await requestAccess.call(null, { sysex: true })
  } catch (error: any) {
    const name = error?.name === 'SecurityError' ? 'permission to use MIDI was refused' : String(error?.message || error)
    return { ok: false, reason: `Web MIDI is unavailable: ${name}.` }
  }

  const allInputs = [...(access.inputs?.values?.() || [])]
  const allOutputs = [...(access.outputs?.values?.() || [])]
  // Named ports first; a deck Windows renamed still deserves a listener, so fall
  // back to everything connected rather than refusing.
  let inputs = allInputs.filter(looksLikeDeck)
  let outputs = allOutputs.filter(looksLikeDeck)
  if (inputs.length === 0) inputs = allInputs.filter((port: any) => port.state === 'connected')
  if (outputs.length === 0) outputs = allOutputs.filter((port: any) => port.state === 'connected')

  if (inputs.length === 0 || outputs.length === 0) {
    const describe = `inputs: ${allInputs.map((p: any) => `${p.name}(${p.state})`).join(', ') || 'none'}; ` +
      `outputs: ${allOutputs.map((p: any) => `${p.name}(${p.state})`).join(', ') || 'none'}`
    return {
      ok: false,
      reason: 'No MIDI port to listen on.',
      detail: `${describe}. Plug the deck in, and close anything else that holds its MIDI port (OBS with obs-midi-mg does).`,
    }
  }

  for (const port of [...inputs, ...outputs]) {
    try {
      await port.open?.()
    } catch {
      /* a port that refuses to open is reported by the silence that follows */
    }
  }

  const collector = createSnapshotCollector()
  const start = [TELEMETRY_STATUS, TELEMETRY_START_CC, TELEMETRY_START]
  const stop = [TELEMETRY_STATUS, TELEMETRY_START_CC, TELEMETRY_STOP]

  const refresh = () => {
    for (const port of outputs) {
      try {
        port.send(start)
      } catch {
        /* one failing port must not stop the others */
      }
    }
  }

  for (const port of inputs) {
    port.onmidimessage = (event: any) => {
      const snapshot = collector.push(event?.data)
      if (snapshot) options.onSnapshot(snapshot)
    }
  }

  refresh()
  const timer = setInterval(refresh, options.refreshMs ?? LEASE_REFRESH_MS)

  let stopped = false
  const teardown = () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    for (const port of inputs) {
      try {
        port.onmidimessage = null
      } catch {
        /* port may already be gone */
      }
    }
    for (const port of outputs) {
      try {
        port.send(stop)
        // The lease would expire on its own; saying so now means the lamps go
        // back to the normal mapping the moment the panel closes.
        port.send([TELEMETRY_STATUS, TELEMETRY_LAMP_CC, 0])
      } catch {
        /* the lease ends on its own either way */
      }
    }
  }

  // A deck that is unplugged mid-stream leaves the panel open with no data; the
  // lease is refreshed into the void until the user stops or the port returns.
  const device = inputs[0]?.name || 'RebellDeck'
  options.onOpen?.({ device })
  /**
   * Light the six white LEDs directly, for proving them on a carrier with no
   * faders to mirror. Bits 0..5 are the lamps; anything else is ignored. The
   * deck holds the pattern only inside its lease, so `stop()` — or a closed app —
   * puts the normal mapping back.
   */
  const lampTest = (mask: number) => {
    const message = [TELEMETRY_STATUS, TELEMETRY_LAMP_CC, mask & LAMP_TEST_MASK]
    for (const port of outputs) {
      try {
        port.send(message)
      } catch {
        /* one failing port must not stop the others */
      }
    }
  }

  return { ok: true, session: { device, refresh, stop: teardown, lampTest } }
}

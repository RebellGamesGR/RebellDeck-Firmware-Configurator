/**
 * Reading the OBS effect's per-key colours off the deck.
 *
 * The colours are compiled in, so the editor can only ever show its own copy — and after a
 * flash made from another machine that copy is a lie, which is exactly the case where the
 * user then re-picks sixteen colours by hand. So the deck is asked, the same way it is asked
 * for its pin table: control changes on the reserved channel, a marker and then the bytes.
 *
 * Each colour channel is eight bits and a control change carries seven, so every byte arrives
 * as two nibbles. Truncating instead would drift on every round trip.
 */

export const COLOUR_READ_CONTROL = 0x50
export const COLOUR_SELECT_CONTROL = 0x52
export const COLOUR_NIBBLE_CONTROL = 0x53
export const COLOUR_BYTE_CONTROL = 0x51
/** The reserved control channel, numbered the way MIDI numbers channels: one to sixteen. */
export const COLOUR_READ_CHANNEL = 16
export const COLOUR_KEYS = 16
/** Two nibbles for each of three channels for each key. */
export const COLOUR_HALF_MESSAGES = COLOUR_KEYS * 3 * 2

/** Ready-made colours for the picker: the ones a streamer actually reaches for. */
export const COLOUR_SWATCHES: Array<{ name: string; hex: string }> = [
  { name: 'Off black', hex: '#000000' },
  { name: 'Red', hex: '#ff0000' },
  { name: 'Amber', hex: '#ffb000' },
  { name: 'Green', hex: '#00ff00' },
  { name: 'Cyan', hex: '#00ffff' },
  { name: 'Blue', hex: '#0040ff' },
  { name: 'Purple', hex: '#a020f0' },
  { name: 'Pink', hex: '#ff40a0' },
  { name: 'Warm white', hex: '#ffd8a0' },
  { name: 'White', hex: '#ffffff' },
]

/** One key of one half, written to the deck. */
export type ColourEntry = { key: number; active: boolean; rgb: string }

/** Six nibbles: red, green and blue, high then low. */
export function encodeObsColourNibbles(rgb: string): number[] | null {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(rgb || '').trim())
  if (!match) return null
  const value = parseInt(match[1], 16)
  const bytes = [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
  return bytes.flatMap((byte) => [(byte >> 4) & 0x0f, byte & 0x0f])
}

export type WriteObsColoursResult = { ok: true } | { ok: false; reason: string }

/**
 * Write keys of the palette to the deck.
 *
 * The deck applies and stores them as they arrive, so this is the whole of a colour change:
 * no flash, and the colour survives a power cycle.
 */
export async function writeObsColours(
  entries: ColourEntry[],
  options: { requestMidiAccess?: () => Promise<any> } = {},
): Promise<WriteObsColoursResult> {
  const prepared = entries.map((entry) => ({
    select: entry.active ? 16 + entry.key : entry.key,
    nibbles: encodeObsColourNibbles(entry.rgb),
  }))
  const bad = prepared.find((entry) => !entry.nibbles)
  if (bad) return { ok: false, reason: 'A colour in the list is not six hexadecimal digits.' }

  const request = options.requestMidiAccess ?? ((navigator as any)?.requestMIDIAccess?.bind(navigator) as any)
  if (typeof request !== 'function') return { ok: false, reason: 'This build has no Web MIDI support.' }

  let access: any
  try {
    access = await request()
  } catch (error: any) {
    const name = error?.name === 'SecurityError' ? 'permission to use MIDI was refused' : String(error?.message || error)
    return { ok: false, reason: `Web MIDI is unavailable: ${name}.` }
  }

  const outputs = [...(access.outputs?.values?.() || [])]
  const deck = outputs.find((port: any) => /rebell|deck/i.test(String(port?.name || ''))) ?? outputs[0]
  if (!deck) return { ok: false, reason: 'No deck on the MIDI ports.' }
  try {
    await deck.open?.()
  } catch {
    /* the send below reports it */
  }

  try {
    for (const entry of prepared) {
      deck.send([0xbf, COLOUR_SELECT_CONTROL, entry.select])
      for (const nibble of entry.nibbles!) deck.send([0xbf, COLOUR_NIBBLE_CONTROL, nibble])
    }
  } catch (error: any) {
    return { ok: false, reason: `The deck refused the write: ${String(error?.message || error)}` }
  }
  return { ok: true }
}

/** The nibbles of one half, back to sixteen `#rrggbb` strings. */
export function decodeObsColourHalf(values: number[]): string[] | null {
  if (!Array.isArray(values) || values.length !== COLOUR_HALF_MESSAGES) return null
  const colours: string[] = []
  for (let key = 0; key < COLOUR_KEYS; key++) {
    const bytes: number[] = []
    for (let channel = 0; channel < 3; channel++) {
      const at = (key * 3 + channel) * 2
      const hi = values[at] & 0x0f
      const lo = values[at + 1] & 0x0f
      bytes.push((hi << 4) | lo)
    }
    colours.push('#' + bytes.map((b) => b.toString(16).padStart(2, '0')).join(''))
  }
  return colours
}

export type ReadObsColoursResult =
  | { ok: true; base: string[]; active: string[] }
  | { ok: false; reason: string }

type Options = {
  timeoutMs?: number
  requestMidiAccess?: () => Promise<any>
  onProgress?: (half: 'base' | 'active') => void
}

/**
 * Ask the deck for both halves of the colours.
 *
 * Returns the same shape the editor edits, so a successful read is one assignment rather
 * than a merge that could leave one key stale.
 */
export async function readObsColours(options: Options = {}): Promise<ReadObsColoursResult> {
  const timeoutMs = options.timeoutMs ?? 4000
  const request = options.requestMidiAccess ?? ((navigator as any)?.requestMIDIAccess?.bind(navigator) as any)
  if (typeof request !== 'function') return { ok: false, reason: 'This build has no Web MIDI support.' }

  let access: any
  try {
    access = await request({ sysex: true })
  } catch (error: any) {
    const name = error?.name === 'SecurityError' ? 'permission to use MIDI was refused' : String(error?.message || error)
    return { ok: false, reason: `Web MIDI is unavailable: ${name}.` }
  }

  const outputs = [...(access.outputs?.values?.() || [])]
  const inputs = [...(access.inputs?.values?.() || [])]
  const deckOutput = outputs.find((port: any) => /rebell|deck/i.test(String(port?.name || ''))) ?? outputs[0]
  const deckInput = inputs.find((port: any) => /rebell|deck/i.test(String(port?.name || ''))) ?? inputs[0]
  if (!deckOutput || !deckInput) return { ok: false, reason: 'No deck on the MIDI ports.' }

  try {
    await deckOutput.open?.()
    await deckInput.open?.()
  } catch {
    /* reported by the silence below */
  }
  if (deckInput) deckInput.onmidimessage = null

  return await new Promise<ReadObsColoursResult>((resolve) => {
    const halves: Array<string[] | null> = [null, null]
    let collecting = 0 // which half the values below belong to
    let values: number[] = []
    let settled = false

    const finish = (result: ReadObsColoursResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (deckInput) {
        try {
          deckInput.onmidimessage = null
        } catch {
          /* port already gone */
        }
      }
      resolve(result)
    }

    const ask = (half: number) => {
      collecting = 0
      values = []
      try {
        deckOutput.send?.([0xbf, COLOUR_READ_CONTROL, half])
      } catch {
        /* reported by the silence */
      }
    }

    const timer = setTimeout(
      () => finish({ ok: false, reason: `Asked "${deckOutput.name}" for its colours and got no answer.` }),
      timeoutMs,
    )

    deckInput.onmidimessage = (message: any) => {
      const data = message?.data
      if (!data || data.length < 3) return
      if (data[0] !== 0xbf) return
      if (data[1] === COLOUR_READ_CONTROL) {
        // The marker says which half follows and always restarts the buffer, so one lost
        // message costs one half rather than shifting every colour after it.
        collecting = data[2] === 2 ? 2 : 1
        values = []
        options.onProgress?.(collecting === 2 ? 'active' : 'base')
        return
      }
      if (data[1] !== COLOUR_BYTE_CONTROL || !collecting) return
      values.push(data[2])
      if (values.length < COLOUR_HALF_MESSAGES) return
      halves[collecting - 1] = decodeObsColourHalf(values)
      values = []
      if (collecting === 1) {
        ask(2)
        return
      }
      collecting = 0
      const base = halves[0]
      const active = halves[1]
      if (!base || !active) finish({ ok: false, reason: 'The deck answered with something that is not sixteen colours.' })
      else finish({ ok: true, base, active })
    }

    ask(1)
  })
}

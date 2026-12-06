/**
 * The runtime pin table: what the deck is driving right now, and how to change it.
 *
 * This mirrors include/rebeldeck_pins.h in the firmware, field for field and rule for
 * rule, because the two have to agree about what a legal table is. The deck refuses a
 * table it cannot drive; the app refuses the same ones first, with a message the user
 * can act on, instead of letting them send something that will be rejected.
 *
 * Two facts are worth keeping in mind while reading this:
 *
 *  - 255 means "nothing is fitted there". It travels as 0x7F, because a SysEx data
 *    byte cannot carry 0xFF.
 *  - The revision travels in five 7-bit bytes. Four would hold only 28 bits, and the
 *    config CRC uses all 32 — the top four bits were silently dropped the first time.
 */

export const PIN_WRITE_COMMAND = 0x10
export const PIN_ACK_COMMAND = 0x11
export const PIN_ACK_CONTROL = 0x42
export const PIN_UNASSIGNED = 255
export const PIN_MAX = 29
export const ADC_MIN = 26
export const ADC_MAX = 29
export const PIN_TABLE_SIZE = 46
const PREFIX = [0xf0, 0x7d, 0x52, 0x44, 0x10]

export type PinBoard = 0 | 1
export type PinKind = 'gpio' | 'adc' | 'rotation'

export type PinField = {
  index: number
  key: string
  label: string
  board: PinBoard
  group: string
  kind: PinKind
  /** Applied the moment the deck accepts the table, or only after a reflash. */
  live: boolean
  /** Accepted and stored, but nothing in this firmware drives it yet. */
  unused?: boolean
}

/** The 46 fields, in the exact order the firmware stores them (struct PinTable). */
export const PIN_FIELDS: PinField[] = [
  { index: 0, key: 'displayCs', label: 'CS', board: 0, group: 'Display', kind: 'gpio', live: false },
  { index: 1, key: 'displayDc', label: 'DC', board: 0, group: 'Display', kind: 'gpio', live: false },
  { index: 2, key: 'displayRst', label: 'RES', board: 0, group: 'Display', kind: 'gpio', live: false },
  { index: 3, key: 'displaySck', label: 'SCK', board: 0, group: 'Display', kind: 'gpio', live: false },
  { index: 4, key: 'displayMosi', label: 'MOSI', board: 0, group: 'Display', kind: 'gpio', live: false },
  { index: 5, key: 'displayBl', label: 'BLK', board: 0, group: 'Display', kind: 'gpio', live: false },
  { index: 6, key: 'displayRotation', label: 'Rotation', board: 0, group: 'Display', kind: 'rotation', live: false },
  { index: 7, key: 'encoderA', label: 'A', board: 0, group: 'Encoder', kind: 'gpio', live: false },
  { index: 8, key: 'encoderB', label: 'B', board: 0, group: 'Encoder', kind: 'gpio', live: false },
  { index: 9, key: 'encoderButton', label: 'Button', board: 0, group: 'Encoder', kind: 'gpio', live: false },
  { index: 10, key: 'masterFader0', label: 'F1', board: 0, group: 'Faders (master)', kind: 'adc', live: false },
  { index: 11, key: 'masterFader1', label: 'F2', board: 0, group: 'Faders (master)', kind: 'adc', live: false },
  { index: 12, key: 'masterFader2', label: 'F3', board: 0, group: 'Faders (master)', kind: 'adc', live: false },
  { index: 13, key: 'masterLed0', label: 'L1', board: 0, group: 'White LEDs (master)', kind: 'gpio', live: true },
  { index: 14, key: 'masterLed1', label: 'L2', board: 0, group: 'White LEDs (master)', kind: 'gpio', live: true },
  { index: 15, key: 'masterLed2', label: 'L3', board: 0, group: 'White LEDs (master)', kind: 'gpio', live: true },
  { index: 16, key: 'masterLed3', label: 'L4', board: 0, group: 'White LEDs (master)', kind: 'gpio', live: true },
  { index: 17, key: 'masterLed4', label: 'L5', board: 0, group: 'White LEDs (master)', kind: 'gpio', live: true },
  { index: 18, key: 'masterLed5', label: 'L6', board: 0, group: 'White LEDs (master)', kind: 'gpio', live: true },
  { index: 19, key: 'masterWs2812', label: 'Strip', board: 0, group: 'WS2812 (master)', kind: 'gpio', live: false },
  { index: 20, key: 'slaveFader0', label: 'F1', board: 1, group: 'Faders (slave)', kind: 'adc', live: true },
  { index: 21, key: 'slaveFader1', label: 'F2', board: 1, group: 'Faders (slave)', kind: 'adc', live: true },
  { index: 22, key: 'slaveFader2', label: 'F3', board: 1, group: 'Faders (slave)', kind: 'adc', live: true },
  { index: 23, key: 'slaveButton0', label: 'B1', board: 1, group: 'Buttons (slave)', kind: 'gpio', live: true },
  { index: 24, key: 'slaveButton1', label: 'B2', board: 1, group: 'Buttons (slave)', kind: 'gpio', live: true },
  { index: 25, key: 'slaveButton2', label: 'B3', board: 1, group: 'Buttons (slave)', kind: 'gpio', live: true },
  { index: 26, key: 'slaveButton3', label: 'B4', board: 1, group: 'Buttons (slave)', kind: 'gpio', live: true },
  { index: 27, key: 'slaveButton4', label: 'B5', board: 1, group: 'Buttons (slave)', kind: 'gpio', live: true },
  { index: 28, key: 'slaveButton5', label: 'B6', board: 1, group: 'Buttons (slave)', kind: 'gpio', live: true },
  { index: 29, key: 'slaveLed0', label: 'L1', board: 1, group: 'White LEDs (slave)', kind: 'gpio', live: false, unused: true },
  { index: 30, key: 'slaveLed1', label: 'L2', board: 1, group: 'White LEDs (slave)', kind: 'gpio', live: false, unused: true },
  { index: 31, key: 'slaveLed2', label: 'L3', board: 1, group: 'White LEDs (slave)', kind: 'gpio', live: false, unused: true },
  { index: 32, key: 'slaveLed3', label: 'L4', board: 1, group: 'White LEDs (slave)', kind: 'gpio', live: false, unused: true },
  { index: 33, key: 'slaveLed4', label: 'L5', board: 1, group: 'White LEDs (slave)', kind: 'gpio', live: false, unused: true },
  { index: 34, key: 'slaveLed5', label: 'L6', board: 1, group: 'White LEDs (slave)', kind: 'gpio', live: false, unused: true },
  { index: 35, key: 'slaveWs2812', label: 'Strip', board: 1, group: 'WS2812 (slave)', kind: 'gpio', live: false },
  { index: 36, key: 'keypadRow0', label: 'R1', board: 1, group: 'Keypad rows', kind: 'gpio', live: true },
  { index: 37, key: 'keypadRow1', label: 'R2', board: 1, group: 'Keypad rows', kind: 'gpio', live: true },
  { index: 38, key: 'keypadRow2', label: 'R3', board: 1, group: 'Keypad rows', kind: 'gpio', live: true },
  { index: 39, key: 'keypadRow3', label: 'R4', board: 1, group: 'Keypad rows', kind: 'gpio', live: true },
  { index: 40, key: 'keypadCol0', label: 'C1', board: 1, group: 'Keypad columns', kind: 'gpio', live: true },
  { index: 41, key: 'keypadCol1', label: 'C2', board: 1, group: 'Keypad columns', kind: 'gpio', live: true },
  { index: 42, key: 'keypadCol2', label: 'C3', board: 1, group: 'Keypad columns', kind: 'gpio', live: true },
  { index: 43, key: 'keypadCol3', label: 'C4', board: 1, group: 'Keypad columns', kind: 'gpio', live: true },
  { index: 44, key: 'i2cSda', label: 'SDA', board: 0, group: 'I2C link', kind: 'gpio', live: false },
  { index: 45, key: 'i2cScl', label: 'SCL', board: 0, group: 'I2C link', kind: 'gpio', live: false },
]

/** Board membership for the duplicate check, exactly as the firmware groups it. */
const BOARD0_FIELDS = PIN_FIELDS.filter(
  (f) => f.board === 0 && f.kind !== 'rotation',
).map((f) => f.index)
const BOARD1_FIELDS = PIN_FIELDS.filter((f) => f.board === 1).map((f) => f.index)

export type PinProblem = { code: number; message: string; fields: string[] }

export const ACK_MESSAGES: Record<number, string> = {
  0: 'The deck accepted the table and is driving it now.',
  1: 'The deck refused it: wrong length.',
  2: 'The deck refused it: the checksum did not match.',
  3: 'The deck refused it: a pin cannot be driven.',
  4: 'The deck refused it: the table belongs to a different configuration.',
  5: 'The deck accepted it but could not save it to EEPROM.',
}

/**
 * The same checks the firmware runs, in the same order, so the app refuses first and
 * says why. Returns every problem rather than the first: a user who has swapped two
 * pins deserves to see both complaints at once.
 */
export function checkPinTable(table: number[], expectedRevision: number, revision: number): PinProblem[] {
  const problems: PinProblem[] = []
  if (table.length !== PIN_TABLE_SIZE) {
    problems.push({ code: 1, message: `The table must be ${PIN_TABLE_SIZE} bytes, not ${table.length}.`, fields: [] })
    return problems
  }

  if (revision !== expectedRevision) {
    problems.push({
      code: 4,
      message:
        'The configuration has changed since this table was made. Regenerate the configuration, or reload the defaults, so the deck and the wizard agree.',
      fields: [],
    })
  }

  const badValue = PIN_FIELDS.filter((field) => {
    const value = table[field.index]
    if (field.kind === 'rotation') return !(value >= 0 && value <= 3)
    return value !== PIN_UNASSIGNED && !(value >= 0 && value <= PIN_MAX)
  })
  for (const field of badValue) {
    problems.push({
      code: 3,
      message: field.kind === 'rotation'
        ? `${field.group} ${field.label} must be 0-3.`
        : `${field.group} ${field.label} is ${table[field.index]}, which is not a pin on this chip (0-${PIN_MAX}, or unassigned).`,
      fields: [field.key],
    })
  }

  const badFader = PIN_FIELDS.filter(
    (field) => field.kind === 'adc' && table[field.index] !== PIN_UNASSIGNED && !(table[field.index] >= ADC_MIN && table[field.index] <= ADC_MAX),
  )
  for (const field of badFader) {
    problems.push({
      code: 3,
      message: `${field.group} ${field.label} is on GP${table[field.index]}; only GP${ADC_MIN}-GP${ADC_MAX} reach the ADC, so a fader anywhere else reads nothing.`,
      fields: [field.key],
    })
  }

  for (const [board, indexes] of [[0, BOARD0_FIELDS], [1, BOARD1_FIELDS]] as const) {
    const seen = new Map<number, PinField>()
    for (const index of indexes) {
      const value = table[index]
      if (value === PIN_UNASSIGNED) continue
      const field = PIN_FIELDS[index]
      const other = seen.get(value)
      if (other) {
        problems.push({
          code: 3,
          message: `Board ${board} uses GP${value} twice: ${other.group} ${other.label} and ${field.group} ${field.label}.`,
          fields: [other.key, field.key],
        })
      } else {
        seen.set(value, field)
      }
    }
  }

  return problems
}

/** Revision plus pins plus checksum: the bytes both transports carry. */
export function buildPinWritePayload(table: number[], revision: number): number[] {
  if (table.length !== PIN_TABLE_SIZE) throw new Error(`pin table must be ${PIN_TABLE_SIZE} bytes`)
  const payload: number[] = [
    revision & 0x7f,
    (revision >> 7) & 0x7f,
    (revision >> 14) & 0x7f,
    (revision >> 21) & 0x7f,
    (revision >> 28) & 0x0f,
    ...table.map((pin) => (pin === PIN_UNASSIGNED ? 0x7f : pin & 0x7f)),
  ]
  payload.push(payload.reduce((acc, byte) => acc ^ (byte & 0x7f), 0) & 0x7f)
  return payload
}

/** The SysEx frame the deck accepts, built to the byte. */
export function buildPinWriteFrame(table: number[], revision: number): Uint8Array {
  return Uint8Array.from([...PREFIX, ...buildPinWritePayload(table, revision), 0xf7])
}

/**
 * The same payload as control changes, which is what actually reaches the deck.
 *
 * A host-to-device SysEx is not reliably delivered on Windows — the deck answered
 * neither an identity request nor a pin write sent that way, while the control change
 * that starts its telemetry arrives every time. So the table goes out as 52 plain CCs
 * between a start and an end marker: 54 short messages, no SysEx, nothing to mangle.
 */
export const PIN_START_CONTROL = 0x43
export const PIN_DATA_CONTROL = 0x44

/** Reading the table back: the deck answers so the editor need not guess. */
export const PIN_READ_CONTROL = 0x45
export const PIN_TABLE_BYTE_CONTROL = 0x46

/** The inverse of buildPinWritePayload, with the checksum and length checked. */
export function decodePinPayload(bytes: number[]): { revision: number; table: number[] } | null {
  if (!Array.isArray(bytes) || bytes.length !== 52) return null
  const data = bytes.map((byte) => byte & 0x7f)
  const checksum = data.slice(0, -1).reduce((acc, byte) => acc ^ byte, 0) & 0x7f
  if (checksum !== data[data.length - 1]) return null
  const revision =
    (data[0] | (data[1] << 7) | (data[2] << 14) | (data[3] << 21) | ((data[4] & 0x0f) << 28)) >>> 0
  const table = data.slice(5, 51).map((byte) => (byte === 0x7f ? PIN_UNASSIGNED : byte))
  return { revision, table }
}

export type ReadPinTableResult =
  | { ok: true; table: number[]; revision: number }
  | { ok: false; reason: string }

/**
 * Ask the deck what it is driving.
 *
 * Without this the editor can only ever show the configuration, which is a lie the
 * moment a pin was changed from anywhere else — and then "send" looks like it did
 * nothing, because it sent the values the panel was already showing.
 */
export async function readPinTable(
  options: { timeoutMs?: number; requestMidiAccess?: () => Promise<any> } = {},
): Promise<ReadPinTableResult> {
  const timeoutMs = options.timeoutMs ?? 3000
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

  return await new Promise<ReadPinTableResult>((resolve) => {
    let settled = false
    let collecting = false
    let bytes: number[] = []
    const finish = (result: ReadPinTableResult) => {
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

    const timer = setTimeout(
      () => finish({ ok: false, reason: `Asked "${deckOutput.name}" for its table and got no answer.` }),
      timeoutMs,
    )

    deckInput.onmidimessage = (message: any) => {
      const data = message?.data
      if (!data || data.length < 3) return
      if (data[0] !== 0xbf) return
      if (data[1] === PIN_READ_CONTROL && data[2] === 0x7f) {
        // The marker always restarts the buffer, so one lost message costs one table
        // rather than shifting every pin after it.
        collecting = true
        bytes = []
        return
      }
      if (!collecting || data[1] !== PIN_TABLE_BYTE_CONTROL) return
      bytes.push(data[2] & 0x7f)
      if (bytes.length === 52) {
        const decoded = decodePinPayload(bytes)
        if (!decoded) {
          finish({ ok: false, reason: 'The deck sent a table that failed its own checksum.' })
          return
        }
        finish({ ok: true, table: decoded.table, revision: decoded.revision })
      }
    }

    try {
      deckOutput.send([0xbf, PIN_READ_CONTROL, 0x7f])
    } catch (error: any) {
      finish({ ok: false, reason: `The MIDI port refused the request: ${String(error?.message || error)}` })
    }
  })
}

export function buildPinWriteControls(table: number[], revision: number, channel = 15): number[][] {
  const status = 0xb0 | (channel & 0x0f)
  const payload = buildPinWritePayload(table, revision)
  const messages: number[][] = [[status, PIN_START_CONTROL, 0x7f]]
  for (const byte of payload) messages.push([status, PIN_DATA_CONTROL, byte & 0x7f])
  messages.push([status, PIN_START_CONTROL, 0x00])
  return messages
}

/** The status byte from an acknowledgement, or null when the message is something else. */
export function parsePinAck(data: ArrayLike<number> | null | undefined): number | null {
  if (!data || data.length < 3) return null
  const bytes = Array.from(data)
  if (bytes[0] === 0xf0) {
    for (let i = 0; i + 4 < bytes.length; i += 1) {
      if (bytes[i] === 0x7d && bytes[i + 1] === 0x52 && bytes[i + 2] === 0x44 && bytes[i + 3] === PIN_ACK_COMMAND) {
        return bytes[i + 4] & 0x7f
      }
    }
    return null
  }
  if (bytes[0] === 0xbf && bytes[1] === PIN_ACK_CONTROL) return bytes[2] & 0x7f
  return null
}

/**
 * Write an accepted table back into the configuration, so the next flash keeps it.
 *
 * Only fitted components are touched — a pin chosen for a component the configuration
 * has switched off describes nothing — and an unassigned pin is skipped, because the
 * generator needs a real pin for everything it enables. The editor refuses that case
 * before it gets here.
 */
export function applyPinPatch(config: any, patch: Record<string, number>): any {
  const next = JSON.parse(JSON.stringify(config))
  const put = (target: any, key: string, value: number | undefined) => {
    if (!target || value === undefined || value === PIN_UNASSIGNED) return
    target[key] = value
  }
  const putList = (list: number[] | undefined, values: (number | undefined)[], count: number) => {
    if (!Array.isArray(list)) return
    for (let index = 0; index < count && index < values.length; index += 1) {
      const value = values[index]
      if (value !== undefined && value !== PIN_UNASSIGNED) list[index] = value
    }
  }

  const master = next?.master ?? {}
  const slave = next?.slave ?? {}

  if (master?.display?.enabled && master.display.pins) {
    const pins = master.display.pins
    put(pins, 'cs', patch.displayCs)
    put(pins, 'dc', patch.displayDc)
    put(pins, 'rst', patch.displayRst)
    put(pins, 'sck', patch.displaySck)
    put(pins, 'mosi', patch.displayMosi)
    put(pins, 'blk', patch.displayBl)
    if (patch.displayRotation !== undefined) master.display.rotation = patch.displayRotation
  }
  if (master?.encoder?.enabled) {
    put(master.encoder, 'pin_a', patch.encoderA)
    put(master.encoder, 'pin_b', patch.encoderB)
    put(master.encoder, 'pin_btn', patch.encoderButton)
  }
  if (master?.faders?.enabled) putList(master.faders.pins, [patch.masterFader0, patch.masterFader1, patch.masterFader2], 3)
  if (master?.leds?.enabled) {
    putList(master.leds.pins, [patch.masterLed0, patch.masterLed1, patch.masterLed2, patch.masterLed3, patch.masterLed4, patch.masterLed5], 6)
  }
  put(master?.ws2812, 'pin', patch.masterWs2812)

  if (slave?.faders?.enabled) putList(slave.faders.pins, [patch.slaveFader0, patch.slaveFader1, patch.slaveFader2], 3)
  if (slave?.leds?.enabled) {
    putList(slave.leds.pins, [patch.slaveLed0, patch.slaveLed1, patch.slaveLed2, patch.slaveLed3, patch.slaveLed4, patch.slaveLed5], 6)
  }
  if (slave?.buttons?.enabled) {
    putList(slave.buttons.pins, [patch.slaveButton0, patch.slaveButton1, patch.slaveButton2, patch.slaveButton3, patch.slaveButton4, patch.slaveButton5], 6)
  }
  if (slave?.keypad?.enabled) {
    putList(slave.keypad.row_pins, [patch.keypadRow0, patch.keypadRow1, patch.keypadRow2, patch.keypadRow3], 4)
    putList(slave.keypad.col_pins, [patch.keypadCol0, patch.keypadCol1, patch.keypadCol2, patch.keypadCol3], 4)
  }
  put(slave?.ws2812, 'pin', patch.slaveWs2812)

  const i2c = next?.i2c ?? {}
  put(i2c, 'sda_gpio', patch.i2cSda)
  put(i2c, 'scl_gpio', patch.i2cScl)
  return next
}

export type SendPinTableResult =
  | { ok: true; status: number; message: string }
  | { ok: false; reason: string }

/**
 * Send the table and wait for the deck's answer.
 *
 * The answer normally arrives as a control change rather than a SysEx: on Windows a
 * device-to-host SysEx is mangled before it reaches the port, which is why the
 * firmware sends the status three times as CC as well.
 */
export async function sendPinTable(
  table: number[],
  revision: number,
  options: { timeoutMs?: number; requestMidiAccess?: () => Promise<any> } = {},
): Promise<SendPinTableResult> {
  const timeoutMs = options.timeoutMs ?? 4000
  const request = options.requestMidiAccess ?? ((navigator as any)?.requestMIDIAccess?.bind(navigator) as any)
  if (typeof request !== 'function') return { ok: false, reason: 'This build has no Web MIDI support.' }

  const messages = buildPinWriteControls(table, revision)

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
  if (!deckOutput) return { ok: false, reason: 'No MIDI output to send on. Is the deck plugged in?' }

  try {
    await deckOutput.open?.()
    await deckInput?.open?.()
  } catch {
    /* an open that fails is reported by the silence below */
  }
  if (deckInput) deckInput.onmidimessage = null

  return await new Promise<SendPinTableResult>((resolve) => {
    let settled = false
    const finish = (result: SendPinTableResult) => {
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

    const timer = setTimeout(
      () => finish({ ok: false, reason: `Sent the table to "${deckOutput.name}" and waited; no answer arrived.` }),
      timeoutMs,
    )

    if (deckInput) {
      deckInput.onmidimessage = (message: any) => {
        const status = parsePinAck(message?.data)
        if (status === null) return
        finish({ ok: true, status, message: ACK_MESSAGES[status] ?? `The deck answered with status ${status}.` })
      }
    }

    try {
      // Paced rather than blasted: 54 messages in one burst can overrun the deck's
      // USB input ring, and a lost byte is a frame that fails its checksum.
      let index = 0
      const pump = () => {
        if (settled) return
        if (index >= messages.length) return
        try {
          deckOutput.send(messages[index++])
        } catch (error: any) {
          finish({ ok: false, reason: `The MIDI port refused the write: ${String(error?.message || error)}` })
          return
        }
        setTimeout(pump, 3)
      }
      pump()
    } catch (error: any) {
      finish({ ok: false, reason: `The MIDI port refused the write: ${String(error?.message || error)}` })
    }
  })
}

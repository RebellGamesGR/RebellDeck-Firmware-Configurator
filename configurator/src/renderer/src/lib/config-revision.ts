/**
 * The configuration revision, computed the way generator/cli.py computes it.
 *
 * The firmware compares this against the value stored in EEPROM and re-seeds its
 * presets when it changes. The app has to know what its own configuration would
 * compile to, so it can compare that with what the deck reports.
 *
 * This used to be asked of the Python generator at run time, which made a packaged
 * app depend on an interpreter, a path inside the installer, and an IPC round trip —
 * three things that can be wrong in ways the user cannot see. A CRC-32 over a fixed
 * list of values is not one of them. `tests/config-revision.test.cjs` pins this
 * implementation against the generator for every shipped configuration, so the two
 * cannot drift apart silently.
 */

const KEYPAD_LED_DEFAULT = [1, 2, 3, 4, 8, 7, 6, 5, 9, 10, 11, 12, 16, 15, 14, 13]

const MAPPING_FIELDS = ['type', 'channel', 'cc', 'acceleration', 'base_cc', 'base_note', 'invert'] as const
const MAPPING_GROUPS = ['encoder', 'master_faders', 'slave_faders', 'slave_buttons', 'slave_keypad'] as const

let crcTable: Uint32Array | null = null

/** CRC-32, as zlib computes it. */
export function crc32(text: string): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  const bytes = new TextEncoder().encode(text)
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]
  return (crc ^ 0xffffffff) >>> 0
}

/** Python's str() for the value a JSON config can hold. */
function pyStr(value: any): string {
  if (value === undefined || value === null) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  return String(value)
}

function mappingValue(config: any, group: string, field: string, fallback: any): any {
  const maps = config?.midi?.mappings ?? {}
  const groupMap = maps[group] ?? {}
  return groupMap[field] === undefined ? fallback : groupMap[field]
}

/** Per-key notes: slave.keypad.key_notes, else base_note + index, clamped to MIDI. */
export function keypadNoteMap(config: any, count = 16): number[] {
  const rawBase = mappingValue(config, 'slave_keypad', 'base_note', 36)
  const base = Number(rawBase || 36) || 36
  const explicit: any[] = config?.slave?.keypad?.key_notes ?? []
  const notes: number[] = []
  for (let index = 0; index < count; index += 1) {
    const value = index < explicit.length ? explicit[index] : null
    const note = typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 127
      ? value
      : base + index
    notes.push(Math.max(0, Math.min(127, note)))
  }
  return notes
}

/** Key to WS2812 pixel; zero means that key lights nothing. */
export function keypadLedMap(config: any, count = 16): number[] {
  const explicit: any[] = config?.slave?.keypad?.led_map ?? []
  const pixels: number[] = []
  for (let index = 0; index < count; index += 1) {
    const value = index < explicit.length ? explicit[index] : null
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) pixels.push(value)
    else pixels.push(index < KEYPAD_LED_DEFAULT.length ? KEYPAD_LED_DEFAULT[index] : 0)
  }
  return pixels
}

/** Whole seconds a control must be held before it counts: 0..5, padding with 0. */
function holdSeconds(values: any, count: number): number[] {
  const list: any[] = Array.isArray(values) ? values : []
  const out: number[] = []
  for (let index = 0; index < count; index += 1) {
    const raw = index < list.length ? Number(list[index]) : 0
    const seconds = Number.isInteger(raw) ? raw : 0
    out.push(Math.max(0, Math.min(5, seconds)))
  }
  return out
}

/** Per-key hold-to-activate delay in whole seconds (slave.keypad.hold_seconds). Keypad only. */
export function keypadHoldSeconds(config: any, count = 16): number[] {
  return holdSeconds(config?.slave?.keypad?.hold_seconds, count)
}

/** Per-key action-colour blink in seconds (slave.keypad.blink_seconds): 0, 0.5 or 1,
 *  snapping to the nearest step exactly as generator/cli.py does. */
export function keypadBlinkSeconds(config: any, count = 16): number[] {
  const list: any[] = Array.isArray(config?.slave?.keypad?.blink_seconds) ? config.slave.keypad.blink_seconds : []
  const out: number[] = []
  for (let index = 0; index < count; index += 1) {
    const raw = index < list.length ? Number(list[index]) : 0
    const seconds = Number.isFinite(raw) ? raw : 0
    out.push(seconds >= 0.75 ? 1 : seconds >= 0.25 ? 0.5 : 0)
  }
  return out
}

/** Pad a pin list the way the generator does: 255 means "not fitted". */
function padPins(pins: any, size: number): number[] {
  const out: number[] = Array.isArray(pins) ? pins.slice(0, size).map((pin) => Number(pin) || 0) : []
  while (out.length < size) out.push(255)
  return out
}

function boardPinValues(config: any, boardIndex: number) {
  const arch = String(config?.architecture ?? 'dual_pico')
  const present = arch.startsWith('dual') || boardIndex === 0
  const board = (boardIndex === 0 ? config?.master : config?.slave) ?? {}

  const display = board?.display ?? {}
  const displayOn = present && display.enabled === true
  const pins = display.pins ?? {}
  const displayPins = ['cs', 'dc', 'rst', 'sck', 'mosi', 'blk'].map((key) =>
    displayOn ? Number(pins[key] ?? 255) : 255,
  )
  const rotation = displayOn ? Number(display.rotation ?? 0) : 0

  const encoder = board?.encoder ?? {}
  const encoderOn = present && encoder.enabled === true
  const encoderPins = ['pin_a', 'pin_b', 'pin_btn'].map((key) => (encoderOn ? Number(encoder[key] ?? 255) : 255))

  const faders = board?.faders ?? {}
  const faderPins = padPins(present && faders.enabled === true ? faders.pins : [], 3)

  const leds = board?.leds ?? {}
  const ledPins = padPins(present && leds.enabled === true ? leds.pins : [], 6)

  const buttons = board?.buttons ?? {}
  const buttonPins = padPins(present && buttons.enabled === true ? buttons.pins : [], 6)

  const keypad = board?.keypad ?? {}
  const keypadOn = present && keypad.enabled === true
  const rowPins = padPins(keypadOn ? keypad.row_pins : [], 4)
  const colPins = padPins(keypadOn ? keypad.col_pins : [], 4)

  const ws = board?.ws2812 ?? {}
  const wsPin = present && ws.enabled === true ? Number(ws.pin ?? 255) : 255

  return { displayPins, rotation, encoderPins, faderPins, ledPins, buttonPins, rowPins, colPins, wsPin }
}

/**
 * The 46-byte pin table the firmware seeds into EEPROM, in PinTable order.
 *
 * It is part of the revision because it is re-seeded by the revision: without it, a
 * reflash with rewired pins left the old table in place and the deck kept driving
 * pins that were no longer connected.
 */
export function pinTable(config: any): number[] {
  const p0 = boardPinValues(config, 0)
  const p1 = boardPinValues(config, 1)
  const i2c = config?.i2c ?? {}
  // The order of struct PinTable in firmware/src/rebeldeck_types.h, field for field:
  // board 0's display, encoder, faders, LEDs and strip, then board 1's faders, buttons,
  // LEDs, strip and keypad, then the shared I2C pins. A different order here is a table
  // the deck refuses as a bad pin, or worse, accepts with the components shuffled.
  return [
    ...p0.displayPins,
    p0.rotation,
    ...p0.encoderPins,
    ...p0.faderPins,
    ...p0.ledPins,
    p0.wsPin,
    ...p1.faderPins,
    ...p1.buttonPins,
    ...p1.ledPins,
    p1.wsPin,
    ...p1.rowPins,
    ...p1.colPins,
    Number(i2c.sda_gpio ?? 255),
    Number(i2c.scl_gpio ?? 255),
  ]
}

/** The revision a configuration compiles to, as an unsigned 32-bit number. */
export function configRevision(config: any): number {
  const midi = config?.midi ?? {}
  const parts: string[] = [
    pyStr(midi.channel_base ?? 0),
    pyStr(midi.vendor_id ?? 0),
    pyStr(midi.product_id ?? 0),
    pyStr(midi.usb_product_name ?? ''),
    pyStr(config?.architecture ?? ''),
  ]

  for (const group of MAPPING_GROUPS) {
    const fields = MAPPING_FIELDS.map((field) => `${field}=${pyStr(mappingValue(config, group, field, ''))}`)
    parts.push(`${group}:${fields.join(',')}`)
  }

  parts.push('keypad_notes:' + keypadNoteMap(config).join(','))
  parts.push('keypad_leds:' + keypadLedMap(config).join(','))

  // Hold-to-activate delays on the keypad change what the deck sends, so they are part of
  // the revision too - appended only when one is set, like fader_invert: an all-zero part
  // would change the revision of every existing configuration. (Same position as
  // generator/cli.py: right after the keypad maps, before the pin table.)
  const keypadHold = keypadHoldSeconds(config)
  if (keypadHold.some((seconds) => seconds > 0)) {
    parts.push('keypad_hold:' + keypadHold.join(','))
  }
  // Action-colour blink times change what the keypad shows, so they are part of the
  // revision too, appended only when one is set. Same position as generator/cli.py.
  const keypadBlink = keypadBlinkSeconds(config)
  if (keypadBlink.some((seconds) => seconds > 0)) {
    parts.push('keypad_blink:' + keypadBlink.map((seconds) => String(seconds)).join(','))
  }

  parts.push('pins:' + pinTable(config).join(','))

  // Inverting a fader changes what every preset reads from it.
  const invertParts = ['master', 'slave'].map((board) => {
    const faders = config?.[board]?.faders ?? {}
    const enabled = faders?.enabled === true
    const values: any[] = Array.isArray(faders?.invert) ? faders.invert : []
    const count = enabled ? Math.max(Number(faders?.count) || 0, 3) : 3
    return Array.from({ length: count }, (_, i) => (values[i] ? '1' : '0')).join(',')
  })
  if (invertParts.some((part) => part.includes('1'))) parts.push('fader_invert:' + invertParts.join('|'))
  return crc32(parts.join('|'))
}

/** The revision in the shape the deck reports: 0x plus eight upper-case digits. */
export function configRevisionHex(config: any): string {
  return '0x' + configRevision(config).toString(16).toUpperCase().padStart(8, '0')
}

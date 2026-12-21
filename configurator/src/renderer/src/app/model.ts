// U0 — the configuration model helpers, lifted out of App.tsx so the shell file holds
// rendering and wiring only. Pure functions, no React: pin usage and conflicts, merging a
// loaded file onto the defaults, the printable wiring sheet, and the validator message
// cleaning — the same code App.tsx used inline before the split.
import { createDefaultConfig } from '../lib/default-config'
import type { ArchitectureId, BoardComponents, Config, SlaveConfig } from '../lib/default-config'

export interface FirmwareCapabilities {
  contract_version: number
  firmware_name?: string
  firmware_version?: string
  features?: Record<string, boolean>
  config_honoured?: string[]
  config_ignored?: Record<string, string>
}

export function matchesConfigPath(pattern: string, path: string): boolean {
  const patternParts = pattern.split('.')
  const pathParts = path.split('.')
  if (patternParts.length !== pathParts.length) return false
  return patternParts.every((part, i) => part === '*' || part === pathParts[i])
}

/** Reason the firmware does not read this setting, or null when it does. */
export function firmwareIgnores(caps: FirmwareCapabilities | null, path: string): string | null {
  if (!caps?.config_ignored) return null
  for (const [pattern, reason] of Object.entries(caps.config_ignored)) {
    if (path === pattern || path.startsWith(pattern + '.') || matchesConfigPath(pattern, path)) return reason
  }
  return null
}

export interface PinUse {
  pin: number
  board: 'Master' | 'Slave'
  label: string
}

/** Every GPIO the current config assigns, per physical board.
 *
 * The two Pico boards are independent apart from the I2C link, so GP2 on the
 * master and GP2 on the slave are different wires. Only the I2C bus pins are
 * shared, and they are reserved on both boards.
 */
export function collectPinUses(config: Config): PinUse[] {
  const uses: PinUse[] = []
  const add = (board: PinUse['board'], pin: number | undefined, label: string) => {
    if (typeof pin === 'number' && pin >= 0 && pin <= 29) uses.push({ pin, board, label })
  }

  const boards: Array<[BoardComponents | undefined, PinUse['board']]> = [
    [config.master, 'Master'],
    [config.slave, 'Slave'],
  ]
  for (const [board, name] of boards) {
    if (!board) continue
    // The bus exists on every board that participates.
    add(name, config.i2c.sda_gpio, 'I2C SDA')
    add(name, config.i2c.scl_gpio, 'I2C SCL')
    if (board.display.enabled) {
      const p = board.display.pins
      add(name, p.cs, 'display CS'); add(name, p.dc, 'display DC'); add(name, p.rst, 'display RST')
      add(name, p.sck, 'display SCK'); add(name, p.mosi, 'display MOSI'); add(name, p.blk, 'display BLK')
    }
    if (board.encoder.enabled) {
      add(name, board.encoder.pin_a, 'encoder A')
      add(name, board.encoder.pin_b, 'encoder B')
      add(name, board.encoder.pin_btn, 'encoder button')
    }
    if (board.faders.enabled) board.faders.pins.forEach((pin, i) => add(name, pin, `fader ${i + 1}`))
    if (board.leds.enabled) board.leds.pins.forEach((pin, i) => add(name, pin, `LED ${i + 1}`))
    if (board.ws2812.enabled) add(name, board.ws2812.pin, 'WS2812 data')
    if (board.keypad.enabled) {
      board.keypad.row_pins.forEach((pin, i) => add(name, pin, `keypad row ${i + 1}`))
      board.keypad.col_pins.forEach((pin, i) => add(name, pin, `keypad col ${i + 1}`))
    }
    if (board.buttons.enabled) board.buttons.pins.forEach((pin, i) => add(name, pin, `button ${i + 1}`))
  }
  return uses
}

/** Pins used twice on the same board. Physical wiring is never guessed. */
export function findPinConflicts(uses: PinUse[]): Array<{ board: PinUse['board']; pin: number; uses: PinUse[] }> {
  const byKey = new Map<string, { board: PinUse['board']; pin: number; uses: PinUse[] }>()
  for (const use of uses) {
    const key = `${use.board}:${use.pin}`
    const entry = byKey.get(key) ?? { board: use.board, pin: use.pin, uses: [] }
    entry.uses.push(use)
    byKey.set(key, entry)
  }
  return [...byKey.values()]
    .filter((entry) => entry.uses.length > 1)
    .sort((a, b) => (a.board === b.board ? a.pin - b.pin : a.board.localeCompare(b.board)))
}

/** A self-contained, print-friendly wiring sheet: pin tables per board, the
 * I2C link, spare pins and the MIDI map. Hand it to whoever is soldering. */
/** Merge a loaded config onto the current defaults.
 *
 * Files (and templates) may be partial or hand-edited; merging keeps every
 * component object present so the wizard cannot crash on an undefined slot. */
/**
 * 3.1.0: the hold-to-activate delay is keypad-only, so a buttons `hold_seconds` is no longer
 * part of the schema. Configurations and templates saved by 3.0.x carry it on BOTH boards
 * (the defaults seeded master.buttons and slave.buttons with a zero array), and the validator
 * rejects unknown properties - drop it on either board while loading rather than refusing the
 * file. Returns the same object for convenience.
 */
export function dropRetiredButtonHold<T>(config: T): T {
  for (const board of ['master', 'slave'] as const) {
    const buttons = (config as any)?.[board]?.buttons
    if (buttons && typeof buttons === 'object' && 'hold_seconds' in buttons) {
      const { hold_seconds: _retired, ...rest } = buttons
      ;(config as any)[board].buttons = rest
    }
  }
  return config
}

export function mergeOntoDefaults(loaded: any): Config {
  const arch = loaded?.architecture as ArchitectureId
  const defaults = createDefaultConfig(arch)
  const merged: Config = {
    ...defaults,
    ...loaded,
    master: { ...defaults.master, ...(loaded.master || {}) },
    slave: loaded.slave ? { ...(defaults.slave as SlaveConfig), ...loaded.slave } : defaults.slave,
    metadata: { ...defaults.metadata, ...(loaded.metadata || {}) },
    i2c: { ...defaults.i2c, ...(loaded.i2c || {}) },
    midi: { ...defaults.midi, ...(loaded.midi || {}) },
    obs_midi_mg: { ...defaults.obs_midi_mg, ...(loaded.obs_midi_mg || {}) },
    obs: loaded.obs && Array.isArray(loaded.obs.bindings) ? { bindings: loaded.obs.bindings } : defaults.obs,
    pullup_global: { ...defaults.pullup_global, ...(loaded.pullup_global || {}) },
    features: { ...defaults.features, ...(loaded.features || {}) },
  }
  if (!String(arch).startsWith('dual')) delete (merged as any).slave
  dropRetiredButtonHold(merged)
  return merged
}

export function buildWiringSheet(config: Config): string {
  const uses = collectPinUses(config)
  const boards: Array<[BoardComponents | undefined, 'Master' | 'Slave']> = [
    [config.master, 'Master'],
    [config.slave, 'Slave'],
  ]

  const rowsFor = (name: 'Master' | 'Slave', board: BoardComponents) => {
    const byPin = new Map<number, string[]>()
    for (const use of uses.filter((u) => u.board === name)) {
      byPin.set(use.pin, [...(byPin.get(use.pin) ?? []), use.label])
    }
    const pins = [...byPin.entries()].sort((a, b) => a[0] - b[0])
    const spare = Array.from({ length: 30 }, (_, i) => i).filter((p) => !byPin.has(p))
    return { pins, spare, board }
  }

  const boardSection = (name: 'Master' | 'Slave', board: BoardComponents) => {
    const { pins, spare } = rowsFor(name, board)
    return `<section>
      <h2>${name} board <span class="muted">(${config.architecture.includes('pico2') ? 'RP2350 Pico 2' : 'RP2040 Pico'})</span></h2>
      <table>
        <thead><tr><th>GPIO</th><th>Connected to</th></tr></thead>
        <tbody>
          ${pins.map(([pin, labels]) => `<tr><td class="pin">GP${pin}</td><td>${labels.join(' · ')}</td></tr>`).join('')}
        </tbody>
      </table>
      <p class="muted">Spare GPIO: ${spare.map((p) => `GP${p}`).join(', ') || 'none'}</p>
    </section>`
  }

  const masterSection = config.master ? boardSection('Master', config.master) : ''
  const slaveSection = config.slave ? boardSection('Slave', config.slave) : ''

  const map = config.midi.mappings as any
  const midiRows = Object.entries(map || {})
    .map(([group, m]: [string, any]) => {
      const address = m.base_note !== undefined ? `notes ${m.base_note}+` : `CC ${m.base_cc ?? m.cc ?? '?'}+`
      return `<tr><td>${group.replace(/_/g, ' ')}</td><td>${address}</td><td>ch ${Number(m.channel ?? 0) + 1}</td></tr>`
    })
    .join('')

  return `<!doctype html>
<html><head><meta charset="utf-8">
<title>${config.metadata.name} — wiring sheet</title>
<style>
  body { font: 13px/1.5 -apple-system, Segoe UI, Roboto, sans-serif; margin: 32px; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 24px 0 8px; }
  .muted { color: #666; font-weight: 400; }
  table { border-collapse: collapse; width: 100%; max-width: 640px; }
  th, td { text-align: left; padding: 4px 8px; border-bottom: 1px solid #ddd; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #666; }
  .pin { font-family: ui-monospace, Consolas, monospace; width: 80px; }
  .note { margin-top: 28px; padding: 10px 12px; background: #f6f6f6; border-left: 3px solid #999; max-width: 640px; }
  @media print { body { margin: 12mm; } }
</style></head>
<body>
  <h1>${config.metadata.name}</h1>
  <p class="muted">${config.architecture} · ${config.metadata.description || ''}</p>
  ${masterSection}
  ${slaveSection}
  <section>
    <h2>Interconnect</h2>
    <table><tbody>
      <tr><td class="pin">GP${config.i2c.sda_gpio} / GP${config.i2c.scl_gpio}</td><td>I2C bus, address 0x${config.i2c.address.toString(16).toUpperCase()}, ${config.i2c.frequency_khz} kHz, 4.7k pull-ups</td></tr>
    </tbody></table>
  </section>
  <section>
    <h2>MIDI map</h2>
    <table><thead><tr><th>Control</th><th>Address</th><th>Channel</th></tr></thead><tbody>${midiRows}</tbody></table>
  </section>
  <p class="note">Pin assignments are recorded from the physical board. Changing them here does not move the wiring.</p>
</body></html>`
}

/**
 * Result of running the config through the generator's own validator
 * (`cli.py --validate-only`) while the user edits. This is the same jsonschema
 * pass the build runs, so an error here is the error the build would hit —
 * surfaced before a flash is attempted instead of after.
 */
export type ValidationState = {
  status: 'idle' | 'checking' | 'ok' | 'error' | 'unavailable'
  message: string
}

/** Strip the generator's path label so the message reads cleanly in the banner. */
export function cleanValidatorMessage(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^Traceback/.test(l))
  const first = lines.find((l) => /^Validation error/i.test(l)) ?? lines[0] ?? ''
  return first.replace(/^Validation error in .*?:\s*/i, '')
}

export const DISPLAY_CONTROLLERS = ['ST7789V2', 'ST7789V3']
export const I2C_FREQ = [100, 400, 1000]
export const VOLTAGE_OPTIONS = ['3V3', '5V']
export const PIXEL_ORDERS = ['GRB', 'RGB', 'BRG', 'BGR']
export const ROTATION_OPTIONS = [
  { value: 0, label: '0° (Default)' },
  { value: 1, label: '90°' },
  { value: 2, label: '180°' },
  { value: 3, label: '270°' },
]

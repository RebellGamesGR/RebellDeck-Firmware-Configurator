// The starting configuration the wizard opens with, kept in a dependency-free
// module so two consumers can share exactly one definition:
//   - the renderer imports it (App.tsx)
//   - scripts/export-defaults.mjs transpiles it and writes
//     contract/default-configs/<arch>.json, which is what the prebuilt UF2
//     images are built from and what the prebuilt-flash guard compares against
// Anything a user changes in the wizard therefore differs from the shipped
// image by definition, which is the point: the guard can tell.

export const ARCH_IDS = ['single_pico', 'dual_pico', 'single_pico2', 'dual_pico2'] as const
export type ArchitectureId = typeof ARCH_IDS[number]

// Component slots per board.
export interface BoardComponents {
  display: { enabled: boolean; controller: string; width: number; height: number; rotation: number; spi: { frequency_mhz: number }; pins: { cs: number; dc: number; rst: number; sck: number; mosi: number; blk: number } }
  encoder: { enabled: boolean; pin_a: number; pin_b: number; pin_btn: number; pulses_per_revolution: number; quadrature_states_per_detent: number; pullup_external: boolean; voltage_supply: string }
  faders: { enabled: boolean; count: number; pins: number[]; adc_bits: number; calibration: { min_raw: number; max_raw: number }; noise_filter: { enabled: boolean; capacitor_uf: number; resistor_kohm: number } }
  leds: { enabled: boolean; count: number; pins: number[] }
  ws2812: {
    enabled: boolean; pin: number; pixel_count: number; voltage: string
    brightness_limit: number; led_zero_sacrificial: boolean; pixel_order: string
    /** Per-key colours in the OBS effect: 16 entries each, '#rrggbb'. */
    obs_colors?: { base: string[]; active: string[] }
  }
  keypad: { enabled: boolean; rows: number; cols: number; row_pins: number[]; col_pins: number[]; diodes: boolean; key_notes?: number[]; led_map?: number[]; labels?: string[]; hold_seconds?: number[]; blink_seconds?: number[] }
  buttons: { enabled: boolean; count: number; pins: number[] }
}

export interface MasterConfig extends BoardComponents {}
export interface SlaveConfig extends BoardComponents {}

export interface BaseConfig {
  metadata: { name: string; version: string; description: string; author: string; date: string }
  i2c: { address: number; frequency_khz: number; sda_gpio: number; scl_gpio: number }
  midi: { usb_product_name: string; vendor_id: number; product_id: number; channel_base: number; mappings: Record<string, any> }
  obs_midi_mg: { enabled: boolean; profile_name: string; scene_collection: string }
  /** A2: transport-neutral OBS mapping — renders both the plugin profile and the bridge config */
  obs?: { bindings: Array<{ control: string; action: string; target?: Record<string, any> }> }
  presets: { names: string[] }
  features: Record<string, boolean>
  pullup_global: { enabled: boolean; voltage: string }
}

export type Config = BaseConfig & {
  architecture: ArchitectureId
  master: MasterConfig
  slave?: SlaveConfig
}

export function createDefaultMasterConfig(arch: ArchitectureId): MasterConfig {
  // Defaults mirror the physical RebellDeck v2 board as it is actually wired:
  // ST7789 on GP13/14/15/18/19 with BLK on GP12, encoder on GP2/3/4, three faders on
  // GP26-28, six LEDs on GP6-11. They are conflict-free by construction; the wizard
  // refuses to generate when an assignment clashes.
  return {
    display: {
      enabled: true,
      controller: arch.includes('pico2') ? 'ST7789V3' : 'ST7789V2',
      width: 240,
      height: 280,
      rotation: 1,
      spi: { frequency_mhz: 24 },
      pins: { cs: 13, dc: 14, rst: 15, sck: 18, mosi: 19, blk: 12 },
    },
    encoder: {
      enabled: true,
      pin_a: 2,
      pin_b: 3,
      pin_btn: 4,
      pulses_per_revolution: 20,
      quadrature_states_per_detent: 4,
      pullup_external: true,
      voltage_supply: '3V3',
    },
    faders: {
      enabled: true,
      count: 3,
      pins: [26, 27, 28],
      adc_bits: 12,
      calibration: { min_raw: 64, max_raw: 4030 },
      noise_filter: { enabled: true, capacitor_uf: 0.1, resistor_kohm: 10 },
    },
    leds: {
      enabled: true,
      count: 6,
      pins: [6, 7, 8, 9, 10, 11],
    },
    ws2812: {
      enabled: false,
      pin: 16,
      pixel_count: 17,
      voltage: '5V',
      brightness_limit: 64,
      led_zero_sacrificial: true,
      pixel_order: 'GRB',
    },
    keypad: { enabled: false, rows: 4, cols: 4, row_pins: [], col_pins: [], diodes: true, labels: Array(16).fill(''), hold_seconds: Array(16).fill(0), blink_seconds: Array(16).fill(0) },
    buttons: { enabled: false, count: 0, pins: [] },
  }
}

export function createDefaultSlaveConfig(arch: ArchitectureId): SlaveConfig {
  return {
    display: { enabled: false, controller: 'ST7789V2', width: 240, height: 280, rotation: 0, spi: { frequency_mhz: 24 }, pins: { cs: 13, dc: 14, rst: 15, sck: 18, mosi: 19, blk: 12 } },
    encoder: { enabled: false, pin_a: 2, pin_b: 3, pin_btn: 4, pulses_per_revolution: 20, quadrature_states_per_detent: 4, pullup_external: true, voltage_supply: '3V3' },
    faders: { enabled: true, count: 3, pins: [26, 27, 28], adc_bits: 12, calibration: { min_raw: 64, max_raw: 4030 }, noise_filter: { enabled: true, capacitor_uf: 0.1, resistor_kohm: 10 } },
    leds: { enabled: false, count: 0, pins: [] },
    // Slave WS2812 on GP16 with 17 pixels: 16 keypad LEDs behind a sacrificial
    // LED 0, plus one status LED. Buttons sit on GP10-15 so nothing clashes.
    ws2812: {
      enabled: true, pin: 16, pixel_count: 17, voltage: '5V', brightness_limit: 64,
      led_zero_sacrificial: true, pixel_order: 'GRB',
      // The OBS effect is red when a key is off and green when it is on, until the user
      // picks their own in the editor.
      obs_colors: { base: Array(16).fill('#ff0000'), active: Array(16).fill('#00ff00') },
    },
    keypad: {
      enabled: true, rows: 4, cols: 4, row_pins: [2, 3, 4, 5], col_pins: [6, 7, 8, 9], diodes: true,
      // Notes 36-51 and the serpentine LED order the PCB actually has: the chain
      // runs left to right, then right to left, with pixel 0 reserved as the
      // sacrificial booster.
      key_notes: [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51],
      led_map: [1, 2, 3, 4, 8, 7, 6, 5, 9, 10, 11, 12, 16, 15, 14, 13],
      labels: Array(16).fill(''),
      // Hold-to-activate delay per key, whole seconds 0-5 (0 = immediate). Keypad only.
      hold_seconds: Array(16).fill(0),
      // Action-colour blink per key, seconds: 0 = solid active colour, 0.5 = twice a
      // second, 1 = once a second (while the action is active).
      blink_seconds: Array(16).fill(0),
    },
    buttons: { enabled: true, count: 6, pins: [10, 11, 12, 13, 14, 15] },
  }
}

/** `date` is overridable so the export script can produce byte-identical files
 *  run to run; the app uses today's date. The generator never reads it. */
export function createDefaultConfig(arch: ArchitectureId, date = new Date().toISOString().split('T')[0]): Config {
  const base: BaseConfig = {
    metadata: { name: 'RebellDeck_v2', version: '1.0.0', description: 'RebellDeck MIDI & OBS Controller', author: 'Rebell', date },
    i2c: { address: 0x24, frequency_khz: 400, sda_gpio: 0, scl_gpio: 1 },
    midi: {
      usb_product_name: 'RebellDeck v2', vendor_id: 0x1209, product_id: 1, channel_base: 0,
      mappings: {
        encoder: { type: 'relative_cc', channel: 0, cc: 10, acceleration: true },
        master_faders: { type: 'cc', channel: 0, base_cc: 21, invert: false },
        slave_faders: { type: 'cc', channel: 0, base_cc: 24, invert: false },
        slave_buttons: { type: 'note', channel: 0, base_note: 60, base_cc: 0 },
        slave_keypad: { type: 'note', channel: 0, base_note: 36, base_cc: 20 },
      } as any,
    },
    obs_midi_mg: { enabled: true, profile_name: 'RebellDeck Profile', scene_collection: 'Main' },
    obs: { bindings: [] },
    presets: { names: ['Preset 1', 'Preset 2', 'Preset 3', 'Preset 4'] },
    features: {
      master_display: true, master_encoder: true, master_faders: true, master_leds: true, master_ws2812: false,
      slave_keypad: true, slave_buttons: true, slave_faders: true, slave_ws2812: true, slave_leds: false,
      // midi_input is on by default: the deck reads OBS feedback for its LEDs, the
      // scene name and fader pickup, so a build that ignores input looks dead.
      midi_output: true, midi_input: true, obs_integration: true, display_menu_system: true,
      encoder_navigation: true, led_feedback: true,
      eeprom_persistence: true, boot_animation: true, idle_screensaver: true,
    },
    pullup_global: { enabled: true, voltage: '3V3' },
  }

  const isDual = arch.startsWith('dual_')

  return {
    ...base,
    architecture: arch,
    master: createDefaultMasterConfig(arch),
    slave: isDual ? createDefaultSlaveConfig(arch) : undefined,
  }
}

/**
 * The parts of a config that a firmware image is built from. Comparing these is
 * how the app knows whether the shipped prebuilt image still matches the wizard:
 * metadata (name, description, date) and preset names do not change behaviour
 * enough to matter for a mismatch warning, and every edit to pins, components,
 * MIDI or features does.
 */
export function comparableConfig(config: Config): Record<string, unknown> {
  const clone: any = JSON.parse(JSON.stringify(config))
  delete clone.metadata
  delete clone.presets
  if (clone.slave === undefined) delete clone.slave
  return clone
}

/** Stable key order so two structurally equal configs stringify identically. */
export function canonicalJson(value: unknown): string {
  const walk = (v: any): any => {
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      return Object.keys(v).sort().reduce((acc: any, k) => { acc[k] = walk(v[k]); return acc }, {})
    }
    return v
  }
  return JSON.stringify(walk(value))
}

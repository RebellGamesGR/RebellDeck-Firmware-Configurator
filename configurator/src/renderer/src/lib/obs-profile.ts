import type { Config } from './default-config'

// obs-midi-mg v3 configuration (file_version 4). These ids come from a real
// export of the plugin: a CC message, a Note On message, and the placeholder
// action an export writes before the user picks a scene or source.
export const OBS_MSG_CC = 16560 // 0x40B0 MMGMessageControlChange
export const OBS_MSG_NOTE_ON = 16528 // 0x4090 MMGMessageNoteOn
export const OBS_ACTION_PLACEHOLDER = 4609 // the plugin's "Untitled Action"
export const OBS_ACTION_SET_VOLUME = 4865 // "Volume": drives a source's level from the message

// The plugin matches on the name Windows enumerates, which is the firmware's USB
// product string — the config's `usb_product_name`, not its product name. A profile
// that names a port the host does not have imports cleanly and never fires.
export const OBS_DEVICE_NAME = 'RebellDeck v2'


export type ObsMessage = {
  channel: { state: number; value: number }
  device: string
  group: { state: number; value: number }
  id: number
  name: string
  control?: { state: number; value: number }
  note?: { state: number; value: number }
  velocity?: { state: number; value: number }
  value: { state: number; value: number }
}

/**
 * Build an obs-midi-mg configuration whose bindings already carry the messages
 * the firmware sends. Actions stay as the plugin's placeholder, because an action
 * needs scene and source UUIDs from the user's own OBS install.
 *
 * `savedate` is injectable so a test can produce a byte-stable file.
 */
export function buildObsProfile(config: Config, savedate?: string): Record<string, unknown> {
  const device = config.midi?.usb_product_name || OBS_DEVICE_NAME
  const placeholder = () => ({
    id: OBS_ACTION_PLACEHOLDER,
    name: 'Untitled Action',
    scene: { state: 0, value: '' },
    source: { state: 0, value: '' },
    visible: { state: 0, value: false },
  })

  // Volume follows the incoming value (`state: 1`). The plugin's own default is
  // `state: 0`, which pins the level to whatever `value` holds — an export that left
  // it at zero muted the source on the first touch of the fader.
  const volume = () => ({
    format: { state: 0, value: '%' },
    id: OBS_ACTION_SET_VOLUME,
    name: 'Untitled Action',
    source: { state: 0, value: '' },
    volume: { state: 1, value: 0 },
  })

  const base = (action: Record<string, unknown> = placeholder()) => ({
    actions: [action],
    enabled: true,
    reset_mode: 0,
    type: 0,
  })

  const cc = (ch: number, control: number, name: string): ObsMessage => ({
    // state 1 = MIDI: the incoming value is used rather than matched against a fixed one
    channel: { state: 0, value: ch },
    control: { state: 0, value: control },
    device,
    group: { state: 0, value: 1 },
    id: OBS_MSG_CC,
    name,
    value: { state: 1, value: 0 },
  })

  const note = (ch: number, number: number, name: string): ObsMessage => ({
    channel: { state: 0, value: ch },
    device,
    group: { state: 0, value: 1 },
    id: OBS_MSG_NOTE_ON,
    name,
    note: { state: 0, value: number },
    velocity: { state: 1, value: 0 },
    value: { state: 1, value: 0 },
  })

  const bindings: Record<string, unknown>[] = []
  const add = (name: string, message: ObsMessage, action?: Record<string, unknown>) =>
    bindings.push({ ...base(action), name, messages: [message] })

  const mappings = config.midi?.mappings

  if (mappings?.encoder) {
    add('Encoder rotate -> level', cc(mappings.encoder.channel + 1, mappings.encoder.cc, 'Encoder'))
  }

  const masterFaders = config.master?.faders?.count ?? 0
  if (mappings?.master_faders) {
    for (let index = 0; index < masterFaders; index += 1) {
      add(
        `Master fader ${index + 1}`,
        cc(mappings.master_faders.channel + 1, (mappings.master_faders.base_cc ?? 21) + index, `Master fader ${index + 1}`),
        volume(),
      )
    }
  }

  if (config.slave && mappings?.slave_faders) {
    const count = config.slave.faders?.count ?? 0
    for (let index = 0; index < count; index += 1) {
      add(
        `Slave fader ${index + 1}`,
        cc(mappings.slave_faders.channel + 1, (mappings.slave_faders.base_cc ?? 24) + index, `Slave fader ${index + 1}`),
        volume(),
      )
    }
  }

  if (config.slave && mappings?.slave_buttons) {
    const count = config.slave.buttons?.count ?? 0
    for (let index = 0; index < count; index += 1) {
      add(
        `Slave button ${index + 1}`,
        note(mappings.slave_buttons.channel + 1, (mappings.slave_buttons.base_note ?? 60) + index, `Slave button ${index + 1}`),
      )
    }
  }

  if (config.slave && mappings?.slave_keypad) {
    const rows = config.slave.keypad?.rows ?? 4
    const cols = config.slave.keypad?.cols ?? 4
    const isCc = mappings.slave_keypad.type === 'cc'
    // The Key Map owns the per-key notes; base + index is only the fallback for a
    // config that predates it. Exporting the base arithmetic instead would give
    // OBS bindings that do not match what the keys actually send.
    const keyNotes = config.slave.keypad?.key_notes || []
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col
        const fallback = (isCc ? (mappings.slave_keypad.base_cc ?? 20) : (mappings.slave_keypad.base_note ?? 36)) + index
        const value = typeof keyNotes[index] === 'number' ? keyNotes[index] : fallback
        const label = `Keypad ${row + 1}-${col + 1}`
        add(
          `${label} -> scene ${index + 1}`,
          isCc ? cc(mappings.slave_keypad.channel + 1, value, label) : note(mappings.slave_keypad.channel + 1, value, label),
        )
      }
    }
  }

  return {
    collections: [{ name: 'RebellDeck', bindings }],
    devices: [
      { active: 0, name: 'Microsoft GS Wavetable Synth', thru: '' },
      { active: 1, name: device, thru: device },
    ],
    file_version: 4,
    plugin_version: 'v3.1.5',
    preferences: { api: 5, message_mode: 0 },
    savedate: savedate ?? new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-') + '-000',
  }
}

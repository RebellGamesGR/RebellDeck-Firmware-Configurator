import type { Config } from './default-config'
import { bindingFor, ledStateOf, ledTargetOf, mappingOf, midiOutputKind, type ObsBinding } from '../../../shared/obs-mapping'

// obs-midi-mg v3 configuration (file_version 4). These ids come from a real
// export of the plugin: a CC message, a Note On message, and the placeholder
// action an export writes before the user picks a scene or source.
export const OBS_MSG_CC = 16560 // 0x40B0 MMGMessageControlChange
export const OBS_MSG_NOTE_ON = 16528 // 0x4090 MMGMessageNoteOn
export const OBS_ACTION_PLACEHOLDER = 4609 // the plugin's "Untitled Action"
export const OBS_ACTION_SET_VOLUME = 4865 // "Volume": drives a source's level from the message
export const OBS_ACTION_SET_MUTE = 4866   // "Mute Status": the condition a lamp binding watches

// The plugin's value modes, from its own source (ValueState): 0 Fixed, 1 MIDI (a list of
// accepted values), 2 RANGE (a numeric mapping), 3 Ignore, 4 Toggle, 5 Increment. A MIDI
// field with no list matches nothing at all, which is how an exported profile imports
// cleanly and never fires. A fader needs RANGE on both sides.
/** The bottom of the fader's travel: silent in practice. Ninety decibels down, so the
 *  throw covers the whole useful range of OBS's volume fader (which reaches -100 dB). */
const OBS_VOLUME_MIN_DB = -90
export const OBS_VALUE_RANGE = 2
// The matching order the plugin appends: 0 group, 1 channel, 2 control/note, 3 value.
export const OBS_REFERENCE_VALUE = 3
// Device direction bits: an input-only device cannot drive lamps or fader motors.
export const OBS_DEVICE_INPUT = 1
export const OBS_DEVICE_OUTPUT = 2
export const OBS_DEVICE_BOTH = 3

// The plugin matches on the name Windows enumerates, which is the firmware's USB
// product string — the config's `usb_product_name`, not its product name. A profile
// that names a port the host does not have imports cleanly and never fires.
export const OBS_DEVICE_NAME = 'RebellDeck v2'


// One field of a message or an action. Fixed fields carry `value`; a range carries `min`,
// `max` and the `index` of the field it maps from; a list carries `values` and its own index.
export type ObsField = {
  state: number
  value?: number
  min?: number
  max?: number
  index?: number
  values?: unknown[]
}

export type ObsMessage = {
  channel: ObsField
  device: string
  group: ObsField
  id: number
  name: string
  control?: ObsField
  note?: ObsField
  velocity?: ObsField
  value: ObsField
}

/**
 * Build an obs-midi-mg configuration whose bindings already carry the messages
 * the firmware sends. Actions stay as the plugin's placeholder, because an action
 * needs scene and source UUIDs from the user's own OBS install.
 *
 * `savedate` is injectable so a test can produce a byte-stable file.
 */
/**
 * Refuse to write a profile that can only fail quietly.
 *
 * The two faults that cost an evening of the owner's time, and neither was visible in the
 * file: a field left in "a list of accepted values" mode with an empty list, which matches
 * nothing, and an action referencing the group field instead of the value, which the plugin
 * rejects once per message with "A volume could not be selected". Both are shapes, so both
 * are checkable before the file leaves the app.
 */
export function assertProfileIsLive(profile: Record<string, unknown>): void {
  const collections = (profile.collections ?? []) as Array<{ bindings?: Array<Record<string, any>> }>
  for (const collection of collections) {
    for (const binding of collection.bindings ?? []) {
      for (const message of binding.messages ?? []) {
        for (const field of ['value', 'velocity'] as const) {
          const value = message[field]
          if (!value) continue
          if (value.state === 1 && !(Array.isArray(value.values) && value.values.length > 0)) {
            throw new Error(`${binding.name}: ${field} is in list mode with no values, so it never matches`)
          }
        }
      }
      for (const action of binding.actions ?? []) {
        if (action.id !== OBS_ACTION_SET_VOLUME) continue
        const volume = action.volume
        if (!volume || volume.state !== OBS_VALUE_RANGE) continue
        // 3 is the value field (0 group, 1 channel, 2 controller, 3 value). Anything else
        // is a different field, and the plugin answers "A volume could not be selected".
        if (action.format?.value === '%') {
          throw new Error(`${binding.name}: volume in percent - percent is the fader's position, not loudness. Use decibels.`)
        }
        if (volume.index !== OBS_REFERENCE_VALUE) {
          throw new Error(`${binding.name}: the volume action references field ${volume.index}, not the value field`)
        }
      }
    }
  }
}

export interface ObsNameResolution {
  /** scene name → scene UUID, from the connected OBS's GetSceneList */
  scenes?: Record<string, string>
  /** source (input) name → input UUID, from the connected OBS's GetInputList */
  sources?: Record<string, string>
}

export function buildObsProfile(config: Config, savedate?: string, resolve?: ObsNameResolution): Record<string, unknown> {
  const device = config.midi?.usb_product_name || OBS_DEVICE_NAME
  const placeholder = () => ({
    id: OBS_ACTION_PLACEHOLDER,
    name: 'Untitled Action',
    scene: { state: 0, value: '' },
    source: { state: 0, value: '' },
    visible: { state: 0, value: false },
  })

  const mapping = mappingOf(config)
  const plan = (control: string): ObsBinding | null => bindingFor(mapping, control)

  // The transport-neutral mapping's MIDI rendering. Actions whose JSON was verified
  // against a profile the plugin itself wrote carry real targets — resolved from the
  // connected OBS's UUIDs, because the plugin matches sources and scenes by UUID, not
  // by name; with no connection the target stays empty, exactly as 2.8.x exported it,
  // and the user picks it in the plugin. Anything else stays the placeholder action.
  const midiAction = (control: string, isFader: boolean, volumeAction: () => Record<string, unknown>): Record<string, unknown> => {
    const binding = plan(control)
    if (!binding) return isFader ? volumeAction() : placeholder()
    const kind = midiOutputKind(binding.action)
    const sourceUuid = binding.target?.name ? resolve?.sources?.[binding.target.name] || '' : ''
    const sceneUuid = binding.target?.name ? resolve?.scenes?.[binding.target.name] || '' : ''
    switch (kind) {
      case 'volume': {
        const action = volumeAction()
        ;(action.source as any).value = sourceUuid
        return action
      }
      case 'mute':
        return {
          id: 0x1302,
          name: 'Mute Status',
          source: { state: 0, value: sourceUuid },
          // The plugin's list mode with [true, false] on the incoming value: the same shape
          // the plugin itself wrote for a mute button in the owner's live profile.
          muted: { state: 1, values: [true, false], index: 0 },
        }
      case 'sceneSwitch':
        return {
          id: 0x1101,
          name: 'Scene switch',
          use_preview: { state: 0, value: false },
          scene: { state: 0, value: sceneUuid },
        }
      case 'streamToggle':
        return { id: 0x0101, name: 'Streaming status', stream_state: { state: 4 } }
      case 'recordToggle':
        return { id: 0x0201, name: 'Recording status', record_state: { state: 4 } }
      case 'recordPause':
        return { id: 0x0281, name: 'Pause status', pause_state: { state: 4 } }
      case 'replayBufferToggle':
        return { id: 0x0401, name: 'Replay Buffer Status', repbuf_state: { state: 4 } }
      case 'replayBufferSave':
        return { id: 0x0481, name: 'Save Replay Buffer' }
      case 'virtualCamToggle':
        return { id: 0x0301, name: 'Virtual Camera Status', vircam_state: { state: 4 } }
      case 'studioModeToggle':
        return { id: 0x1001, name: 'Studio Mode Status', studio_state: { state: 4 } }
      case 'hotkey': {
        const name = binding.target?.name
        if (!name) return placeholder()
        // The plugin's hotkey action: the hotkey name and the group it lives in
        // (its hotkey_group). A press triggers it by name in that group.
        return {
          id: 0x1601,
          name: 'Hotkey',
          hotkey_group: { state: 0, value: binding.target?.group || 'Frontend' },
          hotkey: { state: 0, value: name },
        }
      }
      default:
        return placeholder()
    }
  }

  // Volume in decibels, not percent.
  //
  // Percent is what the plugin calls the slider *position*, and it sets the source's
  // amplitude straight from it: half travel is half amplitude, which is only six decibels
  // below full, and the bottom tenth of the travel falls off a cliff into silence. A
  // fader held half way therefore sounds almost as loud as one held at the top, and the
  // last centimetre slams to nothing - measured on a real deck, CC 69 and CC 70 became
  // 0.543 and 0.551 of amplitude.
  //
  // In decibels the travel is even: ninety decibels across the whole throw, about 0.7 dB
  // a step, and every centimetre of the fader is the same change in loudness.
  //
  // The reference index counts the fields the plugin appends while matching a message:
  // group, channel, control/note, value - so a CC message's value is index 3, not 0. A
  // wrong index is the plugin's "A volume could not be selected" failure in the OBS log,
  // once per message.
  const volume = () => ({
    format: { state: 0, value: 'dB' },
    id: OBS_ACTION_SET_VOLUME,
    name: 'Untitled Action',
    source: { state: 0, value: '' },
    volume: { state: OBS_VALUE_RANGE, min: OBS_VOLUME_MIN_DB, max: 0, index: OBS_REFERENCE_VALUE },
  })

  const base = (action: Record<string, unknown> = placeholder()) => ({
    actions: [action],
    enabled: true,
    reset_mode: 0,
    type: 0,
  })

  // A continuous control matches any value in its travel (`state: 2`, 0..127) and hands
  // that value to the action through the reference below.
  // `minValue` is 1 for a control whose zero means "released" (a keypad mapped to CC), and 0
  // for a fader, whose zero is simply the bottom of its travel.
  const cc = (ch: number, control: number, name: string, minValue = 0): ObsMessage => ({
    channel: { state: 0, value: ch },
    control: { state: 0, value: control },
    device,
    group: { state: 0, value: 1 },
    id: OBS_MSG_CC,
    name,
    // min 1, not 0: a release is commonly reported as note-on with velocity 0, and the plugin
    // matches it. A range including 0 makes every press fire twice - once down, once up - so a
    // Toggled action lands where it started and the lamp blinks instead of staying lit.
    value: { state: OBS_VALUE_RANGE, min: minValue, max: 127, index: -1 },
  })

  // A button is a note-on, and its velocity is whatever the firmware sends (127 for a
  // press). Matched as a range so any velocity is accepted.
  const note = (ch: number, number: number, name: string): ObsMessage => ({
    channel: { state: 0, value: ch },
    device,
    group: { state: 0, value: 1 },
    id: OBS_MSG_NOTE_ON,
    name,
    note: { state: 0, value: number },
    velocity: { state: OBS_VALUE_RANGE, min: 1, max: 127, index: -1 },
    // min 1, not 0: a release is commonly reported as note-on with velocity 0, and the plugin
    // matches it. A range including 0 makes every press fire twice - once down, once up - so a
    // Toggled action lands where it started and the lamp blinks instead of staying lit.
    value: { state: OBS_VALUE_RANGE, min: 1, max: 127, index: -1 },
  })

  const bindings: Record<string, unknown>[] = []
  const add = (name: string, message: ObsMessage, action?: Record<string, unknown>) =>
    bindings.push({ ...base(action), name, messages: [message] })

  // The companion that lights a lamp or a keypad pixel: an output binding whose message is
  // sent back to the deck on the control's own channel and number, with the velocity mapped
  // from the condition it watches.
  //
  // The condition is the control's LED from the mapping — the same LED the WebSocket bridge
  // lights — written in the exact shape the plugin itself writes (measured against the
  // owner's profile: Recording status 0x0201 with `record_state`, Pause 0x0281 with
  // `pause_state`, Replay Buffer 0x0401 `repbuf_state`, Streaming 0x0101 `stream_state`,
  // Scenes 0x1102 `live` + scene UUID, Mute 0x1302 `muted` + source UUID). Every state field
  // is list mode [false, true] so false sends 0 and true sends 127. An unbound control, or an
  // LED the plugin has no event condition for (filters, scene items, transitions, profiles,
  // collections, media, monitor), keeps the 2.8.x shape: a mute condition with no source,
  // which the user points at a source in the plugin.
  const LAMP_CONDITIONS: Record<string, { id: number; field: string; target?: 'source' | 'scene' }> = {
    'sources.muteChanged': { id: OBS_ACTION_SET_MUTE, field: 'muted', target: 'source' },
    'streaming.statusChanged': { id: 0x0101, field: 'stream_state' },
    'recording.statusChanged': { id: 0x0201, field: 'record_state' },
    'recording.pauseChanged': { id: 0x0281, field: 'pause_state' },
    'replaybuffer.statusChanged': { id: 0x0401, field: 'repbuf_state' },
    'virtualcam.statusChanged': { id: 0x0301, field: 'vircam_state' },
    'studiomode.statusChanged': { id: 0x1001, field: 'studio_state' },
    'scenes.statusChange': { id: 0x1102, field: 'live', target: 'scene' },
    'scenes.switched': { id: 0x1102, field: 'live', target: 'scene' },
  }

  const lampAction = (control: string): Record<string, unknown> => {
    const binding = plan(control)
    const led = binding ? ledStateOf(binding) : null
    const spec = led ? LAMP_CONDITIONS[led] : null
    if (!binding || !spec) {
      return {
        id: OBS_ACTION_SET_MUTE,
        name: 'Event Condition',
        source: { state: 0, value: '' },
        // List mode, and the order is what turns the boolean into a number: false at
        // index 0, true at index 1. A fixed condition stores no value at all and the
        // plugin falls back to velocity 0, which reads as unmuted for ever.
        muted: { state: 1, values: [false, true], index: 0 },
      }
    }
    const target = ledTargetOf(binding)
    const action: Record<string, unknown> = {
      id: spec.id,
      name: 'Event Condition',
      [spec.field]: { index: 0, state: 1, values: [false, true] },
    }
    if (spec.target === 'source') action.source = { state: 0, value: target?.name ? resolve?.sources?.[target.name] || '' : '' }
    if (spec.target === 'scene') action.scene = { state: 0, value: target?.name ? resolve?.scenes?.[target.name] || '' : '' }
    return action
  }

  const addLamp = (label: string, message: ObsMessage, control: string) => {
    bindings.push({
      name: `${label} lamp`,
      enabled: true,
      type: 1, // TYPE_OUTPUT: the message below is what gets sent
      reset_mode: 0,
      messages: [
        {
          ...message,
          name: `${label} lamp`,
          // A controller carries its number in `value`, a note in `velocity`; whichever it
          // is, the lamp's number comes from the condition (index 0), not the control.
          ...(message.id === OBS_MSG_CC
            ? { value: { state: OBS_VALUE_RANGE, min: 0, max: 127, index: 0 } }
            : { velocity: { state: OBS_VALUE_RANGE, min: 0, max: 127, index: 0 } }),
        },
      ],
      actions: [lampAction(control)],
    })
  }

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
        midiAction(`fader.${index}`, true, volume),
      )
    }
  }

  if (config.slave && mappings?.slave_faders) {
    const count = config.slave.faders?.count ?? 0
    for (let index = 0; index < count; index += 1) {
      add(
        `Slave fader ${index + 1}`,
        cc(mappings.slave_faders.channel + 1, (mappings.slave_faders.base_cc ?? 24) + index, `Slave fader ${index + 1}`),
        midiAction(`fader.${masterFaders + index}`, true, volume),
      )
    }
  }

  if (config.slave && mappings?.slave_buttons) {
    const count = config.slave.buttons?.count ?? 0
    for (let index = 0; index < count; index += 1) {
      const label = `Slave button ${index + 1}`
      const number = (mappings.slave_buttons.base_note ?? 60) + index
      add(label, note(mappings.slave_buttons.channel + 1, number, label), midiAction(`button.${index}`, false, volume))

      // Each white LED mirrors a mute state the deck is told about on the button's own note.
      addLamp(label, note(mappings.slave_buttons.channel + 1, number, label), `button.${index}`)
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
        const label = `Keypad ${index + 1}`
        add(
          `${label} -> scene ${index + 1}`,
          isCc ? cc(mappings.slave_keypad.channel + 1, value, label, 1) : note(mappings.slave_keypad.channel + 1, value, label),
          midiAction(`key.${index}`, false, volume),
        )
        // The keypad's pixel follows the same rule as a white LED: a note (or CC) back on the
        // key's own number. The strip only draws it in the OBS effect mode.
        addLamp(
          label,
          isCc ? cc(mappings.slave_keypad.channel + 1, value, label, 1) : note(mappings.slave_keypad.channel + 1, value, label),
          `key.${index}`,
        )
      }
    }
  }

  const profile = {
    collections: [{ name: 'RebellDeck', bindings }],
    devices: [
      { active: 0, name: 'Microsoft GS Wavetable Synth', thru: '' },
      // `active` is a bitmask of directions: 1 input, 2 output, 3 both. An export that says
      // 1 listens to the deck and never answers it, so every lamp binding in the file is
      // dead on arrival and nothing on the deck can light.
      { active: OBS_DEVICE_BOTH, name: device, thru: '' },
    ],
    file_version: 4,
    plugin_version: 'v3.1.5',
    preferences: { api: 5, message_mode: 0 },
    savedate: savedate ?? new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-') + '-000',
  }
  assertProfileIsLive(profile)
  return profile
}

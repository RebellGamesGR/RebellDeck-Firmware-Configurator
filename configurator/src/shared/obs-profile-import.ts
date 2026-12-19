import {
  DEFAULT_LED,
  normaliseObsMapping,
  type ControlMessage,
  type ObsBinding,
  type ObsMapping,
  type ObsTarget,
} from './obs-mapping'

/**
 * A4 — importing an obs-midi-mg profile into the neutral mapping.
 *
 * The plugin's profile is two bindings per control: an input binding (type 0) that
 * runs an action and an output binding (type 1) whose condition lights a lamp. The
 * neutral model has one binding per control, so an input becomes the binding's
 * action and an output becomes its LED (the same note number on the same channel).
 *
 * Messages identify the control: the profile stores a plugin message id (16560 CC /
 * 16528 Note), a 1-based channel and the note/control number — matched against the
 * control table of the configuration being edited (controlMessages). Targets are
 * UUIDs in the profile and names here, so the caller passes uuid → name maps built
 * from the connected OBS; a UUID that cannot be resolved is reported, never guessed.
 *
 * Everything the importer does not translate is reported by name and reason (the
 * roadmap's honesty rule): actions beyond the verified set, filters and scene-item
 * conditions that would need a UUID → name/index lookup, disabled or empty rows.
 */

export interface ObsProfileImportContext {
  /** the control table of the configuration being edited: controlMessages(config) */
  messages: ControlMessage[]
  /** scene UUID → name, from the connected OBS (name → uuid is the snapshot's shape) */
  scenes?: Record<string, string>
  /** source UUID → name, from the connected OBS */
  sources?: Record<string, string>
}

export interface ObsProfileImportIssue {
  /** the binding's name in the profile */
  binding: string
  message: string
}

export interface ObsProfileImportReport {
  /** bindings found in the profile (all collections) */
  total: number
  /** controls that ended up in the mapping */
  imported: number
  /** input actions translated */
  actions: number
  /** LED states attached to controls */
  leds: number
  /** LED-only controls created because the profile had an output but no input */
  ledOnly: number
  /** rows the profile itself had disabled */
  disabled: number
  /** rows with no action and no message */
  empty: number
  /** messages that do not match any control of this configuration */
  unmatched: ObsProfileImportIssue[]
  /** actions or outputs this importer does not translate yet */
  unsupported: ObsProfileImportIssue[]
  /** translated, but worth the user's eye (missing target, inverted lamp list, duplicate control) */
  warnings: ObsProfileImportIssue[]
}

export interface ObsProfileImportResult {
  mapping: ObsMapping
  report: ObsProfileImportReport
}

const PLUGIN_CC_MESSAGE = 16560
const PLUGIN_NOTE_MESSAGE = 16528

/** plugin action ids (mmg-action-*.h actionId()) → the neutral catalog ids */
const INPUT_ACTIONS: Record<number, string> = {
  0x1301: 'sources.volume',
  0x1302: 'sources.mute',
  0x1101: 'scenes.switch',
  0x0101: 'streaming.status',
  0x0201: 'recording.status',
  0x0281: 'recording.pause',
  0x0401: 'replaybuffer.status',
  0x0481: 'replaybuffer.save',
  0x0301: 'virtualcam.status',
  0x1001: 'studiomode.status',
  0x1002: 'studiomode.previewScene',
  0x1601: 'hotkeys.trigger',
}

/** plugin output (condition) ids → LED states in LED_STATES */
const LAMP_STATES: Record<number, string> = {
  0x1302: 'sources.muteChanged',
  0x1102: 'scenes.statusChange',
  0x1101: 'scenes.switched',
  0x0201: 'recording.statusChanged',
  0x0281: 'recording.pauseChanged',
  0x0101: 'streaming.statusChanged',
  0x0401: 'replaybuffer.statusChanged',
  0x0481: 'replaybuffer.saved',
  0x0301: 'virtualcam.statusChanged',
  0x1001: 'studiomode.statusChanged',
  0x1002: 'studiomode.previewSceneChanged',
}

const hex = (id: number) => '0x' + id.toString(16).padStart(4, '0')

interface RawMessage {
  kind: 'cc' | 'note'
  channel: number
  number: number
}

function messageOf(entry: any): RawMessage | null {
  const message = Array.isArray(entry?.messages) ? entry.messages[0] : null
  if (!message) return null
  const id = Number(message.id)
  const channel = Number(message.channel?.value ?? 1) - 1
  if (id === PLUGIN_CC_MESSAGE) {
    const number = Number(message.control?.value)
    return Number.isFinite(number) && channel >= 0 ? { kind: 'cc', channel, number } : null
  }
  if (id === PLUGIN_NOTE_MESSAGE) {
    const number = Number(message.note?.value)
    return Number.isFinite(number) && channel >= 0 ? { kind: 'note', channel, number } : null
  }
  return null
}

function targetForPluginAction(actionId: number, action: any, ctx: ObsProfileImportContext, issues: { warnings: ObsProfileImportIssue[]; binding: string }): ObsTarget {
  const resolve = (uuid: unknown, map: Record<string, string> | undefined): string | undefined => {
    if (typeof uuid !== 'string' || !uuid) return undefined
    return map?.[uuid]
  }
  if (actionId === 0x1301 || actionId === 0x1302) {
    const uuid = action?.source?.value
    if (!uuid) return {}
    const name = resolve(uuid, ctx.sources)
    if (!name) issues.warnings.push({ binding: issues.binding, message: `source ${String(uuid).slice(0, 8)}… is not in the connected OBS — pick the source by hand` })
    return name ? { name } : {}
  }
  if (actionId === 0x1101 || actionId === 0x1002) {
    const uuid = action?.scene?.value
    if (!uuid) return {}
    const name = resolve(uuid, ctx.scenes)
    if (!name) issues.warnings.push({ binding: issues.binding, message: `scene ${String(uuid).slice(0, 8)}… is not in the connected OBS — pick the scene by hand` })
    return name ? { name } : {}
  }
  if (actionId === 0x1601) {
    const name = action?.hotkey?.value
    if (!name) return {}
    const target: ObsTarget = { name: String(name) }
    const group = action?.hotkey_group?.value
    if (typeof group === 'string' && group) target.group = group
    return target
  }
  return {}
}

function lampTargetFor(ledId: string, action: any, ctx: ObsProfileImportContext, issues: { warnings: ObsProfileImportIssue[]; binding: string }): ObsTarget | undefined {
  const resolve = (uuid: unknown, map: Record<string, string> | undefined): string | undefined => (typeof uuid === 'string' && uuid ? map?.[uuid] : undefined)
  if (ledId === 'sources.muteChanged') {
    const uuid = action?.source?.value
    if (!uuid) return undefined
    const name = resolve(uuid, ctx.sources)
    if (!name) {
      issues.warnings.push({ binding: issues.binding, message: `lamp source ${String(uuid).slice(0, 8)}… is not in the connected OBS — pick it by hand` })
      return undefined
    }
    return { name }
  }
  if (ledId === 'scenes.statusChange' || ledId === 'scenes.switched' || ledId === 'studiomode.previewSceneChanged') {
    const uuid = action?.scene?.value
    if (!uuid) return undefined
    const name = resolve(uuid, ctx.scenes)
    if (!name) {
      issues.warnings.push({ binding: issues.binding, message: `lamp scene ${String(uuid).slice(0, 8)}… is not in the connected OBS — pick it by hand` })
      return undefined
    }
    return { name }
  }
  return undefined
}

/** The plugin's condition list [false, true] maps state → velocity; [true, false] is inverted. */
function isInvertedCondition(action: any): boolean {
  for (const value of Object.values(action || {})) {
    const list = (value as any)?.values
    if (Array.isArray(list) && list.length === 2 && list[0] === true && list[1] === false) return true
  }
  return false
}

export function importObsMidiMgProfile(profile: any, ctx: ObsProfileImportContext): ObsProfileImportResult {
  const report: ObsProfileImportReport = {
    total: 0,
    imported: 0,
    actions: 0,
    leds: 0,
    ledOnly: 0,
    disabled: 0,
    empty: 0,
    unmatched: [],
    unsupported: [],
    warnings: [],
  }
  if (!profile || !Array.isArray(profile.collections)) {
    report.warnings.push({ binding: '(file)', message: 'this is not an obs-midi-mg profile: no collections[] found' })
    return { mapping: { bindings: [] }, report }
  }

  const controls = new Map<string, ObsBinding>()
  const nameOf = (control: string) => control

  for (const collection of profile.collections) {
    for (const entry of Array.isArray(collection?.bindings) ? collection.bindings : []) {
      report.total += 1
      const bindingName = String(entry?.name || '(unnamed)')
      if (entry?.enabled === false) {
        report.disabled += 1
        continue
      }
      const message = messageOf(entry)
      if (!message) {
        report.empty += 1
        continue
      }
      const control = ctx.messages.find((m) => m.type === message.kind && m.channel === message.channel && m.number === message.number)
      if (!control) {
        report.unmatched.push({
          binding: bindingName,
          message: `${message.kind === 'cc' ? 'CC' : 'Note'} ${message.number} on channel ${message.channel + 1} matches no control of this configuration`,
        })
        continue
      }
      const action = Array.isArray(entry.actions) ? entry.actions[0] : null
      const actionId = Number(action?.id || 0)
      const isOutput = Number(entry.type) === 1

      if (!isOutput) {
        if (!actionId) {
          report.empty += 1
          continue
        }
        const mapped = INPUT_ACTIONS[actionId]
        if (!mapped) {
          report.unsupported.push({ binding: bindingName, message: `action ${hex(actionId)} (${String(action?.name || 'unnamed')}) is not translated yet — bind it by hand` })
          continue
        }
        if (controls.has(control.control)) {
          report.warnings.push({ binding: bindingName, message: `${nameOf(control.control)} already has an input binding in this profile — the first one is kept` })
          continue
        }
        const issues = { warnings: report.warnings, binding: bindingName }
        const target = targetForPluginAction(actionId, action, ctx, issues)
        const binding: ObsBinding = { control: control.control, action: mapped }
        if (Object.keys(target).length) binding.target = target
        controls.set(control.control, binding)
        report.actions += 1
        continue
      }

      // output binding → the control's LED
      const ledId = LAMP_STATES[actionId]
      if (!ledId) {
        report.unsupported.push({ binding: bindingName, message: `lamp output ${hex(actionId)} (${String(action?.name || 'unnamed')}) is not translated yet — filters and scene-item conditions need an OBS lookup first` })
        continue
      }
      if (isInvertedCondition(action)) {
        report.warnings.push({ binding: bindingName, message: 'lamp condition is inverted ([true, false]); imported to light when the state is on' })
      }
      const issues = { warnings: report.warnings, binding: bindingName }
      const lampTarget = lampTargetFor(ledId, action, ctx, issues)
      const existing = controls.get(control.control)
      if (!existing) {
        const binding: ObsBinding = { control: control.control, action: 'none.action', lamp: ledId }
        if (lampTarget) binding.lampTarget = lampTarget
        controls.set(control.control, binding)
        report.leds += 1
        report.ledOnly += 1
        continue
      }
      // The control already has its action: the LED is the default one, or an explicit override.
      const defaultLed = DEFAULT_LED[existing.action]
      const sameTarget = !lampTarget || !lampTarget.name || existing.target?.name === lampTarget.name
      if (defaultLed === ledId && sameTarget) {
        // The action already shows this LED on this target: nothing to add.
        report.leds += 1
        continue
      }
      existing.lamp = ledId
      if (lampTarget) existing.lampTarget = lampTarget
      else delete existing.lampTarget
      report.leds += 1
    }
  }

  // Stable order: the control table's order (faders, buttons, keys), then anything else.
  const order = new Map(ctx.messages.map((m, index) => [m.control, index]))
  const bindings = [...controls.values()].sort((a, b) => (order.get(a.control) ?? 1e9) - (order.get(b.control) ?? 1e9))
  const mapping = normaliseObsMapping({ bindings })
  report.imported = mapping.bindings.length
  return { mapping, report }
}


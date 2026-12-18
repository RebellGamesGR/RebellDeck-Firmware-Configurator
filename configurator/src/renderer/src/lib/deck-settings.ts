/**
 * The settings the deck's own menu edits, and how the app changes them from here.
 *
 * MIDI channel, startup view, display and RGB brightness, the RGB power ceiling, the
 * effect and its speed all live in the preset image on the deck — deliberately, so a
 * reflash does not undo what was tuned on the box. Walking an eight-row menu with a
 * knob to change one number is not a feature, so they also travel over MIDI, on the
 * same channel-message transport as the pin table and for the same reason: a
 * host-to-device SysEx is not delivered intact on this platform.
 *
 *   host -> deck    BF 60 7F            start
 *                   BF 61 <byte> x8     the payload, checksum last
 *                   BF 60 00            end — nothing is applied before this
 *   deck -> host    BF 64 <status>      acknowledgement, sent three times
 *   host -> deck    BF 62 7F            ask what the deck currently holds
 *   deck -> host    BF 62 7F            marker
 *                   BF 63 <byte> x8     the payload
 *
 * Brightness travels as a percentage because the stored value is 0-255 and a data byte
 * can only hold 0-127. The deck converts, so the number the app shows and the number
 * the deck holds agree to within one step.
 */

export const SETTINGS_START_CONTROL = 0x60
export const SETTINGS_DATA_CONTROL = 0x61
export const SETTINGS_READ_CONTROL = 0x62
export const SETTINGS_BYTE_CONTROL = 0x63
export const SETTINGS_ACK_CONTROL = 0x64
export const SETTINGS_CHANNEL = 15
export const SETTINGS_PAYLOAD_BYTES = 14

export type DeckSettings = {
  midiChannel: number
  startupView: number
  displayBrightnessPercent: number
  rgbBrightnessPercent: number
  rgbPowerLimitPercent: number
  rgbMode: number
  effectSpeed: number
  /** The base colour: what Static shows, and what Chase, Sparkle and Breath are built from. */
  staticColor: string
  /** Minutes of stillness before the panel blanks; zero means never. Deck-wide. */
  screenSleepMinutes: number
  /** Which of the four presets is in use: one to four. */
  presetSlot: number
  /** What to do with that slot once the values are applied: 0 nothing, 1 save, 2 load. */
  command: number
}

/** The two verbs the deck's own menu has for a profile. */
export const SETTINGS_COMMAND_NONE = 0
export const SETTINGS_COMMAND_SAVE = 1
export const SETTINGS_COMMAND_LOAD = 2

export const RGB_MODES = ['Off', 'Static', 'Effects', 'Ripple', 'OBS status', 'Wipe', 'Chase', 'Sparkle', 'Breath'] as const
// Two pages remain: the six-channel mixer and the focus page for one channel.
export const VIEW_NAMES = ['Mixer', 'Focus'] as const
/** The stored value of the focus page, in the order the deck's enum uses. */
export const FOCUS_VIEW_VALUE = 2

export const ACK_MEANINGS: Record<number, string> = {
  0: 'The deck accepted the settings and saved them.',
  1: 'The deck refused it: wrong length.',
  2: 'The deck refused it: the checksum did not match.',
  3: 'The deck refused it: a value is outside what it can hold.',
  5: 'The deck accepted the values but could not save them to EEPROM.',
}

/** Stored 0-255 to the 0-100 the wire carries, exactly as the firmware does it. */
export function levelToPercent(level: number): number {
  return Math.floor((Number(level) * 100) / 255)
}

export function percentToLevel(percent: number): number {
  return Math.min(255, Math.floor((Number(percent) * 255) / 100))
}

/** What the deck should reject, checked here first so the user is told why. */
export function settingsProblems(settings: DeckSettings): string[] {
  const problems: string[] = []
  const add = (ok: boolean, message: string) => {
    if (!ok) problems.push(message)
  }
  add(settings.midiChannel >= 1 && settings.midiChannel <= 16, 'MIDI channel must be 1-16.')
  add(settings.startupView === 0 || settings.startupView === FOCUS_VIEW_VALUE,
    'Startup view must be the mixer or the focus page.')
  add(
    settings.displayBrightnessPercent >= 0 && settings.displayBrightnessPercent <= 100,
    'Display brightness must be 0-100 percent.',
  )
  add(settings.rgbBrightnessPercent >= 0 && settings.rgbBrightnessPercent <= 100, 'RGB brightness must be 0-100 percent.')
  add(
    settings.rgbPowerLimitPercent >= 10 && settings.rgbPowerLimitPercent <= 100,
    'The RGB power ceiling must be 10-100 percent: below ten the strip looks broken rather than dim.',
  )
  add(settings.rgbMode >= 0 && settings.rgbMode <= 8, 'RGB mode must be one of the nine modes.')
  add(/^#[0-9a-fA-F]{6}$/.test(settings.staticColor), 'The colour must be six hex digits.')
  add(
    settings.effectSpeed >= 0 && settings.effectSpeed <= 100,
    'Effect speed must be 1-40 — the range the deck animates.',
  )
  add(
    settings.screenSleepMinutes >= 0 && settings.screenSleepMinutes <= 60,
    'Screen sleep must be 0-60 minutes; zero means never.',
  )
  add(settings.presetSlot >= 1 && settings.presetSlot <= 4, 'Preset slot must be 1-4.')
  add(
    settings.command >= 0 && settings.command <= SETTINGS_COMMAND_LOAD,
    'A profile command must be nothing, save or load.',
  )
  return problems
}

function checksum(payload: number[]): number {
  return payload.slice(0, SETTINGS_PAYLOAD_BYTES - 1).reduce((acc, byte) => acc ^ (byte & 0x7f), 0) & 0x7f
}

/** A hex colour to the three 7-bit channels the wire has room for. */
export function hexToChannels(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const value = parseInt(clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean, 16)
  const r = (value >> 16) & 0xff
  const g = (value >> 8) & 0xff
  const b = value & 0xff
  return [Math.round((r * 127) / 255), Math.round((g * 127) / 255), Math.round((b * 127) / 255)]
}

/** The inverse: three 7-bit channels back to #rrggbb, stretched to eight bits. */
export function channelsToHex(r: number, g: number, b: number): string {
  const expand = (value: number) => Math.min(255, Math.round((value * 255) / 127))
  return `#${[expand(r), expand(g), expand(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

export function buildSettingsPayload(settings: DeckSettings): number[] {
  const [r, g, b] = hexToChannels(settings.staticColor)
  const payload = [
    settings.midiChannel & 0x7f,
    settings.startupView & 0x7f,
    settings.displayBrightnessPercent & 0x7f,
    settings.rgbBrightnessPercent & 0x7f,
    settings.rgbPowerLimitPercent & 0x7f,
    settings.rgbMode & 0x7f,
    settings.effectSpeed & 0x7f,
    r & 0x7f,
    g & 0x7f,
    b & 0x7f,
    settings.screenSleepMinutes & 0x7f,
    settings.presetSlot & 0x7f,
    settings.command & 0x7f,
  ]
  payload.push(checksum(payload))
  return payload
}

export function decodeSettingsPayload(bytes: number[]): DeckSettings | null {
  if (!Array.isArray(bytes) || bytes.length !== SETTINGS_PAYLOAD_BYTES) return null
  const data = bytes.map((byte) => byte & 0x7f)
  if (checksum(data) !== data[SETTINGS_PAYLOAD_BYTES - 1]) return null
  return {
    midiChannel: data[0],
    startupView: data[1],
    displayBrightnessPercent: data[2],
    rgbBrightnessPercent: data[3],
    rgbPowerLimitPercent: data[4],
    rgbMode: data[5],
    effectSpeed: data[6],
    staticColor: channelsToHex(data[7], data[8], data[9]),
    screenSleepMinutes: data[10],
    presetSlot: data[11] || 1,
    command: data[12],
  }
}

/** The same payload as control changes, which is what actually reaches the deck. */
export function buildSettingsControls(settings: DeckSettings): number[][] {
  const status = 0xb0 | SETTINGS_CHANNEL
  const payload = buildSettingsPayload(settings)
  const messages: number[][] = [[status, SETTINGS_START_CONTROL, 0x7f]]
  for (const byte of payload) messages.push([status, SETTINGS_DATA_CONTROL, byte & 0x7f])
  messages.push([status, SETTINGS_START_CONTROL, 0x00])
  return messages
}

export function parseSettingsAck(data: ArrayLike<number> | null | undefined): number | null {
  if (!data || data.length < 3) return null
  if (data[0] === 0xbf && data[1] === SETTINGS_ACK_CONTROL) return data[2] & 0x7f
  return null
}

type MidiAccess = {
  outputs: Map<string, any> | { values(): Iterable<any> }
  inputs: Map<string, any> | { values(): Iterable<any> }
}

function findDeck(access: any): { deckOutput: any; deckInput: any } | null {
  const outputs = [...(access?.outputs?.values?.() || [])]
  const inputs = [...(access?.inputs?.values?.() || [])]
  const deckOutput = outputs.find((port: any) => /rebell|deck/i.test(String(port?.name || ''))) ?? outputs[0]
  const deckInput = inputs.find((port: any) => /rebell|deck/i.test(String(port?.name || ''))) ?? inputs[0]
  if (!deckOutput) return null
  return { deckOutput, deckInput }
}

async function openPorts(options: { requestMidiAccess?: () => Promise<any> }) {
  const request =
    options.requestMidiAccess ?? ((navigator as any)?.requestMIDIAccess?.bind(navigator) as any)
  if (typeof request !== 'function') return { error: 'This build has no Web MIDI support.' }
  let access: any
  try {
    access = await request({ sysex: true })
  } catch (error: any) {
    const name =
      error?.name === 'SecurityError' ? 'permission to use MIDI was refused' : String(error?.message || error)
    return { error: `Web MIDI is unavailable: ${name}.` }
  }
  const found = findDeck(access)
  if (!found) return { error: 'No MIDI output to send on. Is the deck plugged in?' }
  try {
    await found.deckOutput.open?.()
    await found.deckInput?.open?.()
  } catch {
    /* reported by the silence that follows */
  }
  if (found.deckInput) found.deckInput.onmidimessage = null
  return found
}

export type SendSettingsResult = { ok: true; status: number; message: string } | { ok: false; reason: string }

/** Send the settings and wait for the deck to say what it made of them. */
export async function sendDeckSettings(
  settings: DeckSettings,
  options: { timeoutMs?: number; requestMidiAccess?: () => Promise<any> } = {},
): Promise<SendSettingsResult> {
  const problems = settingsProblems(settings)
  if (problems.length) return { ok: false, reason: problems[0] }

  const opened = await openPorts(options)
  if ('error' in opened) return { ok: false, reason: opened.error }
  const { deckOutput, deckInput } = opened
  const timeoutMs = options.timeoutMs ?? 4000
  const messages = buildSettingsControls(settings)

  return await new Promise<SendSettingsResult>((resolve) => {
    let settled = false
    const finish = (result: SendSettingsResult) => {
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
      () => finish({ ok: false, reason: `Sent the settings to "${deckOutput.name}" and waited; no answer arrived.` }),
      timeoutMs,
    )

    if (deckInput) {
      deckInput.onmidimessage = (message: any) => {
        const status = parseSettingsAck(message?.data)
        if (status === null) return
        finish({ ok: true, status, message: ACK_MEANINGS[status] ?? `The deck answered with status ${status}.` })
      }
    }

    try {
      // Paced, like the pin table: ten messages in a burst can overrun the deck's USB
      // input ring and a lost byte is a frame that fails its checksum.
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

export type ReadSettingsResult = { ok: true; settings: DeckSettings } | { ok: false; reason: string }

/** Ask the deck what it is holding, so the panel shows the device and not a guess. */
export async function readDeckSettings(
  options: { timeoutMs?: number; requestMidiAccess?: () => Promise<any> } = {},
): Promise<ReadSettingsResult> {
  const opened = await openPorts(options)
  if ('error' in opened) return { ok: false, reason: opened.error }
  const { deckOutput, deckInput } = opened
  if (!deckInput) return { ok: false, reason: 'No MIDI input to hear the deck on.' }
  const timeoutMs = options.timeoutMs ?? 3000

  return await new Promise<ReadSettingsResult>((resolve) => {
    let settled = false
    let collecting = false
    let bytes: number[] = []
    const finish = (result: ReadSettingsResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        deckInput.onmidimessage = null
      } catch {
        /* port already gone */
      }
      resolve(result)
    }

    const timer = setTimeout(
      () => finish({ ok: false, reason: `Asked "${deckOutput.name}" for its settings and got no answer.` }),
      timeoutMs,
    )

    deckInput.onmidimessage = (message: any) => {
      const data = message?.data
      if (!data || data.length < 3 || data[0] !== 0xbf) return
      if (data[1] === SETTINGS_READ_CONTROL && data[2] === 0x7f) {
        // The marker restarts the buffer: one lost message costs one reply, not a shift.
        collecting = true
        bytes = []
        return
      }
      if (!collecting || data[1] !== SETTINGS_BYTE_CONTROL) return
      bytes.push(data[2] & 0x7f)
      if (bytes.length === SETTINGS_PAYLOAD_BYTES) {
        const decoded = decodeSettingsPayload(bytes)
        if (!decoded) {
          finish({ ok: false, reason: 'The deck sent settings that failed their own checksum.' })
          return
        }
        finish({ ok: true, settings: decoded })
      }
    }

    try {
      deckOutput.send([0xb0 | SETTINGS_CHANNEL, SETTINGS_READ_CONTROL, 0x7f])
    } catch (error: any) {
      finish({ ok: false, reason: `The MIDI port refused the request: ${String(error?.message || error)}` })
    }
  })
}

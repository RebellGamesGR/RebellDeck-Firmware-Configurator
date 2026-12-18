import {
  bindingFor,
  controlKind,
  normaliseObsMapping,
  type ObsBinding,
  type ObsMapping,
  type FeedbackStatus,
} from '../shared/obs-mapping'
import type { ObsEventMessage } from '../shared/obs-ws-protocol'

export interface FeedbackNote {
  control: string
  /** 127 = on (muted / live scene), 0 = off — the deck's own boolean feedback rule */
  velocity: number
  reason: string
}

export interface FeedbackSendResult {
  ok: boolean
  code: number
  comment: string | null
  data?: Record<string, any> | null
}

const MUTE_ACTION = 'sources.mute'
const SCENE_ACTION = 'scenes.switch'

/**
 * A3 — feedback for the WebSocket transport, and who owns it.
 *
 * The deck's firmware already knows how to show state: a note on a button's own
 * number sets that button's mute state (which lights the white lamp and the
 * mixer's mute column), and a note on a key's own number sets that key's scene
 * state (which paints its pixel in the active colour). obs-midi-mg does this in
 * MIDI mode with its output bindings; this engine does it in WebSocket mode from
 * OBS's own events, and does nothing at all when the transport is MIDI — one
 * driver at a time, chosen by the transport setting, never both.
 *
 * The rules that keep it honest:
 *   - a state is only sent when it is known: an unread mute or scene leaves the
 *     control alone rather than painting a guess;
 *   - a state is only sent when it changes (per control, remembered), except
 *     after a (re)connection, when everything is resent because the deck may have
 *     been power-cycled or reflashed while the app was away;
 *   - scenes: one comparison per program change — the key whose scene IS the
 *     program scene is on, every other bound key is off. No studio mode, no
 *     preview scene.
 */
export class ObsFeedback {
  private mapping: ObsMapping = { bindings: [] }
  private muted = new Map<string, boolean>()
  private programScene: string | null = null
  private lastSent = new Map<string, boolean>()
  private owner = false
  private connected = false
  private refreshing = false
  private notesSent = 0
  private volumeEvents = 0
  private lastNote: FeedbackStatus['lastNote'] = null
  private lastIgnored: string | null = null
  private readonly send: (requestType: string, requestData?: unknown) => Promise<FeedbackSendResult>
  private readonly emitNote: (note: FeedbackNote) => void
  private readonly log: (line: string) => void

  constructor(options: {
    send: (requestType: string, requestData?: unknown) => Promise<FeedbackSendResult>
    emitNote: (note: FeedbackNote) => void
    log?: (line: string) => void
  }) {
    this.send = options.send
    this.emitNote = options.emitNote
    this.log = options.log ?? (() => {})
  }

  setMapping(raw: unknown): void {
    this.mapping = normaliseObsMapping(raw)
    // A changed mapping is a changed set of controls: forget what was sent and repaint.
    // The mapping usually arrives from the renderer AFTER the OBS session connected
    // (the config lives in the page), so a fresh mapping on a live session must read
    // the state it needs itself — otherwise the new lamps stay unknown until an event.
    this.lastSent.clear()
    if (this.owner && this.connected) void this.refreshAndPaint()
    else this.apply(false)
  }

  /** Only the WebSocket transport may drive feedback; MIDI mode belongs to the plugin. */
  setOwner(owner: boolean): void {
    if (this.owner === owner) return
    this.owner = owner
    if (owner) {
      // Switching to WebSocket: repaint from what is already known.
      this.lastIgnored = null
      this.lastSent.clear()
      this.apply(false)
    } else {
      this.lastSent.clear()
      this.lastIgnored = 'feedback owned by obs-midi-mg (MIDI transport)'
    }
  }

  getStatus(): FeedbackStatus {
    return {
      owner: this.owner,
      connected: this.connected,
      controlled: this.feedbackControls().length,
      notesSent: this.notesSent,
      lastNote: this.lastNote,
      lastIgnored: this.lastIgnored,
      programScene: this.programScene,
      muted: Object.fromEntries(this.muted),
      volumeEvents: this.volumeEvents,
    }
  }

  /**
   * Called when a session has been identified: read the state the deck should
   * show (each tracked source's mute, the program scene), then paint everything.
   * A source whose mute could not be read stays unknown and is left alone — the
   * deck keeps its "unknown" lamp rather than being told a guess.
   */
  async onConnected(): Promise<void> {
    this.connected = true
    this.lastSent.clear()
    if (!this.owner) return
    await this.refreshAndPaint()
  }

  /**
   * Read the state the deck should show (each tracked source's mute, the program
   * scene), then paint everything. One refresh at a time: an event arriving in the
   * middle of the reads waits for the next one rather than interleaving requests.
   */
  private async refreshAndPaint(): Promise<void> {
    if (!this.owner || !this.connected) return
    if (this.feedbackControls().length === 0) return
    if (this.refreshing) return
    this.refreshing = true
    try {
      for (const name of this.trackedSources()) {
        const result = await this.send('GetInputMute', { inputName: name })
        if (result.ok && result.data && typeof result.data.inputMuted === 'boolean') {
          this.muted.set(name, result.data.inputMuted)
        }
      }
      const scene = await this.send('GetCurrentProgramScene')
      if (scene.ok && typeof scene.data?.currentProgramSceneName === 'string') {
        this.programScene = scene.data.currentProgramSceneName
      }
      if (this.owner && this.connected) this.apply(true)
    } finally {
      this.refreshing = false
    }
  }

  onDisconnected(): void {
    this.connected = false
    this.lastSent.clear()
    this.lastIgnored = 'OBS is not connected'
  }

  /** One OBS event, from the service's subscription. */
  onEvent(event: ObsEventMessage): void {
    if (event.eventType === 'InputMuteStateChanged') {
      const name = event.eventData?.inputName
      if (typeof name === 'string') this.muted.set(name, Boolean(event.eventData.inputMuted))
      this.apply(false)
      return
    }
    if (event.eventType === 'CurrentProgramSceneChanged') {
      const sceneName = event.eventData?.sceneName
      if (typeof sceneName === 'string') this.programScene = sceneName
      this.apply(false)
      return
    }
    if (event.eventType === 'InputVolumeChanged') {
      // Observed and counted; the faders have no motors, so a volume change has
      // nothing to show on the deck (the mixer's fader rows are the user's hands).
      this.volumeEvents += 1
      return
    }
    if (event.eventType === 'Exiting') {
      this.lastIgnored = 'OBS is exiting'
    }
  }

  /** The button and keypad controls whose state the bridge owns. */
  private feedbackControls(): Array<{ control: string; binding: ObsBinding }> {
    const out: Array<{ control: string; binding: ObsBinding }> = []
    for (const binding of this.mapping.bindings) {
      const kind = controlKind(binding.control)
      if (kind !== 'button' && kind !== 'key') continue
      if (binding.action !== MUTE_ACTION && binding.action !== SCENE_ACTION) continue
      out.push({ control: binding.control, binding })
    }
    return out
  }

  private trackedSources(): string[] {
    const names = new Set<string>()
    for (const { binding } of this.feedbackControls()) {
      if (binding.action === MUTE_ACTION && binding.target?.name) names.add(String(binding.target.name))
    }
    // A button bound to mute but not the one that owns the lamp still needs the state
    for (const binding of this.mapping.bindings) {
      if (binding.action === MUTE_ACTION && binding.target?.name) names.add(String(binding.target.name))
    }
    return [...names]
  }

  /**
   * Compute every controlled control's desired state and send only what changed
   * (everything, with `force`). Called after any event that could change it.
   */
  apply(force: boolean): void {
    if (!this.owner) return
    if (!this.connected) return
    for (const { control, binding } of this.feedbackControls()) {
      let desired: boolean | null = null
      let reason = ''
      if (binding.action === MUTE_ACTION) {
        const name = binding.target?.name
        if (name && this.muted.has(name)) {
          desired = Boolean(this.muted.get(name))
          reason = `source ${name} ${desired ? 'muted' : 'unmuted'}`
        }
      } else if (binding.action === SCENE_ACTION) {
        const name = binding.target?.name
        if (this.programScene && name) {
          desired = this.programScene === name
          reason = desired ? `program scene is ${name}` : `program scene is ${this.programScene}`
        }
      }
      if (desired === null) continue
      if (!force && this.lastSent.get(control) === desired) continue
      this.lastSent.set(control, desired)
      const note: FeedbackNote = { control, velocity: desired ? 127 : 0, reason }
      try {
        this.emitNote(note)
        this.notesSent += 1
        this.lastNote = { ...note, at: Date.now() }
        this.log(`feedback: ${control} ${desired ? 'on' : 'off'} (${reason})`)
      } catch (error: any) {
        this.lastIgnored = `emit failed: ${String(error?.message || error)}`
      }
    }
  }
}

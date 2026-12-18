import {
  controlKind,
  feedbackActionOf,
  normaliseObsMapping,
  type ObsBinding,
  type ObsMapping,
  type FeedbackStatus,
} from '../shared/obs-mapping'
import type { ObsEventMessage } from '../shared/obs-ws-protocol'

export interface FeedbackNote {
  control: string
  /** 127 = on (muted / live scene / active), 0 = off — the deck's own boolean feedback rule */
  velocity: number
  reason: string
}

export interface FeedbackSendResult {
  ok: boolean
  code: number
  comment: string | null
  data?: Record<string, any> | null
}

/**
 * A3 — feedback for the WebSocket transport, and who owns it.
 *
 * The deck's firmware already knows how to show state: a note on a button's own
 * number sets that button's mute state (which lights the white lamp and the
 * mixer's mute column), and a note on a key's own number sets that key's state
 * (which paints its pixel in the active colour). obs-midi-mg does this in MIDI
 * mode with its output bindings; this engine does it in WebSocket mode from OBS's
 * own state and events, and does nothing at all when the transport is MIDI — one
 * driver at a time, chosen by the transport setting, never both.
 *
 * Which state a control shows is `feedbackActionOf(binding)`: the control's own
 * action when that action has a state (mute, scene, recording, pause, streaming,
 * replay buffer), or the binding's explicit `lamp` when it has not (a key that
 * saves the replay buffer while its lamp follows the buffer's running state).
 *
 * The rules that keep it honest:
 *   - a state is only sent when it is known: an unread state leaves the control
 *     alone rather than painting a guess;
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
  private recording: boolean | null = null
  private recordingPaused: boolean | null = null
  private streaming: boolean | null = null
  private replayBuffer: boolean | null = null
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
      recording: this.recording,
      recordingPaused: this.recordingPaused,
      streaming: this.streaming,
      replayBuffer: this.replayBuffer,
      volumeEvents: this.volumeEvents,
    }
  }

  /** Called when a session has been identified: read the state the deck should show, then paint. */
  async onConnected(): Promise<void> {
    this.connected = true
    this.lastSent.clear()
    if (!this.owner) return
    await this.refreshAndPaint()
  }

  /**
   * Read the state the deck should show — only what the bound controls actually
   * display — then paint everything. One refresh at a time: an event arriving in
   * the middle of the reads waits for the next one rather than interleaving.
   */
  private async refreshAndPaint(): Promise<void> {
    if (!this.owner || !this.connected) return
    const controls = this.feedbackControls()
    if (controls.length === 0) return
    if (this.refreshing) return
    this.refreshing = true
    try {
      const states = new Set(controls.map(({ binding }) => feedbackActionOf(binding)))
      if (states.has('sources.mute')) {
        for (const name of this.trackedSources()) {
          const result = await this.send('GetInputMute', { inputName: name })
          if (result.ok && result.data && typeof result.data.inputMuted === 'boolean') {
            this.muted.set(name, result.data.inputMuted)
          }
        }
      }
      if (states.has('scenes.switch')) {
        const scene = await this.send('GetCurrentProgramScene')
        if (scene.ok && typeof scene.data?.currentProgramSceneName === 'string') {
          this.programScene = scene.data.currentProgramSceneName
        }
      }
      if (states.has('recording.status') || states.has('recording.pause')) {
        const record = await this.send('GetRecordStatus')
        if (record.ok && record.data && typeof record.data.outputActive === 'boolean') {
          const paused = Boolean(record.data.outputPaused)
          this.recordingPaused = paused
          this.recording = Boolean(record.data.outputActive) || paused
        }
      }
      if (states.has('streaming.status')) {
        const stream = await this.send('GetStreamStatus')
        if (stream.ok && stream.data && typeof stream.data.outputActive === 'boolean') {
          this.streaming = stream.data.outputActive
        }
      }
      if (states.has('replaybuffer.status')) {
        const buffer = await this.send('GetReplayBufferStatus')
        if (buffer.ok && buffer.data && typeof buffer.data.outputActive === 'boolean') {
          this.replayBuffer = buffer.data.outputActive
        } else if (buffer.code === 604) {
          // 604: OBS answers this when the replay buffer is not running at all.
          this.replayBuffer = false
        }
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
    const data = event.eventData || {}
    if (event.eventType === 'InputMuteStateChanged') {
      if (typeof data.inputName === 'string') this.muted.set(data.inputName, Boolean(data.inputMuted))
      this.apply(false)
      return
    }
    if (event.eventType === 'CurrentProgramSceneChanged') {
      if (typeof data.sceneName === 'string') this.programScene = data.sceneName
      this.apply(false)
      return
    }
    if (event.eventType === 'RecordStateChanged') {
      // Measured on OBS 33.0.3 / obs-websocket 5.7.6: a paused recording reports
      // outputActive=false with outputState PAUSED. The output state is therefore
      // the authority — a paused recording is still a recording in progress, so
      // the recording key stays lit while the pause key lights and clears.
      const state = typeof data.outputState === 'string' ? data.outputState : ''
      const paused = state === 'OBS_WEBSOCKET_OUTPUT_PAUSED'
      const running =
        paused ||
        state === 'OBS_WEBSOCKET_OUTPUT_STARTED' ||
        state === 'OBS_WEBSOCKET_OUTPUT_RESUMED' ||
        Boolean(data.outputActive)
      this.recording = running
      this.recordingPaused = paused
      this.apply(false)
      return
    }
    if (event.eventType === 'StreamStateChanged') {
      this.streaming = Boolean(data.outputActive)
      this.apply(false)
      return
    }
    if (event.eventType === 'ReplayBufferStateChanged') {
      this.replayBuffer = Boolean(data.outputActive)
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
      if (!feedbackActionOf(binding)) continue
      out.push({ control: binding.control, binding })
    }
    return out
  }

  private trackedSources(): string[] {
    const names = new Set<string>()
    for (const { binding } of this.feedbackControls()) {
      if (feedbackActionOf(binding) === 'sources.mute' && binding.target?.name) names.add(String(binding.target.name))
    }
    return [...names]
  }

  /** The boolean a binding's lamp should show right now, or null when the state is unknown. */
  private desiredFor(binding: ObsBinding): { desired: boolean | null; reason: string } {
    const state = feedbackActionOf(binding)
    if (state === 'sources.mute') {
      const name = binding.target?.name
      if (!name || !this.muted.has(name)) return { desired: null, reason: '' }
      const muted = Boolean(this.muted.get(name))
      return { desired: muted, reason: `source ${name} ${muted ? 'muted' : 'unmuted'}` }
    }
    if (state === 'scenes.switch') {
      const name = binding.target?.name
      if (!this.programScene || !name) return { desired: null, reason: '' }
      const live = this.programScene === name
      return { desired: live, reason: live ? `program scene is ${name}` : `program scene is ${this.programScene}` }
    }
    if (state === 'recording.status') {
      if (this.recording === null) return { desired: null, reason: '' }
      return { desired: this.recording, reason: `recording ${this.recording ? 'on' : 'off'}` }
    }
    if (state === 'recording.pause') {
      if (this.recordingPaused === null) return { desired: null, reason: '' }
      return { desired: this.recordingPaused, reason: `recording ${this.recordingPaused ? 'paused' : 'not paused'}` }
    }
    if (state === 'streaming.status') {
      if (this.streaming === null) return { desired: null, reason: '' }
      return { desired: this.streaming, reason: `streaming ${this.streaming ? 'on' : 'off'}` }
    }
    if (state === 'replaybuffer.status') {
      if (this.replayBuffer === null) return { desired: null, reason: '' }
      return { desired: this.replayBuffer, reason: `replay buffer ${this.replayBuffer ? 'active' : 'inactive'}` }
    }
    return { desired: null, reason: '' }
  }

  /**
   * Compute every controlled control's desired state and send only what changed
   * (everything, with `force`). Called after any event that could change it.
   */
  apply(force: boolean): void {
    if (!this.owner) return
    if (!this.connected) return
    for (const { control, binding } of this.feedbackControls()) {
      const { desired, reason } = this.desiredFor(binding)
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

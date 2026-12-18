import {
  controlKind,
  ledStateOf,
  ledTargetOf,
  normaliseObsMapping,
  type ObsBinding,
  type ObsMapping,
  type ObsTarget,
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

/** scene item / filter state keys */
const itemKey = (scene: string, item: unknown) => `${scene}\u0000${String(item)}`
const filterKey = (source: string, filter: string) => `${source}\u0000${filter}`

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
 * Every control's LED is its own choice, independent of its action
 * (`ledStateOf(binding)`): the action's default state when nothing else is named,
 * otherwise any row of the LED catalogue — streaming, recording and pause, virtual
 * camera, replay buffer, studio mode and its preview scene, the program scene, a
 * scene item's visibility or lock, a source's mute, monitoring or media playback,
 * a filter's visibility, and the current transition, profile or scene collection.
 * Momentary outputs (Replay Buffer Saved, Screenshot Taken) flash the LED briefly.
 *
 * The rules that keep it honest:
 *   - a state is only sent when it is known: an unread state leaves the control
 *     alone rather than painting a guess;
 *   - a state is only sent when it changes (per control, remembered), except
 *     after a (re)connection, when everything is resent because the deck may have
 *     been power-cycled or reflashed while the app was away;
 *   - scenes: one comparison per program change — the key whose scene IS the
 *     program scene is on, every other bound key is off. No studio mode, no
 *     preview scene (preview exists only as an explicit LED choice).
 */
export class ObsFeedback {
  private mapping: ObsMapping = { bindings: [] }
  private muted = new Map<string, boolean>()
  private programScene: string | null = null
  private previewScene: string | null = null
  private recording: boolean | null = null
  private recordingPaused: boolean | null = null
  private streaming: boolean | null = null
  private virtualCam: boolean | null = null
  private replayBuffer: boolean | null = null
  private studioMode: boolean | null = null
  private sceneItems = new Map<string, boolean>()
  private sceneItemsLocked = new Map<string, boolean>()
  private filters = new Map<string, boolean>()
  private mediaPlaying = new Map<string, boolean>()
  private monitorOn = new Map<string, boolean>()
  private currentTransition: string | null = null
  private currentProfile: string | null = null
  private currentCollection: string | null = null
  private lastSent = new Map<string, boolean>()
  private flashes = new Map<string, ReturnType<typeof setTimeout>>()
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
    this.lastSent.clear()
    if (owner) {
      // Switching to WebSocket: repaint from what is already known.
      this.lastIgnored = null
      this.apply(false)
    } else {
      this.clearFlashes()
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
      virtualCam: this.virtualCam,
      studioMode: this.studioMode,
      previewScene: this.previewScene,
      currentTransition: this.currentTransition,
      currentProfile: this.currentProfile,
      currentCollection: this.currentCollection,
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
   * Read the state the deck should show — only what the bound LEDs actually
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
      const entries = controls.map(({ binding }) => ({ led: ledStateOf(binding), target: ledTargetOf(binding) || {} }))
      const states = new Set(entries.map((e) => e.led).filter(Boolean) as string[])
      const namesFor = (led: string): string[] =>
        [...new Set(entries.filter((e) => e.led === led && e.target.name).map((e) => String(e.target.name)))]
      const itemsFor = (led: string) =>
        entries.filter((e) => e.led === led && e.target.name && e.target.itemId !== undefined && e.target.itemId !== null && (e.target.itemId as any) !== '')

      if (states.has('sources.muteChanged')) {
        for (const name of namesFor('sources.muteChanged')) {
          const result = await this.send('GetInputMute', { inputName: name })
          if (result.ok && result.data && typeof result.data.inputMuted === 'boolean') this.muted.set(name, result.data.inputMuted)
        }
      }
      if (states.has('scenes.statusChange') || states.has('scenes.switched')) {
        const scene = await this.send('GetCurrentProgramScene')
        if (scene.ok && typeof scene.data?.currentProgramSceneName === 'string') this.programScene = scene.data.currentProgramSceneName
      }
      if (states.has('studiomode.previewSceneChanged')) {
        const preview = await this.send('GetCurrentPreviewScene')
        if (preview.ok) {
          const name = preview.data?.sceneName ?? preview.data?.currentPreviewSceneName
          if (typeof name === 'string') this.previewScene = name
        }
      }
      if (states.has('recording.statusChanged') || states.has('recording.pauseChanged')) {
        const record = await this.send('GetRecordStatus')
        if (record.ok && record.data && typeof record.data.outputActive === 'boolean') {
          const paused = Boolean(record.data.outputPaused)
          this.recordingPaused = paused
          this.recording = Boolean(record.data.outputActive) || paused
        }
      }
      if (states.has('streaming.statusChanged')) {
        const stream = await this.send('GetStreamStatus')
        if (stream.ok && stream.data && typeof stream.data.outputActive === 'boolean') this.streaming = stream.data.outputActive
      }
      if (states.has('virtualcam.statusChanged')) {
        const cam = await this.send('GetVirtualCamStatus')
        if (cam.ok && cam.data && typeof cam.data.outputActive === 'boolean') this.virtualCam = cam.data.outputActive
      }
      if (states.has('replaybuffer.statusChanged')) {
        const buffer = await this.send('GetReplayBufferStatus')
        if (buffer.ok && buffer.data && typeof buffer.data.outputActive === 'boolean') this.replayBuffer = buffer.data.outputActive
        else if (buffer.code === 604) this.replayBuffer = false
      }
      if (states.has('studiomode.statusChanged')) {
        const studio = await this.send('GetStudioModeEnabled')
        if (studio.ok && typeof studio.data?.studioModeEnabled === 'boolean') this.studioMode = studio.data.studioModeEnabled
      }
      if (states.has('sceneitems.visibilityChanged')) {
        for (const entry of itemsFor('sceneitems.visibilityChanged')) {
          const result = await this.send('GetSceneItemEnabled', { sceneName: entry.target.name, sceneItemId: entry.target.itemId })
          if (result.ok && typeof result.data?.sceneItemEnabled === 'boolean') this.sceneItems.set(itemKey(String(entry.target.name), entry.target.itemId), result.data.sceneItemEnabled)
        }
      }
      if (states.has('sceneitems.locked')) {
        for (const entry of itemsFor('sceneitems.locked')) {
          const result = await this.send('GetSceneItemLocked', { sceneName: entry.target.name, sceneItemId: entry.target.itemId })
          if (result.ok && typeof result.data?.sceneItemLocked === 'boolean') this.sceneItemsLocked.set(itemKey(String(entry.target.name), entry.target.itemId), result.data.sceneItemLocked)
        }
      }
      if (states.has('sources.monitorChanged')) {
        for (const name of namesFor('sources.monitorChanged')) {
          const result = await this.send('GetInputAudioMonitorType', { inputName: name })
          if (result.ok && typeof result.data?.monitorType === 'string') this.monitorOn.set(name, result.data.monitorType !== 'OBS_MONITORING_TYPE_NONE')
        }
      }
      if (states.has('sources.mediaStatusChanged')) {
        for (const name of namesFor('sources.mediaStatusChanged')) {
          const result = await this.send('GetMediaInputStatus', { inputName: name })
          if (result.ok && typeof result.data?.mediaState === 'string') this.mediaPlaying.set(name, result.data.mediaState === 'OBS_MEDIA_STATE_PLAYING')
        }
      }
      if (states.has('filters.visibilityChanged')) {
        for (const entry of entries.filter((e) => e.led === 'filters.visibilityChanged' && e.target.name && e.target.filter)) {
          const result = await this.send('GetSourceFilter', { sourceName: entry.target.name, filterName: entry.target.filter })
          if (result.ok && typeof result.data?.filterEnabled === 'boolean') this.filters.set(filterKey(String(entry.target.name), String(entry.target.filter)), result.data.filterEnabled)
        }
      }
      if (states.has('transitions.currentChanged')) {
        const transition = await this.send('GetCurrentSceneTransition')
        if (transition.ok && typeof transition.data?.transitionName === 'string') this.currentTransition = transition.data.transitionName
      }
      if (states.has('profiles.changed')) {
        const profiles = await this.send('GetProfileList')
        if (profiles.ok && typeof profiles.data?.currentProfileName === 'string') this.currentProfile = profiles.data.currentProfileName
      }
      if (states.has('collections.changed')) {
        const collections = await this.send('GetSceneCollectionList')
        if (collections.ok && typeof collections.data?.currentSceneCollectionName === 'string') this.currentCollection = collections.data.currentSceneCollectionName
      }
      if (this.owner && this.connected) this.apply(true)
    } finally {
      this.refreshing = false
    }
  }

  onDisconnected(): void {
    this.connected = false
    this.lastSent.clear()
    this.clearFlashes()
    this.lastIgnored = 'OBS is not connected'
  }

  /** One OBS event, from the service's subscription. */
  onEvent(event: ObsEventMessage): void {
    const data = event.eventData || {}
    switch (event.eventType) {
      case 'InputMuteStateChanged':
        if (typeof data.inputName === 'string') this.muted.set(data.inputName, Boolean(data.inputMuted))
        this.apply(false)
        return
      case 'InputAudioMonitorTypeChanged':
        if (typeof data.inputName === 'string' && typeof data.monitorType === 'string') {
          this.monitorOn.set(data.inputName, data.monitorType !== 'OBS_MONITORING_TYPE_NONE')
        }
        this.apply(false)
        return
      case 'CurrentProgramSceneChanged':
        if (typeof data.sceneName === 'string') this.programScene = data.sceneName
        this.apply(false)
        return
      case 'CurrentPreviewSceneChanged':
        if (typeof data.sceneName === 'string') this.previewScene = data.sceneName
        this.apply(false)
        return
      case 'RecordStateChanged': {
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
      case 'StreamStateChanged':
        this.streaming = Boolean(data.outputActive)
        this.apply(false)
        return
      case 'VirtualcamStateChanged':
        this.virtualCam = Boolean(data.outputActive)
        this.apply(false)
        return
      case 'ReplayBufferStateChanged':
        this.replayBuffer = Boolean(data.outputActive)
        this.apply(false)
        return
      case 'ReplayBufferSaved':
        this.flash('replaybuffer.saved')
        return
      case 'StudioModeStateChanged':
        this.studioMode = Boolean(data.studioModeEnabled)
        this.apply(false)
        return
      case 'SceneItemEnableStateChanged':
        if (typeof data.sceneName === 'string' && data.sceneItemId !== undefined) {
          this.sceneItems.set(itemKey(data.sceneName, data.sceneItemId), Boolean(data.sceneItemEnabled))
        }
        this.apply(false)
        return
      case 'SceneItemLockStateChanged':
        if (typeof data.sceneName === 'string' && data.sceneItemId !== undefined) {
          this.sceneItemsLocked.set(itemKey(data.sceneName, data.sceneItemId), Boolean(data.sceneItemLocked))
        }
        this.apply(false)
        return
      case 'SourceFilterEnableStateChanged':
        if (typeof data.sourceName === 'string' && typeof data.filterName === 'string') {
          this.filters.set(filterKey(data.sourceName, data.filterName), Boolean(data.filterEnabled))
        }
        this.apply(false)
        return
      case 'MediaInputPlaybackStarted':
        if (typeof data.inputName === 'string') this.mediaPlaying.set(data.inputName, true)
        this.apply(false)
        return
      case 'MediaInputPlaybackEnded':
        if (typeof data.inputName === 'string') this.mediaPlaying.set(data.inputName, false)
        this.apply(false)
        return
      case 'MediaInputActionTriggered': {
        if (typeof data.inputName !== 'string') return
        const action = String(data.mediaAction || '')
        if (/MEDIA_INPUT_ACTION_(PLAY|RESTART|NEXT|PREVIOUS)$/.test(action)) this.mediaPlaying.set(data.inputName, true)
        else if (/MEDIA_INPUT_ACTION_(PAUSE|STOP)$/.test(action)) this.mediaPlaying.set(data.inputName, false)
        this.apply(false)
        return
      }
      case 'CurrentSceneTransitionChanged':
        if (typeof data.transitionName === 'string') this.currentTransition = data.transitionName
        this.apply(false)
        return
      case 'CurrentProfileChanged':
        if (typeof data.profileName === 'string') this.currentProfile = data.profileName
        this.apply(false)
        return
      case 'CurrentSceneCollectionChanged':
        if (typeof data.sceneCollectionName === 'string') this.currentCollection = data.sceneCollectionName
        this.apply(false)
        return
      case 'ScreenshotSaved':
        this.flash('scenes.screenshotTaken')
        return
      case 'InputVolumeChanged':
        // Observed and counted; the faders have no motors and an LED cannot show a
        // level, so a volume change paints nothing.
        this.volumeEvents += 1
        return
      case 'Exiting':
        this.lastIgnored = 'OBS is exiting'
    }
  }

  /** The button and keypad controls whose LED the bridge owns. */
  private feedbackControls(): Array<{ control: string; binding: ObsBinding }> {
    const out: Array<{ control: string; binding: ObsBinding }> = []
    for (const binding of this.mapping.bindings) {
      const kind = controlKind(binding.control)
      if (kind !== 'button' && kind !== 'key') continue
      if (!ledStateOf(binding)) continue
      out.push({ control: binding.control, binding })
    }
    return out
  }

  private clearFlashes(): void {
    for (const timer of this.flashes.values()) clearTimeout(timer)
    this.flashes.clear()
  }

  private emit(control: string, desired: boolean, reason: string): void {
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

  /** A momentary output: light the LED, then clear it a moment later. */
  private flash(led: string): void {
    if (!this.owner || !this.connected) return
    for (const { control, binding } of this.feedbackControls()) {
      if (ledStateOf(binding) !== led) continue
      this.lastSent.set(control, true)
      this.emit(control, true, led === 'replaybuffer.saved' ? 'replay buffer saved' : 'screenshot taken')
      const previous = this.flashes.get(control)
      if (previous) clearTimeout(previous)
      const timer = setTimeout(() => {
        this.flashes.delete(control)
        if (!this.owner || !this.connected) return
        this.lastSent.set(control, false)
        this.emit(control, false, led === 'replaybuffer.saved' ? 'replay buffer saved (flash off)' : 'screenshot taken (flash off)')
      }, 350)
      this.flashes.set(control, timer)
    }
  }

  /** The boolean a binding's LED should show right now, or null when the state is unknown. */
  private desiredFor(binding: ObsBinding): { desired: boolean | null; reason: string } {
    const led = ledStateOf(binding)
    const target = ledTargetOf(binding) || {}
    switch (led) {
      case 'sources.muteChanged': {
        const name = target.name
        if (!name || !this.muted.has(name)) return { desired: null, reason: '' }
        const muted = Boolean(this.muted.get(name))
        return { desired: muted, reason: `source ${name} ${muted ? 'muted' : 'unmuted'}` }
      }
      case 'scenes.statusChange':
      case 'scenes.switched': {
        const name = target.name
        if (!this.programScene || !name) return { desired: null, reason: '' }
        const live = this.programScene === name
        return { desired: live, reason: live ? `program scene is ${name}` : `program scene is ${this.programScene}` }
      }
      case 'studiomode.previewSceneChanged': {
        const name = target.name
        if (!this.previewScene || !name) return { desired: null, reason: '' }
        const live = this.previewScene === name
        return { desired: live, reason: live ? `preview scene is ${name}` : `preview scene is ${this.previewScene}` }
      }
      case 'recording.statusChanged':
        if (this.recording === null) return { desired: null, reason: '' }
        return { desired: this.recording, reason: `recording ${this.recording ? 'on' : 'off'}` }
      case 'recording.pauseChanged':
        if (this.recordingPaused === null) return { desired: null, reason: '' }
        return { desired: this.recordingPaused, reason: `recording ${this.recordingPaused ? 'paused' : 'not paused'}` }
      case 'streaming.statusChanged':
        if (this.streaming === null) return { desired: null, reason: '' }
        return { desired: this.streaming, reason: `streaming ${this.streaming ? 'on' : 'off'}` }
      case 'virtualcam.statusChanged':
        if (this.virtualCam === null) return { desired: null, reason: '' }
        return { desired: this.virtualCam, reason: `virtual camera ${this.virtualCam ? 'on' : 'off'}` }
      case 'replaybuffer.statusChanged':
        if (this.replayBuffer === null) return { desired: null, reason: '' }
        return { desired: this.replayBuffer, reason: `replay buffer ${this.replayBuffer ? 'active' : 'inactive'}` }
      case 'studiomode.statusChanged':
        if (this.studioMode === null) return { desired: null, reason: '' }
        return { desired: this.studioMode, reason: `studio mode ${this.studioMode ? 'on' : 'off'}` }
      case 'sceneitems.visibilityChanged': {
        if (!target.name || target.itemId === undefined || target.itemId === null) return { desired: null, reason: '' }
        const key = itemKey(String(target.name), target.itemId)
        if (!this.sceneItems.has(key)) return { desired: null, reason: '' }
        const visible = Boolean(this.sceneItems.get(key))
        return { desired: visible, reason: `scene item ${target.name}#${target.itemId} ${visible ? 'visible' : 'hidden'}` }
      }
      case 'sceneitems.locked': {
        if (!target.name || target.itemId === undefined || target.itemId === null) return { desired: null, reason: '' }
        const key = itemKey(String(target.name), target.itemId)
        if (!this.sceneItemsLocked.has(key)) return { desired: null, reason: '' }
        const locked = Boolean(this.sceneItemsLocked.get(key))
        return { desired: locked, reason: `scene item ${target.name}#${target.itemId} ${locked ? 'locked' : 'unlocked'}` }
      }
      case 'sources.monitorChanged': {
        const name = target.name
        if (!name || !this.monitorOn.has(name)) return { desired: null, reason: '' }
        const on = Boolean(this.monitorOn.get(name))
        return { desired: on, reason: `source ${name} monitoring ${on ? 'on' : 'off'}` }
      }
      case 'sources.mediaStatusChanged': {
        const name = target.name
        if (!name || !this.mediaPlaying.has(name)) return { desired: null, reason: '' }
        const playing = Boolean(this.mediaPlaying.get(name))
        return { desired: playing, reason: `source ${name} ${playing ? 'playing' : 'not playing'}` }
      }
      case 'filters.visibilityChanged': {
        if (!target.name || !target.filter) return { desired: null, reason: '' }
        const key = filterKey(String(target.name), String(target.filter))
        if (!this.filters.has(key)) return { desired: null, reason: '' }
        const enabled = Boolean(this.filters.get(key))
        return { desired: enabled, reason: `filter ${target.filter} on ${target.name} ${enabled ? 'enabled' : 'disabled'}` }
      }
      case 'transitions.currentChanged': {
        if (!this.currentTransition || !target.name) return { desired: null, reason: '' }
        const current = this.currentTransition === target.name
        return { desired: current, reason: current ? `current transition is ${target.name}` : `current transition is ${this.currentTransition}` }
      }
      case 'profiles.changed': {
        if (!this.currentProfile || !target.name) return { desired: null, reason: '' }
        const current = this.currentProfile === target.name
        return { desired: current, reason: current ? `current profile is ${target.name}` : `current profile is ${this.currentProfile}` }
      }
      case 'collections.changed': {
        if (!this.currentCollection || !target.name) return { desired: null, reason: '' }
        const current = this.currentCollection === target.name
        return { desired: current, reason: current ? `current collection is ${target.name}` : `current collection is ${this.currentCollection}` }
      }
      default:
        // momentary outputs are driven by flash(), not by a steady state
        return { desired: null, reason: '' }
    }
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
      this.emit(control, desired, reason)
    }
  }
}

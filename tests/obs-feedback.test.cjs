// A3 — feedback: what the deck is told to show, from OBS's state and events.
//
// The engine decides; the deck's MIDI output is the renderer's. This suite drives
// the engine directly with a fake OBS (responses + events) and asserts the exact
// notes it asks for, that it never paints an unknown state, that it does not
// repeat an unchanged state, that an event for another source or scene changes
// nothing, and that MIDI mode gets no feedback at all.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-feedback-'))
  const entry = path.join(dir, 'entry.ts')
  fs.writeFileSync(
    entry,
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/main/obs-feedback.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-mapping.ts'))}`,
    ].join('\n'),
  )
  const outfile = path.join(dir, 'bundle.cjs')
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
  return require(outfile)
}

const MAPPING = {
  bindings: [
    { control: 'fader.0', action: 'sources.volume', target: { name: 'Music' } },
    { control: 'button.0', action: 'sources.mute', target: { name: 'Music' } },
    { control: 'button.1', action: 'sources.mute', target: { name: 'Mic' } },
    { control: 'button.2', action: 'replaybuffer.save' },
    { control: 'key.0', action: 'scenes.switch', target: { name: 'Lobby' } },
    { control: 'key.1', action: 'scenes.switch', target: { name: 'Game' } },
    { control: 'key.2', action: 'sources.mute', target: { name: 'Music' } },
    { control: 'key.3', action: 'sources.volume', target: { name: 'Music' } },
  ],
}

function makeHarness(T, options = {}) {
  // The fake OBS's own state: events in the test mutate it exactly as OBS would, so a
  // reconnect that re-reads it sees what happened while the link was down.
  const obs = {
    mutes: { Music: false, Mic: false, ...(options.mutes || {}) },
    programScene: options.programScene ?? 'Game',
    previewScene: 'Game',
    recording: false,
    recordingPaused: false,
    streaming: false,
    virtualCam: false,
    studioMode: false,
    // null = OBS answers 604 (replay buffer not running at all)
    replayBuffer: null,
    sceneItems: { ['Game\u00007']: true },
    sceneItemsLocked: { ['Game\u00007']: false },
    filters: { ['Music\u0000Compressor']: false },
    monitor: { Music: 'OBS_MONITORING_TYPE_NONE' },
    media: { Music: 'OBS_MEDIA_STATE_STOPPED' },
    transition: 'Fade',
    profile: 'Untitled',
    collection: 'Main',
  }
  const calls = []
  const notes = []
  const feedback = new T.ObsFeedback({
    send: async (requestType, requestData) => {
      calls.push({ requestType, requestData })
      if (options.failing && options.failing.includes(requestData?.inputName)) return { ok: false, code: 600, comment: 'No source', data: null }
      if (requestType === 'GetInputMute') return { ok: true, code: 100, comment: null, data: { inputMuted: Boolean(obs.mutes[requestData?.inputName]) } }
      if (requestType === 'GetCurrentProgramScene') return { ok: true, code: 100, comment: null, data: { currentProgramSceneName: obs.programScene } }
      if (requestType === 'GetRecordStatus') return { ok: true, code: 100, comment: null, data: { outputActive: obs.recording, outputPaused: obs.recordingPaused } }
      if (requestType === 'GetStreamStatus') return { ok: true, code: 100, comment: null, data: { outputActive: obs.streaming } }
      if (requestType === 'GetReplayBufferStatus') {
        if (obs.replayBuffer === null) return { ok: false, code: 604, comment: 'The replay buffer is not active.', data: null }
        return { ok: true, code: 100, comment: null, data: { outputActive: obs.replayBuffer } }
      }
      if (requestType === 'GetVirtualCamStatus') return { ok: true, code: 100, comment: null, data: { outputActive: obs.virtualCam } }
      if (requestType === 'GetStudioModeEnabled') return { ok: true, code: 100, comment: null, data: { studioModeEnabled: obs.studioMode } }
      if (requestType === 'GetCurrentPreviewScene') return { ok: true, code: 100, comment: null, data: { sceneName: obs.previewScene } }
      if (requestType === 'GetSceneItemEnabled') {
        const key = `${requestData.sceneName}\u0000${requestData.sceneItemId}`
        if (!(key in obs.sceneItems)) return { ok: false, code: 600, comment: 'No scene item', data: null }
        return { ok: true, code: 100, comment: null, data: { sceneItemEnabled: obs.sceneItems[key] } }
      }
      if (requestType === 'GetSceneItemLocked') {
        const key = `${requestData.sceneName}\u0000${requestData.sceneItemId}`
        if (!(key in obs.sceneItemsLocked)) return { ok: false, code: 600, comment: 'No scene item', data: null }
        return { ok: true, code: 100, comment: null, data: { sceneItemLocked: obs.sceneItemsLocked[key] } }
      }
      if (requestType === 'GetInputAudioMonitorType') return { ok: true, code: 100, comment: null, data: { monitorType: obs.monitor[requestData.inputName] || 'OBS_MONITORING_TYPE_NONE' } }
      if (requestType === 'GetMediaInputStatus') return { ok: true, code: 100, comment: null, data: { mediaState: obs.media[requestData.inputName] || 'OBS_MEDIA_STATE_NONE' } }
      if (requestType === 'GetSourceFilter') {
        const key = `${requestData.sourceName}\u0000${requestData.filterName}`
        if (!(key in obs.filters)) return { ok: false, code: 600, comment: 'No filter', data: null }
        return { ok: true, code: 100, comment: null, data: { filterEnabled: obs.filters[key] } }
      }
      if (requestType === 'GetCurrentSceneTransition') return { ok: true, code: 100, comment: null, data: { transitionName: obs.transition } }
      if (requestType === 'GetProfileList') return { ok: true, code: 100, comment: null, data: { currentProfileName: obs.profile } }
      if (requestType === 'GetSceneCollectionList') return { ok: true, code: 100, comment: null, data: { currentSceneCollectionName: obs.collection } }
      return { ok: false, code: 204, comment: 'not handled by the fake', data: null }
    },
    emitNote: (note) => notes.push(note),
  })
  return { feedback, calls, notes, obs }
}

const noteFor = (notes, control) => notes.filter((note) => note.control === control).map((note) => note.velocity)

async function main() {
  const T = await load()

  // 1. MIDI mode owns the deck: the engine reads nothing and sends nothing -----------------
  {
    const { feedback, calls, notes } = makeHarness(T)
    feedback.setMapping(MAPPING)
    feedback.setOwner(true)
    feedback.setOwner(false) // handing ownership to the plugin, as a switch to MIDI does
    await feedback.onConnected()
    assert.strictEqual(calls.length, 0, 'not the owner: no requests for state')
    assert.strictEqual(notes.length, 0, 'not the owner: no feedback notes')
    feedback.onEvent({ eventType: 'CurrentProgramSceneChanged', eventIntent: 4, eventData: { sceneName: 'Lobby' } })
    assert.strictEqual(notes.length, 0, 'not the owner: events are ignored')
    assert.strictEqual(feedback.getStatus().owner, false)
    assert.match(feedback.getStatus().lastIgnored, /obs-midi-mg/)
  }

  // 2. On connect: read each tracked source once, the program scene, then paint -------------
  {
    const { feedback, calls, notes, obs } = makeHarness(T)
    feedback.setOwner(true)
    feedback.setMapping(MAPPING)
    await feedback.onConnected()

    const muteReads = calls.filter((call) => call.requestType === 'GetInputMute').map((call) => call.requestData.inputName)
    assert.deepStrictEqual(muteReads.sort(), ['Mic', 'Music'], 'one GetInputMute per distinct tracked source — Music is tracked by two controls but read once')
    assert.strictEqual(calls.filter((call) => call.requestType === 'GetCurrentProgramScene').length, 1, 'the program scene is read once')
    assert.strictEqual(calls.filter((call) => call.requestType === 'GetInputVolume').length, 0, 'volume is not read: there is nothing on the deck to show it')

    // Controlled: button.0, button.1, key.0, key.1, key.2 (5). Not fader.0, not key.3 (volume), not button.2 (replay buffer).
    assert.strictEqual(notes.length, 5, 'one note per controlled button or key, nothing for faders or non-feedback actions')
    assert.deepStrictEqual(noteFor(notes, 'button.0'), [0], 'Music is unmuted: button 1 lamp off')
    assert.deepStrictEqual(noteFor(notes, 'button.1'), [0], 'Mic is unmuted: button 2 lamp off')
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [0], 'Lobby is not the program scene: its key is off')
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [127], 'Game is the program scene: its key is on')
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [0], 'a key bound to a mute follows the same state as the button')
    assert.deepStrictEqual(noteFor(notes, 'fader.0'), [], 'a fader has no lamp to drive')
    assert.ok(notes.every((note) => note.velocity === 0 || note.velocity === 127), 'feedback velocity is the deck\'s boolean rule: 127 on, 0 off')
    assert.match(notes.find((note) => note.control === 'button.0').reason, /Music unmuted/)
    assert.match(notes.find((note) => note.control === 'key.1').reason, /program scene is Game/)

    const status = feedback.getStatus()
    assert.strictEqual(status.owner, true)
    assert.strictEqual(status.connected, true)
    assert.strictEqual(status.controlled, 5)
    assert.strictEqual(status.notesSent, 5)
    assert.strictEqual(status.programScene, 'Game')
    assert.deepStrictEqual(status.muted, { Music: false, Mic: false })
    assert.strictEqual(status.lastNote.control, 'key.2')

    // 3. Unchanged state sends nothing ------------------------------------------------------
    notes.length = 0
    feedback.onEvent({ eventType: 'InputMuteStateChanged', eventIntent: 8, eventData: { inputName: 'Music', inputMuted: false } })
    assert.strictEqual(notes.length, 0, 'a mute event that says what we already told the deck sends nothing')
    feedback.onEvent({ eventType: 'CurrentProgramSceneChanged', eventIntent: 2, eventData: { sceneName: 'Game' } })
    assert.strictEqual(notes.length, 0, 'a program change to the same scene sends nothing')

    // 4. A mute change: the button and the key bound to that source both follow ----------------
    feedback.onEvent({ eventType: 'InputMuteStateChanged', eventIntent: 8, eventData: { inputName: 'Music', inputMuted: true } })
    assert.deepStrictEqual(noteFor(notes, 'button.0'), [127])
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [127])
    assert.strictEqual(notes.length, 2, 'only the two controls bound to Music: not Mic\'s button, not anything else')
    assert.strictEqual(notes.find((note) => note.control === 'button.0').reason, 'source Music muted')

    notes.length = 0
    feedback.onEvent({ eventType: 'InputMuteStateChanged', eventIntent: 8, eventData: { inputName: 'Music', inputMuted: false } })
    assert.deepStrictEqual(noteFor(notes, 'button.0'), [0])
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [0])
    assert.strictEqual(notes.length, 2, 'unmuting flips the same two back')

    notes.length = 0
    feedback.onEvent({ eventType: 'InputMuteStateChanged', eventIntent: 8, eventData: { inputName: 'SomeOtherSource', inputMuted: true } })
    assert.strictEqual(notes.length, 0, 'a source nobody is bound to changes nothing on the deck')

    // 5. One comparison per program change: the new scene's key on, the old one off ------------
    notes.length = 0
    feedback.onEvent({ eventType: 'CurrentProgramSceneChanged', eventIntent: 2, eventData: { sceneName: 'Lobby' } })
    assert.strictEqual(notes.length, 2, 'exactly the two scene keys bound: the new one and the old one')
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [127], 'Lobby is live now')
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [0], 'Game is no longer live')
    notes.length = 0
    feedback.onEvent({ eventType: 'CurrentProgramSceneChanged', eventIntent: 2, eventData: { sceneName: 'UnboundScene' } })
    assert.strictEqual(notes.length, 1, 'a change to an unbound scene still switches the one bound key off')
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [0])

    // 6. Volume events are observed and counted, never painted onto the deck -------------------
    notes.length = 0
    const before = feedback.getStatus().volumeEvents
    feedback.onEvent({ eventType: 'InputVolumeChanged', eventIntent: 8, eventData: { inputName: 'Music', inputVolumeDb: -12.5 } })
    feedback.onEvent({ eventType: 'InputVolumeChanged', eventIntent: 8, eventData: { inputName: 'Music', inputVolumeDb: -9 } })
    assert.strictEqual(feedback.getStatus().volumeEvents, before + 2, 'volume events are counted')
    assert.strictEqual(notes.length, 0, 'the faders have no motors; a volume event sends the deck nothing')

    // 7. Ownership moves: MIDI mode silences it, WebSocket mode repaints from what is known ----
    feedback.setOwner(false)
    notes.length = 0
    feedback.onEvent({ eventType: 'InputMuteStateChanged', eventIntent: 8, eventData: { inputName: 'Music', inputMuted: true } })
    assert.strictEqual(notes.length, 0, 'ownership handed to MIDI: no notes from the bridge')
    assert.strictEqual(feedback.getStatus().muted.Music, true, 'but the state is still tracked, ready for the hand-back')
    feedback.setOwner(true)
    assert.strictEqual(notes.length, 5, 'switching to WebSocket repaints all five controlled controls from the known state')
    assert.deepStrictEqual(noteFor(notes, 'button.0'), [127], 'Music is muted: its lamp is on')
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [127])
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [0], 'the scene key repaints with its current state too')
    assert.deepStrictEqual(noteFor(notes, 'button.1'), [0])

    // 8. Reconnect: state is re-read and every controlled control is repainted, changed or not -
    notes.length = 0
    feedback.onDisconnected()
    obs.mutes.Mic = true
    feedback.onEvent({ eventType: 'InputMuteStateChanged', eventIntent: 8, eventData: { inputName: 'Mic', inputMuted: true } })
    assert.strictEqual(notes.length, 0, 'disconnected: nothing is painted')
    const readsBefore = calls.length
    await feedback.onConnected()
    assert.ok(calls.length > readsBefore, 'a new session re-reads the mute state and the program scene')
    assert.ok(noteFor(notes, 'button.1').includes(127), 'Mic is muted now: its lamp is on after the reconnect')
    assert.ok(notes.filter((note) => note.control === 'button.0').length >= 1, 'unchanged controls are repainted too, because the deck may have restarted')
  }

  // 9. A state that could not be read is left alone, never guessed -------------------------------
  {
    const { feedback, notes, obs } = makeHarness(T, { failing: ['Mic'] })
    feedback.setOwner(true)
    feedback.setMapping({ bindings: [{ control: 'button.1', action: 'sources.mute', target: { name: 'Mic' } }] })
    await feedback.onConnected()
    assert.strictEqual(notes.length, 0, 'GetInputMute failed for Mic: the lamp stays unknown rather than being told "unmuted"')
    feedback.onEvent({ eventType: 'InputMuteStateChanged', eventIntent: 8, eventData: { inputName: 'Mic', inputMuted: true } })
    assert.deepStrictEqual(noteFor(notes, 'button.1'), [127], 'the event supplies the state the read could not')
    void obs
  }

  // 9b. The mapping usually arrives after the session connected (it lives in the renderer):
  //     a mapping set on a live session must read the state itself and paint ---------------------
  {
    const { feedback, notes, obs, calls } = makeHarness(T, { mutes: { Music: true, Mic: false } })
    feedback.setOwner(true)
    await feedback.onConnected()
    assert.strictEqual(notes.length, 0, 'connected with no mapping yet: nothing to paint')
    calls.length = 0
    feedback.setMapping({ bindings: [{ control: 'button.0', action: 'sources.mute', target: { name: 'Music' } }, { control: 'key.0', action: 'scenes.switch', target: { name: 'Game' } }] })
    assert.strictEqual(notes.length, 0, 'the paint is asynchronous (it reads OBS first)')
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(calls.some((call) => call.requestType === 'GetInputMute' && call.requestData.inputName === 'Music'), 'the new mapping reads the mute state it needs')
    const painted = Object.fromEntries(notes.map((note) => [note.control, note.velocity]))
    assert.deepStrictEqual(painted, { 'button.0': 127, 'key.0': 127 }, 'Music is muted and Game is the program scene: both light, without waiting for an event')
    void obs
  }

  // 9c. The other boolean states a lamp can show: recording, pause, streaming, replay buffer,
  //     and a binding whose lamp shows a different state from its own action ------------------
  {
    const { feedback, notes, obs, calls } = makeHarness(T)
    feedback.setOwner(true)
    feedback.setMapping({
      bindings: [
        { control: 'key.0', action: 'recording.status' },
        { control: 'key.1', action: 'recording.pause' },
        { control: 'key.2', action: 'replaybuffer.save', lamp: 'replaybuffer.status' },
        { control: 'key.3', action: 'streaming.status' },
        { control: 'key.4', action: 'sources.mute', target: { name: 'Music' }, lamp: 'streaming.status' },
        { control: 'key.5', action: 'hotkeys.trigger', target: { name: 'Some hotkey' } },
      ],
    })
    await feedback.onConnected()
    assert.deepStrictEqual(calls.filter((c) => c.requestType === 'GetRecordStatus').length, 1, 'recording state is read once for status and pause together')
    assert.ok(calls.some((c) => c.requestType === 'GetStreamStatus'), 'streaming state is read')
    assert.ok(calls.some((c) => c.requestType === 'GetReplayBufferStatus'), 'replay buffer state is read')
    assert.strictEqual(calls.filter((c) => c.requestType === 'GetInputMute').length, 0, 'no mute-bound control: no mute reads')
    assert.strictEqual(notes.length, 5, 'five controlled keys (key.5 is a hotkey trigger: no state, no note)')
    assert.ok(notes.every((n) => n.velocity === 0), 'everything is off at start; 604 counts as "replay buffer inactive"')
    const status = feedback.getStatus()
    assert.strictEqual(status.recording, false)
    assert.strictEqual(status.streaming, false)
    assert.strictEqual(status.replayBuffer, false)
    assert.strictEqual(status.controlled, 5)

    // Record: active → key.0 on; paused → key.1 on; stopped → both off.
    notes.length = 0
    obs.recording = true
    feedback.onEvent({ eventType: 'RecordStateChanged', eventIntent: 2, eventData: { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' } })
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [127], 'recording on lights the recording key')
    assert.match(notes.find((n) => n.control === 'key.0').reason, /recording on/)
    notes.length = 0
    // Measured on OBS 33.0.3 / obs-websocket 5.7.6: while paused OBS reports
    // outputActive=false with outputState PAUSED. The recording key must stay lit.
    obs.recordingPaused = true
    feedback.onEvent({ eventType: 'RecordStateChanged', eventIntent: 2, eventData: { outputActive: false, outputState: 'OBS_WEBSOCKET_OUTPUT_PAUSED' } })
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [127], 'paused lights the pause key')
    assert.strictEqual(notes.length, 1, 'only the pause key changed: the recording key stays lit even though OBS says outputActive=false')
    assert.strictEqual(feedback.getStatus().recording, true, 'a paused recording is still a recording')
    assert.strictEqual(feedback.getStatus().recordingPaused, true)
    notes.length = 0
    obs.recordingPaused = false
    feedback.onEvent({ eventType: 'RecordStateChanged', eventIntent: 2, eventData: { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_RESUMED' } })
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [0], 'resuming clears the pause key')
    assert.strictEqual(notes.length, 1, 'and leaves the recording key lit')
    notes.length = 0
    obs.recording = false
    feedback.onEvent({ eventType: 'RecordStateChanged', eventIntent: 2, eventData: { outputActive: false, outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPED' } })
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [0], 'stopping clears the recording key')
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [], 'the pause key was already off after resume: nothing to resend')

    // Streaming: key.3 follows it; key.4 names streaming as its lamp even though it toggles a mute.
    notes.length = 0
    feedback.onEvent({ eventType: 'StreamStateChanged', eventIntent: 2, eventData: { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' } })
    assert.deepStrictEqual(noteFor(notes, 'key.3'), [127])
    assert.deepStrictEqual(noteFor(notes, 'key.4'), [127], 'a lamp override follows the named state, not the bound action')
    assert.match(notes.find((n) => n.control === 'key.4').reason, /streaming on/)
    assert.strictEqual(notes.length, 2)

    // Replay buffer: key.2 saves it (no state of its own) but its lamp shows the buffer's running state.
    notes.length = 0
    feedback.onEvent({ eventType: 'ReplayBufferStateChanged', eventIntent: 2, eventData: { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' } })
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [127], 'the save key lights while the buffer is running')
    assert.match(notes.find((n) => n.control === 'key.2').reason, /replay buffer active/)
    notes.length = 0
    feedback.onEvent({ eventType: 'ReplayBufferStateChanged', eventIntent: 2, eventData: { outputActive: false, outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPED' } })
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [0])

    // A replay buffer already running when the session connects reads true (not 604).
    notes.length = 0
    obs.replayBuffer = true
    obs.recording = true
    obs.streaming = true
    await feedback.onConnected()
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [127])
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [127])
    assert.deepStrictEqual(noteFor(notes, 'key.3'), [127])
    assert.deepStrictEqual(noteFor(notes, 'key.4'), [127])
  }

  // 9d. The full LED catalogue: every output row the deck can show, each with its own target --
  {
    const { feedback, notes, obs, calls } = makeHarness(T)
    feedback.setOwner(true)
    feedback.setMapping({
      bindings: [
        { control: 'key.0', action: 'streaming.status', lamp: 'sources.mediaStatusChanged', lampTarget: { name: 'Music' } },
        { control: 'key.1', action: 'scenes.switch', target: { name: 'Game' }, lamp: 'filters.visibilityChanged', lampTarget: { name: 'Music', filter: 'Compressor' } },
        { control: 'key.2', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'sceneitems.visibilityChanged', lampTarget: { name: 'Game', itemId: 7 } },
        { control: 'key.3', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'sceneitems.locked', lampTarget: { name: 'Game', itemId: 7 } },
        { control: 'key.4', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'sources.monitorChanged', lampTarget: { name: 'Music' } },
        { control: 'key.5', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'transitions.currentChanged', lampTarget: { name: 'Fade' } },
        { control: 'key.6', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'profiles.changed', lampTarget: { name: 'Untitled' } },
        { control: 'key.7', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'collections.changed', lampTarget: { name: 'Main' } },
        { control: 'key.8', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'replaybuffer.saved' },
        { control: 'key.9', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'studiomode.statusChanged' },
        { control: 'key.10', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'studiomode.previewSceneChanged', lampTarget: { name: 'Lobby' } },
        { control: 'key.11', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'virtualcam.statusChanged' },
        { control: 'key.12', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'scenes.screenshotTaken' },
        { control: 'key.13', action: 'hotkeys.trigger', target: { name: 'x' }, lamp: 'sceneitems.visibilityChanged', lampTarget: { name: 'Nowhere', itemId: 99 } },
        { control: 'button.0', action: 'sources.volume', target: { name: 'Music' } },
      ],
    })
    await feedback.onConnected()
    const read = (type) => calls.filter((c) => c.requestType === type)
    assert.strictEqual(read('GetVirtualCamStatus').length, 1, 'virtual camera state is read once')
    assert.strictEqual(read('GetStudioModeEnabled').length, 1, 'studio mode state is read once')
    assert.strictEqual(read('GetCurrentPreviewScene').length, 1, 'preview scene is read for the one LED that shows it')
    assert.ok(read('GetSceneItemEnabled').length >= 2, 'scene item visibility is read per bound item')
    assert.ok(read('GetSourceFilter').some((c) => c.requestData.filterName === 'Compressor'), 'filter visibility is read for the bound filter')
    assert.strictEqual(read('GetInputMute').length, 0, 'no mute LED is bound: no mute reads')

    // Initial paint: states that are known light; momentary stay silent; the unknown item stays dark.
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [0], 'media stopped: dark')
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [0], 'filter disabled: dark')
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [127], 'scene item visible: lit')
    assert.deepStrictEqual(noteFor(notes, 'key.3'), [0], 'scene item unlocked: dark')
    assert.deepStrictEqual(noteFor(notes, 'key.4'), [0], 'monitoring off: dark')
    assert.deepStrictEqual(noteFor(notes, 'key.5'), [127], 'current transition is Fade: lit')
    assert.deepStrictEqual(noteFor(notes, 'key.6'), [127], 'current profile is Untitled: lit')
    assert.deepStrictEqual(noteFor(notes, 'key.7'), [127], 'current collection is Main: lit')
    assert.deepStrictEqual(noteFor(notes, 'key.8'), [], 'a momentary LED has no steady state: no note on paint')
    assert.deepStrictEqual(noteFor(notes, 'key.9'), [0], 'studio mode off: dark')
    assert.deepStrictEqual(noteFor(notes, 'key.10'), [0], 'preview scene is Game, LED names Lobby: dark')
    assert.deepStrictEqual(noteFor(notes, 'key.11'), [0], 'virtual camera off: dark')
    assert.deepStrictEqual(noteFor(notes, 'key.12'), [], 'screenshot momentary: no paint')
    assert.deepStrictEqual(noteFor(notes, 'key.13'), [], 'the scene item could not be read: LED stays unknown, never guessed')
    assert.deepStrictEqual(noteFor(notes, 'button.0'), [], 'a button with a volume action has no LED state')

    // Events move the LEDs.
    notes.length = 0
    feedback.onEvent({ eventType: 'MediaInputPlaybackStarted', eventIntent: 8, eventData: { inputName: 'Music' } })
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [127], 'media playing: LED on')
    notes.length = 0
    feedback.onEvent({ eventType: 'MediaInputPlaybackEnded', eventIntent: 8, eventData: { inputName: 'Music' } })
    assert.deepStrictEqual(noteFor(notes, 'key.0'), [0], 'media ended: LED off')
    notes.length = 0
    feedback.onEvent({ eventType: 'SourceFilterEnableStateChanged', eventIntent: 8, eventData: { sourceName: 'Music', filterName: 'Compressor', filterEnabled: true } })
    assert.deepStrictEqual(noteFor(notes, 'key.1'), [127], 'filter enabled: LED on')
    assert.match(notes[0].reason, /filter Compressor on Music enabled/)
    notes.length = 0
    feedback.onEvent({ eventType: 'SceneItemEnableStateChanged', eventIntent: 8, eventData: { sceneName: 'Game', sceneItemId: 7, sceneItemEnabled: false } })
    assert.deepStrictEqual(noteFor(notes, 'key.2'), [0], 'scene item hidden: LED off')
    feedback.onEvent({ eventType: 'SceneItemLockStateChanged', eventIntent: 8, eventData: { sceneName: 'Game', sceneItemId: 7, sceneItemLocked: true } })
    assert.deepStrictEqual(noteFor(notes, 'key.3'), [127], 'scene item locked: LED on')
    notes.length = 0
    feedback.onEvent({ eventType: 'InputAudioMonitorTypeChanged', eventIntent: 8, eventData: { inputName: 'Music', monitorType: 'OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT' } })
    assert.deepStrictEqual(noteFor(notes, 'key.4'), [127], 'monitoring on: LED on')
    notes.length = 0
    feedback.onEvent({ eventType: 'CurrentSceneTransitionChanged', eventIntent: 2, eventData: { transitionName: 'Cut' } })
    assert.deepStrictEqual(noteFor(notes, 'key.5'), [0], 'the named transition is no longer current: LED off')
    feedback.onEvent({ eventType: 'CurrentProfileChanged', eventIntent: 2, eventData: { profileName: 'Other' } })
    assert.deepStrictEqual(noteFor(notes, 'key.6'), [0])
    feedback.onEvent({ eventType: 'CurrentSceneCollectionChanged', eventIntent: 2, eventData: { sceneCollectionName: 'Other' } })
    assert.deepStrictEqual(noteFor(notes, 'key.7'), [0])
    notes.length = 0
    feedback.onEvent({ eventType: 'StudioModeStateChanged', eventIntent: 2, eventData: { studioModeEnabled: true } })
    assert.deepStrictEqual(noteFor(notes, 'key.9'), [127], 'studio mode on: LED on')
    feedback.onEvent({ eventType: 'CurrentPreviewSceneChanged', eventIntent: 2, eventData: { sceneName: 'Lobby' } })
    assert.deepStrictEqual(noteFor(notes, 'key.10'), [127], 'Lobby is the preview scene: LED on')
    notes.length = 0
    feedback.onEvent({ eventType: 'VirtualcamStateChanged', eventIntent: 2, eventData: { outputActive: true } })
    assert.deepStrictEqual(noteFor(notes, 'key.11'), [127], 'virtual camera on: LED on')

    // Momentary outputs flash: on, then off by themselves.
    notes.length = 0
    feedback.onEvent({ eventType: 'ReplayBufferSaved', eventIntent: 4, eventData: { savedReplayPath: 'x.mkv' } })
    assert.deepStrictEqual(noteFor(notes, 'key.8'), [127], 'replay saved: LED flashes on at once')
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.deepStrictEqual(noteFor(notes, 'key.8'), [127, 0], 'and clears itself afterwards')
    notes.length = 0
    feedback.onEvent({ eventType: 'ScreenshotSaved', eventIntent: 2, eventData: { savedScreenshotPath: 'x.png' } })
    assert.deepStrictEqual(noteFor(notes, 'key.12'), [127], 'screenshot taken: LED flashes on')
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.deepStrictEqual(noteFor(notes, 'key.12'), [127, 0], 'and clears')
    // A flash on the last press must not land on a control with a steady LED of the same state
    assert.strictEqual(noteFor(notes, 'key.0').length, 0, 'only controls whose LED is the momentary output flash')
    void obs
  }

  // 10. A mapping with no feedback actions sends nothing ------------------------------------------
  {
    const { feedback, notes } = makeHarness(T)
    feedback.setOwner(true)
    feedback.setMapping({ bindings: [{ control: 'fader.0', action: 'sources.volume', target: { name: 'Music' } }] })
    await feedback.onConnected()
    assert.strictEqual(notes.length, 0)
    assert.strictEqual(feedback.getStatus().controlled, 0)
  }

  console.log('OBS-FEEDBACK TEST: PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

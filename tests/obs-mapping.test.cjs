// A2 — the transport-neutral OBS mapping and its two renderings.
//
// The model is one binding per control; the catalog behind it must cover the
// 79-entry parity list row for row (this suite parses docs/PLUGIN-PARITY.md),
// every bindable action must render real op-6 requests, the MIDI profile must be
// byte-identical to 2.8.2 for a config with no bindings and carry resolved UUIDs
// for one with them, and the config revision must not move when a target changes.

const assert = require('node:assert')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { createRequire } = require('node:module')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-mapping-'))
  const bundle = async (name, contents) => {
    const entry = path.join(dir, `${name}-entry.ts`)
    fs.writeFileSync(entry, contents)
    const outfile = path.join(dir, `${name}.cjs`)
    await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
    return require(outfile)
  }
  const mapping = await bundle(
    'mapping',
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-mapping.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/main/obs-bridge.ts'))}`,
    ].join('\n'),
  )
  const profile = await bundle(
    'profile',
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/obs-profile.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/default-config.ts'))}`,
    ].join('\n'),
  )
  return { mapping, profile, esbuild, dir }
}

function parityRows() {
  // Only the one mapping table: from its header line to the first blank line after it.
  // (A2's status section further down has tables of its own.)
  const lines = fs.readFileSync(path.join(ROOT, 'docs/PLUGIN-PARITY.md'), 'utf8').split('\n')
  const start = lines.findIndex((line) => line.startsWith('| Category | Side | Plugin entry |'))
  assert.ok(start >= 0, 'docs/PLUGIN-PARITY.md has the mapping table')
  const rows = []
  for (let i = start + 2; i < lines.length && lines[i].startsWith('| '); i += 1) {
    const cells = lines[i].split('|').map((cell) => cell.trim())
    rows.push({ category: cells[1], side: cells[2], entry: cells[3], ws: cells[4] })
  }
  return rows
}

const SAMPLE_FIELD_VALUE = {
  name: 'Sample',
  filter: 'Sample filter',
  field: 'action_restart',
  itemId: 3,
  min: undefined,
  max: undefined,
}

function sampleTarget(spec, overrides = {}) {
  const target = { ...overrides }
  for (const field of spec.fields || []) {
    if (target[field.key] !== undefined) continue
    if (field.required === false || field.kind === 'number') {
      if (field.key === 'itemId') target[field.key] = 3
      continue
    }
    if (field.kind === 'choice') target[field.key] = field.choices[0].value
    else if (field.kind === 'json') target[field.key] = '{"a": 1}'
    else if (field.key === 'field') target[field.key] = spec.id === 'scenes.screenshot' ? 'C:/tmp/shot.png' : 'action_restart'
    else target[field.key] = SAMPLE_FIELD_VALUE[field.key] || 'Sample'
  }
  return target
}

async function main() {
  const { mapping: M, profile: P } = await load()

  const dual = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf8'))

  // 1. The catalog IS the parity list: 79 rows, same order, same names ---------------
  const rows = parityRows()
  assert.strictEqual(rows.length, 79, 'docs/PLUGIN-PARITY.md lists 79 entries')
  assert.strictEqual(M.OBS_ACTIONS.length, 79, 'the catalog has 79 rows')
  rows.forEach((row, index) => {
    const spec = M.OBS_ACTIONS[index]
    assert.deepStrictEqual(
      { category: spec.category, side: spec.side, entry: spec.entry },
      { category: row.category, side: row.side.toLowerCase(), entry: row.entry },
      `row ${index} matches the parity document: ${row.category} · ${row.entry}`,
    )
  })
  assert.strictEqual(new Set(M.OBS_ACTIONS.map((spec) => spec.id)).size, 79, 'every id is unique')

  const bySupport = (support) => M.OBS_ACTIONS.filter((spec) => spec.support === support)
  assert.strictEqual(bySupport('bridge').length, 36, '36 input rows are executed over WebSocket by the bridge')
  assert.strictEqual(bySupport('none').length, 3, 'the two scale-filtering rows and the experimental hotkey event have no WebSocket surface')
  assert.strictEqual(bySupport('not-applicable').length, 4, 'the two None rows and the two MIDI device rows are not OBS targets')
  assert.strictEqual(bySupport('poll').length, 4, 'the four poll-only outputs from the VERIFY settlement')
  assert.strictEqual(bySupport('event').length, 32, 'output rows a v5 event covers')
  assert.strictEqual(36 + 3 + 4 + 4 + 32, 79, 'every row has exactly one verdict')

  // 2. Every bridge action renders real requests for a complete target --------------
  for (const spec of bySupport('bridge')) {
    assert.ok(spec.wsRequest, `${spec.id}: names the request it sends`)
    assert.ok(spec.shape !== 'none', `${spec.id}: has a value shape`)
    const target = sampleTarget(spec)
    assert.deepStrictEqual(M.incompleteFields(spec, target), [], `${spec.id}: the sample target is complete`)
    const requests = M.renderRequests(spec, target, 64)
    assert.ok(Array.isArray(requests) && requests.length >= 1, `${spec.id}: renders at least one request`)
    assert.strictEqual(requests[0].requestType, spec.wsRequest, `${spec.id}: renders ${spec.wsRequest}`)
    if (M.requiredFields(spec).length > 0) {
      // An empty target is refused rather than sent half-formed
      assert.strictEqual(M.renderRequests(spec, {}, 64), null, `${spec.id}: an incomplete target renders nothing`)
      assert.ok(M.incompleteFields(spec, {}).length > 0, `${spec.id}: says which fields are missing`)
    }
  }
  assert.strictEqual(M.renderRequests(M.actionSpec('sceneitems.scaleFiltering'), {}, 64), null, 'scale filtering is not renderable at all')
  assert.ok(M.bindableActions().every((spec) => spec.side === 'input' && spec.support !== 'not-applicable'), 'the editor only offers input actions that can be bound')

  // 3. The core requests, value for value -----------------------------------------
  const volume = M.actionSpec('sources.volume')
  const vol = M.renderRequests(volume, { name: 'Music' }, 64)
  assert.deepStrictEqual(vol, [{ requestType: 'SetInputVolume', requestData: { inputName: 'Music', inputVolumeDb: -44.6 } }], 'fader 64 is -44.6 dB: ninety decibels across the travel, in decibels')
  assert.strictEqual(M.renderRequests(volume, { name: 'Music' }, 0)[0].requestData.inputVolumeDb, -90, 'the bottom of the travel is -90 dB')
  assert.strictEqual(M.renderRequests(volume, { name: 'Music' }, 127)[0].requestData.inputVolumeDb, 0, 'the top is 0 dB')

  assert.deepStrictEqual(M.renderRequests(M.actionSpec('sources.mute'), { name: 'Mic' }, 127), [{ requestType: 'ToggleInputMute', requestData: { inputName: 'Mic' } }])
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('scenes.switch'), { name: 'Game' }, 127), [{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: 'Game' } }])
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('filters.visibility'), { name: 'Music', filter: 'Gain' }, 127), [
    { requestType: 'SetSourceFilterEnabled', requestData: { sourceName: 'Music', filterName: 'Gain', filterEnabled: true } },
  ])
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('filters.visibility'), { name: 'Music', filter: 'Gain' }, 0), [
    { requestType: 'SetSourceFilterEnabled', requestData: { sourceName: 'Music', filterName: 'Gain', filterEnabled: false } },
  ])
  assert.strictEqual(M.renderRequests(M.actionSpec('transitions.tbar'), undefined, 64)[0].requestData.position, 0.5, 'the T-bar reads 0..1, half travel is 0.5')
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('sceneitems.visibility'), { name: 'Game', itemId: 7 }, 127), [
    { requestType: 'SetSceneItemEnabled', requestData: { sceneName: 'Game', sceneItemId: 7, sceneItemEnabled: true } },
  ])
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('sceneitems.position'), { name: 'Game', itemId: 7, field: 'positionY' }, 127), [
    { requestType: 'SetSceneItemTransform', requestData: { sceneName: 'Game', sceneItemId: 7, sceneItemTransform: { positionY: 1920 } } },
  ])
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('sceneitems.position'), { name: 'Game', itemId: 7, field: 'positionY', min: 0, max: 1080 }, 127), [
    { requestType: 'SetSceneItemTransform', requestData: { sceneName: 'Game', sceneItemId: 7, sceneItemTransform: { positionY: 1080 } } },
  ], 'a target can override the canvas range')
  assert.strictEqual(M.renderRequests(M.actionSpec('sources.customSettings'), { name: 'Mic', field: 'not json' }, 127), null, 'a broken JSON payload is not sent')
  assert.strictEqual(M.renderRequests(M.actionSpec('sources.mediaStatus'), { name: 'Music', field: 'restart' }, 127)[0].requestData.mediaAction, 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART')

  // 4. planBinding: buttons, faders, edges, releases ----------------------------------
  const mapping = M.normaliseObsMapping({
    bindings: [
      { control: 'fader.0', action: 'sources.volume', target: { name: 'Music' } },
      { control: 'button.0', action: 'sources.mute', target: { name: 'Mic' } },
      { control: 'key.0', action: 'scenes.switch', target: { name: 'Game' } },
      { control: 'fader.1', action: 'sources.mute', target: { name: 'Mic' } },
      { control: 'fader.2', action: 'studiomode.status' },
      { control: 'button.1', action: 'sources.mute', target: {} },
      { control: 'key.1', action: 'sceneitems.scaleFiltering' },
    ],
  })
  assert.strictEqual(mapping.bindings.length, 7)
  assert.strictEqual(M.normaliseObsMapping({ bindings: [{ control: 'fader.0', action: 'nope.nope' }, { control: 'encoder.0', action: 'sources.mute' }, null] }).bindings.length, 0, 'unknown actions, the encoder and garbage are dropped')
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('hotkeys.trigger'), { name: "Soundboard: 'AGHHHHHH!'", group: 'Frontend' }, 127), [
    { requestType: 'TriggerHotkeyByName', requestData: { hotkeyName: "Soundboard: 'AGHHHHHH!'", contextName: 'Frontend' } },
  ], 'a hotkey groups travels as TriggerHotkeyByName\'s contextName')
  assert.deepStrictEqual(M.renderRequests(M.actionSpec('hotkeys.trigger'), { name: 'OBSBasic.StartStreaming' }, 127), [
    { requestType: 'TriggerHotkeyByName', requestData: { hotkeyName: 'OBSBasic.StartStreaming' } },
  ], 'no group named: no contextName sent')
  assert.strictEqual(M.actionSpec('hotkeys.trigger').fields.some((f) => f.key === 'group' && !f.required), true, 'the hotkey group is an optional target field')
  {
    // LED choice: every output row OBS can watch is a possible LED state, with its own target
    const withLamp = M.normaliseObsMapping({
      bindings: [
        { control: 'key.2', action: 'replaybuffer.save', lamp: 'replaybuffer.status' },
        { control: 'key.3', action: 'streaming.status', lamp: 'not.an.action' },
        { control: 'key.4', action: 'hotkeys.trigger', target: { name: 'Some hotkey' }, lamp: 'sources.muteChanged', lampTarget: { name: 'Music' } },
        { control: 'key.5', action: 'sources.volume', lamp: 'sources.muteChanged' },
      ],
    })
    assert.strictEqual(withLamp.bindings[0].lamp, 'replaybuffer.statusChanged', 'a legacy lamp id is read as its output row')
    assert.strictEqual(withLamp.bindings[1].lamp, undefined, 'an unknown lamp id is dropped; the LED falls back to the action default')
    assert.deepStrictEqual(withLamp.bindings[2].lampTarget, { name: 'Music' }, 'the LED keeps its own target')
    assert.strictEqual(withLamp.bindings[3].lamp, 'sources.muteChanged', 'a volume fader has no default LED; an explicit LED target still needs its source')
    assert.strictEqual(M.ledStateOf(withLamp.bindings[0]), 'replaybuffer.statusChanged', 'the chosen LED state wins over the action')
    assert.strictEqual(M.ledStateOf(withLamp.bindings[1]), 'streaming.statusChanged', 'no lamp: the action default (streaming) applies')
    assert.strictEqual(M.ledStateOf({ action: 'sources.volume' }), null, 'volume has no LED state')
    assert.strictEqual(M.ledStateOf({ action: 'hotkeys.trigger' }), null, 'a hotkey has no LED state of its own')
    assert.deepStrictEqual(M.ledTargetOf({ action: 'hotkeys.trigger', lamp: 'sources.muteChanged', lampTarget: { name: 'Music' } }), { name: 'Music' }, 'the LED target is its own')
    assert.deepStrictEqual(M.ledTargetOf({ action: 'sources.mute', target: { name: 'Mic' } }), { name: 'Mic' }, 'with no LED target the action target is shared')
    assert.deepStrictEqual(M.incompleteLedFields({ control: 'key.4', action: 'hotkeys.trigger', lamp: 'sources.muteChanged', lampTarget: {} }), ['Source'], 'an LED that needs a source says so when it is missing')
    assert.strictEqual(M.LED_STATES.length, 20, 'twenty output rows the deck can show as an LED')
    const outputIds = new Set(M.OBS_ACTIONS.filter((a) => a.side === 'output').map((a) => a.id))
    for (const led of M.LED_STATES) {
      assert.ok(outputIds.has(led.id), `LED ${led.id} names an output row of the parity catalog`)
      const action = M.actionSpec(led.id)
      assert.ok(action.wsEvent || action.wsRequest, `LED ${led.id} has a WebSocket event or a polled request`)
    }
    assert.deepStrictEqual(M.LED_STATES.filter((l) => l.kind === 'momentary').map((l) => l.id).sort(), ['replaybuffer.saved', 'scenes.screenshotTaken'], 'the two momentary outputs')
    for (const [action, led] of Object.entries(M.DEFAULT_LED)) {
      assert.ok(M.ledStateSpec(led), `default LED for ${action} (${led}) is a real LED state`)
    }
    // LED-only control: no action, the LED still shows a state; pressing it sends nothing.
    const ledOnly = { control: 'key.10', action: 'none.action', lamp: 'scenes.statusChange', lampTarget: { name: 'Game' } }
    assert.strictEqual(M.ledStateOf(ledOnly), 'scenes.statusChange', 'an LED-only binding still shows its state')
    assert.strictEqual(M.planBinding({ bindings: [ledOnly] }, 'key.10', 127).requests.length, 0, 'and its press sends no request')
    assert.strictEqual(M.planBinding({ bindings: [ledOnly] }, 'key.10', 127).skipped, 'no action: LED only')
    assert.strictEqual(M.normaliseObsMapping({ bindings: [ledOnly] }).bindings.length, 1, 'none.action is a valid action id')
  }

  let plan = M.planBinding(mapping, 'fader.0', 64)
  assert.deepStrictEqual(plan.requests[0], { requestType: 'SetInputVolume', requestData: { inputName: 'Music', inputVolumeDb: -44.6 } }, 'a fader range sends on every change')
  plan = M.planBinding(mapping, 'button.0', 127)
  assert.deepStrictEqual(plan.requests, [{ requestType: 'ToggleInputMute', requestData: { inputName: 'Mic' } }], 'a button press toggles the mute')
  plan = M.planBinding(mapping, 'button.0', 0)
  assert.strictEqual(plan.requests.length, 0)
  assert.strictEqual(plan.skipped, 'release', 'the release of a toggle button sends nothing — one press, one toggle')
  plan = M.planBinding(mapping, 'key.0', 127)
  assert.deepStrictEqual(plan.requests, [{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: 'Game' } }])
  assert.strictEqual(M.planBinding(mapping, 'key.0', 0).skipped, 'release')
  assert.strictEqual(M.planBinding(mapping, 'unbound.control', 127).skipped, 'unbound')
  assert.strictEqual(M.planBinding(mapping, 'fader.5', 127).skipped, 'unbound')
  assert.match(M.planBinding(mapping, 'button.1', 127).skipped || '', /target incomplete/, 'a toggle with no source is refused with the field named')
  assert.match(M.planBinding(mapping, 'key.1', 127).skipped || '', /not reachable over WebSocket/, 'a row with no WebSocket surface says so')

  plan = M.planBinding(mapping, 'fader.1', 70, 60)
  assert.deepStrictEqual(plan.requests, [{ requestType: 'ToggleInputMute', requestData: { inputName: 'Mic' } }], 'a toggle on a fader fires once when it rises past the middle')
  assert.strictEqual(M.planBinding(mapping, 'fader.1', 80, 70).skipped, 'no edge', 'and not again while it stays up')
  assert.strictEqual(M.planBinding(mapping, 'fader.1', 40, 80).skipped, 'no edge', 'nor when it comes back down')
  plan = M.planBinding(mapping, 'fader.2', 80, 60)
  assert.deepStrictEqual(plan.requests, [{ requestType: 'SetStudioModeEnabled', requestData: { studioModeEnabled: true } }], 'a switch on a fader turns on above the middle')
  plan = M.planBinding(mapping, 'fader.2', 40, 80)
  assert.deepStrictEqual(plan.requests, [{ requestType: 'SetStudioModeEnabled', requestData: { studioModeEnabled: false } }], 'and off below it')

  // 5. MIDI: the control table and the decoder -----------------------------------------
  const messages = M.controlMessages(dual)
  assert.strictEqual(messages.length, 3 + 3 + 6 + 16, 'three master faders, three slave faders, six buttons, sixteen keys')
  assert.deepStrictEqual(M.messageFor(messages, 'fader.0'), { control: 'fader.0', type: 'cc', channel: 0, number: 21 })
  assert.deepStrictEqual(M.messageFor(messages, 'fader.3'), { control: 'fader.3', type: 'cc', channel: 0, number: 24 }, 'the fourth fader is the slave board\'s first')
  assert.deepStrictEqual(M.messageFor(messages, 'button.0'), { control: 'button.0', type: 'note', channel: 0, number: 60 })
  assert.deepStrictEqual(M.messageFor(messages, 'key.0'), { control: 'key.0', type: 'note', channel: 0, number: dual.slave.keypad.key_notes[0] }, 'keypad notes come from the Key Map')
  assert.deepStrictEqual(M.decodeDeckMessage(messages, [0xb0, 21, 100]), { control: 'fader.0', value: 100 })
  assert.deepStrictEqual(M.decodeDeckMessage(messages, [0x90, 60, 127]), { control: 'button.0', value: 127 })
  assert.deepStrictEqual(M.decodeDeckMessage(messages, [0x80, 60, 0]), { control: 'button.0', value: 0 }, 'a note-off is a release')
  assert.deepStrictEqual(M.decodeDeckMessage(messages, [0x90, 60, 0]), { control: 'button.0', value: 0 }, 'and so is a note-on with velocity 0')
  assert.strictEqual(M.decodeDeckMessage(messages, [0xb1, 21, 100]), null, 'another channel is not the deck')
  assert.strictEqual(M.decodeDeckMessage(messages, [0xb0, 99, 1]), null, 'an unmapped controller is ignored')
  assert.strictEqual(M.decodeDeckMessage(messages, [0xf8]), null)
  const layout = M.layoutOf(dual)
  assert.strictEqual(M.controlLabel('fader.0', layout), 'Master fader 1')
  assert.strictEqual(M.controlLabel('fader.3', layout), 'Slave fader 1')
  assert.strictEqual(M.controlLabel('key.5', layout), 'Keypad 6', 'keypad names count 1..16; rows and columns are a wiring detail')
  assert.strictEqual(M.controlLabel('key.15', layout), 'Keypad 16')

  // 6. The two renderings of one mapping ------------------------------------------------
  const resolve = { scenes: { Starting: 'scene-uuid-starting', Game: 'scene-uuid-game' }, sources: { Music: 'uuid-music', Mic: 'uuid-mic' } }
  const boundConfig = {
    ...dual,
    obs: {
      bindings: [
        { control: 'fader.0', action: 'sources.volume', target: { name: 'Music' } },
        { control: 'button.0', action: 'sources.mute', target: { name: 'Mic' } },
        { control: 'key.0', action: 'scenes.switch', target: { name: 'Starting' } },
        { control: 'key.1', action: 'replaybuffer.save' },
        { control: 'key.2', action: 'hotkeys.trigger', target: { name: "Soundboard: 'AGHHHHHH!'", group: 'Frontend' } },
        { control: 'key.3', action: 'replaybuffer.status' },
        { control: 'key.4', action: 'virtualcam.status' },
        { control: 'key.5', action: 'studiomode.status' },
        { control: 'button.1', action: 'sources.mediaStatus', target: { name: 'Music', field: 'pause' } },
      ],
    },
  }

  // a) no bindings: the profile is the 2.8.x export unchanged
  const withoutObs = { ...dual }
  delete withoutObs.obs
  const a = P.buildObsProfile(withoutObs, '2026-01-01 00-00-00-000')
  const b = P.buildObsProfile({ ...dual, obs: { bindings: [] } }, '2026-01-01 00-00-00-000')
  assert.deepStrictEqual(b, a, 'an empty obs block leaves the profile byte-identical to the 2.8.x export')
  assert.ok(!JSON.stringify(a).includes('sources.volume'), 'sanity')

  // b) bound + connected: real actions with resolved UUIDs, placeholders where unknown
  const profile = P.buildObsProfile(boundConfig, '2026-01-01 00-00-00-000', resolve)
  P.assertProfileIsLive(profile)
  const bindings = profile.collections[0].bindings
  const bindingNamed = (name) => bindings.find((entry) => entry.name === name)
  const fader0 = bindingNamed('Master fader 1')
  assert.strictEqual(fader0.actions[0].id, 4865, 'volume stays action 0x1301')
  assert.strictEqual(fader0.actions[0].source.value, 'uuid-music', 'the source UUID is filled in from the connected OBS')
  assert.strictEqual(fader0.actions[0].volume.index, 3, 'the volume range still reads the value field')
  assert.strictEqual(fader0.actions[0].format.value, 'dB', 'and stays in decibels')
  const button0 = bindingNamed('Slave button 1')
  assert.strictEqual(button0.actions[0].id, 0x1302, 'a mute button renders the plugin\'s Mute Status action')
  assert.strictEqual(button0.actions[0].source.value, 'uuid-mic')
  assert.deepStrictEqual(button0.actions[0].muted, { state: 1, values: [true, false], index: 0 }, 'list mode, [true, false] — the shape the plugin wrote for its own mute button')
  const key0 = bindingNamed('Keypad 1 -> scene 1')
  assert.strictEqual(key0.actions[0].id, 0x1101, 'a scene key renders the plugin\'s scene switch action')
  assert.strictEqual(key0.actions[0].scene.value, 'scene-uuid-starting')
  assert.strictEqual(key0.actions[0].use_preview.value, false, 'program scene, never preview (no studio mode)')
  const key1 = bindingNamed('Keypad 2 -> scene 2')
  assert.strictEqual(key1.actions[0].id, 0x0481, 'save replay buffer renders the plugin\'s own action id')
  const key2 = bindingNamed('Keypad 3 -> scene 3')
  assert.deepStrictEqual(key2.actions[0], {
    id: 0x1601,
    name: 'Hotkey',
    hotkey_group: { state: 0, value: 'Frontend' },
    hotkey: { state: 0, value: "Soundboard: 'AGHHHHHH!'" },
  }, 'a hotkey action exports the plugin\'s hotkey name and group')
  assert.strictEqual(bindingNamed('Keypad 4 -> scene 4').actions[0].id, 0x0401, 'replay buffer status renders ToggleReplayBuffer as the plugin\'s Replay Buffer Status')
  assert.strictEqual(bindingNamed('Keypad 5 -> scene 5').actions[0].id, 0x0301, 'virtual camera status renders the plugin\'s Virtual Camera Status')
  assert.strictEqual(bindingNamed('Keypad 6 -> scene 6').actions[0].id, 0x1001, 'studio mode status renders the plugin\'s Studio Mode Status')
  const button1 = bindingNamed('Slave button 2')
  assert.strictEqual(button1.actions[0].id, P.OBS_ACTION_PLACEHOLDER, 'media actions stay placeholder in the MIDI profile')
  // Unbound controls keep what 2.8.x wrote: volume placeholder on faders, no-source volume on others
  assert.strictEqual(bindingNamed('Master fader 2').actions[0].id, 4865)
  assert.strictEqual(bindingNamed('Master fader 2').actions[0].source.value, '', 'an unbound fader has no source, as before')
  assert.strictEqual(bindingNamed('Keypad 7 -> scene 7').actions[0].id, P.OBS_ACTION_PLACEHOLDER, 'an unbound key stays the placeholder action')

  // c) bound but not connected: same actions, targets empty — the profile is valid, and the preview says what is missing
  const offline = P.buildObsProfile(boundConfig, '2026-01-01 00-00-00-000')
  P.assertProfileIsLive(offline)
  assert.strictEqual(offline.collections[0].bindings.find((entry) => entry.name === 'Master fader 1').actions[0].source.value, '', 'offline, the target is left for the plugin — the plugin matches UUIDs it alone knows')
  assert.strictEqual(offline.collections[0].bindings.find((entry) => entry.name === 'Slave button 1').actions[0].id, 0x1302, 'the action type still renders')

  // d) the WebSocket bridge config: names, ranges, example requests
  const bridge = M.renderBridgeConfig(boundConfig, '2026-01-01T00:00:00.000Z')
  assert.strictEqual(bridge.format, 'rebelldeck-obs-bridge')
  assert.strictEqual(bridge.version, 1)
  assert.strictEqual(bridge.transport, 'websocket')
  assert.strictEqual(bridge.bindings.length, 9, 'only bound controls appear')
  const bv = bridge.bindings.find((entry) => entry.control === 'fader.0')
  assert.deepStrictEqual(bv.target, { name: 'Music' })
  assert.deepStrictEqual(bv.value, { from: [0, 127], to: [-90, 0], unit: 'dB' })
  assert.strictEqual(bv.requestType, 'SetInputVolume')
  assert.deepStrictEqual(bv.example, { value: 64, requests: [{ requestType: 'SetInputVolume', requestData: { inputName: 'Music', inputVolumeDb: -44.6 } }] })
  assert.strictEqual(bv.message.number, 21)
  const bk = bridge.bindings.find((entry) => entry.control === 'key.0')
  assert.strictEqual(bk.requestType, 'SetCurrentProgramScene')
  assert.deepStrictEqual(bk.example.requests, [{ requestType: 'SetCurrentProgramScene', requestData: { sceneName: 'Starting' } }])
  assert.strictEqual(M.renderBridgeConfig(dual).bindings.length, 0, 'an unmapped config renders an empty bridge config')

  // 7. The config revision does not move when the OBS mapping changes ---------------------
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-rev-'))
  const writeConfig = (name, cfg) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, JSON.stringify(cfg))
    return file
  }
  const revisionOf = (cfg) => {
    const out = execFileSync(process.env.PYTHON || 'python', [path.join(ROOT, 'generator', 'cli.py'), '--config', cfg, '--revision-only'], { encoding: 'utf8' })
    return out.trim().split(/\r?\n/).pop().trim()
  }
  const plainFile = writeConfig('plain.json', { ...dual, obs: { bindings: [] } })
  const boundFile = writeConfig('bound.json', boundConfig)
  const plainRevision = revisionOf(plainFile)
  assert.strictEqual(revisionOf(boundFile), plainRevision, 'a changed OBS mapping leaves the firmware config revision — and so the presets — alone')
  assert.strictEqual(revisionOf(writeConfig('no-obs.json', dual)), plainRevision, 'and the revision is also what a config without an obs block produces')

  // 8. The schema accepts the mapping and refuses a malformed one -------------------------
  const validate = (cfg) => {
    try {
      execFileSync(process.env.PYTHON || 'python', [path.join(ROOT, 'generator', 'cli.py'), '--config', cfg, '--validate-only'], { stdio: 'pipe' })
      return true
    } catch {
      return false
    }
  }
  assert.strictEqual(validate(boundFile), true, 'a config with obs bindings validates')
  assert.strictEqual(validate(writeConfig('bad-action.json', { ...dual, obs: { bindings: [{ control: 'encoder.0', action: 'sources.mute' }] } })), false, 'the encoder is not a valid control')
  assert.strictEqual(
    validate(writeConfig('bad-target.json', { ...dual, obs: { bindings: [{ control: 'fader.0', action: 'sources.mute', target: { unknown: 1 } }] } })),
    false,
    'an unknown target property is refused',
  )

  // 9. The bridge executor in main ---------------------------------------------------------
  const sent = []
  const bridgeExecutor = new M.ObsBridge({
    send: async (requestType, requestData) => {
      sent.push({ requestType, requestData })
      return requestType === 'SetInputVolume' && sent.length === 3 ? { ok: false, code: 600, comment: 'No source was found' } : { ok: true, code: 100, comment: null }
    },
    getConnected: () => true,
  })
  bridgeExecutor.setMapping(boundConfig.obs)
  let outcome = await bridgeExecutor.handle('fader.0', 64)
  assert.strictEqual(outcome.ok, true)
  assert.deepStrictEqual(sent[0], { requestType: 'SetInputVolume', requestData: { inputName: 'Music', inputVolumeDb: -44.6 } })
  outcome = await bridgeExecutor.handle('button.0', 127)
  assert.deepStrictEqual(sent[1], { requestType: 'ToggleInputMute', requestData: { inputName: 'Mic' } })
  outcome = await bridgeExecutor.handle('button.0', 0)
  assert.strictEqual(outcome.skipped, 'release', 'a release is ignored, not sent')
  outcome = await bridgeExecutor.handle('fader.0', 70)
  assert.strictEqual(outcome.ok, false, 'an OBS refusal is counted as a failure')
  outcome = await bridgeExecutor.handle('key.15', 127)
  assert.strictEqual(outcome.skipped, 'unbound')
  outcome = await bridgeExecutor.handle('not-a-control', 127)
  assert.strictEqual(outcome.ok, false)
  outcome = await bridgeExecutor.handle('key.1', 127)
  assert.strictEqual(sent[3].requestType, 'SaveReplayBuffer')
  assert.strictEqual(sent[3].requestData, undefined)
  outcome = await bridgeExecutor.handle('key.0', 127)
  assert.deepStrictEqual(sent[4], { requestType: 'SetCurrentProgramScene', requestData: { sceneName: 'Starting' } })
  const status = bridgeExecutor.getStatus()
  assert.strictEqual(status.bindings, 9)
  assert.strictEqual(status.executed, 4, 'four requests were accepted: the first volume, the mute, the replay buffer save and the scene switch')
  assert.strictEqual(status.failed, 1, 'the OBS 600 refusal is counted as a failure')
  assert.strictEqual(status.last.action, 'scenes.switch')
  assert.strictEqual(status.last.ok, true)
  assert.strictEqual(status.ignored, 2, 'the release and the unbound key were ignored, not failed')

  console.log('OBS-MAPPING TEST: PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

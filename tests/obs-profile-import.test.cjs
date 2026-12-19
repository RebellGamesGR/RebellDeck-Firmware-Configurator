// A4 — importing an obs-midi-mg profile into the neutral mapping.
//
// The fixture is the deck owner's real plugin profile (50 bindings: 6 faders, 6
// buttons, 16 keypad keys — inputs, lamp outputs, 7 keys left empty by the plugin
// and 8 lamp rows switched off). Importing it with the UUID maps the connected OBS
// reported must reproduce, binding for binding, the mapping that was written by
// hand for the same profile; whatever cannot be translated is reported by name.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))

const FIXTURE = path.join(__dirname, 'fixtures', 'obs-midi-mg-rebell-profile.json')

// uuid → name, as the live OBS reported them (scenes.uuids is name → uuid there)
const SOURCES = {
  '25fbb1ec-b9b3-4340-9edd-5a67babf67d0': 'Screen_Audio',
  '1394ad1e-1b92-419f-8aa7-a3f6cf35456f': 'Microphone',
  '352a1a83-5f66-4479-a6f0-688061d17202': 'VoiceChat',
  '49b3a445-d873-4b0d-a127-464b952f697e': 'Capture_Game',
  '4f173e16-658e-4746-b8f1-29375d7c437b': 'Music',
  'bde09b70-f1d3-436d-a3ea-626ce08cf8c2': 'alerts',
}
const SCENES = {
  '5a100cc6-b743-44d1-bbe2-0c08e0daf46a': 'Lobby',
  '34cde0fa-df23-439f-a051-bf5fcc42eb3d': 'Chat',
  'dba9f985-43ca-4118-a997-322f06f266b5': 'Game',
  '4cdc0915-3bb7-4b65-b45d-72e7fa3974f3': 'Recording',
}

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-import-'))
  const entry = path.join(dir, 'entry.ts')
  fs.writeFileSync(
    entry,
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-profile-import.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-mapping.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/obs-profile.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/default-config.ts'))}`,
    ].join('\n'),
  )
  const outfile = path.join(dir, 'bundle.cjs')
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
  return require(outfile)
}

// the deck's own configuration (6 master faders, 6 buttons, 4x4 keypad, notes 36–51)
const DUAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf-8'))

function contextFor(mod) {
  return { messages: mod.controlMessages(DUAL), scenes: SCENES, sources: SOURCES }
}

const profile = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'))

async function main() {
  const mod = await load()
  const ctx = contextFor(mod)

  // --- 1. the owner's real profile, through the importer -------------------------
  const { mapping, report } = mod.importObsMidiMgProfile(profile, ctx)
  assert.equal(report.total, 50, 'all 50 bindings of the fixture are counted')
  assert.equal(report.disabled, 8, 'the 8 lamp rows the profile has switched off are counted, not imported')
  assert.equal(report.empty, 7, 'Keypad 10–16 inputs carry no action and are counted as empty')
  assert.equal(report.actions, 21, '6 faders + 6 buttons + 9 keypad actions')
  assert.equal(report.leds, 14, '6 button lamps + 8 keypad lamps')
  assert.equal(report.ledOnly, 0, 'every lamp in this profile belongs to a control that also has an action')
  assert.equal(report.unmatched.length, 0, 'every message in the profile matches a control of this deck')
  assert.equal(report.unsupported.length, 0, 'every action in this profile is translated')
  assert.equal(report.warnings.length, 0, 'no warnings for the clean profile')
  assert.equal(mapping.bindings.length, 21, '21 controls end up in the mapping')

  const byControl = Object.fromEntries(mapping.bindings.map((b) => [b.control, b]))

  // gamepad — the faders drive the six mapped sources' volume, no LEDs
  assert.deepStrictEqual(byControl['fader.0'], { control: 'fader.0', action: 'sources.volume', target: { name: 'Screen_Audio' } })
  assert.deepStrictEqual(byControl['fader.1'], { control: 'fader.1', action: 'sources.volume', target: { name: 'Microphone' } })
  assert.deepStrictEqual(byControl['fader.4'], { control: 'fader.4', action: 'sources.volume', target: { name: 'Music' } })

  // buttons — mute with the LED following, which is the action's default LED: no override stored
  assert.deepStrictEqual(byControl['button.0'], { control: 'button.0', action: 'sources.mute', target: { name: 'Screen_Audio' } })
  assert.equal(byControl['button.3'].lamp, undefined, 'a lamp that matches the action default is not stored as an override')
  assert.deepStrictEqual(byControl['button.5'], { control: 'button.5', action: 'sources.mute', target: { name: 'alerts' } })

  // keypad — record, pause, save replay buffer (+ LED follows the replay buffer), stream, 4 scenes, hotkey
  assert.deepStrictEqual(byControl['key.0'], { control: 'key.0', action: 'recording.status' })
  assert.deepStrictEqual(byControl['key.1'], { control: 'key.1', action: 'recording.pause' })
  assert.deepStrictEqual(byControl['key.2'], { control: 'key.2', action: 'replaybuffer.save', lamp: 'replaybuffer.statusChanged' })
  assert.deepStrictEqual(byControl['key.3'], { control: 'key.3', action: 'streaming.status' })
  assert.deepStrictEqual(byControl['key.4'], { control: 'key.4', action: 'scenes.switch', target: { name: 'Lobby' } })
  assert.deepStrictEqual(byControl['key.5'], { control: 'key.5', action: 'scenes.switch', target: { name: 'Chat' } })
  assert.deepStrictEqual(byControl['key.6'], { control: 'key.6', action: 'scenes.switch', target: { name: 'Game' } })
  assert.deepStrictEqual(byControl['key.7'], { control: 'key.7', action: 'scenes.switch', target: { name: 'Recording' } })
  assert.deepStrictEqual(byControl['key.8'], {
    control: 'key.8',
    action: 'hotkeys.trigger',
    target: { name: "Soundboard: 'AGHHHHHH!'", group: 'Frontend' },
  })
  assert.equal(mapping.bindings.filter((b) => b.control.startsWith('key.') && Number(b.control.slice(4)) > 8).length, 0, 'unbound keys stay unbound')

  // --- 2. round trip: import, then render an obs-midi-mg profile back out ----------
  const nameToUuid = {
    sources: Object.fromEntries(Object.entries(SOURCES).map(([uuid, name]) => [name, uuid])),
    scenes: Object.fromEntries(Object.entries(SCENES).map(([uuid, name]) => [name, uuid])),
  }
  const roundConfig = JSON.parse(JSON.stringify(DUAL))
  roundConfig.obs = { bindings: mapping.bindings }
  const exported = mod.buildObsProfile(roundConfig, '2026-12-19 00-00-00-000', nameToUuid)
  mod.assertProfileIsLive(exported)
  const exportedInputs = exported.collections[0].bindings.filter((b) => b.type === 0)
  const exportedByMessage = {}
  for (const b of exportedInputs) {
    const m = b.messages[0]
    const key = m.id === 16560 ? `cc:${m.control.value}` : m.id === 16528 ? `note:${m.note.value}` : null
    if (key && b.actions?.[0]?.id) exportedByMessage[key] = b.actions[0]
  }
  // fo every live input in the owner's profile, the re-exported action is the same plugin
  // action with the same MIDI number and — where it has one — the same target
  const fixtureInputs = profile.collections[0].bindings.filter((b) => b.type === 0 && (b.actions?.[0]?.id || 0) > 0 && b.enabled !== false)
  assert.equal(fixtureInputs.length, 21, 'the fixture has 21 live input bindings')
  for (const original of fixtureInputs) {
    const m = original.messages[0]
    const key = m.id === 16560 ? `cc:${m.control.value}` : `note:${m.note.value}`
    const back = exportedByMessage[key]
    assert.ok(back, `${original.name} (${key}) is present in the exported profile`)
    assert.equal(back.id, original.actions[0].id, `${original.name} round-trips with its plugin action id`)
    const originalAction = original.actions[0]
    if (originalAction.source) assert.equal(back.source?.value, originalAction.source.value, `${original.name} keeps its source UUID`)
    if (originalAction.scene) assert.equal(back.scene?.value, originalAction.scene.value, `${original.name} keeps its scene UUID`)
    if (originalAction.hotkey) assert.equal(back.hotkey?.value, originalAction.hotkey.value, `${original.name} keeps its hotkey`)
    if (originalAction.hotkey_group) assert.equal(back.hotkey_group?.value, originalAction.hotkey_group.value, `${original.name} keeps its hotkey group`)
  }
  assert.deepStrictEqual(
    exportedByMessage['cc:21'],
    { format: { state: 0, value: 'dB' }, id: 0x1301, name: exportedByMessage['cc:21'].name, source: { state: 0, value: '25fbb1ec-b9b3-4340-9edd-5a67babf67d0' }, volume: { index: 3, max: 0, min: -60, state: 2 } },
    'Fader 1 goes back out as plugin action 0x1301 (Volume) on the Screen_Audio UUID (the export’s −60…0 dB range)',
  )
  const exportedLamp = exported.collections[0].bindings.find((b) => b.type === 1 && b.messages[0].note?.value === 60)
  assert.ok(exportedLamp, 'Button 1 has its lamp output binding back')
  assert.equal(exportedLamp.actions[0].id, 0x1302, 'the lamp watches Mute Status')
  assert.deepStrictEqual(exportedLamp.actions[0].muted.values, [false, true], 'lit when muted, dark when not')
  assert.equal(exportedLamp.actions[0].source.value, '25fbb1ec-b9b3-4340-9edd-5a67babf67d0', 'on Button 1’s source')
  const lampAt = (note) => exported.collections[0].bindings.find((b) => b.type === 1 && b.messages[0].note?.value === note)
  assert.deepStrictEqual(lampAt(36).actions[0], { id: 0x0201, name: 'Event Condition', record_state: { index: 0, state: 1, values: [false, true] } }, 'Keypad 1 lamp watches Recording status, as the plugin wrote it')
  assert.strictEqual(lampAt(37).actions[0].id, 0x0281, 'Keypad 2 lamp watches Pause status')
  assert.strictEqual(lampAt(38).actions[0].id, 0x0401, 'Keypad 3 lamp follows the replay buffer although the action saves it')
  assert.strictEqual(lampAt(39).actions[0].id, 0x0101, 'Keypad 4 lamp watches Streaming status')
  assert.deepStrictEqual(lampAt(40).actions[0], { id: 0x1102, name: 'Event Condition', live: { index: 0, state: 1, values: [false, true] }, scene: { state: 0, value: '5a100cc6-b743-44d1-bbe2-0c08e0daf46a' } }, 'Keypad 5 lamp is the Lobby live condition')
  assert.strictEqual(lampAt(45).actions[0].id, 4866, 'an unbound key keeps the 2.8.x mute placeholder')
  assert.strictEqual(lampAt(45).actions[0].source.value, '', 'with no source, as before')

  // --- 3. single-binder cases ------------------------------------------------------
  const mk = (bindings) => ({ collections: [{ name: 'test', bindings }] })
  const msg = (kind, number, channel = 1) =>
    kind === 'cc'
      ? { id: 16560, channel: { value: channel }, control: { value: number } }
      : { id: 16528, channel: { value: channel }, note: { value: number } }

  // unmatched message
  let r = mod.importObsMidiMgProfile(mk([{ name: 'Stray', type: 0, enabled: true, actions: [{ id: 0x1101, name: 'Switch', scene: { value: Object.keys(SCENES)[0] } }], messages: [msg('note', 120)] }]), ctx)
  assert.equal(r.report.unmatched.length, 1, 'a note no control listens to is unmatched')
  assert.match(r.report.unmatched[0].message, /Note 120 on channel 1 matches no control/)
  assert.equal(r.mapping.bindings.length, 0)
  // ...and the channel is honoured (note 36 on channel 2 is not Keypad 1)
  r = mod.importObsMidiMgProfile(mk([{ name: 'Ch2', type: 0, enabled: true, actions: [{ id: 0x0201, name: 'Recording Status' }], messages: [msg('note', 36, 2)] }]), ctx)
  assert.equal(r.report.unmatched.length, 1, 'channel 2 is a different message')

  // unsupported action and unsupported lamp output
  r = mod.importObsMidiMgProfile(mk([
    { name: 'Item visible', type: 0, enabled: true, actions: [{ id: 0x1201, name: 'Visibility', scene: { value: 'x' }, source: { value: 'y' } }], messages: [msg('note', 45)] },
    { name: 'Filter lamp', type: 1, enabled: true, actions: [{ id: 0x1501, name: 'Visible', filter: { value: 'f' }, source: { value: 's' } }], messages: [msg('note', 46)] },
  ]), ctx)
  assert.equal(r.report.unsupported.length, 2, 'actions outside the verified set are reported')
  assert.match(r.report.unsupported[0].message, /0x1201/)
  assert.match(r.report.unsupported[1].message, /0x1501/)

  // unresolved target UUID → warning, imported without a guessed target
  r = mod.importObsMidiMgProfile(mk([{ name: 'Ghost', type: 0, enabled: true, actions: [{ id: 0x1302, name: 'Mute', source: { value: '00000000-0000-0000-0000-000000000000' } }], messages: [msg('note', 60)] }]), ctx)
  assert.equal(r.report.imported, 1)
  assert.equal(r.mapping.bindings[0].target, undefined, 'an unknown UUID never becomes a guessed name')
  assert.equal(r.report.warnings.length, 1, 'and it is reported')
  assert.match(r.report.warnings[0].message, /not in the connected OBS/)

  // LED override: a lamp that is not the action default is stored as lamp + lampTarget
  r = mod.importObsMidiMgProfile(mk([
    { name: 'Sound', type: 0, enabled: true, actions: [{ id: 0x1601, name: 'Hotkey', hotkey: { value: 'X' }, hotkey_group: { value: 'Frontend' } }], messages: [msg('note', 44)] },
    { name: 'Sound lamp', type: 1, enabled: true, actions: [{ id: 0x1302, name: 'Event Condition', muted: { index: 0, values: [false, true] }, source: { value: '4f173e16-658e-4746-b8f1-29375d7c437b' } }], messages: [msg('note', 44)] },
  ]), ctx)
  assert.deepStrictEqual(r.mapping.bindings[0], {
    control: 'key.8',
    action: 'hotkeys.trigger',
    target: { name: 'X', group: 'Frontend' },
    lamp: 'sources.muteChanged',
    lampTarget: { name: 'Music' },
  }, 'a blind key lights with a source state')

  // LED-only control: an output binding with no input creates a "No action (LED only)" binding
  r = mod.importObsMidiMgProfile(mk([
    { name: 'Keypad 10 lamp', type: 1, enabled: true, actions: [{ id: 0x1102, name: 'Event Condition', live: { index: 0, values: [false, true] }, scene: { value: 'dba9f985-43ca-4118-a997-322f06f266b5' } }], messages: [msg('note', 45)] },
  ]), ctx)
  assert.deepStrictEqual(r.mapping.bindings, [{ control: 'key.9', action: 'none.action', lamp: 'scenes.statusChange', lampTarget: { name: 'Game' } }])
  assert.equal(r.report.ledOnly, 1)
  assert.equal(r.report.leds, 1)

  // inverted condition → warning, still imported
  r = mod.importObsMidiMgProfile(mk([
    { name: 'Pause', type: 0, enabled: true, actions: [{ id: 0x0281, name: 'Pause' }], messages: [msg('note', 37)] },
    { name: 'Pause lamp', type: 1, enabled: true, actions: [{ id: 0x0281, name: 'Event Condition', paused: { index: 0, values: [true, false] } }], messages: [msg('note', 37)] },
  ]), ctx)
  assert.equal(r.report.warnings.length, 1, 'inverted lamp list is flagged')
  assert.match(r.report.warnings[0].message, /inverted/)
  assert.equal(r.mapping.bindings[0].action, 'recording.pause')

  // a duplicate input on the same control keeps the first
  r = mod.importObsMidiMgProfile(mk([
    { name: 'First', type: 0, enabled: true, actions: [{ id: 0x0201, name: 'Recording Status' }], messages: [msg('note', 36)] },
    { name: 'Second', type: 0, enabled: true, actions: [{ id: 0x0101, name: 'Streaming Status' }], messages: [msg('note', 36)] },
  ]), ctx)
  assert.equal(r.mapping.bindings.length, 1)
  assert.equal(r.mapping.bindings[0].action, 'recording.status', 'first binding wins')
  assert.equal(r.report.warnings.length, 1)

  // not a profile at all
  r = mod.importObsMidiMgProfile({ hello: 'world' }, ctx)
  assert.equal(r.mapping.bindings.length, 0)
  assert.match(r.report.warnings[0].message, /not an obs-midi-mg profile/)

  // --- 4. the editor and the docs carry the import entry point ---------------------
  const editor = fs.readFileSync(path.join(APP, 'src/renderer/src/components/ObsMappingEditor.tsx'), 'utf-8')
  assert.ok(editor.includes('Import obs-midi-mg profile'), 'the mapping editor has the import button')
  assert.ok(editor.includes('importObsMidiMgProfile('), 'and calls the importer')
  assert.ok(editor.includes('Apply — replace this mapping'), 'the report is confirmed before it replaces the mapping')
  assert.ok(/not translated — bind these by hand/i.test(editor), 'unsupported rows are shown')
  assert.ok(editor.includes('resolve={obsImportResolve}') || fs.readFileSync(path.join(APP, 'src/renderer/src/App.tsx'), 'utf-8').includes('resolve={obsImportResolve}'), 'App hands the editor the UUID → name maps')

  console.log('OBS-PROFILE-IMPORT TEST: PASS')
}

main().catch((error) => {
  console.error('OBS-PROFILE-IMPORT TEST: FAIL')
  console.error(error)
  process.exit(1)
})

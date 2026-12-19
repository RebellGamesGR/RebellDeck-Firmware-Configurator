#!/usr/bin/env node
// T1 — the golden vectors for the Tauri/ Rust port of the mapping logic.
//
// Runs the TypeScript reference implementation (shared/obs-mapping.ts,
// renderer/src/lib/obs-profile.ts, shared/obs-profile-import.ts) over every catalog
// row, every LED state, every control of the shipped configs and the owner's real
// profile, and writes the results to tests/fixtures/vectors/mapping-vectors.json.
//
// The Rust modules (crates/*) will read the same file in their tests and must
// produce byte-identical output; tests/vectors.test.cjs regenerates the file and
// fails when the committed copy no longer matches the code, so changing a rule is
// a deliberate diff, like check_contract.py does for the firmware.
//
//   node scripts/export-mapping-vectors.mjs [--out <file>]

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))

const outIndex = process.argv.indexOf('--out')
const OUT = outIndex > 0 ? path.resolve(process.argv[outIndex + 1]) : path.join(ROOT, 'tests/fixtures/vectors/mapping-vectors.json')

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-vectors-'))
  const entry = path.join(dir, 'entry.ts')
  fs.writeFileSync(
    entry,
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-mapping.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/obs-profile.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-profile-import.ts'))}`,
    ].join('\n'),
  )
  const outfile = path.join(dir, 'bundle.cjs')
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
  return requireFromConfigurator(outfile)
}

const SAMPLE_FIELD_VALUE = {
  name: 'Sample',
  filter: 'Sample filter',
  field: 'action_restart',
  itemId: 3,
}

function sampleTarget(M, spec) {
  const target = {}
  for (const field of spec.fields || []) {
    if (field.required === false || field.kind === 'number') {
      if (field.key === 'itemId') target[field.key] = 3
      continue
    }
    if (field.kind === 'choice') target[field.key] = field.choices[0].value
    else if (field.kind === 'json') target[field.key] = '{"a": 1}'
    else if (field.key === 'field') target[field.key] = spec.id === 'scenes.screenshot' ? 'C:/tmp/shot.png' : 'action_restart'
    else target[field.key] = SAMPLE_FIELD_VALUE[field.key] || 'Sample'
  }
  // hotkeys.trigger needs a group alongside the name (the plugin's hotkey_group)
  if (spec.id === 'hotkeys.trigger') target.group = 'Frontend'
  return target
}

const UUID_SOURCES = {
  '25fbb1ec-b9b3-4340-9edd-5a67babf67d0': 'Screen_Audio',
  '1394ad1e-1b92-419f-8aa7-a3f6cf35456f': 'Microphone',
  '352a1a83-5f66-4479-a6f0-688061d17202': 'VoiceChat',
  '49b3a445-d873-4b0d-a127-464b952f697e': 'Capture_Game',
  '4f173e16-658e-4746-b8f1-29375d7c437b': 'Music',
  'bde09b70-f1d3-436d-a3ea-626ce08cf8c2': 'alerts',
}
const UUID_SCENES = {
  '5a100cc6-b743-44d1-bbe2-0c08e0daf46a': 'Lobby',
  '34cde0fa-df23-439f-a051-bf5fcc42eb3d': 'Chat',
  'dba9f985-43ca-4118-a997-322f06f266b5': 'Game',
  '4cdc0915-3bb7-4b65-b45d-72e7fa3974f3': 'Recording',
}

function boundConfig(base) {
  const config = JSON.parse(JSON.stringify(base))
  config.obs = {
    bindings: [
      { control: 'fader.0', action: 'sources.volume', target: { name: 'Screen_Audio' } },
      { control: 'fader.4', action: 'sources.volume', target: { name: 'Music' } },
      { control: 'button.0', action: 'sources.mute', target: { name: 'Screen_Audio' } },
      { control: 'button.4', action: 'sources.mute', target: { name: 'Music' } },
      { control: 'button.5', action: 'scenes.switch', target: { name: 'Game' }, lamp: 'scenes.statusChange' },
      { control: 'key.0', action: 'recording.status' },
      { control: 'key.1', action: 'recording.pause' },
      { control: 'key.2', action: 'replaybuffer.save', lamp: 'replaybuffer.statusChanged' },
      { control: 'key.3', action: 'streaming.status' },
      { control: 'key.4', action: 'scenes.switch', target: { name: 'Lobby' } },
      { control: 'key.8', action: 'hotkeys.trigger', target: { name: "Soundboard: 'AGHHHHHH!'", group: 'Frontend' } },
      { control: 'key.9', action: 'none.action', lamp: 'scenes.statusChange', lampTarget: { name: 'Game' } },
    ],
  }
  return config
}

async function main() {
  const M = await load()
  const vectors = { generatedBy: 'scripts/export-mapping-vectors.mjs', version: 1 }

  // 1. the shipped configurations: controls, their MIDI messages, labels, decoding
  const configFiles = fs.readdirSync(path.join(ROOT, 'contract/default-configs')).filter((f) => f.endsWith('.json')).sort()
  vectors.configs = {}
  vectors.controlMessages = {}
  vectors.controlRefs = {}
  vectors.controlLabels = {}
  vectors.decode = []
  for (const file of configFiles) {
    const name = file.replace(/\.json$/, '')
    const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs', file), 'utf-8'))
    const layout = M.layoutOf(config)
    const messages = M.controlMessages(config)
    vectors.controlMessages[name] = messages
    vectors.controlRefs[name] = M.controlRefs(layout)
    vectors.controlLabels[name] = Object.fromEntries(M.controlRefs(layout).map((ref) => [ref, M.controlLabel(ref, layout)]))
    for (const message of messages) {
      const status = message.type === 'cc' ? 0xb0 : 0x90
      vectors.decode.push({ config: name, bytes: [status | message.channel, message.number, 64], result: M.decodeDeckMessage(messages, [status | message.channel, message.number, 64]) })
      vectors.decode.push({ config: name, bytes: [status | message.channel, message.number, 0], result: M.decodeDeckMessage(messages, [status | message.channel, message.number, 0]) })
    }
    vectors.decode.push({ config: name, bytes: [0x90, 0x7f, 0x7f], result: M.decodeDeckMessage(messages, [0x90, 0x7f, 0x7f]) })
  }

  // 2. every catalog action: label, fields, the requests it renders for three values
  vectors.actions = M.bindableActions().map((spec) => {
    const target = sampleTarget(M, spec)
    const requests = {}
    for (const value of [0, 64, 127]) requests[String(value)] = M.renderRequests(spec, target, value)
    return {
      id: spec.id,
      label: M.actionLabel(spec),
      shape: spec.shape,
      support: spec.support,
      thing: spec.thing,
      wsRequest: spec.wsRequest,
      range: spec.range || null,
      // required means truthy, exactly what incompleteFields' requiredFields() filters on
      fields: (spec.fields || []).map((f) => ({ key: f.key, required: Boolean(f.required), kind: f.kind, choices: (f.choices || []).map((c) => c.value) })),
      target,
      requests,
    }
  })
  vectors.actionIds = M.bindableActions().map((s) => s.id)

  // 3. LED states: the catalogue and how a binding resolves to one
  vectors.leds = M.LED_STATES.map((led) => {
    const target = { name: 'Music', scene: 'Game', source: 'Music', filter: 'Compressor', itemId: 3, id: 1, group: 'Frontend' }
    return {
      id: led.id,
      label: M.ledLabel(led),
      kind: led.kind,
      fields: (led.fields || []).map((f) => ({ key: f.key, required: f.required !== false, kind: f.kind })),
      sampleTarget: target,
      ledStateOf: M.ledStateOf({ action: 'none.action', lamp: led.id, lampTarget: target }),
      ledTargetOf: M.ledTargetOf({ action: 'none.action', lamp: led.id, lampTarget: target }),
    }
  })
  vectors.lampResolution = [
    { binding: { action: 'sources.mute', target: { name: 'Music' } }, led: M.ledStateOf({ action: 'sources.mute', target: { name: 'Music' } }) },
    { binding: { action: 'scenes.switch', target: { name: 'Game' } }, led: M.ledStateOf({ action: 'scenes.switch', target: { name: 'Game' } }) },
    { binding: { action: 'streaming.status' }, led: M.ledStateOf({ action: 'streaming.status' }) },
    { binding: { action: 'recording.status' }, led: M.ledStateOf({ action: 'recording.status' }) },
    { binding: { action: 'recording.pause' }, led: M.ledStateOf({ action: 'recording.pause' }) },
    { binding: { action: 'replaybuffer.status' }, led: M.ledStateOf({ action: 'replaybuffer.status' }) },
    { binding: { action: 'replaybuffer.save', lamp: 'replaybuffer.status' }, led: M.ledStateOf({ action: 'replaybuffer.save', lamp: 'replaybuffer.status' }) },
    { binding: { action: 'hotkeys.trigger', target: { name: 'X', group: 'Frontend' }, lamp: 'sources.muteChanged', lampTarget: { name: 'Music' } }, led: M.ledStateOf({ action: 'hotkeys.trigger', lamp: 'sources.muteChanged', lampTarget: { name: 'Music' } }) },
    { binding: { action: 'none.action', lamp: 'not.an.action' }, led: M.ledStateOf({ action: 'none.action', lamp: 'not.an.action' }) },
    { binding: { action: 'sources.mute', target: { name: 'Music' } }, ledTarget: M.ledTargetOf({ action: 'sources.mute', target: { name: 'Music' } }) },
  ]

  // 4. normalisation: what a raw mapping becomes
  vectors.normalise = [
    {},
    { bindings: [] },
    { bindings: [{ control: 'button.0', action: 'sources.mute', target: { name: 'Music' } }] },
    { bindings: [{ control: 'key.2', action: 'replaybuffer.save', lamp: 'replaybuffer.status' }] },
    { bindings: [{ control: 'key.3', action: 'streaming.status', lamp: 'unknown.lamp' }] },
    { bindings: [{ control: 'key.4', action: 'hotkeys.trigger', target: { name: 'H', group: 'Frontend' }, lamp: 'sources.muteChanged', lampTarget: { name: 'Music' } }] },
    { bindings: [{ control: 'bogus.1', action: 'sources.mute' }, { control: 'key.0', action: 'not.an.action' }] },
  ].map((raw) => ({ input: raw, output: M.normaliseObsMapping(raw) }))

  // 5. the owner's real profile through the importer
  const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/obs-midi-mg-rebell-profile.json'), 'utf-8'))
  const dual = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf-8'))
  vectors.import = {
    result: M.importObsMidiMgProfile(profile, { messages: M.controlMessages(dual), scenes: UUID_SCENES, sources: UUID_SOURCES }),
  }

  // 6. a bound configuration through both renderers
  const bound = boundConfig(dual)
  const nameToUuid = {
    sources: Object.fromEntries(Object.entries(UUID_SOURCES).map(([uuid, name]) => [name, uuid])),
    scenes: Object.fromEntries(Object.entries(UUID_SCENES).map(([uuid, name]) => [name, uuid])),
  }
  vectors.bridge = M.renderBridgeConfig(bound, '2026-01-01T00:00:00.000Z')
  vectors.profile = M.buildObsProfile(bound, '2026-01-01 00-00-00-000', nameToUuid)

  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, JSON.stringify(vectors, null, 1) + '\n', 'utf-8')
  const size = fs.statSync(OUT).size
  console.log(`vectors written: ${path.relative(ROOT, OUT)} (${(size / 1024).toFixed(1)} KB) — ${vectors.actions.length} actions, ${vectors.leds.length} LEDs, ${vectors.decode.length} decodes`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

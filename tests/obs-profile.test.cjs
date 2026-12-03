// The obs-midi-mg export is the fiddliest artifact this app produces: a JSON file
// the user imports into OBS, where a wrong message class or a wrong note shows up
// as a binding that never fires. Nothing guarded it before.
//
// This suite builds the profile from the shipped example, checks the envelope the
// plugin expects, counts the bindings it should carry, and — the regression this
// release fixes — proves the keypad bindings follow the Key Map rather than the
// old base-note arithmetic.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const requireFromConfigurator = createRequire(path.join(ROOT, 'configurator', 'package.json'))

async function loadProfileBuilder() {
  const esbuild = requireFromConfigurator('esbuild')
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-')), 'obs-profile.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/obs-profile.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

const EXAMPLES = path.join(ROOT, 'examples')
const read = (name) => JSON.parse(fs.readFileSync(path.join(EXAMPLES, name), 'utf8'))

async function main() {
  const { buildObsProfile, OBS_MSG_CC, OBS_MSG_NOTE_ON, OBS_ACTION_PLACEHOLDER } = await loadProfileBuilder()

  const dual = read('dual_pico2.json')
  const profile = buildObsProfile(dual, '2026-01-01 00-00-00-000')

  // 1. The envelope the plugin imports ------------------------------------------------------

  assert.strictEqual(profile.file_version, 4, 'obs-midi-mg v3 exports file_version 4')
  assert.strictEqual(profile.plugin_version, 'v3.1.5')
  assert.deepStrictEqual(profile.preferences, { api: 5, message_mode: 0 })
  assert.strictEqual(profile.savedate, '2026-01-01 00-00-00-000', 'the savedate must be reproducible')
  assert.strictEqual(profile.devices.length, 2, 'an export carries the plugin device table')
  const active = profile.devices.find((device) => device.active === 1)
  assert.ok(active, 'the RebellDeck device must be the active one')
  assert.strictEqual(active.name, 'RebellDeck v2 MIDI Interface', 'the plugin matches the name Windows enumerates')

  const [collection] = profile.collections
  assert.strictEqual(collection.name, 'RebellDeck')
  const bindings = collection.bindings
  assert.ok(Array.isArray(bindings) && bindings.length > 0, 'the export carries bindings')

  // 2. Every binding is importable ----------------------------------------------------------

  for (const binding of bindings) {
    assert.strictEqual(binding.type, 0)
    assert.strictEqual(binding.enabled, true)
    assert.strictEqual(binding.messages.length, 1, `${binding.name} must carry exactly one message`)
    const [message] = binding.messages
    assert.strictEqual(message.device, 'RebellDeck v2 MIDI Interface')
    assert.ok([OBS_MSG_CC, OBS_MSG_NOTE_ON].includes(message.id), `${binding.name} has an unknown message class`)
    assert.ok(message.channel.value >= 1 && message.channel.value <= 16, `${binding.name} channel out of range`)
    assert.ok(binding.actions.length === 1 && binding.actions[0].id === OBS_ACTION_PLACEHOLDER)
  }

  // 3. One binding per control ---------------------------------------------------------------

  const masterFaders = dual.master.faders.count
  const slaveButtons = dual.slave.buttons.count
  const keypad = dual.slave.keypad.rows * dual.slave.keypad.cols
  assert.strictEqual(
    bindings.length,
    1 + masterFaders + slaveButtons + keypad,
    'encoder + master faders + slave buttons + keypad'
  )

  const byName = (name) => bindings.filter((binding) => binding.name.startsWith(name))

  // 4. Keypad bindings follow the Key Map ----------------------------------------------------

  const keypadBindings = byName('Keypad ')
  assert.strictEqual(keypadBindings.length, keypad)

  // The shipped examples predate the Key Map, so they take the base-note fallback.
  const baseNote = dual.midi.mappings.slave_keypad.base_note
  assert.deepStrictEqual(
    keypadBindings.map((binding) => binding.messages[0].note.value),
    Array.from({ length: keypad }, (_, index) => baseNote + index),
    'a config without a key map exports base_note + index'
  )

  // With a Key Map, the export has to carry those notes — this is the regression.
  const mapped = JSON.parse(JSON.stringify(dual))
  mapped.slave.keypad.key_notes = Array.from({ length: keypad }, (_, index) => 100 - index)
  const mappedProfile = buildObsProfile(mapped, '2026-01-01 00-00-00-000')
  const mappedNotes = mappedProfile.collections[0].bindings
    .filter((binding) => binding.name.startsWith('Keypad '))
    .map((binding) => binding.messages[0].note.value)
  assert.deepStrictEqual(mappedNotes, mapped.slave.keypad.key_notes,
    'the exported notes must be the ones the keys send, not base_note + index')

  // A CC keypad exports CC messages, not notes -----------------------------------------------

  const ccKeypad = JSON.parse(JSON.stringify(dual))
  ccKeypad.midi.mappings.slave_keypad.type = 'cc'
  delete ccKeypad.slave.keypad.key_notes
  const ccProfile = buildObsProfile(ccKeypad, '2026-01-01 00-00-00-000')
  const ccBindings = ccProfile.collections[0].bindings.filter((binding) => binding.name.startsWith('Keypad '))
  for (const binding of ccBindings) {
    assert.strictEqual(binding.messages[0].id, OBS_MSG_CC, 'a CC keypad must export CC messages')
  }

  // 5. Channels are one-based, as the plugin expects -----------------------------------------

  const encoder = bindings.find((binding) => binding.name.startsWith('Encoder'))
  assert.ok(encoder, 'the encoder binding is missing')
  assert.strictEqual(encoder.messages[0].channel.value, dual.midi.mappings.encoder.channel + 1)
  assert.strictEqual(encoder.messages[0].control.value, dual.midi.mappings.encoder.cc)

  console.log('OBS-PROFILE TEST: PASS')
}

main().catch((error) => {
  console.error(error.message)
  console.log('OBS-PROFILE TEST: FAIL')
  process.exit(1)
})

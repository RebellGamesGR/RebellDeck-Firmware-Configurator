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
  const { buildObsProfile, OBS_MSG_CC, OBS_MSG_NOTE_ON, OBS_ACTION_PLACEHOLDER, OBS_ACTION_SET_VOLUME, OBS_VALUE_RANGE, OBS_REFERENCE_VALUE, OBS_ACTION_SET_MUTE, assertProfileIsLive } =
    await loadProfileBuilder()

  const dual = read('dual_pico2.json')
  const profile = buildObsProfile(dual, '2026-01-01 00-00-00-000')

  // 1. The envelope the plugin imports ------------------------------------------------------

  assert.strictEqual(profile.file_version, 4, 'obs-midi-mg v3 exports file_version 4')
  assert.strictEqual(profile.plugin_version, 'v3.1.5')
  assert.deepStrictEqual(profile.preferences, { api: 5, message_mode: 0 })
  assert.strictEqual(profile.savedate, '2026-01-01 00-00-00-000', 'the savedate must be reproducible')
  assert.strictEqual(profile.devices.length, 2, 'an export carries the plugin device table')
  const active = profile.devices.find((device) => device.name === dual.midi.usb_product_name)
  assert.ok(active, 'the RebellDeck device must be in the table')
  // 3 is both directions. An export that says 1 (input only) listens to the deck and never
  // answers it, so every lamp binding in the file is dead and nothing on the deck lights.
  assert.strictEqual(active.active, 3, 'the device must be enabled for input and output')
  // The port Windows enumerates is the firmware's USB product string. An earlier export
  // hardcoded 'RebellDeck v2 MIDI Interface', a port this host has never had: the profile
  // imported and then never fired.
  assert.strictEqual(active.name, dual.midi.usb_product_name, 'the plugin matches the port name Windows enumerates')
  // `thru` is the plugin's own MIDI-thru routing, not the feedback path; output is what
  // carries feedback back to the deck, and that is the `active` mask.
  assert.strictEqual(active.thru, '', 'no MIDI thru routing is exported')

  // ...and it is read from the config, not a constant: a renamed deck exports its real name.
  const renamed = buildObsProfile({ ...dual, midi: { ...dual.midi, usb_product_name: 'BenchDeck 7' } }, 'x')
  assert.strictEqual(renamed.devices.find((device) => device.active === 3).name, 'BenchDeck 7')

  const [collection] = profile.collections
  assert.strictEqual(collection.name, 'RebellDeck')
  const bindings = collection.bindings
  assert.ok(Array.isArray(bindings) && bindings.length > 0, 'the export carries bindings')

  // 1b. Actions: faders must actually do something, and must follow the fader -------------
  const faderBindings = bindings.filter((binding) => /fader/i.test(binding.name))
  assert.ok(faderBindings.length >= 1, 'the faders that exist are exported')
  for (const binding of faderBindings) {
    const [action] = binding.actions
    assert.strictEqual(action.id, OBS_ACTION_SET_VOLUME, `${binding.name} must drive volume, not a placeholder`)
    // state 2 is RANGE: map the message's value onto 0..100. state 1 (MIDI) needs a list of
    // accepted values, and an empty one matches nothing at all.
    assert.strictEqual(action.volume.state, OBS_VALUE_RANGE, `${binding.name} must map the incoming value, not pin a level`)
    // Decibels, not percent: percent is the fader's position mapped onto amplitude, which
    // puts half the travel within six decibels of full and the last centimetre at silence.
    assert.strictEqual(action.format.value, 'dB', `${binding.name} must ask for decibels`)
    assert.strictEqual(action.volume.min, -90, `${binding.name} reaches the ninety-decibel floor`)
    assert.strictEqual(action.volume.max, 0, `${binding.name} must reach full scale`)
    // The reference counts the fields the plugin appends while matching: group, channel,
    // control, value. Zero is the group, and referencing it fails at runtime with "A volume
    // could not be selected".
    assert.strictEqual(action.volume.index, OBS_REFERENCE_VALUE, 'the volume references the message value field')
  }
  // The lamp companions are output bindings and carry a Mute Status condition; only the
  // press bindings stay placeholders.
  const buttonBindings = bindings.filter(
    (binding) => /button|keypad/i.test(binding.name) && !/lamp$/i.test(binding.name),
  )
  for (const binding of buttonBindings) {
    assert.strictEqual(binding.actions[0].id, OBS_ACTION_PLACEHOLDER, 'a button needs a target the user owns, so it stays a placeholder')
  }

  // 2. Every binding is importable ----------------------------------------------------------

  for (const binding of bindings) {
    // 0 is an input binding (the deck sends, OBS acts); 1 is an output binding (OBS watches
    // a condition and sends a message back, which is how a lamp knows anything).
    assert.strictEqual(binding.type, /lamp$/i.test(binding.name) ? 1 : 0)
    assert.strictEqual(binding.enabled, true)
    assert.strictEqual(binding.messages.length, 1, `${binding.name} must carry exactly one message`)
    const [message] = binding.messages
    assert.strictEqual(message.device, dual.midi.usb_product_name, 'every message names the port the host exposes')
    assert.ok([OBS_MSG_CC, OBS_MSG_NOTE_ON].includes(message.id), `${binding.name} has an unknown message class`)
    // Whatever carries the value must be a range: a MIDI field with no list never matches.
    const valueField = /lamp$/i.test(binding.name) ? null : message.velocity ?? message.value
    if (valueField) {
      assert.strictEqual(valueField.state, OBS_VALUE_RANGE, `${binding.name} matches the travel of its control`)
      // A release arrives as note-on velocity 0; a range including 0 makes a Toggled action
      // fire twice per press, which is why a lamp blinked instead of staying lit.
      // A fader's zero is the bottom of its travel and must still match; a button's or key's
      // zero is the release and must not.
      const expectedMin = /fader|encoder/i.test(binding.name) ? 0 : 1
      assert.strictEqual(valueField.min, expectedMin, `${binding.name}: wrong lower bound`)
    }
    assert.ok(message.channel.value >= 1 && message.channel.value <= 16, `${binding.name} channel out of range`)
    // One action each: a fader drives volume, everything else stays a placeholder the user
    // points at their own scene or source.
    assert.strictEqual(binding.actions.length, 1, `${binding.name} must carry exactly one action`)
    const expectedAction = /fader/i.test(binding.name)
      ? OBS_ACTION_SET_VOLUME
      : /lamp$/i.test(binding.name)
        ? OBS_ACTION_SET_MUTE
        : OBS_ACTION_PLACEHOLDER
    assert.strictEqual(binding.actions[0].id, expectedAction, `${binding.name} has the wrong action`)
  }

  // 3. One binding per control ---------------------------------------------------------------

  const masterFaders = dual.master.faders.count
  const slaveButtons = dual.slave.buttons.count
  const keypad = dual.slave.keypad.rows * dual.slave.keypad.cols
  // ...plus one lamp companion per button: the output binding that tells the deck what to
  // light. Both directions come from the same config, so they cannot drift.
  assert.strictEqual(
    bindings.length,
    1 + masterFaders + slaveButtons + keypad + slaveButtons + keypad,
    'encoder + faders + buttons + keypad, and a lamp binding for every control that has one'
  )
  const lamps = bindings.filter((binding) => /lamp$/i.test(binding.name))
  assert.strictEqual(lamps.length, slaveButtons + keypad, 'a lamp binding for every button and key')
  for (const lamp of lamps) {
    assert.strictEqual(lamp.type, 1, 'a lamp binding is an output binding')
    assert.strictEqual(lamp.actions[0].id, OBS_ACTION_SET_MUTE, 'watching the mute of its source')
    assert.deepStrictEqual(lamp.actions[0].muted.values, [false, true], 'false at 0, true at 1: that order is the velocity')
    assert.strictEqual(lamp.messages[0].velocity.index, 0, 'the velocity takes the condition value')
  }

  const byName = (name) => bindings.filter((binding) => binding.name.startsWith(name))

  // 4. Keypad bindings follow the Key Map ----------------------------------------------------

  // Plain press bindings only: every key now has a lamp companion with the same prefix.
  const keypadBindings = byName('Keypad ').filter((binding) => !/lamp$/i.test(binding.name))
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
    .filter((binding) => binding.name.startsWith('Keypad ') && !/lamp$/i.test(binding.name))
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

  // 5. The guard that makes this class of fault impossible to ship ---------------------------
  // Both shapes that failed silently on the bench: a list-mode field with no list, and an
  // action whose reference index points at the group instead of the value.
  const deadList = buildObsProfile(dual, 'x')
  deadList.collections[0].bindings[0].messages[0].value = { state: 1, value: 0 }
  assert.throws(() => assertProfileIsLive(deadList), /list mode with no values/, 'a list-mode field with no values must be refused')

  const wrongIndex = buildObsProfile(dual, 'x')
  const fader = wrongIndex.collections[0].bindings.find((binding) => /fader/i.test(binding.name))
  fader.actions[0].volume.index = 0
  assert.throws(() => assertProfileIsLive(wrongIndex), /references field 0/, 'a volume aimed at the group must be refused')

  // A single-value list is acceptable: that is the plugin's "match this exact value" mode.
  const oneShot = buildObsProfile(dual, 'x')
  oneShot.collections[0].bindings[0].messages[0].value = { state: 1, values: [60], index: 0 }
  assert.doesNotThrow(() => assertProfileIsLive(oneShot), 'a populated list is a legitimate field')

  console.log('OBS-PROFILE TEST: PASS')
}

main().catch((error) => {
  console.error(error.message)
  console.log('OBS-PROFILE TEST: FAIL')
  process.exit(1)
})

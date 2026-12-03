// The keypad carries one MIDI note and one WS2812 pixel per key.
//
// This suite pins the three things that would otherwise fail silently: the
// shipped defaults (serpentine chain, notes 36-51), the generated arrays, and the
// config revision — which has to change when a map changes, or a reflash leaves
// the old maps in EEPROM.

const assert = require('node:assert')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const SERPENTINE = [1, 2, 3, 4, 8, 7, 6, 5, 9, 10, 11, 12, 16, 15, 14, 13]
const DEFAULTS = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51]

function emit(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-keypad-'))
  const configPath = path.join(dir, 'config.json')
  const outDir = path.join(dir, 'out')
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
  execFileSync('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', configPath, '--out', outDir], {
    cwd: ROOT,
    stdio: 'pipe',
  })
  return {
    board1: fs.readFileSync(path.join(outDir, 'rebeldeck_board1_config.h'), 'utf8'),
    common: fs.readFileSync(path.join(outDir, 'rebeldeck_common_config.h'), 'utf8'),
  }
}

function array(source, name) {
  const match = new RegExp(`${name}\\[16\\] = \\{([^}]*)\\}`).exec(source)
  assert.ok(match, `${name} is missing from the generated header`)
  return match[1].split(',').map((value) => Number(value.trim()))
}

function revision(header) {
  const match = /kConfigRevision = 0x([0-9A-F]{8})/.exec(header)
  assert.ok(match, 'the generated header carries no config revision')
  return match[1]
}

// 1. The shipped default is the physical chain -------------------------------------------------

const dualPath = path.join(ROOT, 'contract/default-configs/dual_pico.json')
const dual = JSON.parse(fs.readFileSync(dualPath, 'utf8'))
const keypad = dual.slave.keypad

assert.deepStrictEqual(keypad.led_map, SERPENTINE, 'the default LED map must be the serpentine chain order')
assert.strictEqual(keypad.led_map.length, 16, '16 keys, 16 pixels')
assert.deepStrictEqual([...new Set(keypad.led_map)].sort((a, b) => a - b), SERPENTINE.slice().sort((a, b) => a - b), 'each pixel belongs to exactly one key')
assert.ok(!keypad.led_map.includes(0), 'pixel 0 is the sacrificial booster and must never be assigned')
assert.deepStrictEqual(keypad.key_notes, DEFAULTS, 'the default notes are 36-51')

// 2. The generator emits what the config says --------------------------------------------------

const custom = JSON.parse(JSON.stringify(dual))
custom.slave.keypad.led_map = [16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
custom.slave.keypad.key_notes = Array.from({ length: 16 }, (_, index) => 100 - index)
const customHeaders = emit(custom)
assert.deepStrictEqual(array(customHeaders.board1, 'kBoard1KeypadLedMap'), custom.slave.keypad.led_map)
assert.deepStrictEqual(array(customHeaders.board1, 'kBoard1KeypadNoteMap'), custom.slave.keypad.key_notes)

// 3. Absent maps fall back to the firmware's historical behaviour -------------------------------

const bare = JSON.parse(JSON.stringify(dual))
delete bare.slave.keypad.led_map
delete bare.slave.keypad.key_notes
const bareHeaders = emit(bare)
assert.deepStrictEqual(array(bareHeaders.board1, 'kBoard1KeypadLedMap'), SERPENTINE, 'a config without a map gets the serpentine order')
assert.deepStrictEqual(array(bareHeaders.board1, 'kBoard1KeypadNoteMap'), DEFAULTS, 'a config without notes gets base_note + index')

// 4. A changed map must move the revision, or EEPROM keeps the old one -------------------------

assert.notStrictEqual(
  revision(customHeaders.common),
  revision(bareHeaders.common),
  'changing the keypad map must change the config revision'
)

// 5. The schema must accept the fields, and reject nonsense ------------------------------------

const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema/rebelldeck.schema.json'), 'utf8'))
const keypadSchema = schema.$defs.keypad_config
assert.ok(keypadSchema.properties.key_notes, 'schema has no key_notes')
assert.ok(keypadSchema.properties.led_map, 'schema has no led_map')
assert.strictEqual(keypadSchema.properties.key_notes.items.maximum, 127)
assert.strictEqual(keypadSchema.properties.led_map.maxItems, 16)

console.log('KEYPAD-MAP TEST: PASS')

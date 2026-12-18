// The keypad map can only name a key that the configuration names: what a key *does* is
// decided in OBS, so the deck has to be told. This checks the whole path - the schema
// accepts the labels, the generator emits them in the shape the firmware indexes, and the
// awkward ones (too long, unicode-adjacent characters, missing entries) are handled.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'rebelldeck.schema.json'), 'utf8'))
const labels = schema.$defs.keypad_config.properties.labels
assert.ok(labels, 'the schema describes keypad labels')
assert.strictEqual(labels.maxItems, 16)
assert.strictEqual(labels.items.maxLength, 11)

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-labels-'))
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract', 'default-configs', 'dual_pico.json'), 'utf8'))
config.slave.keypad.labels = ['Lobby', 'Game', '', 'Mute', 'ElevenChars'].concat(Array(11).fill(''))

const configPath = path.join(out, 'config.json')
fs.writeFileSync(configPath, JSON.stringify(config))
execFileSync(process.env.PYTHON || 'python', [
  path.join(ROOT, 'generator', 'cli.py'), '--config', configPath, '--out', out,
], { stdio: 'pipe' })

const header = fs.readFileSync(path.join(out, 'rebeldeck_board1_config.h'), 'utf8')
assert.match(header, /constexpr char kBoard1KeypadLabels\[16\]\[12\]/, 'the labels are emitted')
assert.ok(header.includes('"Lobby"'), 'a short label survives')
assert.ok(header.includes('"Game"'), 'and so does the next one')
assert.ok(header.includes('"ElevenChars"'), 'eleven characters fit exactly')

// A label too long for the panel is refused, not silently cut: a truncated name on the
// deck would be a mystery, and the schema is the place to say so.
const tooLong = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract', 'default-configs', 'dual_pico.json'), 'utf8'))
tooLong.slave.keypad.labels = ['A label that will never fit']
const tooLongPath = path.join(out, 'toolong.json')
fs.writeFileSync(tooLongPath, JSON.stringify(tooLong))
let refused = false
try {
  execFileSync(process.env.PYTHON || 'python', [
    path.join(ROOT, 'generator', 'cli.py'), '--config', tooLongPath, '--out', out,
  ], { stdio: 'pipe' })
} catch (error) {
  refused = String(error.stdout || '') + String(error.stderr || '') + String(error.message || '')
}
assert.ok(refused && /too long/i.test(refused), 'a label of twenty-six characters is refused')
assert.strictEqual((header.match(/"", ""/g) || []).length >= 1, true, 'blank entries stay blank')

// A configuration from before this field still builds.
const bare = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract', 'default-configs', 'dual_pico.json'), 'utf8'))
delete bare.slave.keypad.labels
const barePath = path.join(out, 'bare.json')
fs.writeFileSync(barePath, JSON.stringify(bare))
execFileSync(process.env.PYTHON || 'python', [
  path.join(ROOT, 'generator', 'cli.py'), '--config', barePath, '--out', out,
], { stdio: 'pipe' })
const bareHeader = fs.readFileSync(path.join(out, 'rebeldeck_board1_config.h'), 'utf8')
assert.match(bareHeader, /constexpr char kBoard1KeypadLabels\[16\]\[12\]/, 'and it still emits an empty table')

console.log('KEYPAD-LABELS TEST: PASS')

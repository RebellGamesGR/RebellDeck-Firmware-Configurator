// T1 — the golden vectors for the Rust port.
//
// scripts/export-mapping-vectors.mjs runs the TypeScript reference (the mapping
// catalogue, the bridge renderer, the importer, the obs-midi-mg profile exporter)
// and writes tests/fixtures/vectors/mapping-vectors.json. The Rust modules in the
// Tauri project assert against that same file, so the two implementations cannot
// drift apart unnoticed. This test regenerates the file and fails when the
// committed copy is stale: a changed rule must arrive as a deliberate diff.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const COMMITTED = path.join(ROOT, 'tests/fixtures/vectors/mapping-vectors.json')
const SCRIPT = path.join(ROOT, 'scripts/export-mapping-vectors.mjs')

assert.ok(fs.existsSync(COMMITTED), 'tests/fixtures/vectors/mapping-vectors.json must be committed')
const committed = JSON.parse(fs.readFileSync(COMMITTED, 'utf-8'))

// regenerate to a temp file and compare
const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-vectors-test-')), 'vectors.json')
const run = spawnSync(process.execPath, [SCRIPT, '--out', tmp], { cwd: ROOT, encoding: 'utf-8', timeout: 60000 })
assert.strictEqual(run.status, 0, `the exporter must run: ${run.stderr || run.stdout}`)
const fresh = JSON.parse(fs.readFileSync(tmp, 'utf-8'))
assert.deepStrictEqual(committed, fresh, 'mapping-vectors.json is stale — run `node scripts/export-mapping-vectors.mjs` and commit the diff')

// sanity: the file actually covers what the Rust port has to reproduce
assert.strictEqual(committed.generatedBy, 'scripts/export-mapping-vectors.mjs')
assert.ok(committed.actions.length >= 35, `the catalogue is covered (${committed.actions.length} actions)`)
assert.deepStrictEqual(committed.actionIds, committed.actions.map((a) => a.id), 'actionIds match the action table order')
for (const action of committed.actions) {
  assert.ok(action.requests['64'] !== undefined, `${action.id} has a 64 render entry`)
  assert.ok(action.label && action.label.length > 0, `${action.id} has a label`)
}
const rendered = committed.actions.filter((a) => a.requests['64'] !== null).length
assert.ok(rendered >= 30, `most actions render requests for the sample target (${rendered})`)

assert.strictEqual(committed.leds.length, 20, 'all 20 LED states are in the vectors')
assert.strictEqual(new Set(committed.leds.map((l) => l.id)).size, 20, 'LED ids are unique')
for (const led of committed.leds) {
  assert.strictEqual(led.ledStateOf, led.id, `${led.id} resolves to itself`)
  assert.ok(led.label.includes('·'), `${led.id} has a category label`)
}

for (const [name, messages] of Object.entries(committed.controlMessages)) {
  assert.ok(messages.length >= 1, `${name} has control messages`)
  assert.deepStrictEqual(committed.controlRefs[name].length, messages.length, `${name}: every control has a message`)
}
assert.strictEqual(committed.controlMessages.dual_pico.length, 28, 'dual pico: 6 faders + 6 buttons + 16 keys')
assert.strictEqual(committed.controlLabels.dual_pico['key.15'], 'Keypad 16', 'keypad names are plain sequential')
for (const entry of committed.decode) {
  if (entry.bytes[2] === 0x7f && entry.bytes[1] === 0x7f) assert.strictEqual(entry.result, null, 'an unknown note decodes to null')
  else assert.ok(entry.result, `${entry.config} decodes ${JSON.stringify(entry.bytes)}`)
}

assert.strictEqual(committed.import.result.report.imported, 21, 'the owner’s profile imports 21 controls')
assert.strictEqual(committed.import.result.report.leds, 14, '14 LEDs')
assert.strictEqual(committed.import.result.report.disabled, 8, '8 disabled rows')
assert.strictEqual(committed.import.result.report.empty, 7, '7 empty rows')
assert.strictEqual(committed.import.result.mapping.bindings.length, 21)

assert.strictEqual(committed.bridge.bindings.length, 12, 'the bound config renders 12 bridge bindings')
assert.strictEqual(committed.bridge.bindings.filter((b) => b.action === 'sources.volume').length, 2, 'both faders in the bridge config')
// encoder 1 + master faders 3 + slave faders 3 + buttons 6×(input+lamp) + keys 16×(input+lamp) = 51
assert.strictEqual(committed.profile.collections[0].bindings.length, 51, 'the dual_pico profile carries every control and its lamp')

const normaliseLegacy = committed.normalise.find((n) => n.input.bindings && n.input.bindings[0] && n.input.bindings[0].lamp === 'replaybuffer.status')
assert.strictEqual(normaliseLegacy.output.bindings[0].lamp, 'replaybuffer.statusChanged', 'legacy lamp id normalised')
const normaliseUnknown = committed.normalise.find((n) => n.input.bindings && n.input.bindings[0] && n.input.bindings[0].lamp === 'unknown.lamp')
assert.strictEqual(normaliseUnknown.output.bindings[0].lamp, undefined, 'an unknown lamp id is dropped')

console.log('VECTORS TEST: PASS')

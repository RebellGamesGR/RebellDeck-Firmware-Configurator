// The app computes the configuration revision itself. This pins that implementation
// against the Python generator for every shipped configuration, so a change to one
// side that is not mirrored in the other fails here rather than on someone's bench.
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const requireFromConfigurator = createRequire(path.join(ROOT, 'configurator', 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-rev-')), 'config-revision.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/config-revision.ts')],
    bundle: true, format: 'esm', platform: 'neutral', outfile, logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

function pythonRevision(file) {
  const result = spawnSync('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', file, '--revision-only'], {
    encoding: 'utf8',
  })
  if (result.status !== 0) throw new Error(`generator failed for ${file}: ${result.stderr}`)
  const match = /0x[0-9a-fA-F]{8}/.exec(result.stdout)
  if (!match) throw new Error(`no revision in generator output for ${file}`)
  // The prefix stays lower-case: toUpperCase() on the whole string gives 0X, and the
  // deck reports 0x — a difference that once produced a false mismatch.
  return '0x' + match[0].slice(2).toUpperCase()
}

async function main() {
  const { configRevisionHex } = await load()
  const dir = path.join(ROOT, 'contract', 'default-configs')
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.json'))
  assert.ok(files.length >= 4, 'the shipped configurations must be present')

  for (const name of files) {
    const file = path.join(dir, name)
    const config = JSON.parse(fs.readFileSync(file, 'utf8'))
    const ours = configRevisionHex(config)
    const theirs = pythonRevision(file)
    assert.strictEqual(ours, theirs, `${name}: the app computes ${ours}, the generator ${theirs}`)
  }

  // A value the deck actually reported on hardware, so a silent break is visible here.
  // It has moved twice: from 0x294F7CA9 when the pin table joined the revision (a
  // reflash with rewired pins used to leave the old table in EEPROM), and again when the
  // table's field order was corrected to match struct PinTable - the app had been
  // hashing, and sending, a permuted table.
  const dual = JSON.parse(fs.readFileSync(path.join(dir, 'dual_pico.json'), 'utf8'))
  assert.strictEqual(configRevisionHex(dual), '0x5D6D3595', 'the shipped dual_pico revision changed')

  // Moving a pin must move the revision with it: that is what re-seeds the table.
  const movedPin = JSON.parse(JSON.stringify(dual))
  movedPin.master.display.pins.cs = 21
  assert.notStrictEqual(configRevisionHex(movedPin), configRevisionHex(dual), 'a moved display pin must change the revision')

  // Changing a value that seeds presets must change the revision.
  const changed = JSON.parse(JSON.stringify(dual))
  changed.midi.mappings.slave_keypad.base_note = 40
  assert.notStrictEqual(configRevisionHex(changed), configRevisionHex(dual), 'a keypad note change must bump the revision')

  const names = JSON.parse(JSON.stringify(dual))
  names.presets = names.presets || {}
  names.presets.names = ['one', 'two', 'three', 'four']
  assert.strictEqual(configRevisionHex(names), configRevisionHex(dual), 'preset names must not affect the revision')

  console.log(`CONFIG-REVISION TEST: PASS (${files.length} configurations)`)
}

main().catch((error) => {
  console.error(error.message)
  console.log('CONFIG-REVISION TEST: FAIL')
  process.exit(1)
})

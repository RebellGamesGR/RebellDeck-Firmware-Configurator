// "What would this flash change?"
//
// The prebuilt guard already compares the live config with the shipped image and
// refuses to flash a mismatch. That tells the user *that* it differs, not what
// differs — and the answer is often one pin or one flag, which is exactly the
// thing worth seeing before writing firmware.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const requireFromConfigurator = createRequire(path.join(ROOT, 'configurator', 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-diff-'))
  const outfile = path.join(dir, 'config-diff.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/config-diff.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

const DUAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf8'))
const clone = (value) => JSON.parse(JSON.stringify(value))
const find = (changes, path) => changes.find((change) => change.path === path)

async function main() {
  const { diffConfigs } = await load()

  // 1. A config compared with itself is unchanged -------------------------------------------

  assert.deepStrictEqual(diffConfigs(DUAL, clone(DUAL)), [], 'the same config must produce no changes')

  // 2. A pin change is reported, named, and readable ----------------------------------------

  const movedPin = clone(DUAL)
  movedPin.slave.keypad.row_pins[1] = 11
  const pinChanges = diffConfigs(DUAL, movedPin)
  assert.strictEqual(pinChanges.length, 1, `one edit, one change (got ${pinChanges.length})`)
  const pin = pinChanges[0]
  assert.strictEqual(pin.path, 'slave.keypad.row_pins[1]')
  assert.strictEqual(pin.label, 'Slave · keypad · row pins 2', 'array indices are one-based for a person')
  assert.strictEqual(pin.from, String(DUAL.slave.keypad.row_pins[1]))
  assert.strictEqual(pin.to, '11')

  // 3. A flag flip reads as on/off, not as true/false ----------------------------------------

  const flagOff = clone(DUAL)
  flagOff.features.midi_output = false
  const flagChanges = diffConfigs(DUAL, flagOff)
  assert.strictEqual(flagChanges.length, 1)
  assert.strictEqual(flagChanges[0].path, 'features.midi_output')
  assert.deepStrictEqual([flagChanges[0].from, flagChanges[0].to], ['on', 'off'])

  // 4. Arrays are shown whole, so a swapped key order is legible ------------------------------

  const swapped = clone(DUAL)
  swapped.slave.keypad.led_map = swapped.slave.keypad.led_map.slice().reverse()
  const ledChange = find(diffConfigs(DUAL, swapped), 'slave.keypad.led_map[0]')
  assert.ok(ledChange, 'each changed entry is its own line')
  assert.strictEqual(ledChange.label, 'Slave · keypad · led map 1')

  // 5. Metadata and presets never count as firmware changes ----------------------------------

  const cosmetic = clone(DUAL)
  cosmetic.metadata.name = 'Another project'
  cosmetic.metadata.description = 'renamed'
  cosmetic.presets.names = ['One', 'Two', 'Three', 'Four']
  assert.deepStrictEqual(diffConfigs(DUAL, cosmetic), [], 'names do not change the firmware')

  // 6. Adding and removing an optional section both read sensibly ----------------------------

  const noSlave = clone(DUAL)
  delete noSlave.slave
  const removed = diffConfigs(DUAL, noSlave)
  assert.ok(removed.length > 0)
  assert.ok(removed.every((change) => change.path.startsWith('slave.')), 'removing the slave board only reports slave lines')
  assert.strictEqual(removed[0].to, 'not set')

  // 7. Ordering is stable, so the panel does not jump between renders ------------------------

  const many = clone(DUAL)
  many.master.display.pins.cs = 21
  many.features.boot_animation = false
  many.slave.buttons.count = 5
  const paths = diffConfigs(DUAL, many).map((change) => change.path)
  assert.deepStrictEqual(paths, [...paths].sort((a, b) => a.localeCompare(b)))

  console.log('CONFIG-DIFF TEST: PASS')
}

main().catch((error) => {
  console.error(error.message)
  console.log('CONFIG-DIFF TEST: FAIL')
  process.exit(1)
})

#!/usr/bin/env node
// Guards the configuration the recovery flashes.
//
// contract/default-configs/<arch>.json is what "Restore known-good build" compiles
// and uploads, so it has to be the same configuration the wizard opens with — a
// stale file would recover a board into pins the user never chose. This test pins:
//   1. the files match what the renderer's createDefaultConfig() produces now
//   2. the comparison ignores metadata and preset names but catches a pin change
//   3. every shipped file is buildable (generator --validate-only)
//
// It once shipped images built from examples/dual_pico.json while the app opened
// with different pins, which is how "no PlatformIO needed" flashed firmware that
// did not match the wizard.

const { transformSync } = require('esbuild')
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

const root = path.resolve(__dirname, '../..')
const source = path.join(__dirname, '../src/renderer/src/lib/default-config.ts')
const dir = path.join(root, 'contract/default-configs')
const cli = path.join(root, 'generator/cli.py')
const FIXED_DATE = '2026-01-01'

const errors = []
const fail = (m) => errors.push(m)

// The module is ESM, so it is transpiled to a temp .mjs and imported.
async function main() {
  const { code } = transformSync(fs.readFileSync(source, 'utf8'), { loader: 'ts', format: 'esm', target: 'node18' })
  const tmp = path.join(os.tmpdir(), `rebelldeck-defaults-test-${process.pid}-${Date.now()}.mjs`)
  fs.writeFileSync(tmp, code)
  let mod
  try {
    mod = await import(pathToFileURL(tmp).href)
  } finally {
    fs.rmSync(tmp, { force: true })
  }

  const { ARCH_IDS, createDefaultConfig, comparableConfig, canonicalJson } = mod
  if (typeof createDefaultConfig !== 'function' || typeof comparableConfig !== 'function' || typeof canonicalJson !== 'function') {
    console.error('DEFAULT-CONFIGS TEST: FAIL\n  - default-config.ts did not export the expected helpers')
    process.exit(1)
  }

  // 1. Shipped files must be the current defaults.
  for (const arch of ARCH_IDS) {
    const file = path.join(dir, `${arch}.json`)
    if (!fs.existsSync(file)) {
      fail(`${arch}: missing ${path.relative(root, file)} — run npm run export:defaults`)
      continue
    }
    const shipped = JSON.parse(fs.readFileSync(file, 'utf8'))
    const current = createDefaultConfig(arch, FIXED_DATE)
    const a = canonicalJson(shipped)
    const b = canonicalJson(current)
    if (a !== b) {
      const diffKeys = []
      const walk = (x, y, p = '') => {
        if (diffKeys.length > 6) return
        if (x === y) return
        if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) {
          diffKeys.push(`${p || '<root>'}: ${JSON.stringify(x)} vs ${JSON.stringify(y)}`)
          return
        }
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], p ? `${p}.${k}` : k)
      }
      walk(shipped, current)
      fail(`${arch}.json is stale — regenerate with npm run export:defaults (${diffKeys.join('; ')})`)
    }

    // 3. Buildable, not merely parseable.
    const check = spawnSync('python', [cli, '--config', file, '--validate-only'], { encoding: 'utf8', windowsHide: true })
    if (check.status !== 0) {
      fail(`${arch}.json fails generator validation: ${(check.stderr || check.stdout).trim().slice(0, 200)}`)
    }
  }

  // 2. What the comparison must and must not notice.
  const base = createDefaultConfig('dual_pico', FIXED_DATE)
  const cosmetic = JSON.parse(JSON.stringify(base))
  cosmetic.metadata.name = 'Somebody else\'s deck'
  cosmetic.metadata.description = 'edited'
  cosmetic.presets.names = ['A', 'B', 'C', 'D']
  if (canonicalJson(comparableConfig(base)) !== canonicalJson(comparableConfig(cosmetic))) {
    fail('renaming the project or presets must not count as a mismatch — the image would still be correct')
  }

  // Derived, not a literal: the probe used to hard-code the old default (13 is now
  // the default), so it silently stopped testing anything the day the board moved.
  const pinChange = JSON.parse(JSON.stringify(base))
  pinChange.master.display.pins.cs = (base.master.display.pins.cs + 1) % 30
  if (canonicalJson(comparableConfig(base)) === canonicalJson(comparableConfig(pinChange))) {
    fail('moving a display pin MUST count as a mismatch — this is the bug the guard exists for')
  }

  const midiChange = JSON.parse(JSON.stringify(base))
  midiChange.midi.mappings.master_faders.base_cc = 60
  if (canonicalJson(comparableConfig(base)) === canonicalJson(comparableConfig(midiChange))) {
    fail('changing a MIDI mapping must count as a mismatch')
  }

  const keyOrder = { b: 1, a: [2, 3] }
  const reordered = { a: [2, 3], b: 1 }
  if (canonicalJson(keyOrder) !== canonicalJson(reordered)) {
    fail('canonicalJson is not key-order independent')
  }

  if (errors.length) {
    console.error('DEFAULT-CONFIGS TEST: FAIL')
    for (const e of errors) console.error(`  - ${e}`)
    process.exit(1)
  }
  console.log(`default configs checked: ${ARCH_IDS.length} (matches the wizard, buildable, comparison semantics)`)
  console.log('DEFAULT-CONFIGS TEST: PASS')
}

main().catch((e) => {
  console.error('DEFAULT-CONFIGS TEST: FAIL\n  -', e?.message || e)
  process.exit(1)
})

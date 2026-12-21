// Hold-to-activate delays on the KEYPAD (whole seconds 0–5 per key).
//
// 3.1.0 made hold keypad-only: the extra buttons act at once again, and a saved config
// carrying a retired `slave.buttons.hold_seconds` must be rejected by the schema (the app
// strips it on load — see dropRetiredButtonHold).
//
// What this pins: the schema accepts 0–5 whole seconds on keypad keys and rejects anything
// else (and rejects a button hold); the generator emits the per-board keypad table the
// firmware reads (and no button table); the configuration revision changes when a keypad
// hold is set (and stays put for the shipped configs, whose holds are all zero) with the
// app and generator agreeing; the firmware gates the keypad note only; the app exposes the
// fields and has no button hold section.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const REN = path.join(ROOT, 'configurator', 'src', 'renderer', 'src')
const requireFromConfigurator = createRequire(path.join(ROOT, 'configurator', 'package.json'))

function run(cmd, args, cwd = ROOT) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8' })
  return result
}

async function loadRevision() {
  const esbuild = requireFromConfigurator('esbuild')
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-hold-')), 'config-revision.mjs')
  await esbuild.build({
    entryPoints: [path.join(REN, 'lib/config-revision.ts')],
    bundle: true, format: 'esm', platform: 'neutral', outfile, logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

function pythonRevision(file) {
  const r = run('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', file, '--revision-only'])
  if (r.status !== 0) throw new Error(`generator failed: ${r.stderr}`)
  const match = /0x[0-9a-fA-F]{8}/.exec(r.stdout)
  if (!match) throw new Error(`no revision in output: ${r.stdout}`)
  return '0x' + match[0].slice(2).toUpperCase()
}

function validate(file) {
  const code = [
    'import json, sys',
    'import jsonschema',
    'schema = json.load(open(sys.argv[1], encoding="utf-8"))',
    'cfg = json.load(open(sys.argv[2], encoding="utf-8"))',
    'try:',
    '    jsonschema.validate(cfg, schema)',
    '    print("valid")',
    'except Exception as e:',
    '    print("invalid:", str(e).splitlines()[0])',
  ].join('\n')
  const r = run('python', ['-c', code, path.join(ROOT, 'schema/rebelldeck.schema.json'), file])
  return (r.stdout || '').trim()
}

;(async () => {
  const dual = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf8'))
  const rev = await loadRevision()

  // --- 1. the shipped default carries a zero keypad hold array and no button hold -------
  assert.strictEqual(dual.slave.keypad.hold_seconds.length, 16, 'keypad hold_seconds has sixteen entries')
  assert.ok(dual.slave.keypad.hold_seconds.every((v) => v === 0), 'shipped keypad holds are all zero')
  assert.ok(!('hold_seconds' in dual.slave.buttons), 'the buttons config no longer carries hold_seconds')
  assert.strictEqual(rev.configRevisionHex(dual), '0x5D6D3595', 'all-zero holds leave the shipped revision alone')

  // --- 2. schema rules ---------------------------------------------------------------
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-hold-cfg-'))
  const withHold = JSON.parse(JSON.stringify(dual))
  withHold.slave.keypad.hold_seconds[1] = 2
  withHold.slave.keypad.hold_seconds[10] = 5
  const goodFile = path.join(tmp, 'hold.json')
  fs.writeFileSync(goodFile, JSON.stringify(withHold))
  assert.strictEqual(validate(goodFile), 'valid', 'whole seconds 0–5 on keypad keys are accepted')

  for (const [label, value] of [['6 seconds', 6], ['a negative hold', -1], ['fractional seconds', 1.5]]) {
    const bad = JSON.parse(JSON.stringify(withHold))
    bad.slave.keypad.hold_seconds[0] = value
    const f = path.join(tmp, `bad-${Math.abs(value)}.json`)
    fs.writeFileSync(f, JSON.stringify(bad))
    assert.ok(validate(f).startsWith('invalid:'), `${label} is rejected`)
  }
  const buttonHold = JSON.parse(JSON.stringify(dual))
  buttonHold.slave.buttons.hold_seconds = [1, 0, 0, 0, 0, 0]
  const buttonHoldFile = path.join(tmp, 'button-hold.json')
  fs.writeFileSync(buttonHoldFile, JSON.stringify(buttonHold))
  assert.ok(validate(buttonHoldFile).startsWith('invalid:'), 'a retired buttons hold_seconds is rejected by the schema')

  // --- 3. generator output ------------------------------------------------------------
  const outDir = path.join(tmp, 'gen')
  const gen = run('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', goodFile, '--out', outDir])
  assert.strictEqual(gen.status, 0, `generator accepted the hold config: ${gen.stderr}`)
  const board1 = fs.readFileSync(path.join(outDir, 'rebeldeck_board1_config.h'), 'utf8')
  assert.ok(
    board1.includes('constexpr uint8_t kBoard1KeypadHoldSeconds[16] = {0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0};'),
    'slave keypad hold seconds are emitted per key',
  )
  assert.ok(!/ButtonHoldSeconds/.test(board1), 'no button hold table is emitted any more')
  const board0 = fs.readFileSync(path.join(outDir, 'rebeldeck_board0_config.h'), 'utf8')
  assert.ok(board0.includes('constexpr uint8_t kBoard0KeypadHoldSeconds[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};'), 'the master board header carries the table too (zeros)')

  // --- 4. revision ------------------------------------------------------------------
  assert.notStrictEqual(rev.configRevisionHex(withHold), rev.configRevisionHex(dual), 'a keypad hold time changes the revision')
  assert.strictEqual(rev.configRevisionHex(withHold), pythonRevision(goodFile), 'the app and the generator agree on the hold revision')

  // --- 5. the firmware gates the keypad note only -----------------------------------
  const configHeader = fs.readFileSync(path.join(ROOT, 'firmware/include/rebeldeck_config.h'), 'utf8')
  assert.ok(configHeader.includes('kKeypadHoldMs[16]') && configHeader.includes('kBoard1KeypadHoldSeconds[15]) * 1000U'), 'keypad hold ms table derives from the generated seconds')
  assert.ok(!configHeader.includes('kButtonHoldMs'), 'the button hold table is gone')
  const master = fs.readFileSync(path.join(ROOT, 'firmware/src/rebeldeck_master.cpp'), 'utf8')
  assert.ok(master.includes('bool MasterApp::heldLongEnough(bool down, uint32_t holdMs, uint32_t &since, bool &met)'), 'the hold helper exists')
  assert.ok(master.includes('heldLongEnough(keypadPressed_[i], Config::kKeypadHoldMs[i]'), 'the keypad press is held before it counts')
  assert.ok(master.includes('syncNote(buttonPressed_[i], map.buttonNotes[i]'), 'buttons send their note directly again')
  assert.ok(!master.includes('kButtonHoldMs') && !master.includes('buttonHoldSince_'), 'no button hold tracking remains in the master')
  assert.ok(/if \(now - since >= holdMs\) \{\s*met = true;\s*return true;/.test(master), 'the note fires once the hold time has elapsed')
  assert.ok(/if \(!down\) \{\s*since = 0;\s*met = false;\s*return false;/.test(master), 'letting go before the hold time resets the timer and sends nothing')
  const masterH = fs.readFileSync(path.join(ROOT, 'firmware/src/rebeldeck_master.h'), 'utf8')
  assert.ok(masterH.includes('keypadHoldSince_[16]') && masterH.includes('keypadHoldMet_[16]'), 'master.h declares the keypad hold state')
  assert.ok(!masterH.includes('buttonHoldSince_') && !masterH.includes('buttonHoldMet_'), 'master.h has no button hold state')

  // --- 6. the app exposes the keypad field and not the button one -------------------
  const app = fs.readFileSync(path.join(REN, 'App.tsx'), 'utf8')
  assert.ok(app.includes("updateConfig('slave.keypad.hold_seconds'") && app.includes('data-testid={`keypad-hold-${index}`}'), 'keypad step has per-key hold selectors')
  assert.ok(!app.includes("updateConfig('slave.buttons.hold_seconds'") && !app.includes('data-testid={`button-hold-${index}`}'), 'the buttons step has no hold selectors')
  assert.ok((app.match(/title="Hold to Activate"/g) || []).length === 1, 'Hold to Activate appears once, on the keypad step')
  const defaults = fs.readFileSync(path.join(REN, 'lib/default-config.ts'), 'utf8')
  assert.ok(defaults.includes('blink_seconds?: number[]'), 'the config type carries blink_seconds')
  assert.ok(!/buttons: \{[^}]*hold_seconds/.test(defaults), 'the buttons defaults no longer carry hold_seconds')
  const model = fs.readFileSync(path.join(REN, 'app/model.ts'), 'utf8')
  assert.ok(model.includes('export function dropRetiredButtonHold'), 'a loader migration drops the retired button hold field')

  // --- 7. the migration strips the retired field from BOTH boards --------------------
  // A 3.0.x configuration carries hold_seconds on master.buttons and slave.buttons (the old
  // defaults seeded both); missing one left the 3.1.0 validator rejecting the file with
  // "Additional properties are not allowed ('hold_seconds' was unexpected)".
  const esbuild = requireFromConfigurator('esbuild')
  const modelOut = path.join(tmp, 'model.cjs')
  await esbuild.build({ entryPoints: [path.join(REN, 'app/model.ts')], bundle: true, format: 'cjs', platform: 'node', outfile: modelOut, logLevel: 'silent' })
  const modelMod = require(modelOut)
  const legacy = JSON.parse(JSON.stringify(dual))
  legacy.master.buttons.hold_seconds = Array(6).fill(0)
  legacy.slave.buttons.hold_seconds = [2, 0, 0, 0, 0, 0]
  legacy.master.keypad.hold_seconds = Array(16).fill(0)
  const loaded = modelMod.mergeOntoDefaults(legacy)
  assert.ok(!('hold_seconds' in loaded.master.buttons), 'master.buttons.hold_seconds is dropped on load')
  assert.ok(!('hold_seconds' in loaded.slave.buttons), 'slave.buttons.hold_seconds is dropped on load')
  assert.ok(Array.isArray(loaded.master.keypad.hold_seconds) && loaded.master.keypad.hold_seconds.length === 16, 'keypad hold_seconds is kept')
  const loadedFile = path.join(tmp, 'loaded.json')
  fs.writeFileSync(loadedFile, JSON.stringify(loaded))
  assert.strictEqual(validate(loadedFile), 'valid', 'a 3.0.x configuration with both button holds loads and validates')

  console.log('HOLD-DELAY TEST: PASS')
})().catch((error) => {
  console.error('HOLD-DELAY TEST: FAIL')
  console.error(error)
  process.exit(1)
})

// Hold-to-activate delays (per keypad key / extra button, whole seconds 0–5).
//
// What this pins: the schema accepts 0–5 whole seconds and rejects anything else; the
// generator emits the per-board tables the firmware reads (and the config header derives
// milliseconds from them); the configuration revision changes when a hold time is set (and
// stays put for the shipped configs, whose holds are all zero) with the app and generator
// agreeing; the firmware carries the hold logic and the app exposes the fields.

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
  const dualPath = path.join(ROOT, 'contract/default-configs/dual_pico.json')
  const dual = JSON.parse(fs.readFileSync(dualPath, 'utf8'))
  const rev = await loadRevision()

  // --- 1. the shipped default carries zero hold arrays -----------------------------
  assert.strictEqual(dual.slave.keypad.hold_seconds.length, 16, 'keypad hold_seconds has sixteen entries')
  assert.ok(dual.slave.keypad.hold_seconds.every((v) => v === 0), 'shipped keypad holds are all zero')
  assert.strictEqual(dual.slave.buttons.hold_seconds.length, 6, 'buttons hold_seconds has six entries')
  assert.ok(dual.slave.buttons.hold_seconds.every((v) => v === 0), 'shipped button holds are all zero')
  assert.strictEqual(rev.configRevisionHex(dual), '0x5D6D3595', 'all-zero holds leave the shipped revision alone')

  // --- 2. schema bounds --------------------------------------------------------------
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-hold-cfg-'))
  const withHold = JSON.parse(JSON.stringify(dual))
  withHold.slave.keypad.hold_seconds[1] = 2
  withHold.slave.keypad.hold_seconds[10] = 5
  withHold.slave.buttons.hold_seconds[2] = 3
  const goodFile = path.join(tmp, 'hold.json')
  fs.writeFileSync(goodFile, JSON.stringify(withHold, null, 2))
  assert.strictEqual(validate(goodFile), 'valid', 'whole seconds 0–5 are accepted')

  const tooLong = JSON.parse(JSON.stringify(withHold))
  tooLong.slave.keypad.hold_seconds[0] = 6
  const tooLongFile = path.join(tmp, 'too-long.json')
  fs.writeFileSync(tooLongFile, JSON.stringify(tooLong))
  assert.ok(validate(tooLongFile).startsWith('invalid:'), '6 seconds is rejected')
  const negative = JSON.parse(JSON.stringify(withHold))
  negative.slave.buttons.hold_seconds[0] = -1
  const negFile = path.join(tmp, 'neg.json')
  fs.writeFileSync(negFile, JSON.stringify(negative))
  assert.ok(validate(negFile).startsWith('invalid:'), 'a negative hold is rejected')
  const fractional = JSON.parse(JSON.stringify(withHold))
  fractional.slave.keypad.hold_seconds[0] = 1.5
  const fracFile = path.join(tmp, 'frac.json')
  fs.writeFileSync(fracFile, JSON.stringify(fractional))
  assert.ok(validate(fracFile).startsWith('invalid:'), 'fractional seconds are rejected (whole seconds only)')

  // --- 3. generator output ------------------------------------------------------------
  const outDir = path.join(tmp, 'gen')
  const gen = run('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', goodFile, '--out', outDir])
  assert.strictEqual(gen.status, 0, `generator accepted the hold config: ${gen.stderr}`)
  const board1 = fs.readFileSync(path.join(outDir, 'rebeldeck_board1_config.h'), 'utf8')
  assert.ok(
    board1.includes('constexpr uint8_t kBoard1KeypadHoldSeconds[16] = {0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0};'),
    'slave keypad hold seconds are emitted per key',
  )
  assert.ok(
    board1.includes('constexpr uint8_t kBoard1ButtonHoldSeconds[6] = {0, 0, 3, 0, 0, 0};'),
    'slave button hold seconds are emitted per button',
  )
  const board0 = fs.readFileSync(path.join(outDir, 'rebeldeck_board0_config.h'), 'utf8')
  assert.ok(board0.includes('constexpr uint8_t kBoard0KeypadHoldSeconds[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};'), 'the master board header carries the table too (zeros)')

  // --- 4. revision ----------------------------------------------------------------
  assert.notStrictEqual(rev.configRevisionHex(withHold), rev.configRevisionHex(dual), 'a hold time changes the revision')
  assert.strictEqual(rev.configRevisionHex(withHold), pythonRevision(goodFile), 'the app and the generator agree on the hold revision')
  const buttonOnly = JSON.parse(JSON.stringify(dual))
  buttonOnly.slave.buttons.hold_seconds[0] = 1
  const buttonFile = path.join(tmp, 'button.json')
  fs.writeFileSync(buttonFile, JSON.stringify(buttonOnly))
  assert.notStrictEqual(rev.configRevisionHex(buttonOnly), rev.configRevisionHex(dual), 'a button hold alone changes the revision')
  assert.strictEqual(rev.configRevisionHex(buttonOnly), pythonRevision(buttonFile), 'the app and the generator agree on a button-only hold')

  // --- 5. the firmware reads the table and gates the note --------------------------
  const configHeader = fs.readFileSync(path.join(ROOT, 'firmware/include/rebeldeck_config.h'), 'utf8')
  assert.ok(configHeader.includes('kButtonHoldMs[6]') && configHeader.includes('kBoard1ButtonHoldSeconds[0]) * 1000U'), 'buttons hold ms table derives from the generated seconds')
  assert.ok(configHeader.includes('kKeypadHoldMs[16]') && configHeader.includes('kBoard1KeypadHoldSeconds[15]) * 1000U'), 'keypad hold ms table derives from the generated seconds')
  const master = fs.readFileSync(path.join(ROOT, 'firmware/src/rebeldeck_master.cpp'), 'utf8')
  assert.ok(master.includes('bool MasterApp::heldLongEnough(bool down, uint32_t holdMs, uint32_t &since, bool &met)'), 'the hold helper exists')
  assert.ok(master.includes('heldLongEnough(buttonPressed_[i], Config::kButtonHoldMs[i]') && master.includes('heldLongEnough(keypadPressed_[i], Config::kKeypadHoldMs[i]'), 'buttons and keypad keys are gated by their own hold time')
  assert.ok(/if \(now - since >= holdMs\) \{\s*met = true;\s*return true;/.test(master), 'the note fires once the hold time has elapsed')
  assert.ok(/if \(!down\) \{\s*since = 0;\s*met = false;\s*return false;/.test(master), 'letting go before the hold time resets the timer and sends nothing')
  const masterH = fs.readFileSync(path.join(ROOT, 'firmware/src/rebeldeck_master.h'), 'utf8')
  for (const name of ['buttonHoldSince_[6]', 'buttonHoldMet_[6]', 'keypadHoldSince_[16]', 'keypadHoldMet_[16]']) {
    assert.ok(masterH.includes(name), `master.h declares ${name}`)
  }

  // --- 6. the app exposes the fields -------------------------------------------------
  const app = fs.readFileSync(path.join(REN, 'App.tsx'), 'utf8')
  assert.ok(app.includes("updateConfig('slave.keypad.hold_seconds'") && app.includes('data-testid={`keypad-hold-${index}`}'), 'keypad step has per-key hold selectors')
  assert.ok(app.includes("updateConfig('slave.buttons.hold_seconds'") && app.includes('data-testid={`button-hold-${index}`}'), 'buttons step has per-button hold selectors')
  assert.ok(app.includes("title=\"Hold to Activate\""), 'the sections are titled Hold to Activate')
  const defaults = fs.readFileSync(path.join(REN, 'lib/default-config.ts'), 'utf8')
  assert.ok(defaults.includes('hold_seconds?: number[]'), 'the config type carries hold_seconds')

  console.log('HOLD-DELAY TEST: PASS')
})().catch((error) => {
  console.error('HOLD-DELAY TEST: FAIL')
  console.error(error)
  process.exit(1)
})

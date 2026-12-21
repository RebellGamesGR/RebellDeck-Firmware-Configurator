// Keypad action-colour blink (slave.keypad.blink_seconds: 0, 0.5 or 1 per key).
//
// While a keypad key's action is active, its light alternates between the active and the
// base colour every half period: 0.5 s → 250 ms (two blinks a second), 1 s → 500 ms (one a
// second). 0 keeps the solid active colour. When the action goes inactive the key shows the
// base colour and stops blinking. Implemented on the slave firmware (it draws the pixels and
// receives the active mask), so it behaves the same through obs-midi-mg and the WebSocket
// bridge.
//
// What this pins: the schema accepts only 0 / 0.5 / 1 per key; the default is all zero and
// leaves the shipped revision alone; the generator emits half-period tables per board and
// revision parts that match the app; the slave's ObsStatus draw path reads the table and
// uses millis(); the app exposes the per-key selectors.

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
  return spawnSync(cmd, args, { cwd, encoding: 'utf8' })
}
async function loadRevision() {
  const esbuild = requireFromConfigurator('esbuild')
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-blink-')), 'config-revision.mjs')
  await esbuild.build({ entryPoints: [path.join(REN, 'lib/config-revision.ts')], bundle: true, format: 'esm', platform: 'neutral', outfile, logLevel: 'silent' })
  return import(pathToFileURL(outfile).href)
}
function pythonRevision(file) {
  const r = run('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', file, '--revision-only'])
  if (r.status !== 0) throw new Error(`generator failed: ${r.stderr}`)
  const m = /0x[0-9a-fA-F]{8}/.exec(r.stdout)
  if (!m) throw new Error(`no revision in output: ${r.stdout}`)
  return '0x' + m[0].slice(2).toUpperCase()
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
  return (run('python', ['-c', code, path.join(ROOT, 'schema/rebelldeck.schema.json'), file]).stdout || '').trim()
}

;(async () => {
  const dual = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf8'))
  const rev = await loadRevision()
  assert.strictEqual(typeof rev.keypadBlinkSeconds, 'function', 'config-revision exports keypadBlinkSeconds')

  // --- 1. shipped default: sixteen zeros, revision unchanged -------------------------
  assert.strictEqual(dual.slave.keypad.blink_seconds.length, 16, 'keypad blink_seconds has sixteen entries')
  assert.ok(dual.slave.keypad.blink_seconds.every((v) => v === 0), 'shipped blink times are all zero')
  assert.ok(!('blink_seconds' in dual.slave.buttons), 'blink is keypad-only (no buttons field)')
  assert.strictEqual(rev.configRevisionHex(dual), '0x5D6D3595', 'all-zero blink leaves the shipped revision alone')

  // --- 2. schema: only 0, 0.5 and 1 -------------------------------------------------
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-blink-cfg-'))
  const withBlink = JSON.parse(JSON.stringify(dual))
  withBlink.slave.keypad.blink_seconds[1] = 0.5
  withBlink.slave.keypad.blink_seconds[3] = 1
  const goodFile = path.join(tmp, 'blink.json')
  fs.writeFileSync(goodFile, JSON.stringify(withBlink))
  assert.strictEqual(validate(goodFile), 'valid', '0, 0.5 and 1 are accepted')
  for (const bad of [0.25, 2, -1, 'fast']) {
    const c = JSON.parse(JSON.stringify(withBlink))
    c.slave.keypad.blink_seconds[0] = bad
    const f = path.join(tmp, `bad-${String(bad).replace(/[^a-z0-9]/gi, '_')}.json`)
    fs.writeFileSync(f, JSON.stringify(c))
    assert.ok(validate(f).startsWith('invalid:'), `${JSON.stringify(bad)} is rejected`)
  }

  // --- 3. generator: half-period table (0, 250, 500 ms), both boards ----------------
  const outDir = path.join(tmp, 'gen')
  const gen = run('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', goodFile, '--out', outDir])
  assert.strictEqual(gen.status, 0, `generator accepted the blink config: ${gen.stderr}`)
  const board1 = fs.readFileSync(path.join(outDir, 'rebeldeck_board1_config.h'), 'utf8')
  assert.ok(
    board1.includes('constexpr uint16_t kBoard1KeypadBlinkHalfMs[16] = {0, 250, 0, 500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};'),
    '0.5 s becomes a 250 ms half period and 1 s a 500 ms one, per key',
  )
  const board0 = fs.readFileSync(path.join(outDir, 'rebeldeck_board0_config.h'), 'utf8')
  assert.ok(board0.includes('constexpr uint16_t kBoard0KeypadBlinkHalfMs[16] = {0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};'), 'the master board header carries the table too (zeros)')

  // --- 4. revision: blink alone and hold+blink both agree with the app --------------
  assert.notStrictEqual(rev.configRevisionHex(withBlink), rev.configRevisionHex(dual), 'a blink time changes the revision')
  assert.strictEqual(rev.configRevisionHex(withBlink), pythonRevision(goodFile), 'the app and the generator agree on the blink revision')
  const both = JSON.parse(JSON.stringify(withBlink))
  both.slave.keypad.hold_seconds[1] = 2
  const bothFile = path.join(tmp, 'both.json')
  fs.writeFileSync(bothFile, JSON.stringify(both))
  assert.strictEqual(rev.configRevisionHex(both), pythonRevision(bothFile), 'app and generator agree on hold + blink together')

  // --- 5. firmware: config header + slave draw path ---------------------------------
  const configHeader = fs.readFileSync(path.join(ROOT, 'firmware/include/rebeldeck_config.h'), 'utf8')
  assert.ok(configHeader.includes('kKeypadBlinkHalfMs[16]') && configHeader.includes('kBoard1KeypadBlinkHalfMs[15]'), 'the config header exposes the blink half-period table')
  const slave = fs.readFileSync(path.join(ROOT, 'firmware/src/rebeldeck_slave.cpp'), 'utf8')
  const obsCase = slave.slice(slave.indexOf('case RgbMode::ObsStatus'), slave.indexOf('case RgbMode::ObsStatus') + 1400)
  assert.ok(obsCase.includes('Config::kKeypadBlinkHalfMs[keyIndex % 16]'), 'the OBS keypad lighting reads the per-key blink table')
  assert.ok(obsCase.includes('const bool active = (command.activeMask'), 'blink only applies to keys whose action is active')
  assert.ok(/halfMs == 0 \|\| \(\(millis\(\) \/ halfMs\) & 1U\) == 0/.test(obsCase), 'the active/base phase toggles on millis() with halfMs == 0 meaning solid active')
  assert.ok(obsCase.includes('color = activePhase ? hit : base;'), 'the key alternates active and base colours')
  assert.ok(obsCase.includes('if (!active) {') && /if \(!active\) \{\s*color = base;/.test(obsCase), 'an inactive key shows the base colour and stops blinking')

  // --- 6. app: the "Blink on Active" section, per key -------------------------------
  const app = fs.readFileSync(path.join(REN, 'App.tsx'), 'utf8')
  assert.ok(app.includes('title="Blink on Active"'), 'the keypad step has the section')
  assert.ok(app.includes("updateConfig('slave.keypad.blink_seconds'") && app.includes('data-testid={`keypad-blink-${index}`}'), 'sixteen per-key blink selectors')
  assert.ok(app.includes('<SelectItem value="0">Solid active</SelectItem>') && app.includes('0.5 s · twice a second') && app.includes('1 s · once a second'), 'the three choices read as the owner asked')
  const defaults = fs.readFileSync(path.join(REN, 'lib/default-config.ts'), 'utf8')
  assert.ok(defaults.includes('blink_seconds: Array(16).fill(0)'), 'the default config seeds blink_seconds')

  console.log('KEYPAD-BLINK TEST: PASS')
})().catch((error) => {
  console.error('KEYPAD-BLINK TEST: FAIL')
  console.error(error)
  process.exit(1)
})

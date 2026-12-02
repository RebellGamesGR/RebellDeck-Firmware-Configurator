#!/usr/bin/env node
// Contract test for the live-validation path in the renderer.
//
// The app spawns `generator/cli.py --config - --validate-only` with the config
// on stdin and shows `cleanValidatorMessage(stderr)` when the exit code is not
// zero. That only works while the generator keeps the same interface:
//   * valid config   -> exit 0
//   * invalid config -> exit 1 and "Validation error in <label>: <message>" on stderr
// If either side drifts the banner silently stops appearing, so assert both.

const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '../..')
const cli = path.join(root, 'generator/cli.py')
const example = path.join(root, 'examples/dual_pico.json')

function validate(config) {
  return spawnSync('python', [cli, '--config', '-', '--validate-only'], {
    input: JSON.stringify(config),
    encoding: 'utf8',
    windowsHide: true,
  })
}

// Mirrors cleanValidatorMessage() in App.tsx.
function cleanValidatorMessage(raw) {
  const lines = String(raw)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^Traceback/.test(l))
  const first = lines.find((l) => /^Validation error/i.test(l)) ?? lines[0] ?? ''
  return first.replace(/^Validation error in .*?:\s*/i, '')
}

const errors = []
const check = (label, condition, detail) => {
  if (condition) return
  errors.push(detail ? `${label}: ${detail}` : label)
}

// 1. A shipped example must validate.
const valid = JSON.parse(fs.readFileSync(example, 'utf8'))
const okRun = validate(valid)
check('valid config exits 0', okRun.status === 0, `exit ${okRun.status}\n${okRun.stderr}`)
check('valid config says so', /Configuration validated/.test(okRun.stdout), okRun.stdout.trim())

// 2. The exact shape the v1.3.8 editor used to write must fail with a message
//    the app can display: encoder takes `cc`, not `base_cc`.
const broken = JSON.parse(JSON.stringify(valid))
broken.midi.mappings.encoder = { type: 'cc', channel: 0, base_cc: 30, acceleration: true }
const badRun = validate(broken)
check('invalid config exits non-zero', badRun.status !== 0, `exit ${badRun.status}`)
check('invalid config reports on stderr', /^Validation error in /m.test(badRun.stderr), badRun.stderr.trim() || '<empty stderr>')

const message = cleanValidatorMessage(badRun.stderr || badRun.stdout)
check('app strips the path label', !/^Validation error in /.test(message), message)
check('app keeps a usable message', message.length > 0, '<empty after cleaning>')
check('message names the offending property', /base_cc/.test(message), message)

if (errors.length) {
  console.error('VALIDATOR-CONTRACT TEST: FAIL')
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}

console.log(`valid example: exit 0, "Configuration validated"`)
console.log(`invalid example: exit ${badRun.status}, banner text "${message}"`)
console.log('VALIDATOR-CONTRACT TEST: PASS')

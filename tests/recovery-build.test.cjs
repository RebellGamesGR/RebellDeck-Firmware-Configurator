// The recovery path: rebuild and flash the configuration the app ships, ignoring
// the wizard.
//
// The failure this guards is not in the renderer but in the promise. "One click
// brings the board back" is only true if (a) a shipped configuration exists for
// every architecture the wizard can select and it is valid, (b) the recovery
// generates from *that* file rather than from what is on screen, and (c) it is
// reachable when the configuration on screen is the thing that broke the board —
// a pin conflict or a failing validation must not disable it.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const RENDERER = path.join(APP, 'src/renderer/src/App.tsx')
const DEFAULTS = path.join(ROOT, 'contract/default-configs')

const read = (file) => fs.readFileSync(file, 'utf8')

function sliceBetween(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker)
  assert.ok(start >= 0, `missing ${startMarker}`)
  const end = text.indexOf(endMarker, start)
  assert.ok(end > start, `missing ${endMarker} after ${startMarker}`)
  return text.slice(start, end)
}

const renderer = read(RENDERER)

// 1. A shipped configuration for every architecture, and it validates ------------
const architectures = ['single_pico', 'dual_pico', 'single_pico2', 'dual_pico2']
for (const arch of architectures) {
  const file = path.join(DEFAULTS, `${arch}.json`)
  assert.ok(fs.existsSync(file), `no shipped configuration for ${arch}`)
  const out = execFileSync('python', [path.join(ROOT, 'generator/cli.py'), '--config', file, '--validate-only'], {
    encoding: 'utf8',
    cwd: ROOT,
  })
  assert.match(out, /Configuration validated/, `${arch} does not validate; it cannot be called known-good`)
}

// 2. The recovery generates from the shipped file, not from the config on screen -
const recovery = sliceBetween(renderer, 'const handleRecovery = async () => {', '// Copy the prebuilt image')
assert.match(
  recovery,
  /contract\\\\default-configs\\\\\$\{arch\}\.json/,
  'the recovery must read contract\\default-configs\\<arch>.json'
)
assert.match(recovery, /input: \(shipped as any\)\.content/, 'the shipped JSON must reach the generator on stdin')
assert.ok(!/JSON\.stringify\(config/.test(recovery), 'the recovery must not generate from the configuration on screen')
assert.match(recovery, /prepareBundled/, 'a recovery has to work on a fresh install, with no firmware folder chosen')

// 3. One flash implementation, two callers -------------------------------------
const shared = sliceBetween(renderer, 'const installAndFlash = async (', 'const handleFlash = async () => {')
assert.match(shared, /platformio\.ini/, 'the shared path must refuse a folder that is not a PlatformIO project')
assert.match(shared, /'-t', 'upload'/, 'the shared path uploads')
assert.match(
  sliceBetween(renderer, 'const handleFlash = async () => {', '// Recovery: rebuild and flash'),
  /installAndFlash\(/,
  'Build & Flash uses the shared implementation'
)
assert.match(recovery, /installAndFlash\(/, 'the recovery uses the same implementation, so the two cannot drift')

// 4. Reachable when the configuration is the problem ---------------------------
const button = sliceBetween(renderer, 'Restore known-good build', '</Button>')
const disabledBack = renderer.slice(Math.max(0, renderer.indexOf('Restore known-good build') - 600), renderer.indexOf('Restore known-good build'))
const disabledExpr = (disabledBack.match(/disabled=\{\{?([^}]*)\}?\}/) || [])[1] || ''
assert.ok(disabledExpr.length > 0, 'the recovery button must say when it is disabled')
for (const gate of ['hasPinConflicts', 'hasValidationErrors', 'prebuiltBlocked', '!firmwarePath']) {
  assert.ok(!disabledExpr.includes(gate), `the recovery must not be gated by ${gate}: it has to work when that is what broke`)
}
assert.match(disabledExpr, /recoveryStatus === 'running'/, 'it must still refuse a second concurrent run')

// 5. The step is reachable -----------------------------------------------------
assert.ok(renderer.includes("case 'build'") || renderer.includes("case 'flash'"), 'the build step still exists')
assert.ok(button.length > 0, 'the button renders')

console.log('recovery-build: all assertions passed')

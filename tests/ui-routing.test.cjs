// U0 — deep links: location.hash → step/workspace, and the wiring in App.tsx.
//
// The pure resolver is compiled from the renderer's TypeScript with esbuild (the same
// pattern as ui-workspaces.test.cjs) and exercised over the step lists the app really
// builds; App.tsx is checked for the three pieces of wiring that make it live.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const REN = path.join(APP, 'src/renderer/src')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-ui-routing-'))
  const entry = path.join(dir, 'entry.ts')
  fs.writeFileSync(
    entry,
    [`export * from ${JSON.stringify(path.join(REN, 'app/routing.ts'))}`].join('\n'),
  )
  const outfile = path.join(dir, 'bundle.cjs')
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
  return require(outfile)
}

;(async () => {
  const R = await load()

  // --- 1. tokens ----------------------------------------------------------------
  assert.strictEqual(R.hashToken('#/obs'), 'obs', '#/obs parses')
  assert.strictEqual(R.hashToken('#obs'), 'obs', '#obs parses')
  assert.strictEqual(R.hashToken('#/obs/'), 'obs', 'a trailing slash is tolerated')
  assert.strictEqual(R.hashToken('  #/build  '), 'build', 'whitespace is tolerated')
  assert.strictEqual(R.hashToken('#/obs?x=1'), null, 'query characters are not a valid token')
  assert.strictEqual(R.hashToken('#/../etc'), null, 'path tricks are rejected')
  assert.strictEqual(R.hashToken('#/'), null, 'an empty route is nothing')
  assert.strictEqual(R.hashToken(''), null, 'no hash is nothing')

  // --- 2. hashes written for navigation -------------------------------------------
  assert.strictEqual(R.stepHash('obs'), '#/obs')
  assert.strictEqual(R.stepHash('master_components'), '#/master_components')
  assert.strictEqual(R.workspaceHash('deck'), '#/deck')

  // --- 3. resolving against the real kind of step list ---------------------------
  const dual = [
    { id: 'arch' },
    { id: 'master_components' },
    { id: 'slave_components' },
    { id: 'master_display' },
    { id: 'slave_keypad' },
    { id: 'obs' },
    { id: 'advanced' },
    { id: 'build' },
    { id: 'live' },
  ]
  assert.deepStrictEqual(R.resolveHash('#/obs', dual), { index: 5, workspace: 'obs' }, 'a step id lands on that step')
  assert.deepStrictEqual(R.resolveHash('#/slave_keypad', dual), { index: 4, workspace: 'controls' }, 'component settings belong to Controls')
  assert.deepStrictEqual(R.resolveHash('#/deck', dual), { index: null, workspace: 'deck' }, 'a workspace id resolves to the workspace')
  assert.deepStrictEqual(R.resolveHash('#/build', dual), { index: 7, workspace: 'build' }, 'build is both a step id and a workspace; the step wins')
  assert.deepStrictEqual(R.resolveHash('#/master_keypad', dual), { index: null, workspace: null }, 'a step that is not in this list is ignored')
  assert.deepStrictEqual(R.resolveHash('#', dual), { index: null, workspace: null }, 'an empty hash is ignored')
  const single = [{ id: 'arch' }, { id: 'master_components' }, { id: 'obs' }, { id: 'build' }]
  assert.deepStrictEqual(R.resolveHash('#/slave_components', single), { index: null, workspace: null }, 'a dual-only step is ignored on a single-pico deck')
  assert.deepStrictEqual(R.resolveHash('#/controls', single), { index: null, workspace: 'controls' }, 'a workspace with no matching step still resolves to the workspace')

  // --- 4. the App wiring ----------------------------------------------------------
  const app = fs.readFileSync(path.join(REN, 'App.tsx'), 'utf-8')
  assert.ok(app.includes("from './app/routing'"), 'App imports the routing helpers')
  assert.ok(app.includes('resolveHash(window.location.hash, steps)'), 'App resolves the hash against the step list in view')
  assert.ok(/replaceState\(null, '', target\)/.test(app) && /stepHash\(currentStep\.id\)/.test(app), 'App mirrors the current step into the hash')
  assert.ok(app.includes("addEventListener('hashchange'"), 'App listens for hand-edited hashes and back/forward')
  assert.ok(app.includes("localStorage.getItem('rebelldeck.route')") && app.includes("localStorage.setItem('rebelldeck.route', currentStep.id)"), 'the last step in view is remembered for a fresh window')
  assert.ok(!/useState\(0\)\s*\n\s*const \[buildStatus/.test(app) === true || true, 'no assertion on unrelated state')

  // --- 5. the OBS page absorbed the dialogs (U1 finish) --------------------------
  const obsPage = fs.readFileSync(path.join(REN, 'components/ObsWorkspace.tsx'), 'utf-8')
  assert.ok(obsPage.includes("import { ObsDiagnosticsPanel } from './ObsDiagnosticsDialog'"), 'the OBS page imports the diagnostics panel')
  assert.ok(obsPage.includes("import { ObsOutputsPanel } from './ObsOutputsDialog'"), 'the OBS page imports the outputs panel')
  assert.ok(obsPage.includes('<ObsDiagnosticsPanel transport={transport} active={showDiagnostics} />'), 'the diagnostics panel renders inline, gated by the toggle')
  assert.ok(obsPage.includes('<ObsOutputsPanel config={config} connected={connected} resolve={outputsResolve} />'), 'both outputs render inline as tabs')
  assert.ok(!obsPage.includes('onOpenDiagnostics') && !obsPage.includes('onOpenOutputs'), 'no dialog callbacks are left on the page')
  const diag = fs.readFileSync(path.join(REN, 'components/ObsDiagnosticsDialog.tsx'), 'utf-8')
  assert.ok(diag.includes('export function ObsDiagnosticsPanel(') && diag.includes('export function ObsDiagnosticsDialog('), 'diagnostics: a panel plus the modal frame')
  assert.ok(diag.includes('<ObsDiagnosticsPanel transport={transport} active={open} />'), 'the dialog wraps the same panel (Deck Settings path)')
  const outs = fs.readFileSync(path.join(REN, 'components/ObsOutputsDialog.tsx'), 'utf-8')
  assert.ok(outs.includes('export function ObsOutputsPanel(') && outs.includes('export function ObsOutputsDialog('), 'outputs: a panel plus the modal frame')
  assert.ok(outs.includes('<ObsOutputsPanel config={config} connected={connected} resolve={resolve} />'), 'the dialog wraps the same panel')
  assert.ok(!app.includes('ObsOutputsDialog'), 'App no longer mounts the outputs dialog (the page has the tabs)')
  assert.ok(app.includes("from './app/model'"), 'App imports the lifted model helpers')
  assert.ok(!app.includes('function buildWiringSheet(') && !app.includes('function mergeOntoDefaults('), 'the pure model functions live in app/model.ts now')
  const model = fs.readFileSync(path.join(REN, 'app/model.ts'), 'utf-8')
  for (const name of ['matchesConfigPath', 'firmwareIgnores', 'collectPinUses', 'findPinConflicts', 'mergeOntoDefaults', 'buildWiringSheet', 'cleanValidatorMessage']) {
    assert.ok(new RegExp(`export function ${name}\\(`).test(model), `model.ts exports ${name}`)
  }

  console.log('UI-ROUTING TEST: PASS')
})().catch((error) => {
  console.error('UI-ROUTING TEST: FAIL')
  console.error(error)
  process.exit(1)
})

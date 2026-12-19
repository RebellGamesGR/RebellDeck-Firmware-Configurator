// U0 — the platform adapter and the four workspaces.
//
// Two renderer-only foundations from ROADMAP-v4: every shell call goes through
// lib/platform.ts (so the Tauri shell can replace window.electron without touching
// a component), and the sidebar is grouped into Deck / Controls / OBS / Build with
// the wizard steps inside each workspace.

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-ui-ws-'))
  const entry = path.join(dir, 'entry.ts')
  fs.writeFileSync(entry, [`export * from ${JSON.stringify(path.join(REN, 'app/workspaces.ts'))}`, `export * from ${JSON.stringify(path.join(REN, 'app/checklist.ts'))}`].join('\n'))
  const outfile = path.join(dir, 'bundle.cjs')
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
  return require(outfile)
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

async function main() {
  const W = await load()

  // --- 1. the workspace map ---------------------------------------------------------
  assert.deepStrictEqual(W.WORKSPACES.map((w) => w.id), ['deck', 'controls', 'obs', 'build'], 'four workspaces, in order')
  assert.deepStrictEqual(W.WORKSPACES.map((w) => w.label), ['Deck', 'Controls', 'OBS', 'Build'])
  for (const w of W.WORKSPACES) assert.ok(w.hint && w.hint.length > 8, `${w.id} has a hint for the sidebar`)

  assert.strictEqual(W.workspaceOf('arch'), 'deck')
  assert.strictEqual(W.workspaceOf('master_components'), 'deck')
  assert.strictEqual(W.workspaceOf('slave_components'), 'deck')
  assert.strictEqual(W.workspaceOf('obs'), 'obs', 'OBS has its own page')
  assert.strictEqual(W.workspaceOf('advanced'), 'controls', 'Advanced is global settings now that OBS moved out')
  assert.strictEqual(W.workspaceOf('build'), 'build')
  assert.strictEqual(W.workspaceOf('live'), 'build')
  for (const control of ['master_display', 'master_encoder', 'master_faders', 'master_leds', 'slave_faders', 'slave_leds', 'slave_keypad', 'slave_buttons', 'advanced']) {
    assert.strictEqual(W.workspaceOf(control), 'controls', `${control} belongs to Controls`)
  }

  // the default dual deck's real step list: every workspace gets at least one step,
  // the workspace lists partition the steps, and the indices point back at the list
  const steps = [
    { id: 'arch' }, { id: 'master_components' }, { id: 'slave_components' },
    { id: 'master_display' }, { id: 'master_encoder' }, { id: 'master_faders' }, { id: 'master_leds' },
    { id: 'slave_faders' }, { id: 'slave_leds' }, { id: 'slave_keypad' }, { id: 'slave_buttons' },
    { id: 'obs' }, { id: 'advanced' }, { id: 'build' }, { id: 'live' },
  ]
  const seen = new Set()
  for (const w of W.WORKSPACES) {
    const inWs = W.stepsInWorkspace(steps, w.id)
    assert.ok(inWs.length >= 1, `${w.id} has steps`)
    for (const { step, index } of inWs) {
      assert.strictEqual(steps[index], step, 'the index points at the step')
      assert.strictEqual(W.workspaceOf(step.id), w.id)
      assert.ok(!seen.has(step.id), `${step.id} appears in one workspace only`)
      seen.add(step.id)
    }
  }
  assert.strictEqual(seen.size, steps.length, 'every step is reachable from a workspace')
  const deck = W.stepsInWorkspace(steps, 'deck').map((e) => e.step.id)
  assert.deepStrictEqual(deck, ['arch', 'master_components', 'slave_components'], 'Deck is the hardware steps, in order')
  const obs = W.stepsInWorkspace(steps, 'obs').map((e) => e.step.id)
  assert.deepStrictEqual(obs, ['obs'], 'the OBS workspace is the OBS page')
  assert.strictEqual(W.stepsInWorkspace(steps, 'controls').map((e) => e.step.id).pop(), 'advanced', 'Advanced closes the Controls workspace')
  assert.deepStrictEqual(W.stepsInWorkspace(steps, 'build').map((e) => e.step.id), ['build', 'live'])

  // --- 2. the platform adapter -------------------------------------------------------
  const files = walk(REN).filter((file) => path.basename(file) !== 'platform.ts' && path.basename(file) !== 'env.d.ts')
  const leaks = []
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf-8')
    // ignore comments: a mention in prose is fine, a call is not
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    if (/\bwindow\s*(\.\s*electron|\[\s*['"]electron['"]\s*\])/.test(code)) leaks.push(path.relative(REN, file))
  }
  assert.deepStrictEqual(leaks, [], 'no renderer file outside lib/platform.ts reaches window.electron directly')

  const platform = fs.readFileSync(path.join(REN, 'lib/platform.ts'), 'utf-8')
  const preload = fs.readFileSync(path.join(APP, 'src/preload/index.ts'), 'utf-8')
  for (const group of ['dialog', 'shell', 'process', 'app', 'ui', 'update', 'firmware', 'fs', 'transport', 'obs', 'bridge', 'feedback', 'midi']) {
    assert.ok(new RegExp(`\\n  ${group}: \\{`).test(platform), `platform exposes ${group}`)
    assert.ok(new RegExp(`\\n  ${group}: \\{`).test(preload), `the preload declares ${group}`)
  }
  // every ipcRenderer.invoke channel the preload makes is wrapped by the adapter
  const channels = [...preload.matchAll(/ipcRenderer\.invoke\('([a-z]+:[A-Za-z]+)'/g)].map((m) => m[1])
  assert.ok(channels.length >= 28, `the preload contract has its channels (${channels.length})`)
  const renamed = { 'app:autostart': 'getAutostart' }
  for (const channel of new Set(channels)) {
    const method = renamed[channel] || channel.split(':')[1]
    assert.ok(new RegExp(`\\b${method}\\b`).test(platform), `platform wraps ${channel} (${method})`)
  }
  assert.ok(platform.includes('export function hasShell()'), 'the adapter can say whether a shell is there')
  assert.ok(platform.includes("window.electron"), 'the Electron implementation forwards to the preload bridge')
  const download = fs.readFileSync(path.join(REN, 'lib/download.ts'), 'utf-8')
  assert.ok(download.includes("from './platform'") && !download.includes('window as unknown'), 'download saves through the adapter')
  const midi = fs.readFileSync(path.join(REN, 'lib/midi.ts'), 'utf-8')
  assert.ok(midi.includes("from './platform'") && !midi.includes('?.electron'), 'the MIDI adapter reaches the shell through platform')

  // --- 3. the sidebar has the workspace tabs ------------------------------------------
  const app = fs.readFileSync(path.join(REN, 'App.tsx'), 'utf-8')
  assert.ok(app.includes("from './app/workspaces'"), 'App uses the workspace map')
  assert.ok(app.includes('role="tablist" aria-label="Workspaces"'), 'the sidebar has the workspace tabs')
  assert.ok(app.includes('aria-label={`Workspace: ${w.label}`}'), 'each tab is labelled for assistive tech and tests')
  assert.ok(app.includes('onClick={() => goWorkspace(w.id)}'), 'clicking a tab jumps to its first step')
  assert.ok(app.includes('workspaceSteps.map('), 'the nav lists only the active workspace’s steps')
  assert.ok(app.includes('const workspace = workspaceOf(currentStep.id)'), 'the workspace follows the step in view')
  assert.ok(!/steps\.map\(\(s, i\) =>/.test(app), 'the old flat list is gone from the sidebar')

  // --- 4. U1 — the OBS page -----------------------------------------------------------
  assert.ok(app.includes("from './components/ObsWorkspace'"), 'App imports the OBS page')
  assert.ok(app.includes("case 'obs': {"), 'there is an obs step in the switch')
  assert.ok(/case 'obs':[\s\S]{0,900}<ObsWorkspace/.test(app), 'the obs step renders ObsWorkspace')
  const obsPage = fs.readFileSync(path.join(REN, 'components/ObsWorkspace.tsx'), 'utf-8')
  for (const pin of ['data-testid="obs-workspace"', 'title="OBS Link"', 'title="OBS Mapping"', 'title="obs-midi-mg profile"', 'OBS Link &amp; diagnostics', 'Preview both outputs', 'ObsMappingEditor', 'platform.obs.refresh()']) {
    assert.ok(obsPage.includes(pin), `the OBS page carries ${pin}`)
  }
  assert.ok(obsPage.includes('Transport') && obsPage.includes('Deck MIDI'), 'the link card says transport and deck MIDI state')
  // the OBS content left Advanced: its case must not hold the mapping editor or the profile fields
  const advanced = app.slice(app.indexOf("case 'advanced': {"), app.indexOf("case 'build': {"))
  assert.ok(!advanced.includes('ObsMappingEditor'), 'the mapping editor is no longer in Advanced')
  assert.ok(!advanced.includes('OBS Studio MIDI-MG Integration'), 'the obs-midi-mg fields are no longer in Advanced')
  assert.ok(!advanced.includes('title="OBS Mapping"'), 'the OBS Mapping section is no longer in Advanced')
  assert.ok(advanced.includes('Feature Toggles') && advanced.includes('I²C Interconnect Bus'), 'Advanced keeps the global settings')

  // --- 5. U2 — the status bar, the validation jump, the footer cleanup, the contrast fixes ----
  assert.ok(app.includes("from './components/StatusBar'") && app.includes('<StatusBar'), 'App renders the status bar')
  for (const prop of ['version={appVersion}', 'snapshot={obsSnapshot}', 'transport={transportInfo}', 'deckInput={deckInput}', 'deviceState={deviceState}', 'validation={validation}', "onJumpValidation={() => document.getElementById('validation-banner')"]) {
    assert.ok(app.includes(prop), `the status bar gets ${prop}`)
  }
  assert.ok(app.includes('id="validation-banner"'), 'the validation banner has an anchor for the status chip')
  assert.ok(!app.includes('OBS Outputs'), 'the duplicate OBS Outputs footer button is gone (it lives on the OBS page)')
  assert.ok(!app.includes('>\n                  OBS Link') && !/className="mr-1\.5 h-3\.5 w-3\.5" \/>\s*OBS Link/.test(app), 'the duplicate OBS Link footer button is gone')
  const statusBar = fs.readFileSync(path.join(REN, 'components/StatusBar.tsx'), 'utf-8')
  for (const pin of ['data-testid="status-bar"', 'data-testid="status-obs"', 'data-testid="status-deck"', 'data-testid="status-validation"', 'OBS not connected', 'Deck: no answer', 'Configuration invalid — click to see', 'Configuration valid', 'aria-label="Status"']) {
    assert.ok(statusBar.includes(pin), `the status bar carries ${pin}`)
  }
  // D: the three measured contrast/text failures
  assert.ok(!app.includes('text-muted-foreground/70'), 'sidebar group headings are no longer 70% muted (4.21:1 measured)')
  const preview = fs.readFileSync(path.join(REN, 'components/preview/HardwarePreview.tsx'), 'utf-8')
  assert.ok(!preview.includes('text-muted-foreground/50'), 'preview GPIO numbers are no longer 50% muted (2.66:1 measured)')
  const keypadMap = fs.readFileSync(path.join(REN, 'components/KeypadMap.tsx'), 'utf-8')
  assert.ok(!keypadMap.includes('text-[9px]') && keypadMap.includes('text-[10px]'), 'keypad map editor text is 10px, not 9px')

  // --- 6. U2 — the Get started checklist and the keypad map's OBS action -----------
  const base = { boardCount: 2, enabledMaster: 2, enabledSlave: 3, isDual: true, transportChosen: true, effective: 'websocket', bindings: 4, deckAnswered: false, builtOrRead: false }
  const items = W.checklistItems(base)
  assert.deepStrictEqual(items.map((i) => i.id), ['deck', 'controls', 'obs', 'build'])
  assert.deepStrictEqual(items.map((i) => i.workspace), ['deck', 'controls', 'obs', 'build'])
  const by = (list) => Object.fromEntries(list.map((i) => [i.id, i.done]))
  assert.strictEqual(by(items).deck, true, 'boards are always chosen (the app starts from a default)')
  assert.strictEqual(by(items).controls, true, 'dual deck with both boards configured')
  assert.strictEqual(by(items).obs, true, 'websocket with bindings')
  assert.strictEqual(by(items).build, false, 'not flashed yet')
  assert.strictEqual(by(W.checklistItems({ ...base, bindings: 0 })).obs, false, 'websocket with no bindings is not done')
  assert.strictEqual(by(W.checklistItems({ ...base, bindings: 0, effective: 'midi' })).obs, true, 'MIDI needs only the choice — obs-midi-mg answers')
  assert.strictEqual(by(W.checklistItems({ ...base, transportChosen: false })).obs, false, 'no transport chosen is not done')
  assert.strictEqual(by(W.checklistItems({ ...base, isDual: true, enabledSlave: 0 })).controls, false, 'dual deck with an empty slave is not done')
  assert.strictEqual(by(W.checklistItems({ ...base, isDual: false, enabledSlave: 0 })).controls, true, 'single deck needs only the master')
  assert.strictEqual(by(W.checklistItems({ ...base, builtOrRead: true })).build, true, 'a finished build or an answered identity ticks Build')
  assert.deepStrictEqual(W.checklistProgress(items), { done: 3, total: 4, complete: false })
  assert.deepStrictEqual(W.checklistProgress(W.checklistItems({ ...base, builtOrRead: true })), { done: 4, total: 4, complete: true })

  const checklist = fs.readFileSync(path.join(REN, 'components/OnboardingChecklist.tsx'), 'utf-8')
  for (const pin of ['data-testid="onboarding-checklist"', 'Get started', 'data-testid={`checklist-${item.id}`}', 'data-done={item.done ? \'true\' : \'false\'}', 'Hide']) {
    assert.ok(checklist.includes(pin), `the checklist carries ${pin}`)
  }
  assert.ok(app.includes("from './components/OnboardingChecklist'") && app.includes('<OnboardingChecklist items={checklist} onGo={goWorkspace} onHide={hideChecklist} />'), 'App renders the checklist')
  assert.ok(app.includes('!checklistHidden && checklist.some((item) => !item.done)'), 'the checklist hides itself when complete or hidden')
  assert.ok(app.includes("localStorage.getItem('rebelldeck.checklist.hidden')") && app.includes("localStorage.setItem('rebelldeck.checklist.hidden', '1')"), 'hiding the checklist is remembered')
  assert.ok(app.includes('checklistItems({'), 'ticks come from app/checklist.ts, not from stored flags')

  const keypadMapSource = fs.readFileSync(path.join(REN, 'components/KeypadMap.tsx'), 'utf-8')
  assert.ok(keypadMapSource.includes("from '../../../shared/obs-mapping'") && keypadMap.includes('bindingFor(mapping, `key.${index}`)'), 'the keypad map looks up each key’s OBS binding')
  assert.ok(keypadMapSource.includes('actionLabel') && keypadMap.includes('actionSpec'), 'and renders the action label')
  assert.ok(keypadMapSource.includes('data-testid={`key-${') && keypadMap.includes('-action`}'), 'with a test id per key')

  // --- 7. T2 — the adapter's Tauri branch ---------------------------------------------
  for (const pin of ['__TAURI__', 'isTauriShell', 'export function hasShell', "listen('obs:status'", "listen('transport:changed'", "listen('feedback:note'", "listen('midi:event'", "call('app_get_paths')", "call('transport_set', { mode, remember })", "call('dialog_open_file', { options })", "call('fs_read_file', { path: filePath })", "call('ui_set_zoom', { percent })"]) {
    assert.ok(platform.includes(pin), `platform carries ${pin}`)
  }
  assert.ok(platform.includes('!tauriGlobal()') || platform.includes('Boolean(tauriGlobal())'), 'hasShell knows both shells')
  assert.ok(/isTauriShell\(\)\s*\?[^:]+:\s*bridge\(\)/.test(platform), 'every method dispatches to Tauri or Electron')
  // --- 7b. v4 migration dialog (Tauri shell only) ---------------------------------
  const migrationDialog = fs.readFileSync(path.join(REN, 'components', 'MigrationDialog.tsx'), 'utf-8')
  for (const pin of ['migration-dialog', 'migration-import', 'migration-dismiss', "localStorage.setItem('rebelldeck.config'", 'platform.migration.import()']) {
    assert.ok(migrationDialog.includes(pin), `MigrationDialog pins ${pin}`)
  }
  assert.ok(platform.includes("call('migration_check')") && platform.includes("call('migration_import')") && platform.includes("call('migration_dismiss')"), 'the adapter wraps the three migration commands')
  assert.ok(app.includes('MigrationDialog') && app.includes('platform.migration'), 'App asks for migration info and shows the dialog')
  // v4 lives in-repo since the CI integration; the sibling checkout is the old layout
  const tauriMain = [path.join(ROOT, 'v4', 'src-tauri', 'src', 'main.rs'), path.join(ROOT, '..', 'RebellDeck-Configurator Rust', 'src-tauri', 'src', 'main.rs')].find((p) => fs.existsSync(p))
  if (fs.existsSync(tauriMain)) {
    const rs = fs.readFileSync(tauriMain, 'utf-8')
    const commands = [...platform.matchAll(/call\('([a-z_]+)'/g)].map((m) => m[1])
    assert.ok(commands.length >= 20, `the adapter invokes the Tauri commands (${commands.length})`)
    for (const cmd of new Set(commands)) {
      assert.ok(rs.includes(`fn ${cmd}(`), `src-tauri/src/main.rs implements ${cmd}`)
    }
    assert.ok(rs.includes('tauri_plugin_single_instance') && rs.includes('api.prevent_close()'), 'tray hide on close + single instance are wired')
    assert.ok(rs.includes('WIN_RUN_KEY') && rs.includes('--hidden'), 'autostart writes the quoted Run value with --hidden')
  }

  console.log('UI-WORKSPACES TEST: PASS')
}

main().catch((error) => {
  console.error('UI-WORKSPACES TEST: FAIL')
  console.error(error)
  process.exit(1)
})

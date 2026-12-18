// A0 — the first-run transport question and its rules — plus A1's discovery half:
// where OBS keeps its WebSocket settings on each platform, what its config file
// means, and how the parity list's VERIFY rows settle against a real OBS's
// request list (captured from OBS 33.0.3 / obs-websocket 5.7.6, see
// tests/fixtures/obs-5.7.6-available-requests.json).

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-transport-')), 'obs-transport.mjs')
  await esbuild.build({
    entryPoints: [path.join(APP, 'src/shared/obs-transport.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

async function main() {
  const t = await load()
  const S = (transport, remembered) => ({ transport, remembered })

  // 1. Stored settings: anything unreadable is "never answered", never a guess -------
  assert.deepStrictEqual(t.normaliseTransportSettings(undefined), { transport: null, remembered: false })
  assert.deepStrictEqual(t.normaliseTransportSettings({}), { transport: null, remembered: false })
  assert.deepStrictEqual(t.normaliseTransportSettings({ transport: 'carrier-pigeon', remembered: true }), { transport: null, remembered: false })
  assert.deepStrictEqual(t.normaliseTransportSettings({ transport: 'midi', remembered: 'yes' }), { transport: 'midi', remembered: false })
  assert.deepStrictEqual(t.normaliseTransportSettings({ transport: 'websocket', remembered: true }), { transport: 'websocket', remembered: true })
  // a remembered flag cannot survive without a choice attached to it
  assert.deepStrictEqual(t.normaliseTransportSettings({ transport: null, remembered: true }), { transport: null, remembered: false })

  // 2. The decision matrix (A0) --------------------------------------------------
  const fresh = t.firstRunDecision(S(null, false), false)
  assert.deepStrictEqual(fresh, { ask: true, preselected: null, reason: 'fresh-install' }, 'a fresh install is asked with nothing picked')
  assert.strictEqual(fresh.preselected, null, 'nothing is guessed for a new install')
  assert.strictEqual(t.effectiveTransport(S(null, false), false), null, 'a fresh install that has not answered has no transport yet')

  const existing = t.firstRunDecision(S(null, false), true)
  assert.deepStrictEqual(existing, { ask: true, preselected: 'midi', reason: 'existing-install' }, 'an existing install is pre-answered as MIDI')
  assert.strictEqual(t.effectiveTransport(S(null, false), true), 'midi', 'and it behaves as 2.8.x did while the question is open')

  const remembered = t.firstRunDecision(S('websocket', true), true)
  assert.deepStrictEqual(remembered, { ask: false, preselected: 'websocket', reason: 'remembered' }, 'a remembered choice is not asked again')
  assert.strictEqual(t.effectiveTransport(S('websocket', true), true), 'websocket')

  const notRemembered = t.firstRunDecision(S('midi', false), true)
  assert.deepStrictEqual(notRemembered, { ask: true, preselected: 'midi', reason: 'not-remembered' }, 'an unremembered choice is asked again, last answer preselected')
  assert.strictEqual(t.effectiveTransport(S('midi', false), false), 'midi')

  // 3. Where OBS keeps its settings, per platform ---------------------------------
  const win = { platform: 'win32', env: { APPDATA: 'C:\\Users\\agali\\AppData\\Roaming' }, home: 'C:\\Users\\agali' }
  assert.strictEqual(
    t.obsWebSocketConfigPath(win),
    'C:/Users/agali/AppData/Roaming/obs-studio/plugin_config/obs-websocket/config.json',
    'Windows: %APPDATA%/obs-studio/plugin_config/obs-websocket/config.json, forward slashes',
  )
  const mac = { platform: 'darwin', env: {}, home: '/Users/me' }
  assert.strictEqual(
    t.obsWebSocketConfigPath(mac),
    '/Users/me/Library/Application Support/obs-studio/plugin_config/obs-websocket/config.json',
    'macOS: Application Support',
  )
  const linux = { platform: 'linux', env: {}, home: '/home/me' }
  assert.strictEqual(t.obsWebSocketConfigPath(linux), '/home/me/.config/obs-studio/plugin_config/obs-websocket/config.json')
  assert.strictEqual(
    t.obsWebSocketConfigPath({ platform: 'linux', env: { XDG_CONFIG_HOME: '/x/config' }, home: '/home/me' }),
    '/x/config/obs-studio/plugin_config/obs-websocket/config.json',
    'XDG_CONFIG_HOME is honoured on Linux',
  )
  assert.strictEqual(t.obsWebSocketConfigPath({ platform: 'win32', env: {}, home: '' }), null, 'no APPDATA and no USERPROFILE: no path rather than a wrong one')
  const pluginDirs = t.obsPluginDirs({ platform: 'win32', env: { APPDATA: 'C:/Users/agali/AppData/Roaming' }, home: 'C:/Users/agali' })
  assert.ok(
    pluginDirs.includes('C:/ProgramData/obs-studio/plugins'),
    'the custom obs-midi-mg build lives in the all-users ProgramData folder, so that folder is checked too',
  )

  // 4. Reading OBS's own config text (never writing) ------------------------------
  const cfgPath = 'X:/obs/plugin_config/obs-websocket/config.json'
  const ok = t.readObsServerConfigText(
    JSON.stringify({ alerts_enabled: true, auth_required: true, first_load: false, server_enabled: true, server_password: 'secret', server_port: 4455 }),
    cfgPath,
  )
  assert.strictEqual(ok.state, 'ok')
  assert.strictEqual(ok.port, 4455)
  assert.strictEqual(ok.authRequired, true)
  assert.strictEqual(ok.password, 'secret', 'the password OBS wrote is read as-is')
  assert.strictEqual(ok.guidance, null)

  const noAuth = t.readObsServerConfigText(JSON.stringify({ server_enabled: true, auth_required: false, server_port: 4460 }), cfgPath)
  assert.strictEqual(noAuth.state, 'ok', 'auth off with no password is connectable')
  assert.strictEqual(noAuth.port, 4460)
  assert.strictEqual(noAuth.password, null)

  const disabled = t.readObsServerConfigText(JSON.stringify({ server_enabled: false, auth_required: true, server_password: 'secret', server_port: 4455 }), cfgPath)
  assert.strictEqual(disabled.state, 'disabled')
  assert.strictEqual(disabled.password, 'secret', 'the password is still reported so discovery is honest about what it found')
  assert.ok(disabled.guidance, 'a disabled server carries the steps to turn it on')
  assert.match(disabled.guidance.title, /switched off/i)
  const stepText = disabled.guidance.steps.join(' ')
  assert.match(stepText, /Tools .* WebSocket Server Settings/, 'the steps say where in OBS to go')
  assert.match(stepText, /Enable WebSocket server/, 'and what to tick')
  assert.match(stepText, /never writes to OBS/i, 'and that the app does not write into OBS config')
  assert.strictEqual(t.discoveryBlocksConnection(disabled.state), true)

  const missing = t.readObsServerConfigText(null, cfgPath)
  assert.strictEqual(missing.state, 'missing')
  assert.ok(missing.guidance && missing.guidance.steps.length >= 2, 'a missing config file explains how to get one')

  const garbage = t.readObsServerConfigText('{not json', cfgPath)
  assert.strictEqual(garbage.state, 'missing')
  assert.match(garbage.guidance.title, /could not be read/i)

  const noPassword = t.readObsServerConfigText(JSON.stringify({ server_enabled: true, auth_required: true, server_password: '', server_port: 4455 }), cfgPath)
  assert.strictEqual(noPassword.state, 'needs-password')
  assert.ok(/password/i.test(noPassword.guidance.title))

  const weirdPort = t.readObsServerConfigText(JSON.stringify({ server_enabled: true, auth_required: false, server_port: 'nope' }), cfgPath)
  assert.strictEqual(weirdPort.port, 4455, 'a bad port falls back to OBS\'s default instead of NaN')

  // 5. Connection guidance for socket-level failures -------------------------------
  const notRunning = t.connectionGuidance('obs-not-running', 4455)
  assert.ok(notRunning && /4455/.test(notRunning.title), 'not-running guidance names the port')
  assert.match(notRunning.steps.join(' '), /Start OBS Studio/)
  assert.match(t.connectionGuidance('auth-failed', 4455).steps.join(' '), /WebSocket Server Settings/)
  assert.strictEqual(t.connectionGuidance(null, 4455), null)

  // 6. Parity VERIFY rows, settled against the captured real OBS list ---------------
  const captured = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/obs-5.7.6-available-requests.json'), 'utf8'))
  assert.strictEqual(captured.length, 151, 'the fixture is the request list OBS 33.0.3 / obs-websocket 5.7.6 actually returned')
  assert.strictEqual(captured.includes('DescribeRequest'), false, 'DescribeRequest is not a request type on 5.7.6 — the list comes from GetVersion')

  assert.strictEqual(t.PARITY_VERIFY_ROWS.length, 6, 'the six table rows the parity doc marks VERIFY')
  const settled = t.settleParityVerify(captured)
  for (const row of settled) {
    if (row.outcome === 'poll') {
      assert.ok(row.pollRequest, `${row.id}: a poll row names its request`)
      assert.strictEqual(row.available, true, `${row.id}: ${row.pollRequest} is present on the captured OBS`)
    } else {
      assert.strictEqual(row.pollRequest, null, `${row.id}: no request to poll`)
      assert.strictEqual(row.available, false, `${row.id}: nothing to poll, and nothing claims otherwise`)
    }
  }
  assert.strictEqual(settled.filter((r) => r.outcome === 'no-request').length, 2, 'only the two scale-filtering rows have no WebSocket path at all')
  assert.strictEqual(settled.filter((r) => r.outcome === 'poll').length, 4, 'the other four are polled')

  const unsettled = t.settleParityVerify(null)
  for (const row of unsettled) {
    assert.strictEqual(row.outcome === 'poll' ? row.available : false, row.outcome === 'poll' ? null : false, 'no list yet: poll rows claim nothing either way')
  }
  const missingList = t.settleParityVerify(captured.filter((name) => name !== 'GetInputSettings'))
  assert.strictEqual(missingList.find((r) => r.pollRequest === 'GetInputSettings').available, false, 'a request missing from the list is reported missing')

  console.log('OBS-TRANSPORT TEST: PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

// T0 — the native MIDI transport, seen from the renderer.
//
// lib/midi.ts is the single door: deck-input.ts and deck-output.ts ask it for a port
// and do not know whether the bytes travel through the page's Web MIDI or through
// the Rust sidecar in the main process. This suite bundles that adapter with a fake
// `window.electron.midi` and checks the choice, the message bytes in both
// directions, and — when the sidecar binary has been built — that the real binary
// answers the protocol on stdin/stdout.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))
const SIDECAR = process.platform === 'win32' ? 'rebelldeck-midi.exe' : 'rebelldeck-midi'
const SIDECAR_CANDIDATES = [
  process.env.REBELLDECK_MIDI_EXE,
  path.join(ROOT, '..', 'RebellDeck-Configurator Rust', 'target', 'release', SIDECAR),
  path.join(ROOT, '..', 'RebellDeck-Configurator Rust', 'target', 'debug', SIDECAR),
].filter(Boolean)

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-midi-native-'))
  const entry = path.join(dir, 'entry.ts')
  fs.writeFileSync(
    entry,
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/midi.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/deck-input.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/renderer/src/lib/deck-output.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-mapping.ts'))}`,
    ].join('\n'),
  )
  const outfile = path.join(dir, 'bundle.cjs')
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
  return require(outfile)
}

function makeFakeApi(options = {}) {
  const state = {
    events: new Set(),
    sent: [],
    listening: false,
    stopCalls: 0,
    status: {
      available: options.available !== false,
      exe: options.available === false ? null : 'C:/fake/rebelldeck-midi.exe',
      running: false,
      nativeMidi: options.nativeMidi === true,
      lastError: options.lastError || null,
    },
  }
  const api = {
    status: async () => state.status,
    ports: async () => ({
      ok: state.status.available,
      error: state.status.available ? undefined : 'The native MIDI service has not been built yet',
      ports: {
        inputs: [{ name: 'RebellDeck v2', connected: true, deck: true }],
        outputs: [
          { name: 'Microsoft GS Wavetable Synth', connected: true, deck: false },
          { name: 'RebellDeck v2', connected: true, deck: true },
        ],
      },
    }),
    listen: async () => {
      state.listening = true
      return { ok: state.status.available, listening: state.status.available, error: state.status.available ? undefined : 'not available' }
    },
    stop: async () => {
      state.stopCalls += 1
      state.listening = false
      return { ok: true }
    },
    send: async (kind, channel, number, value) => {
      state.sent.push([kind, channel, number, value])
      return { ok: true }
    },
    onEvent: (callback) => {
      state.events.add(callback)
      return () => state.events.delete(callback)
    },
  }
  state.emit = (event) => {
    for (const listener of [...state.events]) listener(event)
  }
  return { api, state }
}

const DUAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf-8'))

async function main() {
  const mod = await load()
  globalThis.navigator = {} // no Web MIDI in this node harness

  // --- 1. the choice -------------------------------------------------------------
  {
    const { api } = makeFakeApi({ nativeMidi: true })
    globalThis.window = { electron: { midi: api } }
    const picked = await mod.chooseMidiSource()
    assert.strictEqual(picked.source, 'native', 'nativeMidi setting on + service available → native')
  }
  {
    const { api } = makeFakeApi({ nativeMidi: false, available: true })
    globalThis.window = { electron: { midi: api } }
    const picked = await mod.chooseMidiSource()
    assert.strictEqual(picked.source, 'native', 'no Web MIDI in the page and the service exists → native anyway')
  }
  {
    const { api, state } = makeFakeApi({ nativeMidi: true, available: false })
    globalThis.window = { electron: { midi: api } }
    const picked = await mod.chooseMidiSource()
    assert.strictEqual(picked.source, 'webmidi', 'setting on but service not built → falls back')
    const handle = await mod.startDeckInput(DUAL, () => {})
    assert.match(handle.reason, /no Web MIDI support/i, 'and the reason says the page has no Web MIDI')
    assert.strictEqual(handle.ports.length, 0)
    assert.strictEqual(state.listening, false, 'the missing service is never asked to listen')
  }

  // --- 2. native input: the deck's bytes reach the bridge --------------------------
  {
    const { api, state } = makeFakeApi({ nativeMidi: true })
    globalThis.window = { electron: { midi: api } }
    const heard = []
    const input = await mod.startDeckInput(DUAL, (control, value) => heard.push([control, value]))
    assert.strictEqual(input.source, 'native')
    assert.deepStrictEqual(input.ports, ['RebellDeck v2'], 'only the deck-named input is reported')
    assert.strictEqual(input.reason, null)
    assert.strictEqual(state.listening, true, 'listen was asked of the sidecar')
    state.emit({ event: 'message', kind: 'note', channel: 0, number: 60, value: 127 })
    state.emit({ event: 'message', kind: 'cc', channel: 0, number: 21, value: 64 })
    state.emit({ event: 'message', kind: 'cc', channel: 15, number: 64, value: 2 }) // telemetry, not a control
    state.emit({ event: 'sysex', bytes: [240, 125, 82, 68, 2] })
    assert.deepStrictEqual(heard, [['button.0', 127], ['fader.0', 64]], 'note 60 → Button 1, CC 21 → Fader 1, telemetry ignored')
    input.stop()
    assert.strictEqual(state.events.size, 0, 'stop unsubscribes')
    assert.strictEqual(state.stopCalls, 1, 'and tells the sidecar to stop listening')
    assert.strictEqual(state.listening, false)
  }

  // --- 3. native output: a feedback control becomes the sidecar's note -------------
  {
    const { api, state } = makeFakeApi({ nativeMidi: true })
    globalThis.window = { electron: { midi: api } }
    const output = await mod.startDeckOutput(DUAL)
    assert.strictEqual(output.source, 'native')
    assert.deepStrictEqual(output.ports, ['RebellDeck v2'], 'the deck output, not the synth')
    assert.strictEqual(output.send('button.0', 127), true)
    assert.strictEqual(output.send('button.0', 0), true)
    assert.strictEqual(output.send('fader.0', 65), true)
    assert.strictEqual(output.send('nope.9', 127), false, 'an unbound control sends nothing')
    assert.deepStrictEqual(state.sent, [
      ['note', 0, 60, 127],
      ['note', 0, 60, 0],
      ['cc', 0, 21, 127],
    ], 'the same bytes the firmware listens for')
    assert.strictEqual(output.sent, 3)
    output.stop()
  }

  // --- 4. the desk wiring is pinned -------------------------------------------------
  const main = fs.readFileSync(path.join(APP, 'src/main/index.ts'), 'utf-8')
  const preload = fs.readFileSync(path.join(APP, 'src/preload/index.ts'), 'utf-8')
  const midiNative = fs.readFileSync(path.join(APP, 'src/main/midi-native.ts'), 'utf-8')
  const deckInput = fs.readFileSync(path.join(APP, 'src/renderer/src/lib/deck-input.ts'), 'utf-8')
  const deckOutput = fs.readFileSync(path.join(APP, 'src/renderer/src/lib/deck-output.ts'), 'utf-8')
  for (const channel of ['midi:status', 'midi:setNative', 'midi:ports', 'midi:listen', 'midi:stop', 'midi:send', 'midi:sysex', 'midi:identity']) {
    assert.ok(main.includes(`ipcMain.handle('${channel}'`), `${channel} is handled in main`)
  }
  assert.ok(main.includes("webContents.send('midi:event'"), 'sidecar events reach the window')
  assert.ok(main.includes('nativeMidi?.dispose()'), 'the sidecar is stopped on quit')
  assert.ok(preload.includes('midi: {') && preload.includes("ipcRenderer.invoke('midi:status')"), 'the preload exposes the midi group')
  assert.ok(midiNative.includes('raw?.nativeMidi === true'), 'the native setting is off unless written true')
  assert.ok(midiNative.includes('RebellDeck-Configurator Rust'), 'dev builds look for the sidecar in the Rust project')
  assert.ok(!/requestMIDIAccess/.test(deckInput), 'deck-input no longer touches Web MIDI directly')
  assert.ok(!/requestMIDIAccess/.test(deckOutput), 'deck-output no longer touches Web MIDI directly')
  assert.ok(deckInput.includes("from './midi'") && deckOutput.includes("from './midi'"), 'both go through lib/midi.ts')

  // --- 5. the real sidecar, if it has been built -----------------------------------
  const exe = SIDECAR_CANDIDATES.find((candidate) => fs.existsSync(candidate))
  if (!exe) {
    console.log('MIDI-NATIVE TEST: PASS (sidecar not built here — protocol smoke skipped)')
    return
  }
  const run = spawnSync(exe, [], { input: '{"id":1,"cmd":"ports"}\n{"id":2,"cmd":"bogus"}\n', encoding: 'utf-8', timeout: 15000 })
  assert.strictEqual(run.status, 0, 'the sidecar exits cleanly on stdin EOF')
  const replies = run.stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line))
  assert.strictEqual(replies[0].id, 1)
  assert.strictEqual(replies[0].ok, true, 'ports answered ok')
  assert.ok(Array.isArray(replies[0].ports.inputs) && Array.isArray(replies[0].ports.outputs), 'inputs and outputs are arrays')
  assert.strictEqual(replies[1].ok, false, 'an unknown command is an error reply, not silence')
  console.log('MIDI-NATIVE TEST: PASS')
}

main().catch((error) => {
  console.error('MIDI-NATIVE TEST: FAIL')
  console.error(error)
  process.exit(1)
})

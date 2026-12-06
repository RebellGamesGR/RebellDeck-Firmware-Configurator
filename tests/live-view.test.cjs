// The live view is a protocol, and its two implementations live in two repos:
// firmware/include/rebeldeck_telemetry.h says what a deck sends, and
// lib/live-view.ts is the only thing that decodes it. Nothing else connects them,
// so this suite reads the header and pins every number, then drives the session
// against a fake MIDI port the way the app drives a real one.
//
// The failures that matter here are not decode bugs but silence: a panel that
// shows zeros looks exactly like a deck with nothing pressed, which is the one
// answer a diagnostic tool must never give by accident.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const requireFromConfigurator = createRequire(path.join(ROOT, 'configurator', 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-live-')), 'live-view.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/live-view.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

const header = fs.readFileSync(path.join(ROOT, 'firmware/include/rebeldeck_telemetry.h'), 'utf8')
const constant = (name) => {
  const match = header.match(new RegExp(`constexpr\\s+[\\w:]+\\s+${name}\\s*=\\s*(0x[0-9a-fA-F]+|\\d+)`))
  assert.ok(match, `the firmware header must still define ${name}`)
  return Number(match[1])
}

const settle = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))

function fakeAccess({ inputs = [], outputs = [] } = {}) {
  return {
    inputs: new Map(inputs.map((port, i) => [i, port])),
    outputs: new Map(outputs.map((port, i) => [i, port])),
  }
}

function fakePort(name, state = 'connected') {
  return { name, state, opened: false, sent: [], onmidimessage: null, async open() { this.opened = true } , send(data) { this.sent.push([...data]) } }
}

async function main() {
  const {
    TELEMETRY_STATUS, TELEMETRY_START_CC, TELEMETRY_MARKER_CC, TELEMETRY_DATA_CC,
    TELEMETRY_START, TELEMETRY_STOP, TELEMETRY_LAMP_CC, LAMP_TEST_MASK,
    SNAPSHOT_BYTES, decodeSnapshot, createSnapshotCollector, startLiveView,
  } = await load()

  // 1. One protocol, two repos: every number here must match the header ----------
  assert.strictEqual(TELEMETRY_STATUS, 0xb0 | (constant('kChannel') - 1), 'channel 16 is status 0xBF')
  assert.strictEqual(TELEMETRY_START_CC, constant('kStartCc'), 'start control number')
  assert.strictEqual(TELEMETRY_MARKER_CC, constant('kMarkerCc'), 'snapshot marker control number')
  assert.strictEqual(TELEMETRY_DATA_CC, constant('kDataCc'), 'data control number')
  assert.strictEqual(TELEMETRY_START, constant('kStartValue'), 'start value')
  assert.strictEqual(TELEMETRY_STOP, constant('kStopValue'), 'stop value')
  assert.strictEqual(constant('kMarkerValue'), TELEMETRY_START, 'the marker carries the same full-scale value')
  assert.strictEqual(SNAPSHOT_BYTES, constant('kSnapshotBytes'), 'snapshot length')
  assert.strictEqual(TELEMETRY_LAMP_CC, constant('kLampTestCc'), 'lamp test control number')
  assert.strictEqual(LAMP_TEST_MASK, constant('kLampTestMask'), 'and it carries exactly six lamps')
  assert.strictEqual(constant('kIntervalMs'), 100, 'the deck reports at 10 Hz')
  assert.strictEqual(constant('kLeaseMs'), 1500, 'the lease length the app must stay inside')
  assert.ok(constant('kLeaseMs') >= 3 * 500 / 2, 'the lease must survive more than one missed refresh')
  assert.strictEqual(constant('kSeq'), 0, 'sequence index')
  assert.strictEqual(constant('kFlags'), 1, 'flags index')
  assert.strictEqual(constant('kButtons'), 2, 'buttons index')
  assert.strictEqual(constant('kKeypad0'), 3, 'keypad byte 0 index')
  assert.strictEqual(constant('kEncoder'), 12, 'encoder index')
  assert.strictEqual(constant('kWhiteLeds'), 13, 'LED index')
  assert.strictEqual(constant('kFadersValid'), 14, 'fader validity index')

  // 2. Decode: every field, and the two encodings a bytes-in-triples format needs -
  // keys 0, 8 and 15 -> mask 0x8101, split across three 7-bit values.
  const values = [
    42, 0x01 | 0x02 | 0x20, 0b100001, 0x01, 0x02, 0x02,
    10, 20, 30, 40, 50, 60,
    64 - 3, 0b100000, 0b000011,
  ]
  assert.strictEqual(values.length, SNAPSHOT_BYTES, 'the fixture must be one snapshot')
  const snap = decodeSnapshot(values)
  assert.strictEqual(snap.seq, 42)
  assert.deepStrictEqual(snap.flags, { slaveOnline: true, selfTest: true, menuOpen: false, obsLink: false, encoder: false, screenBlanked: true, lampTest: false })
  assert.deepStrictEqual(snap.buttons.map(Number), [1, 0, 0, 0, 0, 1])
  assert.deepStrictEqual(snap.keypad.map(Number), [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1])
  assert.deepStrictEqual(snap.faders, [10, 20, 30, 40, 50, 60])
  assert.deepStrictEqual(snap.faderValid.map(Number), [1, 1, 0, 0, 0, 0])
  assert.strictEqual(snap.encoderDelta, -3, 'the encoder field is biased by 64')
  assert.deepStrictEqual(snap.leds.map(Number), [0, 0, 0, 0, 0, 1])
  assert.strictEqual(decodeSnapshot(values.slice(0, SNAPSHOT_BYTES - 1)), null, 'a short snapshot must be refused, not zero-filled')
  // The deck advertises the lamp test in bit 6 of its flags, which is how the panel
  // knows whether offering the button would do anything.
  const withLamp = [...values]
  withLamp[1] = values[1] | 0x40
  assert.strictEqual(decodeSnapshot(withLamp).flags.lampTest, true, 'bit 6 must decode as the lamp test')

  // Every bit of the 16-key mask has to land in its own slot.
  for (let key = 0; key < 16; key += 1) {
    const frame = [...values]
    frame[3] = (1 << key) & 0x7f
    frame[4] = ((1 << key) >> 7) & 0x7f
    frame[5] = ((1 << key) >> 14) & 0x03
    const decoded = decodeSnapshot(frame)
    assert.strictEqual(decoded.keypad.filter(Boolean).length, 1, `key ${key} must set exactly one bit`)
    assert.strictEqual(decoded.keypad[key], true, `key ${key} must land in slot ${key}`)
  }

  // 3. Collecting: a marker is required, and a bad buffer never shifts fields ----
  const collector = createSnapshotCollector()
  const message = (control, value) => [TELEMETRY_STATUS, control, value]
  for (let i = 0; i < SNAPSHOT_BYTES; i += 1) {
    assert.strictEqual(collector.push(message(TELEMETRY_DATA_CC, values[i])), null, 'data without a marker must be ignored')
  }
  assert.strictEqual(collector.receiving, false, 'ignored data must not open a buffer')

  collector.push(message(TELEMETRY_MARKER_CC, TELEMETRY_START))
  assert.strictEqual(collector.receiving, true)
  // The identity report uses its own control numbers; it must not disturb this.
  collector.push(message(0x3f, 0x7f))
  collector.push(message(0x40, 0x0a))
  // Four values of a buffer that is then abandoned: if the restart below did not
  // happen, the sequence would read 99 instead of 42.
  for (let i = 0; i < 4; i += 1) collector.push(message(TELEMETRY_DATA_CC, 99))
  collector.push(message(TELEMETRY_MARKER_CC, TELEMETRY_START))
  assert.strictEqual(collector.receiving, true, 'a marker mid-report must restart the buffer')

  let result = null
  for (let i = 0; i < SNAPSHOT_BYTES; i += 1) result = collector.push(message(TELEMETRY_DATA_CC, values[i]))
  assert.ok(result, 'a marker plus fifteen values must produce a snapshot')
  assert.strictEqual(result.seq, 42, 'a restarted buffer must hold only the new report')
  assert.strictEqual(collector.receiving, false, 'a completed snapshot must close the buffer')
  assert.strictEqual(collector.push(message(TELEMETRY_DATA_CC, 99)), null, 'stray data after a snapshot is ignored')

  // 4. The session: start, refresh, stop ----------------------------------------
  const input = fakePort('RebellDeck v2 MIDI Interface')
  const output = fakePort('RebellDeck v2 MIDI Interface')
  const seen = []
  const opened = []
  const started = await startLiveView({
    requestMidiAccess: async () => fakeAccess({ inputs: [input], outputs: [output] }),
    onSnapshot: (snapshot) => seen.push(snapshot),
    onOpen: (info) => opened.push(info),
    refreshMs: 20,
  })
  assert.ok(started.ok, `the session must open: ${started.reason || ''}`)
  assert.strictEqual(input.opened && output.opened, true, 'both ports must be opened for the receive to work')
  assert.deepStrictEqual(output.sent[0], [TELEMETRY_STATUS, TELEMETRY_START_CC, TELEMETRY_START], 'the deck must be asked to start')
  assert.strictEqual(opened[0].device, input.name, 'the panel must say which port it is listening on')

  for (let i = 0; i < SNAPSHOT_BYTES; i += 1) input.onmidimessage({ data: message(TELEMETRY_DATA_CC, values[i]) })
  assert.strictEqual(seen.length, 0, 'a snapshot without its marker is not a snapshot')
  input.onmidimessage({ data: message(TELEMETRY_MARKER_CC, TELEMETRY_START) })
  for (let i = 0; i < SNAPSHOT_BYTES; i += 1) input.onmidimessage({ data: message(TELEMETRY_DATA_CC, values[i]) })
  assert.strictEqual(seen.length, 1, 'a full report must reach the panel exactly once')
  assert.strictEqual(seen[0].seq, 42)

  await settle(70)
  assert.ok(output.sent.filter((m) => m[1] === TELEMETRY_START_CC && m[2] === TELEMETRY_START).length > 1,
    'the lease must be refreshed while the panel is open')
  // 4b. The lamp test: the deck drives six lamps the panel asks for directly ----
  output.sent.length = 0
  started.session.lampTest(0b000101)
  assert.deepStrictEqual(output.sent[output.sent.length - 1], [TELEMETRY_STATUS, TELEMETRY_LAMP_CC, 0b000101],
    'a lamp test must reach the deck as its own control, bit for bit')
  started.session.lampTest(0b111111)
  assert.deepStrictEqual(output.sent[output.sent.length - 1], [TELEMETRY_STATUS, TELEMETRY_LAMP_CC, LAMP_TEST_MASK],
    'six lamps, no more')
  started.session.lampTest(0x7f)
  assert.strictEqual(output.sent[output.sent.length - 1][2], LAMP_TEST_MASK, 'a wider mask must be clamped to the lamps that exist')

  const before = output.sent.length
  started.session.stop()
  const tail = output.sent.slice(-2)
  assert.deepStrictEqual(tail[0], [TELEMETRY_STATUS, TELEMETRY_START_CC, TELEMETRY_STOP], 'stopping must release the lease')
  assert.deepStrictEqual(tail[1], [TELEMETRY_STATUS, TELEMETRY_LAMP_CC, 0], 'and hand the lamps back to the normal mapping')
  assert.strictEqual(input.onmidimessage, null, 'stopping must detach the listener')
  await settle(60)
  assert.strictEqual(output.sent.length, before + 2, 'a stopped session must send nothing more')

  // 5. Ordinary failures come back as reasons, not throws ------------------------
  const noPorts = await startLiveView({ requestMidiAccess: async () => fakeAccess(), onSnapshot: () => {} })
  assert.strictEqual(noPorts.ok, false)
  assert.match(noPorts.reason, /no midi port/i)

  const refused = await startLiveView({
    requestMidiAccess: async () => { const error = new Error('nope'); error.name = 'SecurityError'; throw error },
    onSnapshot: () => {},
  })
  assert.strictEqual(refused.ok, false)
  assert.match(refused.reason, /refused/i, 'a permission failure must say so plainly')

  const noMidi = await startLiveView({ requestMidiAccess: undefined, onSnapshot: () => {} })
  assert.strictEqual(noMidi.ok, false, 'a build without Web MIDI must be refused, not silent')

  // An unnamed port still gets a listener: Windows rewrites these names.
  const renamed = fakePort('USB MIDI Device')
  const named = await startLiveView({
    requestMidiAccess: async () => fakeAccess({ inputs: [renamed], outputs: [fakePort('USB MIDI Device')] }),
    onSnapshot: () => {},
    refreshMs: 1000,
  })
  assert.ok(named.ok, 'a deck whose name Windows rewrote must still be listened to')
  named.session.stop()

  console.log('live-view: all assertions passed')
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})

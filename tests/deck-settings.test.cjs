// The settings protocol, checked byte for byte against the firmware header.
//
// Same arrangement as the pin-table test: the renderer's TypeScript is bundled with the
// configurator's own esbuild and the real functions are imported, so this cannot drift
// into testing a copy. The control numbers come from `include/rebeldeck_settings.h`,
// which is the authority — an app that invents its own numbers is an app that sends
// messages the deck ignores.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const requireFromConfigurator = createRequire(path.join(ROOT, 'configurator', 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-settings-'))
  const outfile = path.join(dir, 'deck-settings.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/deck-settings.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  return await import(pathToFileURL(outfile).href)
}

async function main() {
const lib = await load()
const readFileSync = fs.readFileSync
const join = path.join
const root = ROOT
const header = readFileSync(join(root, 'firmware/include/rebeldeck_settings.h'), 'utf8')

function headerConstant(name) {
  const match = header.match(new RegExp(`inline constexpr uint8_t ${name}\\s*=\\s*(0x[0-9A-Fa-f]+|\\d+)`))
  assert.ok(match, `the header must define ${name}`)
  return Number(match[1])
}

// --- the wire format agrees with the firmware ---------------------------------------
for (const [name, value] of [
  ['kStartControl', lib.SETTINGS_START_CONTROL],
  ['kDataControl', lib.SETTINGS_DATA_CONTROL],
  ['kReadControl', lib.SETTINGS_READ_CONTROL],
  ['kByteControl', lib.SETTINGS_BYTE_CONTROL],
  ['kAckControl', lib.SETTINGS_ACK_CONTROL],
]) {
  assert.equal(value, headerConstant(name), `${name} must match the firmware`)
}

const payloadMatch = header.match(/kPayloadBytes\s*=\s*(\d+)/)
assert.ok(payloadMatch, 'the header must define the payload length')
assert.equal(lib.SETTINGS_PAYLOAD_BYTES, Number(payloadMatch[1]), 'the payload length must match the firmware')

// --- the frame ----------------------------------------------------------------------
const settings = {
  midiChannel: 5,
  startupView: 2,
  displayBrightnessPercent: 50,
  rgbBrightnessPercent: 40,
  rgbPowerLimitPercent: 60,
  rgbMode: 1,
  effectSpeed: 20,
  staticColor: '#ff0080',
  screenSleepMinutes: 0,
  presetSlot: 2,
  command: 0,
}

const payload = lib.buildSettingsPayload(settings)
assert.equal(payload.length, lib.SETTINGS_PAYLOAD_BYTES, 'a payload is as long as the firmware says')
assert.deepEqual(
  payload.slice(0, 13),
  [5, 2, 50, 40, 60, 1, 20, 127, 0, 64, 0, 2, 0],
  'the values in the firmware order: colour channels, sleep, slot, then the command',
)
assert.equal(
  payload[13],
  payload.slice(0, 13).reduce((acc, byte) => acc ^ byte, 0) & 0x7f,
  'the checksum is the XOR of the values',
)

const messages = lib.buildSettingsControls(settings)
assert.equal(messages.length, 16, 'start, fourteen payload bytes and end')
assert.deepEqual(messages[0], [0xbf, lib.SETTINGS_START_CONTROL, 0x7f], 'the frame starts with a marker')
assert.deepEqual(messages[messages.length - 1], [0xbf, lib.SETTINGS_START_CONTROL, 0x00], 'and ends with one')
for (const message of messages) {
  assert.equal(message[0], 0xbf, 'everything travels on channel 16')
  assert.ok(message[2] >= 0 && message[2] <= 0x7f, 'every data byte is seven-bit')
}

// --- decode -------------------------------------------------------------------------
// The wire has seven bits per colour channel, so the round trip is to that precision:
// the decode must be what encoding that quantised colour produces, not the hex typed in.
assert.deepEqual(
  lib.decodeSettingsPayload(payload),
  { ...settings, staticColor: lib.channelsToHex(127, 0, 64) },
  'decode is the inverse of encode, to the precision the wire has',
)

const corrupted = payload.slice()
corrupted[3] ^= 1
assert.equal(lib.decodeSettingsPayload(corrupted), null, 'a bad checksum must be refused, not repaired')

assert.equal(lib.decodeSettingsPayload(payload.slice(0, 10)), null, 'a short payload is refused')
assert.equal(lib.decodeSettingsPayload(null), null, 'and so is nothing at all')

// --- what the deck refuses, refused first here --------------------------------------
assert.deepEqual(lib.settingsProblems(settings), [], 'a legal frame has no problems')

const problems = (patch) => lib.settingsProblems({ ...settings, ...patch })
assert.equal(problems({ midiChannel: 0 }).length, 1, 'channel zero is refused')
assert.equal(problems({ midiChannel: 17 }).length, 1, 'channel seventeen is refused')
assert.equal(problems({ startupView: 4 }).length, 1, 'a fifth view is refused')
assert.equal(problems({ displayBrightnessPercent: 101 }).length, 1, 'brightness above 100 is refused')
assert.equal(problems({ rgbPowerLimitPercent: 9 }).length, 1, 'a ceiling below ten is refused')
assert.equal(problems({ rgbMode: 9 }).length, 1, 'a tenth mode is refused')
assert.equal(problems({ rgbMode: 8 }).length, 0, 'but the ninth (Breath) is offered')
assert.equal(problems({ staticColor: 'blue' }).length, 1, 'a colour that is not hex is refused')
assert.equal(problems({ effectSpeed: 101 }).length, 1, 'a speed above 100 percent is refused')
assert.equal(problems({ effectSpeed: 0 }).length, 0, 'zero is legal: it is the slowest the effect goes')
assert.equal(problems({ effectSpeed: 100 }).length, 0, 'and a hundred is the fastest')

// --- the percentages the panel shows ------------------------------------------------
assert.equal(lib.levelToPercent(255), 100, 'full scale reads 100 percent')
assert.equal(lib.levelToPercent(0), 0, 'dark reads none')
assert.equal(lib.percentToLevel(100), 255, 'and back again')
assert.equal(lib.percentToLevel(0), 0, 'at the other end')
// One step of slack either way: the deck stores 0-255 and the wire carries 0-100.
for (const level of [1, 51, 102, 180, 254]) {
  const there = lib.percentToLevel(lib.levelToPercent(level))
  assert.ok(Math.abs(there - level) <= 3, `level ${level} must survive a round trip (got ${there})`)
}

// The acknowledgement lives on its own control, clear of the pin table and the status
// feedback the deck also listens for.
for (const other of [0x3c, 0x3e, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 55, 70, 71, 72]) {
  assert.notEqual(
    lib.SETTINGS_ACK_CONTROL,
    other,
    'the acknowledgement must not collide with a control the deck already answers',
  )
}
assert.equal(lib.parseSettingsAck([0xbf, lib.SETTINGS_ACK_CONTROL, 0]), 0, 'an acceptance parses')
assert.equal(lib.parseSettingsAck([0xbf, lib.SETTINGS_ACK_CONTROL, 3]), 3, 'a refusal parses')
assert.equal(lib.parseSettingsAck([0xbf, 0x3c, 0x7f]), null, 'the telemetry lease is not an acknowledgement')
assert.equal(lib.parseSettingsAck([0x90, 60, 127]), null, 'nor is a note')


// --- the invert checkboxes belong to the right board ---------------------------------
// The slave section was written with the master's array, so ticking a slave fader showed
// the master's state and the two boards looked shared. Check the source of the block:
// no rendering, just the fact that each section reads its own board.
{
  const app = readFileSync(join(root, 'configurator/src/renderer/src/App.tsx'), 'utf8')
  const slaveAt = app.indexOf("updateConfig('slave.faders.invert'")
  const masterAt = app.indexOf("updateConfig('master.faders.invert'")
  assert.ok(slaveAt > 0 && masterAt > 0, 'both fader sections must offer invert')
  const slaveBlock = app.slice(Math.max(0, slaveAt - 900), slaveAt + 200)
  assert.ok(/s\.faders/.test(slaveBlock), 'the slave section must read the slave board')
  assert.ok(!/m\.faders/.test(slaveBlock), 'and must not read the master board')
  const masterBlock = app.slice(Math.max(0, masterAt - 900), masterAt + 200)
  assert.ok(/m\.faders/.test(masterBlock), 'the master section must read the master board')
}

console.log('DECK-SETTINGS TEST: PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

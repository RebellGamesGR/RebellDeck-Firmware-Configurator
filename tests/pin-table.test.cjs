// The pin write: the frame, the rules, and the answer.
//
// include/rebeldeck_pins.h is the authority — this file checks that the app's copy of
// those rules agrees with it, byte for byte where it can. A table the app lets the user
// send must be one the firmware would accept, and a frame must be one the firmware can
// read: five 7-bit bytes of revision, 0x7F for "nothing fitted", and an XOR checksum.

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-pins-'))
  const outfile = path.join(dir, 'pin-table.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/pin-table.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  const revision = path.join(dir, 'config-revision.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/config-revision.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile: revision,
    logLevel: 'silent',
  })
  return {
    pins: await import(pathToFileURL(outfile).href),
    revision: await import(pathToFileURL(revision).href),
  }
}

function defaults(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'contract', 'default-configs', `${name}.json`), 'utf8'))
}

function decodeFrame(frame) {
  const bytes = Array.from(frame)
  assert.strictEqual(bytes[0], 0xf0, 'a SysEx starts with F0')
  assert.deepStrictEqual(bytes.slice(1, 4), [0x7d, 0x52, 0x44], 'and carries the manufacturer id')
  assert.strictEqual(bytes[4], 0x10, 'and the write command')
  assert.strictEqual(bytes[bytes.length - 1], 0xf7, 'and ends with F7')
  const payload = bytes.slice(5, bytes.length - 2)
  const checksum = bytes[bytes.length - 2]
  const computed = payload.reduce((acc, byte) => acc ^ (byte & 0x7f), 0) & 0x7f
  assert.strictEqual(checksum, computed, 'the checksum must be the XOR of the payload, seven bits')
  for (const byte of bytes.slice(1, -1)) assert.ok(byte <= 0x7f, `every payload byte must be a 7-bit data byte (got ${byte})`)
  const revision = payload[0] | (payload[1] << 7) | (payload[2] << 14) | (payload[3] << 21) | ((payload[4] & 0x0f) << 28)
  return { revision: revision >>> 0, table: payload.slice(5) }
}

async function main() {
  const { pins, revision: rev } = await load()
  const {
    PIN_FIELDS,
    PIN_TABLE_SIZE,
    PIN_UNASSIGNED,
    buildPinWriteFrame,
    buildPinWriteControls,
    buildPinWritePayload,
    decodePinPayload,
    checkPinTable,
    parsePinAck,
    applyPinPatch,
  } = pins

  // 1. The table the app derives is 46 fields, in the order the firmware stores them —
  //    read from the C++ declaration itself, because a hand-written order that drifts
  //    from struct PinTable is a table the deck refuses as a bad pin, or accepts with
  //    the components shuffled. That is exactly how pins 6 and 7 "did not swap".
  assert.strictEqual(PIN_TABLE_SIZE, 46, 'the table is 46 bytes')
  assert.strictEqual(PIN_FIELDS.length, 46, 'and 46 fields describe it')
  assert.deepStrictEqual(PIN_FIELDS.map((f) => f.index), Array.from({ length: 46 }, (_, i) => i), 'indices run 0..45')

  const typesHeader = fs.readFileSync(path.join(ROOT, 'firmware', 'src', 'rebeldeck_types.h'), 'utf8')
  const structBody = /struct PinTable \{([\s\S]*?)\n\};/.exec(typesHeader)
  assert.ok(structBody, 'struct PinTable must be findable in rebeldeck_types.h')
  const firmwareOrder = []
  for (const line of structBody[1].split('\n')) {
    const match = /^\s*uint8_t\s+(\w+)\s*(?:\[(\d+)\])?\s*;/.exec(line)
    if (!match) continue
    if (match[2]) {
      for (let i = 0; i < Number(match[2]); i += 1) firmwareOrder.push(`${match[1].replace(/s$/, '')}${i}`)
    } else {
      firmwareOrder.push(match[1])
    }
  }
  assert.strictEqual(firmwareOrder.length, 46, 'the struct must hold 46 bytes of pins')
  assert.deepStrictEqual(
    PIN_FIELDS.map((field) => field.key),
    firmwareOrder,
    'PIN_FIELDS must list the pins in struct PinTable order, name for name',
  )

  // 1b. The deck can be asked what it is driving, and the answer decodes. Without that
  //     the editor can only show the configuration, and "send" then looks like a no-op.
  assert.strictEqual(pins.PIN_READ_CONTROL, 0x45, 'the read request has its own control')
  assert.strictEqual(pins.PIN_TABLE_BYTE_CONTROL, 0x46, 'and so does each byte of the answer')
  for (const control of [pins.PIN_START_CONTROL, pins.PIN_DATA_CONTROL, pins.PIN_ACK_CONTROL]) {
    assert.notStrictEqual(control, pins.PIN_READ_CONTROL, 'the read must not collide with the write')
  }

  const readBackTable = rev.pinTable(defaults('dual_pico'))
  readBackTable[13] = 7
  readBackTable[14] = 6 // a swap, as the user made one
  const readBackRevision = rev.configRevision(defaults('dual_pico'))
  const decodedRead = decodePinPayload(buildPinWritePayload(readBackTable, readBackRevision))
  assert.deepStrictEqual(decodedRead, { revision: readBackRevision, table: readBackTable }, 'a read must come back exactly as stored')

  const corrupt = buildPinWritePayload(readBackTable, readBackRevision)
  corrupt[20] ^= 0x01
  assert.strictEqual(decodePinPayload(corrupt), null, 'a corrupted answer is refused, not shown')

  // 2. Every shipped configuration produces a table the deck would accept, and a frame
  //    that is legal SysEx end to end.
  for (const name of ['dual_pico', 'dual_pico2', 'single_pico', 'single_pico2']) {
    const config = defaults(name)
    const table = rev.pinTable(config)
    const revision = rev.configRevision(config)
    assert.strictEqual(table.length, 46, `${name}: 46 pins`)
    assert.deepStrictEqual(checkPinTable(table, revision, revision), [], `${name}: the shipped table must pass the app's own rules`)

    const frame = buildPinWriteFrame(table, revision)
    assert.strictEqual(frame.length, 5 + 5 + 46 + 1 + 1, `${name}: 58 bytes`)
    const decoded = decodeFrame(frame)
    assert.strictEqual(decoded.revision, revision, `${name}: the revision must survive five 7-bit bytes`)
    assert.deepStrictEqual(
      decoded.table.map((b) => (b === 0x7f ? 255 : b)),
      table,
      `${name}: the pins must come back exactly as they went in`,
    )
  }

  // 3. The channel-message form: 54 short messages, start, 52 bytes, end. This is the
  //    one that actually reaches the deck on Windows, so it is the one the app sends.
  const ccTable = rev.pinTable(defaults('dual_pico'))
  const ccRevision = rev.configRevision(defaults('dual_pico'))
  const cc = buildPinWriteControls(ccTable, ccRevision)
  assert.strictEqual(cc.length, 54, 'start + 52 payload bytes + end')
  assert.deepStrictEqual(cc[0], [0xbf, 0x43, 0x7f], 'the first message starts the frame')
  assert.deepStrictEqual(cc[cc.length - 1], [0xbf, 0x43, 0x00], 'the last one ends it and asks for the table')
  const ccPayload = cc.slice(1, -1).map((message) => message[2])
  assert.strictEqual(ccPayload.length, 52, 'five revision bytes, 46 pins and a checksum')
  assert.deepStrictEqual(
    ccPayload,
    Array.from(buildPinWriteFrame(ccTable, ccRevision)).slice(5, -1),
    'and identical to the bytes inside the SysEx frame',
  )
  for (const message of cc) {
    assert.strictEqual(message.length, 3, 'every message is three bytes')
    assert.strictEqual(message[0] & 0xf0, 0xb0, 'all on one channel')
    assert.ok(message[2] <= 0x7f, 'and every value is a legal 7-bit CC value')
  }

  // 4. The revision uses all 32 bits. Four 7-bit bytes hold 28, which is how the top
  //    four bits were silently dropped the first time this was written.
  const wide = rev.configRevision(defaults('dual_pico'))
  assert.ok(wide > 0x0fffffff, 'the shipped revision needs more than 28 bits')
  assert.strictEqual(decodeFrame(buildPinWriteFrame(rev.pinTable(defaults('dual_pico')), wide)).revision, wide)

  // 4. 255 travels as 0x7F, never as 0xFF.
  const sparse = Array(46).fill(PIN_UNASSIGNED)
  sparse[0] = 5
  const sparseFrame = buildPinWriteFrame(sparse, 0x294f7ca9)
  assert.ok(Array.from(sparseFrame).slice(1, -1).every((b) => b <= 0x7f), 'an unassigned pin must not produce a byte above 0x7F')
  assert.strictEqual(Array.from(sparseFrame)[10], 5, 'and assigned pins keep their value')

  // 5. The rules, one refusal each.
  const base = rev.pinTable(defaults('dual_pico'))
  const baseRev = rev.configRevision(defaults('dual_pico'))
  const codes = (table, expected = baseRev, actual = baseRev) => checkPinTable(table, expected, actual).map((p) => p.code)

  assert.deepStrictEqual(codes(base), [], 'the default table is legal')
  assert.deepStrictEqual(codes(base, baseRev, baseRev + 1), [4], 'a stale revision is refused')
  assert.ok(codes(base.map((pin, i) => (i === 0 ? 30 : pin))).includes(3), 'GP30 is not on this chip')
  assert.ok(codes(base.map((pin, i) => (i === 16 ? 12 : pin))).includes(3), 'two components on one pin on board 0 is refused')
  assert.ok(
    codes(base.map((pin, i) => (i === 10 ? 12 : pin))).includes(3),
    'a fader outside GP26-29 is refused even when the pin itself exists',
  )

  // Board 1 is a separate chip: the same pin number on both boards is legal. Uses a
  // button, which is not an ADC pin, so only the duplicate rule could object.
  const ledField = PIN_FIELDS.find((f) => f.key === 'masterLed0')
  const buttonField = PIN_FIELDS.find((f) => f.key === 'slaveButton0')
  // GP20 on both boards: free on each, and legal precisely because they are different
  // chips. (The first attempt used GP6, which is free on board 0 but is keypad column 1
  // on board 1 — the test failed, correctly, and the lesson was the test's.)
  const crossBoard = [...base]
  crossBoard[ledField.index] = 20
  crossBoard[buttonField.index] = 20
  assert.deepStrictEqual(
    checkPinTable(crossBoard, baseRev, baseRev),
    [],
    'GP20 on both boards is not a clash: they are separate chips',
  )

  // And the duplicate rule does fire for two things on one board (not a vacuous pass).
  const clash = [...base]
  clash[ledField.index + 1] = base[ledField.index]
  assert.strictEqual(checkPinTable(clash, baseRev, baseRev).length, 1, 'two LEDs on one pin is exactly one complaint')

  // 6. The acknowledgement, in both shapes it arrives in on this hardware.
  assert.strictEqual(parsePinAck([0xbf, 0x42, 0x00]), 0, 'a control change carries the status')
  assert.strictEqual(parsePinAck([0xbf, 0x42, 0x04]), 4, 'including a refusal')
  assert.strictEqual(parsePinAck([0xf0, 0x7d, 0x52, 0x44, 0x11, 0x03, 0xf7]), 3, 'and so does a SysEx, where it survives')
  assert.strictEqual(parsePinAck([0x90, 60, 100]), null, 'a note is not an acknowledgement')
  assert.strictEqual(parsePinAck([0xbf, 0x3d, 0x7f]), null, 'nor is a telemetry marker')

  // 7. Writing back into the configuration.
  const config = defaults('dual_pico')
  const patch = { displayCs: 20, masterLed0: 21, slaveButton0: 22, keypadRow0: 23 }
  const patched = applyPinPatch(config, patch)
  assert.strictEqual(patched.master.display.pins.cs, 20, 'a display pin lands in the configuration')
  assert.strictEqual(patched.master.leds.pins[0], 21, 'and so does an LED pin')
  assert.strictEqual(patched.slave.buttons.pins[0], 22, 'and a slave button')
  assert.strictEqual(patched.slave.keypad.row_pins[0], 23, 'and a keypad row')
  assert.strictEqual(config.master.display.pins.cs, 13, 'the original configuration must be left alone')
  assert.deepStrictEqual(
    applyPinPatch(config, { masterFader0: PIN_UNASSIGNED }).master.faders.pins,
    config.master.faders.pins,
    'an unassigned pin is not written back: the generator needs a real one',
  )

  console.log('pin write checked: frame, rules, acknowledgement and write-back')
  console.log('PIN-WRITE TEST: PASS')
}

main().catch((error) => {
  console.error('PIN-WRITE TEST: FAIL\n  -', error?.message || error)
  process.exit(1)
})

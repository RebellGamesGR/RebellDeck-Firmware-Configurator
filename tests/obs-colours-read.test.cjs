// "Read from deck" is only worth having if it reads the real thing, so this drives the whole
// conversation against a fake port that answers exactly as the firmware does: a marker, then
// two nibbles per channel, ninety-six values per half. It also compares the control numbers
// against the firmware's own header, because two copies of a protocol constant drift apart
// silently and the symptom is a button that says nothing.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')

const ROOT = path.resolve(__dirname, '..')
const requireFromConfigurator = createRequire(path.join(ROOT, 'configurator', 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-colours-')), 'obs-colours-read.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/obs-colours-read.ts')],
    bundle: true, format: 'esm', platform: 'neutral', outfile, logLevel: 'silent',
  })
  return await import(require('node:url').pathToFileURL(outfile).href)
}

const nibbles = (hex) => {
  const value = parseInt(hex.slice(1), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
    .flatMap((byte) => [byte >> 4, byte & 0x0f])
}

/** A port pair that answers like the deck: marker, then nibbles, on request. */
function fakeDeck(base, active) {
  const listeners = []
  const input = {
    name: 'RebellDeck v2',
    open: async () => {},
    set onmidimessage(fn) { listeners.push(fn) },
    get onmidimessage() { return listeners[listeners.length - 1] ?? null },
  }
  // The setter pushes, so clearing assigns null: keep a usable reference to the latest.
  const output = {
    name: 'RebellDeck v2',
    open: async () => {},
    send(message) {
      const [, control, value] = message
      if (control !== 0x50) return
      const table = value === 2 ? active : base
      const stream = [[0xbf, 0x50, value]]
      for (const colour of table) for (const nibble of nibbles(colour)) stream.push([0xbf, 0x51, nibble])
      for (const data of stream) {
        const handler = listeners[listeners.length - 1]
        if (handler) setTimeout(() => handler({ data }), 0)
      }
    },
  }
  return {
    request: async () => ({
      outputs: { values: () => [output][Symbol.iterator]() },
      inputs: { values: () => [input][Symbol.iterator]() },
    }),
  }
}

;(async () => {
  const mod = await load()

  // The constants must match the firmware's, byte for byte.
  const header = fs.readFileSync(path.join(ROOT, 'firmware', 'include', 'rebeldeck_obs_colours.h'), 'utf8')
  const number = (name) => {
    // The header writes controls in hexadecimal and the channel in decimal, because a
    // channel number is a number of channels and a control is a byte.
    // [0-9] rather than \d: an unknown escape inside a template literal is silently eaten.
    const match = header.match(new RegExp('constexpr uint8_t ' + name + ' = (0x[0-9a-fA-F]+|[0-9]+)'))
    assert.ok(match, `${name} is declared in the firmware header`)
    return Number(match[1])
  }
  assert.strictEqual(mod.COLOUR_READ_CONTROL, number('kReadControl'), 'read control matches')
  assert.strictEqual(mod.COLOUR_BYTE_CONTROL, number('kByteControl'), 'byte control matches')
  assert.strictEqual(mod.COLOUR_READ_CHANNEL, number('kChannel'), 'channel matches')
  assert.strictEqual(mod.COLOUR_SELECT_CONTROL, number('kSelectControl'), 'select control matches')
  assert.strictEqual(mod.COLOUR_NIBBLE_CONTROL, number('kNibbleControl'), 'nibble control matches')

  const base = Array.from({ length: 16 }, (_, i) => (i === 3 ? '#00ff80' : '#ff0000'))
  const active = Array.from({ length: 16 }, (_, i) => (i === 15 ? '#010203' : '#00ff00'))
  const { request } = fakeDeck(base, active)

  const result = await mod.readObsColours({ requestMidiAccess: request, timeoutMs: 2000 })
  assert.ok(result.ok, `the read must succeed: ${result.ok ? '' : result.reason}`)
  assert.deepStrictEqual(result.base, base, 'every base colour comes back exactly, key four included')
  assert.deepStrictEqual(result.active, active, 'and every active colour, key sixteen included')

  // A deck that says nothing is a reason, not a hang.
  const silent = await mod.readObsColours({
    requestMidiAccess: async () => ({ outputs: { values: () => [][Symbol.iterator]() }, inputs: { values: () => [][Symbol.iterator]() } }),
    timeoutMs: 200,
  })
  assert.strictEqual(silent.ok, false)
  assert.match(silent.reason, /No deck on the MIDI ports/)

  assert.strictEqual(mod.decodeObsColourHalf([]), null, 'a short answer is not sixteen colours')

  // The ready-made swatches: every one must be a colour the deck can actually take, and the
  // list must not repeat itself - a duplicate looks like a button that does nothing.
  const swatches = mod.COLOUR_SWATCHES
  assert.ok(Array.isArray(swatches) && swatches.length >= 8, 'the picker offers a set of colours')
  const seen = new Set()
  for (const swatch of swatches) {
    assert.match(swatch.hex, /^#[0-9a-f]{6}$/i, `${swatch.name} is six hexadecimal digits`)
    assert.ok(swatch.name && swatch.name.length > 1, 'every swatch is named, for the tooltip')
    assert.strictEqual(seen.has(swatch.hex.toLowerCase()), false, `${swatch.hex} appears once`)
    seen.add(swatch.hex.toLowerCase())
    assert.deepStrictEqual(mod.encodeObsColourNibbles(swatch.hex)?.length, 6, 'and encodes to six nibbles')
  }
  assert.ok(seen.has('#ff0000') && seen.has('#00ff00'), 'red and green- what a deck ships with')

  // Writing: a select, then six nibbles, per key. The deck applies and stores them.
  const sent = []
  const writer = await mod.writeObsColours(
    [
      { key: 2, active: false, rgb: '#123456' },
      { key: 5, active: true, rgb: '#abcdef' },
    ],
    {
      requestMidiAccess: async () => ({
        outputs: { values: () => [{ name: 'RebellDeck v2', open: async () => {}, send: (m) => sent.push([...m]) }][Symbol.iterator]() },
        inputs: { values: () => [][Symbol.iterator]() },
      }),
    },
  )
  assert.ok(writer.ok, `the write must go out: ${writer.ok ? '' : writer.reason}`)
  assert.deepStrictEqual(sent.slice(0, 7), [
    [0xbf, 0x52, 2],
    [0xbf, 0x53, 1], [0xbf, 0x53, 2],
    [0xbf, 0x53, 3], [0xbf, 0x53, 4],
    [0xbf, 0x53, 5], [0xbf, 0x53, 6],
  ], 'one select and six nibbles: #123456 in the order the deck expects')
  assert.deepStrictEqual(sent.slice(7, 8), [[0xbf, 0x52, 21]], 'the active half of key six is 16 + 5')
  assert.strictEqual(sent.length, 14, 'two keys, seven messages each')

  const refused = await mod.writeObsColours([{ key: 0, active: false, rgb: 'red' }], {
    requestMidiAccess: async () => ({ outputs: { values: () => [][Symbol.iterator]() }, inputs: { values: () => [][Symbol.iterator]() } }),
  })
  assert.strictEqual(refused.ok, false, 'a colour that is not hexadecimal is refused before it is sent')

  console.log('OBS-COLOURS-READ TEST: PASS')
})().catch((error) => {
  console.error('OBS-COLOURS-READ TEST: FAIL')
  console.error(error)
  process.exit(1)
})

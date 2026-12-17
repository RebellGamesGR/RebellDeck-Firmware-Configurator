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
    const match = header.match(new RegExp(`constexpr uint8_t ${name} = (0x[0-9a-fA-F]+)`))
    assert.ok(match, `${name} is declared in the firmware header`)
    return parseInt(match[1], 16)
  }
  assert.strictEqual(mod.COLOUR_READ_CONTROL, number('kReadControl'), 'read control matches')
  assert.strictEqual(mod.COLOUR_BYTE_CONTROL, number('kByteControl'), 'byte control matches')
  assert.strictEqual(mod.COLOUR_READ_CHANNEL, number('kChannel'), 'channel matches')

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

  console.log('OBS-COLOURS-READ TEST: PASS')
})().catch((error) => {
  console.error('OBS-COLOURS-READ TEST: FAIL')
  console.error(error)
  process.exit(1)
})

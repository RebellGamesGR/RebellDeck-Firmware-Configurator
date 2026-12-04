// Drives readDeviceReport against a simulated port that speaks the compact report,
// so the whole read path — permission, ports, message handling, decoding — is
// exercised the way the app does it, not just the pure decoders.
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
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-read-')), 'device-report.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/device-report.ts')],
    bundle: true, format: 'esm', platform: 'neutral', outfile, logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

function compactMessages({ major = 2, minor = 0, patch = 0, contract = 1, revision = 0x294f7ca9, flags = 0x01ff } = {}) {
  const bytes = [major, minor, patch, contract,
    revision & 0xff, (revision >> 8) & 0xff, (revision >> 16) & 0xff, (revision >>> 24) & 0xff,
    flags & 0xff, (flags >> 8) & 0xff]
  const messages = [Uint8Array.from([0xbf, 0x3f, 0x7f])]
  for (const b of bytes) {
    messages.push(Uint8Array.from([0xbf, 0x40, b >> 4]))
    messages.push(Uint8Array.from([0xbf, 0x40, b & 0x0f]))
  }
  return messages
}

async function main() {
  const { readDeviceReport } = await load()
  const messages = compactMessages()

  const input = { name: 'RebellDeck v2', state: 'connected', open: async () => {}, onmidimessage: null }
  const output = { name: 'RebellDeck v2', state: 'connected', open: async () => {}, send: () => {} }
  // Node's own navigator is a read-only accessor, so a plain assignment silently
  // does nothing and the module reports "no Web MIDI support".
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      requestMIDIAccess: async () => ({
        inputs: new Map([[0, input]]),
        outputs: new Map([[0, output]]),
      }),
    },
  })

  const pending = readDeviceReport(3000)
  // Speak after the listeners are attached, the way the deck does.
  setTimeout(() => { for (const m of messages) input.onmidimessage({ data: m }) }, 60)

  const result = await pending
  assert.strictEqual(result.ok, true, `read must succeed, got: ${JSON.stringify(result)}`)
  assert.strictEqual(result.report.revisionHex, '0x294F7CA9', 'compact report must carry the revision')
  assert.strictEqual(result.report.firmware, '2.0.0', 'compact report must carry the version')
  console.log('READ-CONFIG-COMPACT TEST: PASS')
}

main().catch((error) => {
  console.error(error.message)
  console.log('READ-CONFIG-COMPACT TEST: FAIL')
  process.exit(1)
})

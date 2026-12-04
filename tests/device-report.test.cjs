// The deck answers a SysEx identity request; this checks that the app reads the
// answer the firmware actually sends.
//
// The byte layout is defined twice — firmware/include/rebeldeck_identity.h and
// lib/device-report.ts — so this suite builds replies by hand from the protocol
// and asserts what the renderer makes of them. The firmware's own host suite
// asserts the same bytes from the other side.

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
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-report-')), 'device-report.mjs')
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'configurator/src/renderer/src/lib/device-report.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

/** Build a reply the way the firmware does: F0 7D 52 44 02 … F7. */
function replyBytes({ major = 2, minor = 0, patch = 0, contract = 1, revision = 0x294f7ca9, flags = 0x01ff, framed = true } = {}) {
  const payload = [
    0x7d, 0x52, 0x44, 0x02,
    major, minor, patch,
    contract,
    revision & 0xff, (revision >> 8) & 0xff, (revision >> 16) & 0xff, (revision >>> 24) & 0xff,
    flags & 0xff, (flags >> 8) & 0xff,
  ]
  return framed ? [0xf0, ...payload, 0xf7] : payload
}

async function main() {
  const mod = await load()
  const { IDENTITY_REQUEST, parseIdentityReply, FEATURE_BITS } = mod

  // 1. The request the app sends --------------------------------------------------------------

  assert.deepStrictEqual(IDENTITY_REQUEST, [0xf0, 0x7d, 0x52, 0x44, 0x01, 0xf7], 'identity request bytes changed')

  // 2. A full reply parses, framed or bare ----------------------------------------------------

  for (const framed of [true, false]) {
    const report = parseIdentityReply(replyBytes({ framed }))
    assert.ok(report, `a ${framed ? 'framed' : 'bare'} reply must parse`)
    assert.strictEqual(report.firmware, '2.0.0')
    assert.strictEqual(report.contract, 1)
    assert.strictEqual(report.revision, 0x294f7ca9)
    assert.strictEqual(report.revisionHex, '0x294F7CA9', 'the revision is shown the way the generator prints it')
    assert.deepStrictEqual(report.features, [...FEATURE_BITS])
    assert.deepStrictEqual(report.missing, [])
  }

  // 3. Flags describe what was compiled in ----------------------------------------------------

  const withoutOutput = parseIdentityReply(replyBytes({ flags: 0x01ff & ~(1 << 7) }))
  assert.ok(withoutOutput)
  assert.deepStrictEqual(withoutOutput.missing, ['MIDI output'])
  assert.strictEqual(withoutOutput.features.length, 8)

  const bare = parseIdentityReply(replyBytes({ flags: 0 }))
  assert.ok(bare)
  assert.strictEqual(bare.missing.length, FEATURE_BITS.length)

  // 4. Anything that is not this reply is refused ---------------------------------------------

  assert.strictEqual(parseIdentityReply(null), null)
  assert.strictEqual(parseIdentityReply([]), null)
  assert.strictEqual(parseIdentityReply([0xf0, 0x7d, 0x52, 0x44, 0xf7]), null, 'a short message is not a reply')

  const wrongCommand = replyBytes()
  wrongCommand[4] = 0x01
  assert.strictEqual(parseIdentityReply(wrongCommand), null, 'a request echoed back is not a reply')

  const wrongVendor = replyBytes()
  wrongVendor[2] = 0x00
  assert.strictEqual(parseIdentityReply(wrongVendor), null, 'another vendor must be ignored')

  // 5. A revision of zero still formats as eight digits ---------------------------------------

  const zero = parseIdentityReply(replyBytes({ revision: 0, flags: 0 }))
  assert.ok(zero)
  assert.strictEqual(zero.revisionHex, '0x00000000')

  // The compact report: ten bytes, two nibbles each, the same facts as the SysEx.
  const { parseCompactReport } = mod
  assert.strictEqual(typeof parseCompactReport, 'function', 'the compact decoder must be exported')
  const compact = parseCompactReport([2, 0, 0, 1, 0xa9, 0x7c, 0x4f, 0x29, 0xff, 0x01])
  assert.ok(compact, 'a compact report must parse')
  assert.strictEqual(compact.revisionHex, '0x294F7CA9', 'compact report must carry the revision')
  assert.strictEqual(compact.firmware, '2.0.0', 'compact report must carry the version')
  assert.strictEqual(compact.contract, 1, 'compact report must carry the contract')
  assert.strictEqual(parseCompactReport([2, 0, 0, 1]), null, 'a short compact report must be refused')

  console.log('DEVICE-REPORT TEST: PASS')
}

main().catch((error) => {
  console.error(error.message)
  console.log('DEVICE-REPORT TEST: FAIL')
  process.exit(1)
})

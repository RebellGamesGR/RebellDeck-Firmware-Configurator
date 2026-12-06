// Guard the firmware snapshot in firmware/.
//
// This repo builds firmware, runs its host tests and ships its sources, so it
// keeps the firmware tree in git instead of reaching into a sibling checkout.
// The copy is one-way: the firmware repo stays where hardware work happens, and
// `node scripts/sync-firmware.mjs` refreshes the snapshot.
//
// What this test proves:
//   1. the snapshot is complete enough to build and test;
//   2. no generated per-architecture header was committed — those belong to a
//      config, and a stale set in the repo is worse than none;
//   3. the snapshot matches the upstream checkout when one is present, so a
//      forgotten sync is caught here rather than by shipping a stale image.

const assert = require('node:assert')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const VENDOR = path.join(ROOT, 'firmware')

const REQUIRED = [
  'platformio.ini',
  'capabilities.json',
  'src/main.cpp',
  'src/rebeldeck_master.cpp',
  'include/rebeldeck_config.h',
  'include/rebeldeck_contract.h',
  'scripts/test_master.py',
  'scripts/test_capabilities.py',
  'tests/host/test_master.cpp',
  'tests/host/stubs/Arduino.h',
]

const GENERATED = new Set([
  'rebeldeck_common_config.h',
  'rebeldeck_board0_config.h',
  'rebeldeck_board1_config.h',
  'rebeldeck_controls_config.h',
  'rebeldeck_obs_config.h',
])

const SKIP = /(^|[\\/])(\.git|\.pio|__pycache__)([\\/]|$)|\.pyc$/

// What the snapshot is meant to contain. Comparing whole trees would report the
// files the sync deliberately leaves out (the generated headers, the firmware
// repo's own CI and .gitignore) as permanent drift.
const ENTRIES = ['src/', 'include/', 'docs/', 'tests/', 'scripts/']
const TOP_LEVEL = ['platformio.ini', 'capabilities.json', 'README.md']

function isSnapshotFile(relative) {
  if (TOP_LEVEL.includes(relative)) return true
  if (relative.startsWith('include/') && GENERATED.has(relative.slice('include/'.length))) return false
  return ENTRIES.some((prefix) => relative.startsWith(prefix))
}

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (SKIP.test(full)) continue
    if (entry.isDirectory()) walk(full, base, out)
    else out.push(path.relative(base, full).split(path.sep).join('/'))
  }
  return out
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

// 1. Complete snapshot -------------------------------------------------------

assert.ok(fs.existsSync(VENDOR), 'firmware/ is missing; run node scripts/sync-firmware.mjs')
for (const relative of REQUIRED) {
  assert.ok(fs.existsSync(path.join(VENDOR, relative)), `firmware/${relative} is missing from the snapshot`)
}

const upstream = JSON.parse(fs.readFileSync(path.join(VENDOR, 'UPSTREAM.json'), 'utf8'))
assert.ok(upstream.upstream && /RebellDeck/i.test(upstream.upstream), 'UPSTREAM.json must name the firmware repository')
assert.ok(upstream.commit && /^[0-9a-f]{7,40}$/.test(upstream.commit), 'UPSTREAM.json must record the upstream commit')
assert.ok(upstream.synced_at && /^\d{4}-\d{2}-\d{2}$/.test(upstream.synced_at), 'UPSTREAM.json must record the sync date')

// 2. No generated headers ---------------------------------------------------

const includeFiles = fs.readdirSync(path.join(VENDOR, 'include'))
const committed = includeFiles.filter((name) => GENERATED.has(name))
assert.deepStrictEqual(committed, [], `generated headers must not be committed: ${committed.join(', ')} — they belong to a config`)

// 3. The build must read the snapshot, not a sibling --------------------------

// The prebuilt images are gone (2.0.0-beta.6): Build & Flash and the recovery both
// compile from firmware/, so that snapshot is the only build source and there is no
// second script that could pick a different one.
assert.ok(!fs.existsSync(path.join(ROOT, 'scripts', 'build_uf2.py')), 'nothing may build images from a second source again')
const stager = fs.readFileSync(path.join(ROOT, 'configurator', 'scripts', 'stage-firmware.mjs'), 'utf8')
assert.match(stager, /firmware/, 'the installer must still stage the vendored firmware/ snapshot')

// 4. Drift against a real checkout, when this machine has one ----------------

const siblings = [
  process.env.REBELDECK_FIRMWARE_DIR,
  path.resolve(ROOT, '..', 'RebellDeck', 'RebellDeck-v2-Firmware-beta'),
  path.resolve(ROOT, '..', 'RebellDeck-v2-Firmware-beta'),
  path.resolve(ROOT, '..', 'RebellDeck-v2-Firmware'),
].filter(Boolean)

const checkout = siblings.find((dir) => fs.existsSync(path.join(dir, 'platformio.ini')))

if (!checkout) {
  console.log('FIRMWARE-VENDOR TEST: PASS (no upstream checkout to compare against)')
  process.exit(0)
}

let head = null
try {
  head = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
} catch {
  console.log('FIRMWARE-VENDOR TEST: PASS (upstream checkout has no git metadata)')
  process.exit(0)
}

const vendoredFiles = walk(VENDOR).filter((file) => file !== 'UPSTREAM.json' && isSnapshotFile(file))
const upstreamFiles = walk(checkout).filter((file) => {
  if (!isSnapshotFile(file)) return false
  return fs.existsSync(path.join(checkout, file.split('/').join(path.sep)))
})
const shared = vendoredFiles.filter((file) => upstreamFiles.includes(file))

const differing = []
for (const file of shared) {
  const a = hashFile(path.join(VENDOR, file.split('/').join(path.sep)))
  const b = hashFile(path.join(checkout, file.split('/').join(path.sep)))
  if (a !== b) differing.push(file)
}

const onlyVendored = vendoredFiles.filter((file) => !upstreamFiles.includes(file))
const onlyUpstream = upstreamFiles.filter((file) => !vendoredFiles.includes(file))

// The snapshot may carry work that is deliberately not upstream yet. UPSTREAM.json
// declares it by file; anything differing without a declaration is real drift.
const declared = new Set((upstream.patches && upstream.patches.files) || [])
const undeclaredDiff = differing.filter((file) => !declared.has(file))
const undeclaredExtra = onlyVendored.filter((file) => !declared.has(file))
const stalePatches = [...declared].filter((file) => !differing.includes(file) && !onlyVendored.includes(file))

if (undeclaredDiff.length === 0 && undeclaredExtra.length === 0 && onlyUpstream.length === 0 && stalePatches.length === 0) {
  const patched = differing.length + onlyVendored.length
  const detail = patched ? `${shared.length} compared, ${patched} declared` : `${shared.length} files match`
  console.log(`FIRMWARE-VENDOR TEST: PASS (${detail} ${checkout.split(path.sep).pop()} @ ${head.slice(0, 7)})`)
  process.exit(0)
}

console.error('firmware/ is out of step with the checkout on this machine.')
console.error(`  upstream: ${checkout}`)
console.error(`  recorded: ${String(upstream.commit).slice(0, 7)}   actual: ${head.slice(0, 7)}`)
if (undeclaredDiff.length) console.error(`  changed without a declared patch (${undeclaredDiff.length}): ${undeclaredDiff.slice(0, 6).join(', ')}`)
if (undeclaredExtra.length) console.error(`  added without a declared patch (${undeclaredExtra.length}): ${undeclaredExtra.slice(0, 6).join(', ')}`)
if (onlyUpstream.length) console.error(`  new upstream work not in the snapshot (${onlyUpstream.length}): ${onlyUpstream.slice(0, 6).join(', ')}`)
if (stalePatches.length) console.error(`  declared as patched but identical (${stalePatches.length}): ${stalePatches.slice(0, 6).join(', ')}`)
console.error('Either run `node scripts/sync-firmware.mjs` and commit the result, or declare the')
console.error('deliberate difference under "patches.files" in firmware/UPSTREAM.json.')
console.log('FIRMWARE-VENDOR TEST: FAIL')
process.exit(1)

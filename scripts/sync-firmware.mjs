// Copy the firmware sources into this repository.
//
// The configurator builds firmware, runs its host tests and ships the sources in
// the installer, so it needs the firmware tree. It keeps a snapshot in
// `firmware/` instead of reaching into a sibling checkout, which means the two
// projects are separate: this repo builds on its own, and the firmware repo
// stays the place where hardware work happens.
//
// The snapshot is one-way. Never edit `firmware/` by hand — make the change
// upstream, run this script, and commit the result in the same change as the
// configurator code that depends on it. `tests/firmware-vendor.test.cjs` fails
// when a sibling checkout exists and differs, so a forgotten sync is caught.
//
//   node scripts/sync-firmware.mjs                # find the checkout yourself
//   node scripts/sync-firmware.mjs --from <dir>   # explicit source
//
// The generated per-architecture headers are deliberately not copied: they are
// produced from the user's config by generator/cli.py, and a stale set in the
// snapshot would be worse than none.

import { cp, mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const target = join(root, 'firmware')

const ENTRIES = ['platformio.ini', 'src', 'include', 'capabilities.json', 'README.md', 'docs', 'tests', 'scripts']

// Headers generator/cli.py writes. They belong to a config, not to the repo.
const GENERATED = new Set([
  'rebeldeck_common_config.h',
  'rebeldeck_board0_config.h',
  'rebeldeck_board1_config.h',
  'rebeldeck_controls_config.h',
  'rebeldeck_obs_config.h',
])

const SKIP = /(^|[\\/])(\.git|\.pio|__pycache__|\.pytest_cache)([\\/]|$)|\.pyc$|\.pyo$|(^|[\\/])build[\\/]/

function argValue(flag) {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : null
}

const candidates = [
  argValue('--from'),
  process.env.REBELDECK_FIRMWARE_DIR,
  resolve(root, '..', 'RebellDeck', 'RebellDeck-v2-Firmware-beta'),
  resolve(root, '..', 'RebellDeck-v2-Firmware-beta'),
  resolve(root, '..', 'RebellDeck-v2-Firmware'),
].filter(Boolean)

const source = candidates.find((dir) => existsSync(join(dir, 'platformio.ini')))
if (!source) {
  console.error('[sync-firmware] no firmware checkout found. Pass --from <dir> or set REBELDECK_FIRMWARE_DIR.')
  console.error('[sync-firmware] looked in:\n  ' + candidates.join('\n  '))
  process.exit(1)
}

// A sync overwrites everything, so local work recorded in UPSTREAM.json would be
// lost. Refuse unless asked: the patch list is the record of what this repo keeps
// that upstream does not have.
const manifestPath = join(target, 'UPSTREAM.json')
if (existsSync(manifestPath) && !process.argv.includes('--force')) {
  const existing = JSON.parse(await readFile(manifestPath, 'utf8'))
  const patched = (existing.patches && existing.patches.files) || []
  if (patched.length) {
    console.error(`[sync-firmware] firmware/ carries ${patched.length} declared local patch(es):`)
    for (const file of patched) console.error(`  ${file}`)
    console.error('[sync-firmware] a sync would replace them with upstream content.')
    console.error('[sync-firmware] Re-apply them from git history (git show <sha>:firmware/<file>) and re-run')
    console.error('[sync-firmware] with --force, or clear "patches" in UPSTREAM.json first.')
    process.exit(1)
  }
}

const filter = (path) => {
  const rel = relative(source, path).split(sep).join('/')
  if (SKIP.test(path)) return false
  if (rel.startsWith('include/') && GENERATED.has(rel.slice('include/'.length))) return false
  return true
}

console.log(`[sync-firmware] ${source} -> firmware/`)
await rm(target, { recursive: true, force: true })
await mkdir(target, { recursive: true })
for (const entry of ENTRIES) {
  const from = join(source, entry)
  if (!existsSync(from)) {
    console.warn(`[sync-firmware] skipping missing ${entry}`)
    continue
  }
  await cp(from, join(target, entry), { recursive: true, filter })
}

// Record where the snapshot came from, so the drift test can say what to compare
// against even on a machine that has no checkout.
let commit = null
let branch = null
let remote = null
try {
  commit = execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  branch = execFileSync('git', ['-C', source, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim()
  remote = execFileSync('git', ['-C', source, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()
} catch {
  console.warn('[sync-firmware] could not read git metadata from the source; recording paths only')
}

const manifest = {
  upstream: remote || 'https://github.com/agalitsas/RebellDeck-v2-Firmware',
  branch,
  commit,
  synced_at: new Date().toISOString().slice(0, 10),
  note: 'Snapshot copied by scripts/sync-firmware.mjs. Do not edit firmware/ here; change it upstream and re-run the sync.',
}
await writeFile(join(target, 'UPSTREAM.json'), JSON.stringify(manifest, null, 2) + '\n')

const counts = { files: 0, bytes: 0 }
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await walk(full)
    else {
      counts.files += 1
      counts.bytes += (await stat(full)).size
    }
  }
}
await walk(target)
console.log(`[sync-firmware] wrote ${counts.files} files, ${(counts.bytes / 1024).toFixed(0)} KB`)
console.log(`[sync-firmware] upstream ${manifest.branch || '?'} @ ${commit ? commit.slice(0, 7) : 'unknown'}`)

// A quick sanity check: the four suites CI runs must have come across.
for (const required of ['src/main.cpp', 'include/rebeldeck_config.h', 'platformio.ini', 'capabilities.json',
  'scripts/test_master.py', 'scripts/test_capabilities.py', 'tests/host/test_master.cpp']) {
  if (!existsSync(join(target, required))) {
    console.error(`[sync-firmware] missing ${required} — the snapshot cannot build or be tested`)
    process.exit(1)
  }
}
console.log('[sync-firmware] snapshot complete')

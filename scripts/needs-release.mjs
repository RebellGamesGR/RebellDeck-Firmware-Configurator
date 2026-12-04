#!/usr/bin/env node
// Does this commit range need a release?
//
// A version number is a promise about the binary. This answers mechanically whether
// the binary changed, so the decision is not a matter of remembering the rule:
//
//   node scripts/needs-release.mjs            # the last commit
//   node scripts/needs-release.mjs HEAD~3     # a range
//
// Exit 0 means "release it", exit 1 means "commit only".
import { execFileSync } from 'node:child_process'

const RELEASE_PATHS = [
  /^configurator\/src\//,        // renderer and main process
  /^configurator\/scripts\//,    // build chain the installer runs
  /^configurator\/build-resources\/runtime\//,
  /^generator\//,
  /^schema\//,
  /^firmware\//,
  /^contract\//,
  /^templates\//,
  /^scripts\/(build_uf2|check_contract|sync_firmware_contract|build-templates|sync-firmware)\b/,
  /^configurator\/package\.json$/,
]

// Checked first: these never change what a user installs, even when they sit inside a
// folder that otherwise ships. Documentation inside the snapshot is still documentation.
const COMMIT_ONLY_PATHS = [
  /^README\.md$/,
  /^docs\//,
  /^configurator\/docs\//,
  /^firmware\/docs\//,
  /^firmware\/README\.md$/,
  /^configurator\/tests\//,
  /^tests\//,
  /^\.github\//,
  /^\.gitignore$/,
  /^configurator\/package(-lock)?\.json$/,
]

const range = process.argv[2] || 'HEAD'
let changed
try {
  // execFileSync with an argument array: through cmd.exe a caret is an escape
  // character, so `git diff HEAD^ HEAD` silently means `git diff HEAD HEAD` and every
  // commit looks empty.
  changed = execFileSync('git', ['diff', '--name-only', `${range}~1`, range], { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
} catch {
  console.error(`Could not read a diff for ${range}. Pass a commit or range that exists.`)
  process.exit(2)
}

const release = []
const other = []
for (const file of changed) {
  if (COMMIT_ONLY_PATHS.some((pattern) => pattern.test(file))) other.push(file)
  else if (RELEASE_PATHS.some((pattern) => pattern.test(file))) release.push(file)
  else other.push(file)
}

const unexplained = other.filter((file) => !COMMIT_ONLY_PATHS.some((pattern) => pattern.test(file)))
const summary = `${changed.length} file(s) in ${range}`

if (release.length > 0) {
  console.log(`RELEASE — ${summary}; the binary changes:`)
  for (const file of release) console.log(`  + ${file}`)
  process.exit(0)
}

console.log(`COMMIT ONLY — ${summary}; nothing the installer carries changed.`)
for (const file of other) console.log(`    ${file}`)
if (unexplained.length > 0) {
  console.log('\nNot in either list — decide deliberately, and add it to scripts/needs-release.mjs:')
  for (const file of unexplained) console.log(`  ? ${file}`)
}
process.exit(1)

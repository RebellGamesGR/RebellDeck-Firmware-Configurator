// The firmware must be able to say which build it is.
//
// Every beta reported "2.0.0" over the wire, so neither the app nor the person holding
// the deck could tell twenty-six from thirty-three — and asking "is the version correct?"
// was unanswerable. The patch byte now carries the beta number, and this test keeps it
// equal to the version of the app that is actually shipped (v4/src-tauri/tauri.conf.json),
// so the two cannot drift apart silently. It previously read configurator/package.json,
// which is the frozen Electron beta.12 line — that pinned the firmware to 3.0.12 no matter
// how many betas went out (the owner saw "firmware 3.0.12" after flashing beta.29).

const assert = require('node:assert')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const app = JSON.parse(readFileSync(join(root, 'v4/src-tauri/tauri.conf.json'), 'utf8'))
const cargo = readFileSync(join(root, 'v4/src-tauri/Cargo.toml'), 'utf8')
const header = readFileSync(join(root, 'firmware/include/rebeldeck_identity.h'), 'utf8')

const version = String(app.version)
const beta = version.match(/^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/)
assert.ok(beta, `the app version must be a release or beta number, got ${version}`)
assert.ok(
  new RegExp(`^version = "${version.replace(/\./g, '\\.')}"$`, 'm').test(cargo),
  `v4/src-tauri/Cargo.toml must carry the same version as tauri.conf.json (${version})`,
)

const [, major, minor, patch, betaNumber] = beta
function constant(name) {
  const match = header.match(new RegExp(`inline constexpr uint8_t ${name}\\s*=\\s*(\\d+)`))
  assert.ok(match, `rebeldeck_identity.h must define ${name}`)
  return Number(match[1])
}

assert.equal(constant('kFirmwareMajor'), Number(major), 'the firmware major must match the app')
assert.equal(constant('kFirmwareMinor'), Number(minor), 'the firmware minor must match the app')
// A beta reports its beta number; a release reports the patch. Either way the deck says
// something that identifies the build.
const expectedPatch = betaNumber === undefined ? Number(patch) : Number(betaNumber)
assert.equal(
  constant('kFirmwarePatch'),
  expectedPatch,
  `the firmware must report build ${expectedPatch} so "is this the latest?" has an answer`,
)

console.log(`FIRMWARE-VERSION TEST: PASS (firmware reports ${major}.${minor}.${expectedPatch}, app ${version})`)

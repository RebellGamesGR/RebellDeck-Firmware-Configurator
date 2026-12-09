// The firmware must be able to say which build it is.
//
// Every beta reported "2.0.0" over the wire, so neither the app nor the person holding
// the deck could tell twenty-six from thirty-three — and asking "is the version correct?"
// was unanswerable. The patch byte now carries the beta number, and this test keeps it
// equal to configurator/package.json so the two cannot drift apart silently.

const assert = require('node:assert')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'configurator/package.json'), 'utf8'))
const header = readFileSync(join(root, 'firmware/include/rebeldeck_identity.h'), 'utf8')

const version = String(pkg.version)
const beta = version.match(/^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/)
assert.ok(beta, `the package version must be a release or beta number, got ${version}`)

const [, major, minor, patch, betaNumber] = beta
function constant(name) {
  const match = header.match(new RegExp(`inline constexpr uint8_t ${name}\\s*=\\s*(\\d+)`))
  assert.ok(match, `rebeldeck_identity.h must define ${name}`)
  return Number(match[1])
}

assert.equal(constant('kFirmwareMajor'), Number(major), 'the firmware major must match the package')
assert.equal(constant('kFirmwareMinor'), Number(minor), 'the firmware minor must match the package')
// A beta reports its beta number; a release reports the patch. Either way the deck says
// something that identifies the build.
const expectedPatch = betaNumber === undefined ? Number(patch) : Number(betaNumber)
assert.equal(
  constant('kFirmwarePatch'),
  expectedPatch,
  `the firmware must report build ${expectedPatch} so "is this the latest?" has an answer`,
)

console.log(`FIRMWARE-VERSION TEST: PASS (firmware reports ${major}.${minor}.${expectedPatch}, package ${version})`)

// The schema can describe a pin that the silicon cannot actually use.
//
// Only GP26-28 reach the ADC, so a fader anywhere else reads nothing — that is
// the mistake that once produced a prebuilt image with no working faders. GP23-25
// are not on the Pico header and GP29 is the VSYS sense, so none of them can drive
// anything at all.
//
// The generator refuses these, and because the wizard's live validation runs the
// same `--validate-only` pass, the refusal shows up as a banner before the user
// can build.

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const DEFAULTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract/default-configs/dual_pico.json'), 'utf8'))

function validate(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-pins-'))
  const file = path.join(dir, 'config.json')
  fs.writeFileSync(file, JSON.stringify(config, null, 2))
  const result = spawnSync('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', file, '--validate-only'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  return { code: result.status, out: result.stdout || '', err: result.stderr || '' }
}

function mutate(change) {
  const config = JSON.parse(JSON.stringify(DEFAULTS))
  change(config)
  return config
}

// The shipped default is legal -------------------------------------------------------------

const base = validate(DEFAULTS)
assert.strictEqual(base.code, 0, `the default dual_pico config must validate: ${base.err}`)
assert.match(base.out, /Configuration validated/)

// A fader on a pin with no ADC is refused ---------------------------------------------------

const faderOffAdc = validate(mutate((config) => {
  config.master.faders.pins[0] = 5
}))
assert.strictEqual(faderOffAdc.code, 1, 'a fader on GP5 must be refused')
assert.match(faderOffAdc.err, /Validation error in /)
assert.match(faderOffAdc.err, /GP5 has no ADC/)
assert.match(faderOffAdc.err, /GP26 to GP29/)

// GP29 is ADC3 (it shares the VSYS divider) and the Pico 2 builds use it as a
// fourth fader, so it must stay legal -------------------------------------------------------

const fourthFader = validate(mutate((config) => {
  config.master.faders.count = 4
  config.master.faders.pins = [26, 27, 28, 29]
}))
assert.strictEqual(fourthFader.code, 0, 'GP29 is a valid fourth ADC input')

// Reserved pins are refused wherever they appear --------------------------------------------

const ledOnReserved = validate(mutate((config) => {
  config.master.leds.pins[0] = 25
}))
assert.strictEqual(ledOnReserved.code, 1, 'GP25 must be refused')
assert.match(ledOnReserved.err, /GP25 is not available/)

const displayOnReserved = validate(mutate((config) => {
  config.master.display.pins.cs = 24
}))
assert.strictEqual(displayOnReserved.code, 1, 'a display pin on GP24 must be refused')
assert.match(displayOnReserved.err, /GP24 is not available/)

const i2cOnReserved = validate(mutate((config) => {
  config.i2c.sda_gpio = 23
}))
assert.strictEqual(i2cOnReserved.code, 1, 'I2C on GP23 must be refused')
assert.match(i2cOnReserved.err, /i2c\.sda_gpio: GP23 is not available/)

// A disabled component may keep stale pins without blocking a build -------------------------

const disabledKeepsJunk = validate(mutate((config) => {
  config.master.ws2812.enabled = false
  config.master.ws2812.pin = 25
}))
assert.strictEqual(disabledKeepsJunk.code, 0, 'a disabled component must not be checked')

// The slave board is checked the same way ---------------------------------------------------

const slaveFaderOffAdc = validate(mutate((config) => {
  config.slave.faders.pins[2] = 10
}))
assert.strictEqual(slaveFaderOffAdc.code, 1)
assert.match(slaveFaderOffAdc.err, /slave\.faders: GP10 has no ADC/)

console.log('PIN-CAPABILITIES TEST: PASS')

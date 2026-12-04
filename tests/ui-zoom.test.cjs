// Text size (Chromium zoom) — the arithmetic, and the plumbing that would let the
// three sides drift apart.
//
// The interesting failures here are not in the maths but in the wiring: a saved
// zoom that is applied after the first paint (so the window visibly jumps), a
// corrupt settings file that opens the app at 30%, or a toolbar that offers sizes
// the window cannot take. Each of those is asserted below.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-zoom-'))
  const outfile = path.join(dir, 'ui-zoom.mjs')
  await esbuild.build({
    entryPoints: [path.join(APP, 'src/shared/ui-zoom.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

async function main() {
  const { ZOOM_PRESETS, DEFAULT_ZOOM_PERCENT, normaliseZoomPercent, stepZoomPercent, zoomFactor } = await load()

  // 1. The four agreed sizes, in order, with 100 among them ----------------------
  assert.deepStrictEqual([...ZOOM_PRESETS], [90, 100, 115, 130], 'the presets are the four sizes the user asked for')
  assert.strictEqual(DEFAULT_ZOOM_PERCENT, 100, 'the default is the size the app was designed at')
  assert.ok(ZOOM_PRESETS.includes(DEFAULT_ZOOM_PERCENT), 'the default is one of the presets')
  const sorted = [...ZOOM_PRESETS].sort((a, b) => a - b)
  assert.deepStrictEqual([...ZOOM_PRESETS], sorted, 'presets are ascending, so "bigger" is always to the right')
  assert.strictEqual(new Set(ZOOM_PRESETS).size, ZOOM_PRESETS.length, 'no duplicate preset')

  // 2. A stored value snaps to a preset; garbage becomes the default --------------
  assert.strictEqual(normaliseZoomPercent(115), 115, 'a preset survives a round trip')
  assert.strictEqual(normaliseZoomPercent('130'), 130, 'a stringified value from JSON is accepted')
  assert.strictEqual(normaliseZoomPercent(114), 115, 'a value between presets lands on the nearest one')
  assert.strictEqual(normaliseZoomPercent(106), 100, 'and below the midpoint, the smaller one')
  for (const bad of [undefined, null, NaN, 'bigger', {}, [], Infinity]) {
    assert.strictEqual(normaliseZoomPercent(bad), DEFAULT_ZOOM_PERCENT, `a stored ${JSON.stringify(bad)} falls back to the default`)
  }
  for (const absurd of [0, 10, 500, -1]) {
    assert.strictEqual(normaliseZoomPercent(absurd), DEFAULT_ZOOM_PERCENT, `${absurd}% is not a text size; use the default`)
  }

  // 3. Stepping stops at the ends rather than wrapping -----------------------------
  assert.strictEqual(stepZoomPercent(100, +1), 115, 'bigger from 100')
  assert.strictEqual(stepZoomPercent(100, -1), 90, 'smaller from 100')
  assert.strictEqual(stepZoomPercent(130, +1), 130, 'bigger from the largest stays put')
  assert.strictEqual(stepZoomPercent(90, -1), 90, 'smaller from the smallest stays put')
  assert.strictEqual(stepZoomPercent(90, 0), 90, 'a zero step changes nothing')
  assert.strictEqual(stepZoomPercent('nonsense', +1), 115, 'garbage steps from the default')

  // 4. The factor Chromium is given ----------------------------------------------
  assert.strictEqual(zoomFactor(100), 1, '100% is a factor of 1')
  assert.strictEqual(zoomFactor(130), 1.3, '130% is a factor of 1.3')
  assert.strictEqual(zoomFactor(90), 0.9, '90% is a factor of 0.9')
  for (const preset of ZOOM_PRESETS) {
    const f = zoomFactor(preset)
    assert.ok(Number.isFinite(f) && f >= 0.25 && f <= 5, `${preset}% is a factor Chromium accepts (0.25-5)`)
  }

  // 5. The wiring: one owner, applied before the first paint, saved per user ------
  const main = fs.readFileSync(path.join(APP, 'src/main/index.ts'), 'utf8')
  assert.ok(/zoomFactor:\s*zoomFactor\(zoomPercent\)/.test(main),
    'the window is created with the saved text size, not 100% followed by a jump')
  assert.ok(/setZoomFactor\(/.test(main), 'the main process applies the zoom factor')
  assert.ok(/app\.getPath\('userData'\)/.test(main), 'the preference is saved per user, in the data directory')
  assert.ok(/ipcMain\.handle\('ui:setZoom'/.test(main), 'the toolbar has a channel to change it')
  assert.strictEqual((main.match(/setZoomFactor\(/g) || []).length, 1,
    'the factor is applied in exactly one place, so the control and the menu cannot disagree')
  assert.strictEqual((main.match(/zoomPercent = /g) || []).length, 3,
    'the declaration, the startup read and the single writer: no second source of truth')

  const preload = fs.readFileSync(path.join(APP, 'src/preload/index.ts'), 'utf8')
  assert.ok(/^ {2}ui: \{/m.test(preload), 'the ui group is top-level in the preload (nested under app was the 1.3.3 bug)')

  // 6. The toolbar renders the shared presets, so adding a size is one edit -------
  const renderer = fs.readFileSync(path.join(APP, 'src/renderer/src/App.tsx'), 'utf8')
  assert.ok(/ZOOM_PRESETS\.map\(/.test(renderer), 'the control is driven by the shared preset list')
  assert.ok(!/\[\s*90\s*,\s*100\s*,\s*115\s*,\s*130\s*\]/.test(renderer), 'the renderer does not hard-code its own copy of the sizes')

  console.log('ui-zoom: all assertions passed')
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})

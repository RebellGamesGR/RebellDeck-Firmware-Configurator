// The title bar must not put its own controls under the Windows window buttons.
//
// Electron draws minimise/maximise/close over the page (titleBarOverlay), and the
// app draws its own title bar underneath them. The first version of the text-size
// control sat 120px inside that strip at a 1280px window — visibly behind the
// buttons — because the header had no idea the strip existed. Chromium does report
// it: env(titlebar-area-width) is the draggable area, which already excludes the
// buttons and follows the zoom factor.
//
// This cannot measure the overlay from a headless page (there is none), so it pins
// the wiring instead: the reservation is on the element that spans the window, it
// uses the env value with a sane fallback, and the controls the user presses are
// inside that element.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const renderer = fs.readFileSync(path.join(ROOT, 'configurator/src/renderer/src/App.tsx'), 'utf8')

// 1. The header reserves the strip, from the value Windows actually reports ------
const headerStart = renderer.indexOf('className="drag-region fixed top-0 left-0 right-0 h-10')
assert.ok(headerStart > 0, 'the drag region must still exist')
// The header and its children run until the app's main row begins.
// U2: the body is a column now (main row + status bar); the pt-10 strip is the same.
const bodyStart = renderer.indexOf('className="flex h-full w-full flex-col pt-10', headerStart)
assert.ok(bodyStart > headerStart, 'the header must still be followed by the main row')
const header = renderer.slice(headerStart, bodyStart)

assert.match(header, /env\(titlebar-area-width/, 'the header must ask Chromium how wide the draggable area is')
assert.match(
  header,
  /paddingRight:\s*'calc\(100% - env\(titlebar-area-width, 100%\) \+ \d+px\)'/,
  'the right padding must be the controls strip plus a small gap, with a fallback for builds without the overlay'
)
assert.match(header, /paddingLeft:\s*16\b/, 'and the left edge must stay where it was')

// 2. The controls the user presses live inside that header ----------------------
// Otherwise the reservation could be added to an element that does not contain them,
// and the original defect would survive a green test.
for (const control of ['role="group"', 'aria-label="Text size"']) {
  assert.ok(header.includes(control), `${control} must sit inside the header whose padding makes room`)
}

// 3. The fallback must not be a guessed pixel width -----------------------------
const fallbacks = [...renderer.matchAll(/env\(titlebar-area-width,\s*([^)]+)\)/g)].map((m) => m[1].trim())
assert.ok(fallbacks.length > 0, 'the env lookup must carry a fallback')
for (const fallback of fallbacks) {
  assert.ok(!/^\d+px$/.test(fallback), `a fixed fallback (${fallback}) would be wrong at another DPI or zoom; use 100%`)
}

console.log('titlebar-clearance: all assertions passed')

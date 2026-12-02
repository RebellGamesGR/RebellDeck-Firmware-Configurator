// Regression guard for the preload bridge shape.
// The renderer calls window.electron.<group>.<method>; if the preload nests a
// group somewhere else (or forgets it), the call is a TypeError at click time and
// nothing catches it until a user presses the button. This compares the two.
const fs = require('fs')
const path = require('path')

const appRoot = path.resolve(__dirname, '..')
const preloadPath = process.argv[2] || path.join(appRoot, 'src/preload/index.ts')
const preload = fs.readFileSync(preloadPath, 'utf8')

// Top-level groups of the exposed object are the two-space-indented keys.
const groups = [...preload.matchAll(/^  (\w+): \{/gm)].map((m) => ({
  name: m[1],
  start: m.index,
  end: (preload.indexOf('\n  },\n', m.index) + 1) || preload.length,
}))

const rendererDir = path.join(appRoot, 'src/renderer/src')
const files = []
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full)
  }
}
walk(rendererDir)

const calls = new Map()
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8')
  for (const m of text.matchAll(/window\.electron\.(\w+)(?:\.(\w+))?/g)) {
    const key = `${m[1]}${m[2] ? '.' + m[2] : ''}`
    if (!calls.has(key)) calls.set(key, [])
    calls.get(key).push(path.relative(appRoot, file))
  }
}

const problems = []
for (const [key, where] of calls) {
  const [group, method] = key.split('.')
  const found = groups.find((g) => g.name === group)
  if (!found) {
    problems.push(`window.electron.${key} is used in ${where[0]} but the preload exposes no "${group}" group`)
    continue
  }
  if (method) {
    const block = preload.slice(found.start, found.end)
    if (!new RegExp(`\\b${method}:`).test(block)) {
      problems.push(`window.electron.${key} is used in ${where[0]} but "${method}" is not inside the preload's "${group}" group`)
    }
  }
}

console.log(`bridge calls checked: ${calls.size} (${[...calls.keys()].join(', ')})`)
console.log(`preload groups: ${groups.map((g) => g.name).join(', ')}`)
if (problems.length) {
  for (const p of problems) console.log('  FAIL ' + p)
  console.log('BRIDGE-SHAPE TEST: FAIL')
  process.exit(1)
}
console.log('BRIDGE-SHAPE TEST: PASS')

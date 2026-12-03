// Templates are complete configurations the wizard can start from, so they have to
// survive the same gate as a hand-built project: schema, pin capabilities, and the
// generator that turns them into headers.
//
// The renderer bundles templates.json because the packaged app cannot read the
// repo, which means there are two copies of every template. This suite fails when
// they drift, so the gallery can never offer a configuration the CLI would reject.

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const TEMPLATES = path.join(ROOT, 'templates')
const MODULE = path.join(ROOT, 'configurator', 'src', 'renderer', 'src', 'lib', 'templates.json')

const files = fs.readdirSync(TEMPLATES).filter((name) => name.endsWith('.json'))
assert.ok(files.length >= 3, `the gallery should carry several templates, found ${files.length}`)

const bundled = JSON.parse(fs.readFileSync(MODULE, 'utf8'))
assert.strictEqual(bundled.length, files.length, 'templates.json and templates/ disagree on how many templates exist')

for (const entry of bundled) {
  assert.ok(entry.id && entry.name && entry.description, `${entry.id} needs an id, a name and a description`)
  assert.ok(Array.isArray(entry.highlights) && entry.highlights.length > 0, `${entry.id} needs highlights`)
  assert.ok(entry.config && entry.config.architecture, `${entry.id} carries no configuration`)
}

const ids = bundled.map((entry) => entry.id)
assert.deepStrictEqual([...new Set(ids)].sort(), ids.slice().sort(), 'two templates share an id')

for (const entry of bundled) {
  // 1. The file on disk is the one the app bundles -------------------------------------------

  const file = path.join(TEMPLATES, `${entry.id}.json`)
  assert.ok(fs.existsSync(file), `templates/${entry.id}.json is missing`)
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepStrictEqual(entry.config, onDisk, `${entry.id}: templates.json drifted from templates/${entry.id}.json`)

  // 2. The generator accepts it, which also runs the pin capability checks --------------------

  const result = spawnSync('python', [path.join(ROOT, 'generator', 'cli.py'), '--config', file, '--validate-only'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  assert.strictEqual(result.status, 0, `${entry.id} is rejected by the generator:\n${result.stderr}`)

  // 3. A template has to be more than a shipped default -------------------------------------

  const defaults = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'contract', 'default-configs', `${entry.config.architecture}.json`), 'utf8')
  )
  const normalise = (value) => {
    const clone = JSON.parse(JSON.stringify(value))
    delete clone.metadata
    delete clone.presets
    return JSON.stringify(clone)
  }
  assert.notStrictEqual(normalise(entry.config), normalise(defaults), `${entry.id} is identical to the shipped default`)

  // 4. Single-board templates cannot promise slave-only hardware -----------------------------

  if (!String(entry.config.architecture).startsWith('dual')) {
    assert.ok(!entry.config.slave, `${entry.id}: a single-board template must not carry a slave board`)
  }
}

// 5. The gallery has to cover both board layouts ---------------------------------------------

const architectures = new Set(bundled.map((entry) => entry.config.architecture))
assert.ok(architectures.size >= 2, 'the gallery should offer at least one single-board and one dual-board template')

console.log(`TEMPLATES TEST: PASS (${bundled.length} templates, ${architectures.size} architectures)`)

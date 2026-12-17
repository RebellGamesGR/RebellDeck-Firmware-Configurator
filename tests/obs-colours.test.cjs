// The OBS effect used to hardcode red and green in the firmware. The colours now travel with
// the configuration, which means three things have to agree: the schema accepts them, the
// generator emits them as the two tables the slave indexes, and the defaults are the old
// colours so nothing changes for anyone who never opens the editor.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.resolve(__dirname, '..')
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schema', 'rebelldeck.schema.json'), 'utf8'))
const ws = schema.$defs.ws2812_config.properties.obs_colors
assert.ok(ws, 'the schema describes obs_colors')
assert.strictEqual(ws.properties.base.minItems, 16)
assert.strictEqual(ws.properties.active.maxItems, 16)
assert.strictEqual(ws.properties.base.items.pattern, '^#[0-9a-fA-F]{6}$')

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-colours-'))
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract', 'default-configs', 'dual_pico.json'), 'utf8'))
config.slave.ws2812.obs_colors = {
  base: Array.from({ length: 16 }, (_, i) => (i === 0 ? '#112233' : '#ff0000')),
  active: Array.from({ length: 16 }, (_, i) => (i === 15 ? '#abcdef' : '#00ff00')),
}
const configPath = path.join(out, 'config.json')
fs.writeFileSync(configPath, JSON.stringify(config))
execFileSync(process.env.PYTHON || 'python', [
  path.join(ROOT, 'generator', 'cli.py'), '--config', configPath, '--out', out,
], { stdio: 'pipe' })

const header = fs.readFileSync(path.join(out, 'rebeldeck_obs_config.h'), 'utf8')
assert.match(header, /constexpr uint32_t kObsKeyBaseColors\[16\]/, 'the base table is emitted')
assert.match(header, /constexpr uint32_t kObsKeyActiveColors\[16\]/, 'and the active table')
assert.ok(header.includes('0x00112233UL'), 'the first base colour survives, in 0x00RRGGBB')
assert.ok(header.includes('0x00ABCDEFUL'), 'the last active colour survives')
assert.strictEqual((header.match(/0x00FF0000UL/g) || []).length, 15, 'the other fifteen keep their value')

// A config that predates the editor still generates the old red/green, not black.
const bare = JSON.parse(fs.readFileSync(path.join(ROOT, 'contract', 'default-configs', 'dual_pico.json'), 'utf8'))
delete bare.slave.ws2812.obs_colors
const barePath = path.join(out, 'bare.json')
fs.writeFileSync(barePath, JSON.stringify(bare))
execFileSync(process.env.PYTHON || 'python', [
  path.join(ROOT, 'generator', 'cli.py'), '--config', barePath, '--out', out,
], { stdio: 'pipe' })
const bareHeader = fs.readFileSync(path.join(out, 'rebeldeck_obs_config.h'), 'utf8')
assert.strictEqual((bareHeader.match(/0x00FF0000UL/g) || []).length, 16, 'an old config defaults to red')
assert.strictEqual((bareHeader.match(/0x0000FF00UL/g) || []).length, 16, 'and to green')

console.log('OBS-COLOURS TEST: PASS')

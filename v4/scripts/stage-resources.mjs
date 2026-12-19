// Stage the files the Tauri bundle ships as resources — the same set the Electron
// installer carried (generator, schema, examples, firmware project, default configs
// and, on Windows, the bundled Python + PlatformIO runtime). Copied to a short local
// path because NSIS chokes on very long source paths (the runtime's site-packages
// contains paths over 260 characters from the main repo).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rustRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const main = path.resolve(rustRoot, '..')
const cfg = path.join(main, 'configurator')
const out = path.join(rustRoot, 'src-tauri', 'resources')
const includeRuntime = process.argv.includes('--runtime') || process.platform === 'win32'
const pairs = [
  [path.join(main, 'generator'), 'generator'],
  [path.join(main, 'schema'), 'schema'],
  [path.join(main, 'examples'), 'examples'],
  [path.join(main, 'contract', 'default-configs'), 'contract/default-configs'],
  [path.join(cfg, 'build-resources', 'firmware'), 'firmware'],
]
if (includeRuntime) pairs.push([path.join(cfg, 'build-resources', 'runtime'), 'runtime'])
if (!fs.existsSync(path.join(cfg, 'build-resources', 'firmware', 'platformio.ini'))) {
  console.error('build-resources/firmware is not staged — run node scripts/export-defaults.mjs && node scripts/stage-firmware.mjs in configurator first')
  process.exit(1)
}
fs.rmSync(out, { recursive: true, force: true })
let files = 0
for (const [from, to] of pairs) {
  fs.cpSync(from, path.join(out, to), {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src)
      if (base === '__pycache__' || base === '.pio' || base.endsWith('.pyc')) return false
      const rel = path.relative(from, src)
      if (rel.split(path.sep).includes('.pio')) return false
      return true
    },
  })
  files += 1
  console.log('staged', to, '<-', from)
}
// the Windows bundled python ships platformio; make that visible in the log
const pio = path.join(out, 'runtime', 'python', 'Lib', 'site-packages', 'platformio')
if (fs.existsSync(pio)) console.log('runtime carries platformio')
else console.log('no runtime/platformio (non-Windows or runtime not staged)')

// Refuse to package a stale renderer.
//
// electron-builder packages out/ as it finds it, so an installer built without
// `electron-vite build` ships whatever UI was last compiled — which is how several
// releases went out carrying a renderer from hours earlier, while the new features
// sat in source. This checks the bundle is at least as new as every renderer source
// file before packaging, and names the file that is newer if it is not.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const src = path.join(root, 'src', 'renderer')
const out = path.join(root, 'out', 'renderer')

function newest(dir, filter) {
  let newestAt = 0
  let newestFile = null
  const stack = [dir]
  while (stack.length) {
    const current = stack.pop()
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (filter(full)) {
        const at = fs.statSync(full).mtimeMs
        if (at > newestAt) {
          newestAt = at
          newestFile = full
        }
      }
    }
  }
  return { newestAt, newestFile }
}

const bundle = newest(out, (f) => f.endsWith('.js'))
if (!bundle.newestFile) {
  console.error('No renderer bundle in out/. Run `npm run build` first.')
  process.exit(1)
}

const source = newest(src, (f) => /\.(ts|tsx|css)$/.test(f))
if (source.newestAt > bundle.newestAt) {
  console.error('The renderer bundle is older than its source.')
  console.error(`  bundle: ${path.relative(root, bundle.newestFile)}`)
  console.error(`  source: ${path.relative(root, source.newestFile)}`)
  console.error('An installer built now would ship the old UI. Run `npm run build`.')
  process.exit(1)
}

console.log(`renderer bundle is current: ${path.basename(bundle.newestFile)}`)

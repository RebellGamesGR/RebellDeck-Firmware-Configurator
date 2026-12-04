// Stage the firmware sources into the installer payload.
//
// The packaged app cannot download firmware, so the sources travel with it: this
// copies the committed snapshot in firmware/ (minus generated headers, build
// artefacts and git) into build-resources/firmware, which electron-builder ships
// as resources/firmware and the app offers as the default firmware project.
//
//   node scripts/stage-firmware.mjs
//
// Set REBELDECK_FIRMWARE_DIR to override the source. Missing sources are a
// warning, not a failure: an installer without bundled firmware still works,
// the user just picks their own folder.

import { cp, rm, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const configurator = resolve(here, '..')
const target = join(configurator, 'build-resources', 'firmware')

const candidates = [
  process.env.REBELDECK_FIRMWARE_DIR,
  // The committed snapshot wins: the installer must not depend on a sibling checkout.
  resolve(configurator, '..', 'firmware'),
  resolve(configurator, '..', '..', 'RebellDeck', 'RebellDeck-v2-Firmware-beta'),
  resolve(configurator, '..', '..', 'RebellDeck-v2-Firmware-beta'),
  resolve(configurator, '..', '..', 'RebellDeck-v2-Firmware'),
  resolve(configurator, '..', 'RebellDeck-v2-Firmware-beta'),
].filter(Boolean)

const source = candidates.find((dir) => existsSync(join(dir, 'platformio.ini')))
if (!source) {
  console.warn('[stage-firmware] no firmware checkout found; the installer ships without it')
  console.warn('[stage-firmware] looked in:\n  ' + candidates.join('\n  '))
  process.exit(0)
}

const entries = ['platformio.ini', 'src', 'include', 'capabilities.json', 'README.md']
console.log(`[stage-firmware] staging ${source} -> ${target}`)
await rm(target, { recursive: true, force: true })

for (const entry of entries) {
  const from = join(source, entry)
  if (!existsSync(from)) {
    console.warn(`[stage-firmware] skipping missing ${entry}`)
    continue
  }
  await cp(from, join(target, entry), {
    recursive: true,
    // Generated headers belong to a configuration: shipping a stale set means the
    // bundled project starts with someone else's pin map.
    filter: (path) =>
      !/[\\/]\.pio[\\/]|__pycache__|\.pyc$/.test(path) &&
      !/rebeldeck_(common|board0|board1|controls|obs)_config\.h$/.test(path),
  })
}

// The app reads this to know which options the bundled build honours.
try {
  const manifest = JSON.parse(await readFile(join(target, 'capabilities.json'), 'utf8'))
  console.log(
    `[stage-firmware] bundled contract v${manifest.contract_version}, ` +
      `${Object.keys(manifest.features || {}).length} features`
  )
} catch {
  console.warn('[stage-firmware] no readable capabilities.json; the app cannot verify options')
}

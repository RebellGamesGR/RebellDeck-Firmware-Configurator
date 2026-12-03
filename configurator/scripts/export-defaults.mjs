#!/usr/bin/env node
// Writes the wizard's starting configuration for every architecture to
// contract/default-configs/<arch>.json.
//
// Those files have two jobs, and both need them to be exactly what the app
// opens with:
//   1. scripts/build_uf2.py builds the prebuilt images from them, so the
//      "no PlatformIO needed" path flashes firmware for the config on screen.
//   2. the renderer compares the live config against them to decide whether
//      that image still matches; a changed pin disables the prebuilt flash.
//
// Run before build_uf2.py and before build:installer.

import { transformSync } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const configurator = path.resolve(here, '..')
const root = path.resolve(configurator, '..')
const source = path.join(configurator, 'src/renderer/src/lib/default-config.ts')
const outDir = path.join(root, 'contract/default-configs')
const cli = path.join(root, 'generator/cli.py')

// A fixed date keeps the files identical run to run; the generator never reads it.
const FIXED_DATE = '2026-01-01'

const code = fs.readFileSync(source, 'utf8')
const { code: js } = transformSync(code, { loader: 'ts', format: 'esm', target: 'node18' })

const tmp = path.join(os.tmpdir(), `rebelldeck-defaults-${Date.now()}.mjs`)
fs.writeFileSync(tmp, js)
const mod = await import(pathToFileURL(tmp).href)
fs.rmSync(tmp, { force: true })

if (typeof mod.createDefaultConfig !== 'function' || !Array.isArray(mod.ARCH_IDS)) {
  console.error('export-defaults: default-config.ts did not export what was expected')
  process.exit(1)
}

fs.mkdirSync(outDir, { recursive: true })
let failures = 0

for (const arch of mod.ARCH_IDS) {
  const config = mod.createDefaultConfig(arch, FIXED_DATE)
  if (config.architecture !== arch) {
    console.error(`export-defaults: ${arch} produced architecture ${config.architecture}`)
    failures++
    continue
  }
  const file = path.join(outDir, `${arch}.json`)
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n')

  // The generator is the authority on whether this file is buildable.
  const check = spawnSync('python', [cli, '--config', file, '--validate-only'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  const ok = check.status === 0
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${arch}.json${ok ? '' : ' :: ' + (check.stderr || check.stdout).trim().slice(0, 200)}`)
}

if (failures) {
  console.error(`export-defaults: ${failures} failure(s)`)
  process.exit(1)
}
console.log(`Wrote ${mod.ARCH_IDS.length} default configs to ${path.relative(root, outDir)}`)

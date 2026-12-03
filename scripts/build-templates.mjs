// Build the template gallery.
//
// A template is a complete, validated configuration — not a diff — so the wizard
// can start from a deck that already works instead of nineteen flags and an empty
// pin map. Each one is generated from the same defaults the app ships, validated
// with the generator (schema plus pin capabilities), and written twice: as a JSON
// file for CLI users and as one bundled module the renderer can import, because
// the packaged app cannot read the repo.
//
//   node scripts/build-templates.mjs

import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

// esbuild lives in the app's node_modules, not at the repo root.
const esbuild = createRequire(join(root, 'configurator', 'package.json'))('esbuild')
const outDir = join(root, 'templates')
const moduleOut = join(root, 'configurator', 'src', 'renderer', 'src', 'lib', 'templates.json')
const DATE = '2026-01-01'

const { createDefaultConfig } = await import(
  pathToFileURL(
    await (async () => {
      const file = join(await mkdtemp(join(tmpdir(), 'rebelldeck-templates-')), 'default-config.mjs')
      await esbuild.build({
        entryPoints: [join(root, 'configurator', 'src', 'renderer', 'src', 'lib', 'default-config.ts')],
        bundle: true,
        format: 'esm',
        platform: 'neutral',
        outfile: file,
        logLevel: 'silent',
      })
      return file
    })()
  ).href
)

const TEMPLATES = [
  {
    id: 'camera_switcher',
    name: 'Camera Switcher',
    description:
      'Sixteen scene keys, six strip buttons for stream, record and mute, and three faders left free for audio. No slave faders — a switcher is keys, not faders.',
    architecture: 'dual_pico',
    highlights: ['16 scene keys', '6 buttons', '3 master faders', 'WS2812 on'],
    build: (config) => {
      config.metadata.name = 'Camera_Switcher'
      config.metadata.description = 'Scene switching deck: keypad scenes, strip buttons, three audio faders.'
      config.slave.faders.enabled = false
      config.slave.faders.count = 0
      config.slave.faders.pins = []
      config.slave.faders.noise_filter.enabled = false
      config.features.slave_faders = false
      config.master.faders.count = 3
      config.master.faders.pins = [26, 27, 28]
      config.master.faders.enabled = true
      config.features.master_faders = true
      return config
    },
  },
  {
    id: 'audio_only',
    name: 'Audio Only',
    description:
      'Six faders across the two boards and nothing else: no keypad, no strip LEDs, no extra buttons. The cleanest way to see the fader path work end to end.',
    architecture: 'dual_pico',
    highlights: ['6 faders', 'no keypad', 'no WS2812', '6 status LEDs'],
    build: (config) => {
      config.metadata.name = 'Audio_Only'
      config.metadata.description = 'Six-fader controller with no keypad and no LED strip.'
      config.slave.keypad.enabled = false
      config.slave.keypad.row_pins = []
      config.slave.keypad.col_pins = []
      config.slave.ws2812.enabled = false
      config.slave.buttons.count = 0
      config.slave.buttons.pins = []
      config.slave.buttons.enabled = false
      config.features.slave_keypad = false
      config.features.slave_ws2812 = false
      config.features.slave_buttons = false
      config.master.ws2812.enabled = false
      config.features.master_ws2812 = false
      return config
    },
  },
  {
    id: 'scene_pad',
    name: 'Scene Pad',
    description:
      'A keypad-first deck: sixteen scene keys on notes 48-63, lit in row-major order rather than the serpentine trace, six strip buttons, and three audio faders. A clean second profile next to the default.',
    architecture: 'dual_pico',
    highlights: ['notes 48-63', 'row-major LEDs', '6 buttons'],
    build: (config) => {
      config.metadata.name = 'Scene_Pad'
      config.metadata.description = 'Keypad-first deck on notes 48-63 with a row-major LED order.'
      config.slave.keypad.key_notes = Array.from({ length: 16 }, (_, index) => 48 + index)
      config.slave.keypad.led_map = Array.from({ length: 16 }, (_, index) => index + 1)
      config.slave.faders.enabled = false
      config.slave.faders.count = 0
      config.slave.faders.pins = []
      config.slave.faders.noise_filter.enabled = false
      config.features.slave_faders = false
      config.master.faders.enabled = true
      config.master.faders.count = 3
      config.master.faders.pins = [26, 27, 28]
      config.features.master_faders = true
      return config
    },
  },
  {
    id: 'bench_rig',
    name: 'Bench Rig',
    description:
      'Display, encoder and three faders, nothing else. For bringing a board up: the diagnostics view shows the ADC range of every fader without any LED or key hardware attached.',
    architecture: 'single_pico',
    highlights: ['display + encoder', '3 faders', 'no LEDs', 'bring-up'],
    build: (config) => {
      config.metadata.name = 'Bench_Rig'
      config.metadata.description = 'Bring-up rig: display, encoder and three faders only.'
      config.master.leds.enabled = false
      config.master.leds.count = 0
      config.master.leds.pins = []
      config.master.ws2812.enabled = false
      config.features.master_leds = false
      config.features.master_ws2812 = false
      return config
    },
  },
]

const built = []
for (const template of TEMPLATES) {
  const config = template.build(createDefaultConfig(template.architecture, DATE))
  config.metadata.date = DATE

  const scratch = await mkdtemp(join(tmpdir(), 'rebelldeck-template-'))
  const path = join(scratch, `${template.id}.json`)
  await writeFile(path, JSON.stringify(config, null, 2) + '\n')

  try {
    execFileSync('python', [join(root, 'generator', 'cli.py'), '--config', path, '--validate-only'], {
      cwd: root,
      stdio: 'pipe',
    })
  } catch (error) {
    console.error(`[templates] ${template.id} failed validation:\n${error.stderr?.toString() || error.message}`)
    process.exit(1)
  }

  built.push({ id: template.id, name: template.name, description: template.description, highlights: template.highlights, config })
  console.log(`[templates] PASS ${template.id}`)
}

await rm(outDir, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })
for (const entry of built) {
  await writeFile(join(outDir, `${entry.id}.json`), JSON.stringify(entry.config, null, 2) + '\n')
}

// The renderer bundles this module: the packaged app has no templates directory.
await writeFile(
  moduleOut,
  JSON.stringify(
    built.map(({ id, name, description, highlights, config }) => ({ id, name, description, highlights, config })),
    null,
    2
  ) + '\n'
)

console.log(`[templates] wrote ${built.length} templates to templates/ and ${moduleOut.replace(root, '.')}`)

// A template that matches a shipped default is decoration, not a template.
const normalise = (value) => {
  const clone = JSON.parse(JSON.stringify(value))
  delete clone.metadata
  delete clone.presets
  return JSON.stringify(clone)
}
for (const entry of built) {
  const defaults = JSON.parse(
    await readFile(join(root, 'contract', 'default-configs', `${entry.config.architecture}.json`), 'utf8')
  )
  if (normalise(entry.config) === normalise(defaults)) {
    console.error(`[templates] ${entry.id} is identical to the shipped default — give it a purpose or drop it`)
    process.exit(1)
  }
}

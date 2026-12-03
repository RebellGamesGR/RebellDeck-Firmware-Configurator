import { comparableConfig } from './default-config'
import type { Config } from './default-config'

export type ConfigChange = {
  /** Dotted path in the config, e.g. `master.faders.pins[2]`. */
  path: string
  /** The same path written for a person: `Master · faders · pins 3`. */
  label: string
  from: string
  to: string
}

function flatten(value: unknown, prefix = '', out = new Map<string, unknown>()): Map<string, unknown> {
  if (Array.isArray(value)) {
    // An empty array is reported through its entries ("pins 1 26 → not set")
    // rather than as an opaque `pins → empty` line above them.
    value.forEach((item, index) => flatten(item, `${prefix}[${index}]`, out))
    return out
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    for (const [key, item] of entries) flatten(item, prefix ? `${prefix}.${key}` : key, out)
    return out
  }
  out.set(prefix, value)
  return out
}

function humanise(path: string): string {
  const parts = path.split('.')
  const walked = parts.map((part) => {
    const indexed = /^(.*)\[(\d+)\]$/.exec(part)
    if (indexed) return `${indexed[1].replace(/_/g, ' ')} ${Number(indexed[2]) + 1}`
    return part.replace(/_/g, ' ')
  })
  if (walked[0] === 'master' || walked[0] === 'slave') {
    walked[0] = walked[0][0].toUpperCase() + walked[0].slice(1)
  }
  return walked.join(' · ')
}

function show(value: unknown): string {
  if (value === undefined) return 'not set'
  if (value === '') return 'empty'
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'none'
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (typeof value === 'object' && value !== null) return JSON.stringify(value)
  return String(value)
}

/**
 * What a flash would change against a reference configuration.
 *
 * `metadata` and `presets` are excluded by `comparableConfig`: a project name or
 * a preset label does not alter the firmware, and listing them as changes would
 * bury the lines that matter.
 */
export function diffConfigs(base: Config, next: Config): ConfigChange[] {
  const before = flatten(comparableConfig(base))
  const after = flatten(comparableConfig(next))
  const paths = new Set([...before.keys(), ...after.keys()])

  const changes: ConfigChange[] = []
  for (const path of paths) {
    const from = before.get(path)
    const to = after.get(path)
    if (show(from) === show(to)) continue
    changes.push({ path, label: humanise(path), from: show(from), to: show(to) })
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path))
}

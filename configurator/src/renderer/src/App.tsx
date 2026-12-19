import { platform } from './lib/platform'
import { WORKSPACES, stepsInWorkspace, workspaceOf, type WorkspaceId } from './app/workspaces'
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/ui/tabs'
import { Button } from './components/ui/button'
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from './components/ui/card'
import { Input } from './components/ui/input'
import { Label } from './components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select'
import { Checkbox } from './components/ui/checkbox'
import { Textarea } from './components/ui/textarea'
import { Separator } from './components/ui/separator'
import { Progress } from './components/ui/progress'
import { Badge } from './components/ui/badge'
import {
  Zap, Settings, Monitor, Keyboard, SlidersHorizontal, Radio, HardDrive, Play, CheckCircle, XCircle,
  Loader2, FileJson, FolderOpen, ChevronLeft, ChevronRight, Microchip, Cpu, PanelLeft, GitBranch,
  Cpu as CpuIcon, Wrench, Upload, Download, HelpCircle, ArrowLeft, ArrowRight, Sparkles,
  LayoutDashboard, ListMusic, CheckCircle as CheckCircleIcon, PlusCircle, MinusCircle, PanelRight, Grid3X3,
  Battery, BatteryCharging, RotateCcw, RotateCw, Minus, Plus, Maximize2, Minimize2, Type, Activity, CircuitBoard, PlugZap, Layers
} from 'lucide-react'
import { cn } from './lib/utils'
import { readObsColours, writeObsColours, COLOUR_SWATCHES } from './lib/obs-colours-read'
import { ZOOM_PRESETS, DEFAULT_ZOOM_PERCENT } from '../../shared/ui-zoom'
import { HardwarePreview } from './components/preview/HardwarePreview'
import { KeypadMapEditor } from './components/KeypadMap'
import { buildObsProfile } from './lib/obs-profile'
import { configRevisionHex } from './lib/config-revision'
import { TemplateGallery } from './components/TemplateGallery'
import { DeviceReport } from './components/DeviceReport'
import type { DeviceReportState } from './components/DeviceReport'
import { LiveView } from './components/LiveView'
import { applyPinPatch } from './lib/pin-table'
import { PinEditorDialog } from './components/PinEditorDialog'
import { DeckSettingsDialog } from './components/DeckSettingsDialog'
import { FirstRunDialog } from './components/FirstRunDialog'
import { ObsDiagnosticsDialog } from './components/ObsDiagnosticsDialog'
import { ObsMappingEditor } from './components/ObsMappingEditor'
import { ObsOutputsDialog } from './components/ObsOutputsDialog'
import { startDeckInput } from './lib/deck-input'
import { startDeckOutput } from './lib/deck-output'
import { controlMessages, mappingOf } from '../../shared/obs-mapping'
import type { TransportInfo, TransportMode, ObsSnapshot } from '../../shared/obs-transport'
import { UpdateDialog } from './components/UpdateDialog'
import { readDeviceReport } from './lib/device-report'
import type { Template } from './components/TemplateGallery'
import midiMappingSpec from './lib/midi-mapping-spec.json'

// Architecture Definitions (ONLY Single/Dual Pico & Pico 2 - NO EXPANDERS)
const ARCHITECTURES = [
  { id: 'single_pico', label: 'Single Pico (RP2040)', icon: Microchip, desc: 'One RP2040 board — display, encoder, faders, LEDs, WS2812', chips: '1 × RP2040', boardCount: 1 },
  { id: 'dual_pico', label: 'Dual Pico (RP2040)', icon: GitBranch, desc: 'Two RP2040 boards — Master + Slave with keypad/buttons', chips: '2 × RP2040', boardCount: 2 },
  { id: 'single_pico2', label: 'Single Pico 2 (RP2350)', icon: CpuIcon, desc: 'One RP2350 board — faster, more GPIO, same components', chips: '1 × RP2350', boardCount: 1 },
  { id: 'dual_pico2', label: 'Dual Pico 2 (RP2350)', icon: GitBranch, desc: 'Two RP2350 boards — Master + Slave, maximum performance', chips: '2 × RP2350', boardCount: 2 },
] as const

// The config shape and its defaults live in ./lib/default-config so the export
// script that produces contract/default-configs can share one definition.
import { ARCH_IDS, createDefaultConfig } from './lib/default-config'
import { saveText, filenameStem } from './lib/download'
import type { ArchitectureId, BaseConfig, BoardComponents, Config, MasterConfig, SlaveConfig } from './lib/default-config'
export type { Config, ArchitectureId }

// Contract between the generator and the firmware. capabilities.json ships in
// the firmware folder; the app reads it to stop offering options that build
// does not honour. Bump together with CONTRACT_VERSION in generator/cli.py and
// kExpectedContractVersion in the firmware's include/rebeldeck_contract.h.
const APP_CONTRACT_VERSION = 2
const CONFIG_STORAGE_KEY = 'rebelldeck.config'

interface FirmwareCapabilities {
  contract_version: number
  firmware_name?: string
  firmware_version?: string
  features?: Record<string, boolean>
  config_honoured?: string[]
  config_ignored?: Record<string, string>
}

function matchesConfigPath(pattern: string, path: string): boolean {
  const patternParts = pattern.split('.')
  const pathParts = path.split('.')
  if (patternParts.length !== pathParts.length) return false
  return patternParts.every((part, i) => part === '*' || part === pathParts[i])
}

/** Reason the firmware does not read this setting, or null when it does. */
function firmwareIgnores(caps: FirmwareCapabilities | null, path: string): string | null {
  if (!caps?.config_ignored) return null
  for (const [pattern, reason] of Object.entries(caps.config_ignored)) {
    if (path === pattern || path.startsWith(pattern + '.') || matchesConfigPath(pattern, path)) return reason
  }
  return null
}

interface PinUse {
  pin: number
  board: 'Master' | 'Slave'
  label: string
}

/** Every GPIO the current config assigns, per physical board.
 *
 * The two Pico boards are independent apart from the I2C link, so GP2 on the
 * master and GP2 on the slave are different wires. Only the I2C bus pins are
 * shared, and they are reserved on both boards.
 */
function collectPinUses(config: Config): PinUse[] {
  const uses: PinUse[] = []
  const add = (board: PinUse['board'], pin: number | undefined, label: string) => {
    if (typeof pin === 'number' && pin >= 0 && pin <= 29) uses.push({ pin, board, label })
  }

  const boards: Array<[BoardComponents | undefined, PinUse['board']]> = [
    [config.master, 'Master'],
    [config.slave, 'Slave'],
  ]
  for (const [board, name] of boards) {
    if (!board) continue
    // The bus exists on every board that participates.
    add(name, config.i2c.sda_gpio, 'I2C SDA')
    add(name, config.i2c.scl_gpio, 'I2C SCL')
    if (board.display.enabled) {
      const p = board.display.pins
      add(name, p.cs, 'display CS'); add(name, p.dc, 'display DC'); add(name, p.rst, 'display RST')
      add(name, p.sck, 'display SCK'); add(name, p.mosi, 'display MOSI'); add(name, p.blk, 'display BLK')
    }
    if (board.encoder.enabled) {
      add(name, board.encoder.pin_a, 'encoder A')
      add(name, board.encoder.pin_b, 'encoder B')
      add(name, board.encoder.pin_btn, 'encoder button')
    }
    if (board.faders.enabled) board.faders.pins.forEach((pin, i) => add(name, pin, `fader ${i + 1}`))
    if (board.leds.enabled) board.leds.pins.forEach((pin, i) => add(name, pin, `LED ${i + 1}`))
    if (board.ws2812.enabled) add(name, board.ws2812.pin, 'WS2812 data')
    if (board.keypad.enabled) {
      board.keypad.row_pins.forEach((pin, i) => add(name, pin, `keypad row ${i + 1}`))
      board.keypad.col_pins.forEach((pin, i) => add(name, pin, `keypad col ${i + 1}`))
    }
    if (board.buttons.enabled) board.buttons.pins.forEach((pin, i) => add(name, pin, `button ${i + 1}`))
  }
  return uses
}

/** Pins used twice on the same board. Physical wiring is never guessed. */
function findPinConflicts(uses: PinUse[]): Array<{ board: PinUse['board']; pin: number; uses: PinUse[] }> {
  const byKey = new Map<string, { board: PinUse['board']; pin: number; uses: PinUse[] }>()
  for (const use of uses) {
    const key = `${use.board}:${use.pin}`
    const entry = byKey.get(key) ?? { board: use.board, pin: use.pin, uses: [] }
    entry.uses.push(use)
    byKey.set(key, entry)
  }
  return [...byKey.values()]
    .filter((entry) => entry.uses.length > 1)
    .sort((a, b) => (a.board === b.board ? a.pin - b.pin : a.board.localeCompare(b.board)))
}

/** A self-contained, print-friendly wiring sheet: pin tables per board, the
 * I2C link, spare pins and the MIDI map. Hand it to whoever is soldering. */
/** Merge a loaded config onto the current defaults.
 *
 * Files (and templates) may be partial or hand-edited; merging keeps every
 * component object present so the wizard cannot crash on an undefined slot. */
function mergeOntoDefaults(loaded: any): Config {
  const arch = loaded?.architecture as ArchitectureId
  const defaults = createDefaultConfig(arch)
  const merged: Config = {
    ...defaults,
    ...loaded,
    master: { ...defaults.master, ...(loaded.master || {}) },
    slave: loaded.slave ? { ...(defaults.slave as SlaveConfig), ...loaded.slave } : defaults.slave,
    metadata: { ...defaults.metadata, ...(loaded.metadata || {}) },
    i2c: { ...defaults.i2c, ...(loaded.i2c || {}) },
    midi: { ...defaults.midi, ...(loaded.midi || {}) },
    obs_midi_mg: { ...defaults.obs_midi_mg, ...(loaded.obs_midi_mg || {}) },
    obs: loaded.obs && Array.isArray(loaded.obs.bindings) ? { bindings: loaded.obs.bindings } : defaults.obs,
    pullup_global: { ...defaults.pullup_global, ...(loaded.pullup_global || {}) },
    features: { ...defaults.features, ...(loaded.features || {}) },
  }
  if (!String(arch).startsWith('dual')) delete (merged as any).slave
  return merged
}

function buildWiringSheet(config: Config): string {
  const uses = collectPinUses(config)
  const boards: Array<[BoardComponents | undefined, 'Master' | 'Slave']> = [
    [config.master, 'Master'],
    [config.slave, 'Slave'],
  ]

  const rowsFor = (name: 'Master' | 'Slave', board: BoardComponents) => {
    const byPin = new Map<number, string[]>()
    for (const use of uses.filter((u) => u.board === name)) {
      byPin.set(use.pin, [...(byPin.get(use.pin) ?? []), use.label])
    }
    const pins = [...byPin.entries()].sort((a, b) => a[0] - b[0])
    const spare = Array.from({ length: 30 }, (_, i) => i).filter((p) => !byPin.has(p))
    return { pins, spare, board }
  }

  const boardSection = (name: 'Master' | 'Slave', board: BoardComponents) => {
    const { pins, spare } = rowsFor(name, board)
    return `<section>
      <h2>${name} board <span class="muted">(${config.architecture.includes('pico2') ? 'RP2350 Pico 2' : 'RP2040 Pico'})</span></h2>
      <table>
        <thead><tr><th>GPIO</th><th>Connected to</th></tr></thead>
        <tbody>
          ${pins.map(([pin, labels]) => `<tr><td class="pin">GP${pin}</td><td>${labels.join(' · ')}</td></tr>`).join('')}
        </tbody>
      </table>
      <p class="muted">Spare GPIO: ${spare.map((p) => `GP${p}`).join(', ') || 'none'}</p>
    </section>`
  }

  const masterSection = config.master ? boardSection('Master', config.master) : ''
  const slaveSection = config.slave ? boardSection('Slave', config.slave) : ''

  const map = config.midi.mappings as any
  const midiRows = Object.entries(map || {})
    .map(([group, m]: [string, any]) => {
      const address = m.base_note !== undefined ? `notes ${m.base_note}+` : `CC ${m.base_cc ?? m.cc ?? '?'}+`
      return `<tr><td>${group.replace(/_/g, ' ')}</td><td>${address}</td><td>ch ${Number(m.channel ?? 0) + 1}</td></tr>`
    })
    .join('')

  return `<!doctype html>
<html><head><meta charset="utf-8">
<title>${config.metadata.name} — wiring sheet</title>
<style>
  body { font: 13px/1.5 -apple-system, Segoe UI, Roboto, sans-serif; margin: 32px; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 24px 0 8px; }
  .muted { color: #666; font-weight: 400; }
  table { border-collapse: collapse; width: 100%; max-width: 640px; }
  th, td { text-align: left; padding: 4px 8px; border-bottom: 1px solid #ddd; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #666; }
  .pin { font-family: ui-monospace, Consolas, monospace; width: 80px; }
  .note { margin-top: 28px; padding: 10px 12px; background: #f6f6f6; border-left: 3px solid #999; max-width: 640px; }
  @media print { body { margin: 12mm; } }
</style></head>
<body>
  <h1>${config.metadata.name}</h1>
  <p class="muted">${config.architecture} · ${config.metadata.description || ''}</p>
  ${masterSection}
  ${slaveSection}
  <section>
    <h2>Interconnect</h2>
    <table><tbody>
      <tr><td class="pin">GP${config.i2c.sda_gpio} / GP${config.i2c.scl_gpio}</td><td>I2C bus, address 0x${config.i2c.address.toString(16).toUpperCase()}, ${config.i2c.frequency_khz} kHz, 4.7k pull-ups</td></tr>
    </tbody></table>
  </section>
  <section>
    <h2>MIDI map</h2>
    <table><thead><tr><th>Control</th><th>Address</th><th>Channel</th></tr></thead><tbody>${midiRows}</tbody></table>
  </section>
  <p class="note">Pin assignments are recorded from the physical board. Changing them here does not move the wiring.</p>
</body></html>`
}

function PinConflictBanner({ conflicts }: { conflicts: Array<{ board: PinUse['board']; pin: number; uses: PinUse[] }> }) {
  if (conflicts.length === 0) return null
  return (
    <Card className="border-amber-500/60 bg-amber-500/5">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold text-amber-400">
          <XCircle className="h-4 w-4" />
          {conflicts.length} GPIO conflict{conflicts.length > 1 ? 's' : ''} — generation is blocked
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
        {conflicts.map(({ board, pin, uses }) => (
          <p key={`${board}:${pin}`} className="text-xs text-muted-foreground">
            <span className="font-mono text-foreground">{board} GP{pin}</span>{' '}
            {uses.map((u) => u.label).join(' · ')}
          </p>
        ))}
        <p className="pt-1 text-[11px] text-muted-foreground">
          Assignments are taken from your physical board and are never changed automatically — free one of them.
        </p>
      </CardContent>
    </Card>
  )
}

function FirmwareFixed({ reason }: { reason?: string | null }) {
  if (!reason) return null
  return (
    <p className="text-[11px] leading-snug text-amber-500">
      Fixed by firmware — {reason}
    </p>
  )
}

/**
 * Result of running the config through the generator's own validator
 * (`cli.py --validate-only`) while the user edits. This is the same jsonschema
 * pass the build runs, so an error here is the error the build would hit —
 * surfaced before a flash is attempted instead of after.
 */
type ValidationState = {
  status: 'idle' | 'checking' | 'ok' | 'error' | 'unavailable'
  message: string
}

/** Strip the generator's path label so the message reads cleanly in the banner. */
function cleanValidatorMessage(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^Traceback/.test(l))
  const first = lines.find((l) => /^Validation error/i.test(l)) ?? lines[0] ?? ''
  return first.replace(/^Validation error in .*?:\s*/i, '')
}

function ValidationBanner({ validation }: { validation: ValidationState }) {
  if (validation.status === 'error') {
    return (
      <Card className="border-red-500/60 bg-red-500/5">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold text-red-400">
            <XCircle className="h-4 w-4" />
            The generator rejects this configuration — generation is blocked
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          <p className="text-xs text-foreground">{validation.message}</p>
          <p className="pt-1 text-[11px] text-muted-foreground">
            This is the same validation the build runs, so fixing it here fixes the build.
          </p>
        </CardContent>
      </Card>
    )
  }
  if (validation.status === 'unavailable') {
    return (
      <p className="text-[11px] text-muted-foreground">
        Live validation unavailable — {validation.message}
      </p>
    )
  }
  return null
}

const DISPLAY_CONTROLLERS = ['ST7789V2', 'ST7789V3']
const I2C_FREQ = [100, 400, 1000]
const VOLTAGE_OPTIONS = ['3V3', '5V']
const PIXEL_ORDERS = ['GRB', 'RGB', 'BRG', 'BGR']
const ROTATION_OPTIONS = [
  { value: 0, label: '0° (Default)' },
  { value: 1, label: '90°' },
  { value: 2, label: '180°' },
  { value: 3, label: '270°' },
]

const COMPONENT_DEFINITIONS_MASTER = [
  { key: 'display', label: 'Display', icon: Monitor, desc: 'SPI display (ST7789, ILI9341, etc.)', defaultEnabled: true },
  { key: 'encoder', label: 'Rotary Encoder', icon: SlidersHorizontal, desc: 'Quadrature encoder with optional push button', defaultEnabled: true },
  { key: 'faders', label: 'Faders / Sliders', icon: SlidersHorizontal, desc: 'Motorized or passive faders (ADC)', defaultEnabled: true },
  { key: 'leds', label: 'Discrete LEDs', icon: Sparkles, desc: 'Individual indicator LEDs (GPIO)', defaultEnabled: true },
  { key: 'ws2812', label: 'WS2812 LED Strip', icon: Sparkles, desc: 'Addressable RGB LED strip', defaultEnabled: false },
] as const

const COMPONENT_DEFINITIONS_SLAVE = [
  { key: 'keypad', label: 'Keypad Matrix', icon: Keyboard, desc: 'Matrix keypad (4×4, 3×4, etc.) with diodes', defaultEnabled: true },
  { key: 'buttons', label: 'Extra Buttons', icon: Keyboard, desc: 'Additional momentary/latching buttons', defaultEnabled: true },
  { key: 'faders', label: 'Faders / Sliders', icon: SlidersHorizontal, desc: 'Motorized or passive faders on slave', defaultEnabled: false },
  { key: 'leds', label: 'Discrete LEDs', icon: Sparkles, desc: 'Individual indicator LEDs on slave', defaultEnabled: false },
  { key: 'ws2812', label: 'WS2812 LED Strip', icon: Sparkles, desc: 'Addressable RGB LED strip on slave', defaultEnabled: false },
] as const

// Default Configurations
// PinGrid Component - Visual GPIO pin selector with checkboxes
function PinGrid({
  label,
  value,
  onChange,
  maxPin = 29,
  requiredCount,
  disabled = false,
  showPinNumbers = true,
}: {
  label: string
  value: number[]
  onChange: (v: number[]) => void
  maxPin?: number
  requiredCount?: number
  disabled?: boolean
  showPinNumbers?: boolean
}) {
  const pins = Array.from({ length: maxPin + 1 }, (_, i) => i)
  const selectedSet = new Set(value)
  const count = value.length

  const togglePin = (pin: number) => {
    const next = selectedSet.has(pin)
      ? value.filter((p) => p !== pin)
      : [...value, pin].slice(0, requiredCount ?? value.length + 1)
    onChange(next)
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
        {requiredCount && (
          <span className={cn('text-xs font-mono px-2 py-0.5 rounded', count === requiredCount ? 'bg-green-500/20 text-green-500' : 'bg-amber-500/20 text-amber-500')}>
            {count} / {requiredCount}
          </span>
        )}
      </div>
      <div className="grid grid-cols-10 gap-1.5 max-h-40 overflow-y-auto p-2 bg-muted/30 rounded-lg border border-border/50">
        {pins.map((pin) => (
          <button
            key={pin}
            type="button"
            disabled={disabled || (!selectedSet.has(pin) && count >= (requiredCount ?? Infinity))}
            onClick={() => togglePin(pin)}
            className={cn(
              'relative h-8 w-8 rounded border-2 transition-all flex items-center justify-center text-xs font-mono',
              selectedSet.has(pin)
                ? 'bg-primary border-primary text-primary-foreground shadow-sm'
                : 'bg-background border-border/50 hover:border-primary/50 hover:bg-primary/5 disabled:opacity-30 disabled:cursor-not-allowed',
              disabled && 'opacity-50 cursor-not-allowed'
            )}
            title={`GPIO ${pin}`}
          >
            {showPinNumbers && <span>{pin}</span>}
            {selectedSet.has(pin) && <CheckCircleIcon className="h-3.5 w-3.5" />}
          </button>
        ))}
      </div>
      {value.length > 0 && (
        <div className="text-xs text-muted-foreground flex flex-wrap gap-1">
          Selected: <span className="font-mono text-foreground">{value.join(', ')}</span>
        </div>
      )}
    </div>
  )
}

// Single Pin Select - Dropdown for single pin selection
function PinSelect({ label, value, onChange, disabled = false, maxPin = 29 }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean; maxPin?: number }) {
  const pins = Array.from({ length: maxPin + 1 }, (_, i) => i)
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Select value={value.toString()} onValueChange={(v) => onChange(parseInt(v))} disabled={disabled}>
        <SelectTrigger className="h-8 text-sm"><SelectValue>{value >= 0 ? `GPIO ${value}` : "Select GPIO"}</SelectValue></SelectTrigger>
        <SelectContent>{pins.map((pin) => <SelectItem key={pin} value={pin.toString()}>GPIO {pin}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  )
}

function NumberInput({ label, value, onChange, min, max, step = 1, disabled = false, className }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; disabled?: boolean; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Input type="number" value={value} onChange={(e) => { const n = parseInt(e.target.value) || 0; onChange(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n))) }} min={min} max={max} step={step} disabled={disabled} className="text-sm" />
    </div>
  )
}

function Section({ title, icon: Icon, children, description, className }: { title: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode; description?: string; className?: string }) {
  return (
    <Card className={cn('bg-card border-border', className)}>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
        </div>
        {description && <p className="text-xs text-muted-foreground mt-1.5">{description}</p>}
      </CardHeader>
      <CardContent className="pt-1">{children}</CardContent>
    </Card>
  )
}

function FormGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  // 12-column responsive grid: 1-col mobile, 2-col tablet, 3-col desktop, 4-col large
  return <div className={cn('grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4', className)}>{children}</div>
}

function StepContent({ title, icon: Icon, description, children }: { title: string; icon: React.ComponentType<{ className?: string }>; description?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
          <Icon className="h-5 w-5 text-primary-soft" />
        </div>
        <div>
          <h2 className="text-xl font-semibold">{title}</h2>
          {description && <p className="text-muted-foreground text-sm mt-1">{description}</p>}
        </div>
      </div>
      {children}
    </div>
  )
}

// Main App
// Windows accepts forward slashes everywhere Node does; only Windows ever accepted
// backslashes. One separator keeps a single code path for every platform we ship on.
const joinPath = (...parts: string[]) => parts.join('/').replace(/\/{2,}/g, '/')

// Which Python runs the generator and PlatformIO. Windows has a bundled interpreter inside
// the installer; Linux and macOS have their own python3, so they use it rather than shipping
// a second copy of the world.
const bundledPython = (paths: { resources: string }) => joinPath(paths.resources, 'runtime', 'python', 'python.exe')

// PlatformIO itself. Windows has it inside the installer. Linux and macOS get a private
// environment under the app's data folder on first use: it keeps pip out of the system
// Python, needs no root, and survives reinstalling the app.
async function resolvePlatformIO(
  paths: { resources: string; userData: string; platform?: string },
  say: (text: string) => void,
): Promise<{ cmd: string; args: string[] }> {
  if (paths.platform === 'win32') {
    const exe = bundledPython(paths)
    const bundled = ((await platform.fs.readFile(exe)) as any)?.success
    return bundled ? { cmd: exe, args: ['-m', 'platformio'] } : { cmd: 'pio', args: [] }
  }

  const venv = joinPath(paths.userData, 'toolchain')
  const venvPython = joinPath(venv, 'bin', 'python3')
  const ready = ((await platform.fs.readFile(venvPython)) as any)?.success
  if (!ready) {
    say('Preparing the firmware toolchain (first run, this takes a minute)...')
    const make = await platform.process.spawn(systemPython, ['-m', 'venv', venv])
    if (make.code !== 0) {
      throw new Error(
        'python3 with venv support is required to build firmware. On Debian or Ubuntu: ' +
        'sudo apt install python3 python3-venv',
      )
    }
    say('Installing PlatformIO into that environment...')
    const pip = await platform.process.spawn(venvPython, ['-m', 'pip', 'install', '--upgrade', 'platformio'])
    if (pip.code !== 0) throw new Error(`Could not install PlatformIO: ${pip.stderr || pip.stdout}`)
    say('✓ PlatformIO installed')
  }
  return { cmd: venvPython, args: ['-m', 'platformio'] }
}
const systemPython = 'python3'

export default function App() {
  const [config, setConfig] = useState<Config>(() => {
    // Autosave: reopen where the user left off. A stored config of an unknown
    // architecture (or a legacy one) is ignored rather than half-applied.
    try {
      const stored = localStorage.getItem(CONFIG_STORAGE_KEY)
      if (stored) {
        const parsed = JSON.parse(stored)
        if (ARCH_IDS.includes(parsed?.architecture)) {
          const defaults = createDefaultConfig(parsed.architecture as ArchitectureId)
          return {
            ...defaults,
            ...parsed,
            master: { ...defaults.master, ...(parsed.master || {}) },
            slave: parsed.slave ? { ...(defaults.slave as SlaveConfig), ...parsed.slave } : defaults.slave,
            // Fields added after this autosave was written would otherwise be
            // missing, and the first edit to them would throw.
            presets: { names: parsed.presets?.names?.length === 4 ? parsed.presets.names : defaults.presets.names },
          }
        }
      }
    } catch {
      /* a corrupt autosave must not stop the app from opening */
    }
    return createDefaultConfig('dual_pico')
  })
  const [step, setStep] = useState(0)
  const [firmwareProject, setFirmwareProject] = useState<string>(() => localStorage.getItem('rebelldeck.firmwareProject') || '')
  const [capabilities, setCapabilities] = useState<FirmwareCapabilities | null>(null)
  const [capabilityStatus, setCapabilityStatus] = useState<string>('No firmware folder selected yet.')
  const [buildStatus, setBuildStatus] = useState<'idle' | 'building' | 'success' | 'error'>('idle')
  const [buildOutput, setBuildOutput] = useState('')
  const [buildProgress, setBuildProgress] = useState(0)
  const [firmwarePath, setFirmwarePath] = useState<string | null>(null)
  const [selectedPreviewBoard, setSelectedPreviewBoard] = useState<0 | 1 | null>(null)
  // Preview drawer for windows narrower than xl, where the sidebar column is hidden.
  const [showPreview, setShowPreview] = useState(false)
  const [pinEditorOpen, setPinEditorOpen] = useState(false)
  // Which of the sixteen keypad pixels the OBS colour editor is currently editing.
  const [obsColorKey, setObsColorKey] = useState(0)
  const [obsColourRead, setObsColourRead] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [obsColourReading, setObsColourReading] = useState(false)
  const [deckSettingsOpen, setDeckSettingsOpen] = useState(false)
  // A0 — the transport choice lives in the main process; this mirrors it. A null
  // value means an older preload without the transport group, and the first-run
  // question and the switch simply do not appear rather than throwing.
  const [transportInfo, setTransportInfo] = useState<TransportInfo | null>(null)
  const [showFirstRun, setShowFirstRun] = useState(false)
  const [showObsDiagnostics, setShowObsDiagnostics] = useState(false)
  // A2 — the live OBS snapshot gives the mapping editor its scene and source names
  // (and, when the profile is rendered, the UUIDs the plugin matches on).
  const [obsSnapshot, setObsSnapshot] = useState<ObsSnapshot | null>(null)
  const [showObsOutputs, setShowObsOutputs] = useState(false)
  const [deckInput, setDeckInput] = useState<{ ports: string[]; reason: string | null } | null>(null)

  useEffect(() => {
    try {
      platform.obs.status().then((snapshot) => { if (snapshot) setObsSnapshot(snapshot) }).catch(() => {})
      const off = platform.obs.onStatus((snapshot) => setObsSnapshot(snapshot))
      return () => { if (off) off() }
    } catch {
      /* preload without the obs group: no suggestions, nothing else changes */
    }
  }, [])

  // A4 — uuid → name maps for importing an obs-midi-mg profile: the plugin stores
  // UUIDs, this app's mapping stores names, and the connected OBS knows both.
  const obsImportResolve = useMemo(() => {
    const scenes: Record<string, string> = {}
    for (const [name, uuid] of Object.entries((obsSnapshot?.scenes?.uuids || {}) as Record<string, string>)) scenes[uuid] = name
    const sources: Record<string, string> = {}
    for (const item of obsSnapshot?.sources?.items || []) sources[item.uuid] = item.name
    return { scenes, sources }
  }, [obsSnapshot])

  // The bridge in main gets the active mapping whenever it changes, so a press is
  // answered with the target the user just typed rather than the one from launch.
  const mappingKey = useMemo(() => JSON.stringify(mappingOf(config)), [config])
  useEffect(() => {
    try {
      void platform.bridge.configure(mappingOf(config))
    } catch {
      /* older preload */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mappingKey])

  // A2/A3 — in WebSocket mode the renderer is the deck's MIDI side: it forwards each
  // control message to the bridge in main, and plays the feedback notes main sends
  // back (lamps, keypad pixels, the mixer's mute column). Neither is started in MIDI
  // mode: obs-midi-mg owns the deck there, exactly as in 2.8.x, so the two drivers
  // never own the lamps at the same time.
  const deckTableKey = useMemo(() => JSON.stringify(controlMessages(config)), [config])
  useEffect(() => {
    if (transportInfo?.effective !== 'websocket') {
      setDeckInput(null)
      return
    }
    let cancelled = false
    let input: { stop: () => void } | null = null
    let output: { stop: () => void; send: (control: string, velocity: number) => boolean } | null = null
    let offNote: (() => void) | null = null
    void (async () => {
      try {
        const started = await startDeckInput(config, (control, value) => {
          void platform.bridge.deck(control, value).catch(() => {})
        })
        if (cancelled) {
          started.stop()
          return
        }
        input = started
        const out = await startDeckOutput(config)
        if (cancelled) {
          out.stop()
          return
        }
        output = out
        offNote = platform.feedback.onNote((note) => {
          output?.send(note.control, note.velocity)
        })
        setDeckInput({
          ports: started.ports,
          reason: started.reason || (out.ports.length === 0 ? out.reason : null),
        })
      } catch (error: any) {
        if (!cancelled) setDeckInput({ ports: [], reason: String(error?.message || error) })
      }
    })()
    return () => {
      cancelled = true
      try {
        offNote?.()
        input?.stop()
        output?.stop()
      } catch {
        /* nothing attached */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transportInfo?.effective, deckTableKey])

  useEffect(() => {
    try {
      platform.transport.get().then((info) => {
        if (!info) return
        setTransportInfo(info)
        if (info.decision?.ask) setShowFirstRun(true)
      }).catch(() => {})
      platform.transport.onChanged((info) => setTransportInfo(info))
    } catch {
      /* preload without transport: nothing to ask, nothing to switch */
    }
  }, [])

  const chooseTransport = useCallback(async (mode: TransportMode, remember: boolean) => {
    try {
      const info = await platform.transport.set(mode, remember)
      if (info) setTransportInfo(info)
      setShowFirstRun(false)
    } catch {
      /* leave the question open so the user can try again */
    }
  }, [])

  // Colours are written to the deck as they are picked, but a native colour input fires on
  // every pixel of the drag: one write per pause is enough.
  const colourWriteTimer = useRef<number | null>(null)
  const historyRef = useRef<Config[]>([])
  const redoRef = useRef<Config[]>([])
  const lastEditAt = useRef(0)

  // Text size. The main process owns the value (it applies the zoom factor and
  // saves it per user); this only mirrors it so the control can show which size
  // is active. Null means "not known yet", which is also what an older preload
  // without the ui group leaves behind — the control is then inert rather than
  // fatal, because a throw inside an effect unmounts the whole wizard.
  const [zoomPercent, setZoomPercent] = useState<number | null>(null)
  useEffect(() => {
    try {
      platform.ui.getZoom().then((res) => setZoomPercent(res?.percent ?? null))
      platform.ui.onZoomChanged((percent) => setZoomPercent(percent))
    } catch {
      setZoomPercent(null)
    }
  }, [])
  const changeZoom = useCallback((percent: number) => {
    try {
      platform.ui.setZoom(percent).then((res) => setZoomPercent(res?.percent ?? percent))
    } catch {
      /* no bridge to the main process: leave the window as it is */
    }
  }, [])

  // The version the app is actually running, read from the main process rather
  // than baked into the bundle: a screenshot of a beta the user is reporting a
  // bug in then identifies itself. Absent on an older preload, so the chip simply
  // does not render.
  const [appVersion, setAppVersion] = useState<string | null>(null)
  const [showAbout, setShowAbout] = useState(false)
  useEffect(() => {
    try {
      platform.app
        .getPaths()
        .then((paths) => setAppVersion((paths as any)?.version || null))
        .catch(() => setAppVersion(null))
    } catch {
      setAppVersion(null)
    }
  }, [])

  /** Every config change goes through here so it can be undone. */
  const commitConfig = useCallback((mutate: (prev: Config) => Config) => {
    setConfig((prev) => {
      const next = mutate(prev)
      if (JSON.stringify(next) === JSON.stringify(prev)) return prev
      // Coalesce a burst of edits (typing, dragging a number) into one undo step.
      const now = Date.now()
      const isBurst = now - lastEditAt.current < 600 && historyRef.current.length > 0
      if (!isBurst) {
        historyRef.current.push(prev)
        if (historyRef.current.length > 100) historyRef.current.shift()
      }
      lastEditAt.current = now
      redoRef.current = []
      return next
    })
  }, [])

  const updateConfig = useCallback((path: string, value: any) => {
    commitConfig((prev) => {
      const next = JSON.parse(JSON.stringify(prev))
      const keys = path.split('.')
      let obj: any = next
      for (let i = 0; i < keys.length - 1; i++) {
        // Create missing containers: a field added after an autosave was written
        // would otherwise walk into undefined and throw on the first edit.
        if (obj[keys[i]] === undefined || obj[keys[i]] === null) obj[keys[i]] = {}
        obj = obj[keys[i]]
      }
      obj[keys[keys.length - 1]] = value
      return next
    })
  }, [commitConfig])

  const undo = useCallback(() => {
    const previous = historyRef.current.pop()
    if (!previous) return
    setConfig((current) => {
      redoRef.current.push(current)
      return previous
    })
    lastEditAt.current = 0
  }, [])

  const redo = useCallback(() => {
    const next = redoRef.current.pop()
    if (!next) return
    setConfig((current) => {
      historyRef.current.push(current)
      return next
    })
    lastEditAt.current = 0
  }, [])

  // Autosave, and Ctrl/Cmd+Z shortcuts.
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config))
      } catch {
        /* storage full or unavailable: not fatal */
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [config])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      const target = event.target as HTMLElement | null
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  const handleArchitectureChange = useCallback((arch: ArchitectureId) => {
    commitConfig(() => createDefaultConfig(arch))
    setStep(0)
    setBuildStatus('idle')
    setBuildOutput('')
    setBuildProgress(0)
    setFirmwarePath(null)
    setSelectedPreviewBoard(null)
  }, [])

  const isDual = config.architecture.startsWith('dual_')
  const isPico2 = config.architecture.includes('pico2')
  const boardCount = ARCHITECTURES.find(a => a.id === config.architecture)?.boardCount ?? 1

  // Dynamic Wizard Steps
  const steps = useMemo(() => {
    const s: Array<{ id: string; label: string; icon: any; desc: string }> = [
      { id: 'arch', label: 'Architecture', icon: GitBranch, desc: 'Choose single or dual Pico/Pico 2 setup' },
      { id: 'master_components', label: 'Master Components', icon: PanelRight, desc: 'Select components on Master Board' },
    ]

    if (isDual) {
      s.push({ id: 'slave_components', label: 'Slave Components', icon: PanelLeft, desc: 'Select components on Slave Board' })
    }

    // Master enabled component configs
    const masterEnabled = Object.entries(config.master)
      .filter(([_, v]) => typeof v === 'object' && v !== null && 'enabled' in v && (v as any).enabled)
      .map(([k]) => k)

    // Slave enabled component configs
    const slaveEnabled = isDual && config.slave
      ? Object.entries(config.slave)
          .filter(([_, v]) => typeof v === 'object' && v !== null && 'enabled' in v && (v as any).enabled)
          .map(([k]) => k)
      : []

    masterEnabled.forEach((comp) => {
      const def = COMPONENT_DEFINITIONS_MASTER.find(d => d.key === comp)
      if (def) s.push({ id: `master_${comp}`, label: `Master ${def.label}`, icon: def.icon, desc: `Configure Master ${def.label}` })
    })

    slaveEnabled.forEach((comp) => {
      const def = COMPONENT_DEFINITIONS_SLAVE.find(d => d.key === comp)
      if (def) s.push({ id: `slave_${comp}`, label: `Slave ${def.label}`, icon: def.icon, desc: `Configure Slave ${def.label}` })
    })

    s.push(
      { id: 'advanced', label: 'Advanced', icon: Wrench, desc: 'I²C, MIDI, features & OBS' },
      { id: 'build', label: 'Build & Flash', icon: HardDrive, desc: 'Generate headers & flash boards' },
      { id: 'live', label: 'Live View', icon: Activity, desc: 'Watch what the deck actually sees' }
    )

    return s
  }, [isDual, config.master, config.slave])

  const currentStep = steps[step] || steps[0]
  const goNext = () => setStep((s) => Math.min(s + 1, steps.length - 1))
  const goBack = () => setStep((s) => Math.max(s - 1, 0))
  // U0 — the sidebar is grouped into four workspaces; the step in view decides the
  // workspace, and clicking a workspace tab lands on its first step.
  const workspace = workspaceOf(currentStep.id)
  const workspaceSteps = stepsInWorkspace(steps, workspace)
  const goWorkspace = (id: WorkspaceId) => {
    const first = stepsInWorkspace(steps, id)[0]
    if (first) setStep(first.index)
  }

  /** Which phase of the job a step belongs to; the sidebar prints a heading
   *  whenever this changes, so twelve flat rows read as five short groups. */
  const stepGroup = (id: string) =>
    id === 'arch' ? 'Setup'
      : id === 'master_components' || id === 'slave_components' ? 'Components'
        : id === 'advanced' || id === 'build' || id === 'live' ? 'Finish'
          : id.startsWith('master_') ? 'Master settings'
            : 'Slave settings'

  // The current step sets the default board, but an explicit click in the
  // preview wins until the wizard moves to another step.
  const activePreviewBoard = useMemo<0 | 1>(() => {
    if (!config.architecture.startsWith('dual')) return 0
    if (selectedPreviewBoard !== null) return selectedPreviewBoard
    return currentStep.id.startsWith('slave_') ? 1 : 0
  }, [config.architecture, currentStep.id, selectedPreviewBoard])

  useEffect(() => {
    // A new step reasserts its own board.
    setSelectedPreviewBoard(null)
  }, [currentStep.id])

  // Firmware capability contract, read from the chosen firmware folder
  const loadCapabilities = useCallback(async (dir: string) => {
    if (!dir) {
      setCapabilities(null)
      setCapabilityStatus('No firmware folder selected yet.')
      return
    }
    const res: any = await platform.fs.readFile(joinPath(dir, 'capabilities.json'))
    if (!res?.success) {
      setCapabilities(null)
      setCapabilityStatus('No capabilities.json in that folder — options cannot be verified against this firmware.')
      return
    }
    try {
      const caps = JSON.parse(res.content) as FirmwareCapabilities
      setCapabilities(caps)
      const supported = Object.values(caps.features || {}).filter(Boolean).length
      setCapabilityStatus(
        caps.contract_version === APP_CONTRACT_VERSION
          ? `Contract v${caps.contract_version} matches — ${supported} features supported by this firmware.`
          : `Contract v${caps.contract_version} does not match this app (v${APP_CONTRACT_VERSION}). Regenerate the headers with a matching configurator.`
      )
    } catch (e: any) {
      setCapabilities(null)
      setCapabilityStatus(`capabilities.json could not be parsed: ${e.message}`)
    }
  }, [])

  useEffect(() => {
    if (firmwareProject) loadCapabilities(firmwareProject)
  }, [firmwareProject, loadCapabilities])

  const contractMismatch = !!capabilities && capabilities.contract_version !== APP_CONTRACT_VERSION

  const pinConflicts = useMemo(() => findPinConflicts(collectPinUses(config)), [config])
  const hasPinConflicts = pinConflicts.length > 0
  const busy = buildStatus === 'building'

  // Live validation: the app runs the generator's own jsonschema pass on every
  // settled edit, so a bad config is caught while editing rather than after a
  // flash attempt. Same command the build uses, only --validate-only.
  const [validation, setValidation] = useState<ValidationState>({ status: 'idle', message: '' })
  const validationRun = useRef(0)

  useEffect(() => {
    // Debounced so typing a number does not spawn a process per keystroke.
    const run = ++validationRun.current
    const timer = setTimeout(async () => {
      if (busy) return
      try {
        const paths = await platform.app.getPaths()
        const generatorPath = joinPath(paths.resources, 'generator', 'cli.py')
        const hasGenerator = (await platform.fs.readFile(generatorPath) as any)?.success
        if (!hasGenerator) {
          setValidation({ status: 'unavailable', message: `no generator at ${generatorPath}` })
          return
        }
        const pythonExe = bundledPython(paths)
        const bundled = (await platform.fs.readFile(pythonExe) as any)?.success
        const generatorPython = paths.platform === 'win32' ? (bundled ? pythonExe : 'python') : systemPython
        const res = await platform.process.spawn(
          generatorPython,
          [generatorPath, '--config', '-', '--validate-only'],
          { input: JSON.stringify(config, null, 2) }
        )
        if (run !== validationRun.current) return // a newer edit already started
        if (res.code === 0) {
          setValidation({ status: 'ok', message: 'Configuration is valid.' })
        } else {
          setValidation({ status: 'error', message: cleanValidatorMessage(res.stderr || res.stdout) || 'Generator rejected the configuration.' })
        }
      } catch (e: any) {
        if (run === validationRun.current) setValidation({ status: 'unavailable', message: e.message })
      }
    }, 700)
    return () => clearTimeout(timer)
  }, [config, busy])

  const hasValidationErrors = validation.status === 'error'

  // The connected deck answers a SysEx identity request; the app compares the
  // revision it reports with the one this configuration would compile.
  const [deviceState, setDeviceState] = useState<DeviceReportState>({ status: 'idle' })

  const readConnectedDeck = useCallback(async () => {
    setDeviceState({ status: 'reading' })
    let expected: string | null = null
    let expectedError: string | null = null
    try {
      // Computed here, not asked of the Python generator: a packaged app should not
      // need an interpreter, a path inside its own installer and an IPC round trip to
      // hash a configuration. tests/config-revision.test.cjs pins this against the
      // generator for every shipped configuration.
      expected = configRevisionHex(config)
    } catch (error: any) {
      expectedError = String(error?.message || error)
    }

    const result = await readDeviceReport()
    // `in` rather than a boolean discriminant: this project runs with
    // strictNullChecks off, where TS does not narrow the union on `!result.ok`.
    if ('reason' in result) {
      setDeviceState({ status: 'error', message: result.reason, detail: result.detail })
      return
    }
    setDeviceState({ status: 'ready', report: result.report, device: result.device, expected, expectedError })
  }, [config])

  // Build & Flash
  const handleBuild = async () => {
    setBuildStatus('building')
    setBuildOutput('Generating firmware headers...')
    setBuildProgress(10)
    try {
      const paths = await platform.app.getPaths()
      const generatorPath = joinPath(paths.resources, 'generator', 'cli.py')
      const pythonExe = bundledPython(paths)
      const pythonCheck = await platform.fs.readFile(pythonExe)
      const pythonCmd = paths.platform === 'win32' ? (pythonCheck.success ? pythonExe : 'python') : systemPython
      const outDir = joinPath(paths.userData, `generated_headers_${Date.now()}`)

      const result = await platform.process.spawn(pythonCmd, [generatorPath, '--config', '-', '--out', outDir], {
        input: JSON.stringify(config, null, 2),
      })
      if (result.code !== 0) throw new Error(result.stderr || result.stdout || 'Generator failed')
      setBuildProgress(50)
      setBuildOutput('Headers generated successfully!')
      setFirmwarePath(outDir)
      setBuildStatus('success')
      setBuildProgress(100)
    } catch (e: any) {
      setBuildStatus('error')
      // The generator validates before it writes anything, so a schema
      // rejection arrives here. Show the bare schema message, not the whole
      // stderr dump, and light up the same banner the live check uses.
      const raw = String(e.message || 'Generator failed')
      const isValidation = /validation error/i.test(raw)
      const message = isValidation ? cleanValidatorMessage(raw) : raw
      if (isValidation) setValidation({ status: 'error', message })
      setBuildOutput(`Error: ${message}`)
    }
  }

  // Install a generated header set into a firmware project and upload it with the
  // bundled toolchain. Both "build the configuration on screen" and "restore a
  // known-good build" finish this way; which config produced the headers, and
  // which status the user is looking at, belong to the caller.
  const installAndFlash = async (
    projectDir: string,
    headersDir: string,
    architecture: string,
    say: (text: string) => void,
    setProgress: (percent: number) => void
  ) => {
    const paths = await platform.app.getPaths()

    // The firmware project must be a real PlatformIO project
    const pioIni = await platform.fs.readFile(joinPath(projectDir, 'platformio.ini'))
    if (!(pioIni as any).success) {
      throw new Error(`No platformio.ini in ${projectDir} — pick the RebellDeck firmware folder`)
    }

    const log: string[] = []
    const write = (line: string) => {
      log.push(line)
      say(log.join('\n'))
    }

    // Copy generated headers into <project>/include
    const HEADER_NAMES = [
      'rebeldeck_common_config.h',
      'rebeldeck_board0_config.h',
      'rebeldeck_board1_config.h',
      'rebeldeck_controls_config.h',
      'rebeldeck_obs_config.h',
    ]
    write('Copying generated headers into the firmware project...')
    for (const name of HEADER_NAMES) {
      const src = await platform.fs.readFile(joinPath(headersDir, name))
      if (!(src as any).success) throw new Error(`Missing generated header: ${name}`)
      const dst = await platform.fs.writeFile(joinPath(projectDir, 'include', name), (src as any).content)
      if (!(dst as any).success) throw new Error(`Could not write ${name}: ${(dst as any).error}`)
    }
    setProgress(15)
    write('\u2713 Headers installed')
    write('Starting PlatformIO...')

    const { cmd: pioCmd, args: pioArgs } = await resolvePlatformIO(paths, write)

    const envs = architecture.startsWith('dual') ? ['master', 'slave'] : ['master']
    let progress = 20
    for (const env of envs) {
      write(`Building ${env}...`)
      const build = await platform.process.spawn(pioCmd, [...pioArgs, 'run', '-e', env], { cwd: projectDir })
      if (build.code !== 0) throw new Error(`${env} build failed:\n${build.stderr || build.stdout}`)
      progress += 20
      setProgress(progress)

      write(`\u2713 ${env} built`)
      write(`Flashing ${env}...`)
      const upload = await platform.process.spawn(pioCmd, [...pioArgs, 'run', '-e', env, '-t', 'upload'], { cwd: projectDir })
      if (upload.code !== 0) {
        throw new Error(`${env} upload failed (is the board in BOOTSEL mode?):\n${upload.stderr || upload.stdout}`)
      }
      progress += 20
      setProgress(progress)
    }
    write(`\u2713 Flash complete (${envs.join(' + ')})`)
  }

  const handleFlash = async () => {
    if (!firmwarePath) return
    if (!firmwareProject) {
      setBuildStatus('error')
      setBuildOutput('Select your RebellDeck firmware folder first (the one containing platformio.ini).')
      return
    }
    setBuildStatus('building')
    setBuildOutput('Copying generated headers into the firmware project...')
    setBuildProgress(5)
    try {
      await installAndFlash(firmwareProject, firmwarePath, config.architecture, setBuildOutput, setBuildProgress)
      setBuildProgress(100)
      setBuildStatus('success')
    } catch (e: any) {
      setBuildStatus('error')
      setBuildOutput(`Error: ${e.message}`)
    }
  }

  // Recovery: rebuild and flash the configuration this app ships, ignoring the
  // one on screen. Deliberately not blocked by pin conflicts or a failing
  // validation — the whole point is that it works when the current
  // configuration is what broke the board. If the board comes back, the fault
  // was in the configuration; if it does not, it is hardware.
  const [recoveryStatus, setRecoveryStatus] = useState<'idle' | 'running' | 'success' | 'error'>('idle')
  const [recoveryOutput, setRecoveryOutput] = useState('')

  const handleRecovery = async () => {
    setRecoveryStatus('running')
    setRecoveryOutput('Reading the configuration this build ships...')
    try {
      const paths = await platform.app.getPaths()
      const arch = config.architecture
      const shipped = await platform.fs.readFile(joinPath(paths.resources, 'contract', 'default-configs', `${arch}.json`))
      if (!(shipped as any).success || !(shipped as any).content) {
        throw new Error(`No shipped configuration for ${arch} at contract/default-configs/${arch}.json`)
      }

      // The bundled copy when the user has never picked a firmware folder: a
      // recovery has to work on a fresh install, with nothing else installed.
      let projectDir = firmwareProject
      if (!projectDir) {
        setRecoveryOutput('Preparing the bundled firmware sources...')
        const prepared: any = await platform.firmware.prepareBundled()
        if (!prepared?.success || !prepared?.path) {
          throw new Error(prepared?.error || 'The bundled firmware copy failed.')
        }
        projectDir = prepared.path
      }

      setRecoveryOutput('Generating headers from the shipped configuration...')
      const pythonExe = bundledPython(paths)
      const pythonCheck = await platform.fs.readFile(pythonExe)
      const pythonCmd = (pythonCheck as any).success ? pythonExe : 'python'
      const outDir = joinPath(paths.userData, `generated_headers_recovery_${Date.now()}`)
      const result = await platform.process.spawn(
        pythonCmd,
        [joinPath(paths.resources, 'generator', 'cli.py'), '--config', '-', '--out', outDir],
        { input: (shipped as any).content }
      )
      if (result.code !== 0) throw new Error(result.stderr || result.stdout || 'Generator failed')

      await installAndFlash(projectDir, outDir, arch, setRecoveryOutput, () => {})
      setRecoveryStatus('success')
    } catch (e: any) {
      setRecoveryStatus('error')
      setRecoveryOutput(`Error: ${e?.message || String(e)}`)
    }
  }

  // Render Step Content
  const renderStep = () => {
    const m = config.master
    const s = config.slave
    const arch = config.architecture
    const selArch = ARCHITECTURES.find((a) => a.id === arch)

    switch (currentStep.id) {
      // Architecture Selection
      case 'arch': {
        return (
          <StepContent title="Hardware Setup" icon={GitBranch} description="Select your board layout. Choose between Single or Dual Raspberry Pi Pico / Pico 2 setup.">
            <div className="grid gap-4 sm:grid-cols-2">
              {ARCHITECTURES.map((a) => (
                <Button
                  key={a.id}
                  variant={arch === a.id ? 'default' : 'outline'}
                  className={cn(
                    // whitespace-normal: the Button base class is whitespace-nowrap,
                    // which clipped the card description mid-word at 1440px.
                    'h-40 flex-col items-start justify-between text-left p-5 whitespace-normal transition-all relative overflow-hidden',
                    arch === a.id && 'border-primary bg-primary/10 shadow-md ring-2 ring-primary'
                  )}
                  onClick={() => handleArchitectureChange(a.id)}
                >
                  <div className="w-full flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-md bg-primary/15 text-primary-soft">
                        <a.icon className="h-5 w-5" />
                      </div>
                      <span className="font-semibold text-base">{a.label}</span>
                    </div>
                    {arch === a.id && <CheckCircleIcon className="h-5 w-5 text-primary-soft" />}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed mt-2">{a.desc}</p>
                  <div className="flex items-center gap-3 text-xs font-medium text-muted-foreground mt-3 pt-2 border-t border-border/40 w-full">
                    <span className="flex items-center gap-1"><Microchip className="h-3.5 w-3.5" />{a.chips}</span>
                    <span aria-hidden="true">{'·'}</span>
                    <span className="flex items-center gap-1"><LayoutDashboard className="h-3.5 w-3.5" />{a.boardCount} Board{a.boardCount > 1 ? 's' : ''}</span>
                  </div>
                </Button>
              ))}
            </div>

            <Section
              title="Start from a template"
              icon={LayoutDashboard}
              description="Complete, generator-validated configurations: pins, components and MIDI together. Each one replaces the current draft, so pick it before you start editing."
            >
              <TemplateGallery
                onPick={(template: Template) => {
                  commitConfig(() => mergeOntoDefaults(template.config))
                  setStep(0)
                }}
              />
            </Section>

            {/* Pull-up Resistor Settings - NEW */}
            <Separator className="my-4" />
            <Section title="Global Pull-up Resistor Settings" icon={Battery} description="Configure internal pull-up resistors for GPIO inputs. Most buttons/encoders need pull-ups unless external resistors are fitted on your PCB.">
              <FormGrid>
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <div className="flex items-center gap-2">
                    <Checkbox checked={config.pullup_global.enabled} disabled={!!firmwareIgnores(capabilities, 'pullup_global.enabled')} onCheckedChange={(c) => updateConfig('pullup_global.enabled', c)} />
                    <Label className="text-sm font-medium">Enable Internal Pull-up Resistors (all input GPIOs)</Label>
                  </div>
                  <FirmwareFixed reason={firmwareIgnores(capabilities, 'pullup_global.enabled')} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label className="text-xs font-medium text-muted-foreground">Pull-up Voltage</Label>
                  <Select value={config.pullup_global.voltage} disabled={!!firmwareIgnores(capabilities, 'pullup_global.voltage')} onValueChange={(v) => updateConfig('pullup_global.voltage', v)}>
                    <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                    <SelectContent>{VOLTAGE_OPTIONS.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                  <FirmwareFixed reason={firmwareIgnores(capabilities, 'pullup_global.voltage')} />
                </div>
                <div className="sm:col-span-2 p-3 bg-muted/40 rounded-lg border border-border/50 text-xs text-muted-foreground">
                  <div className="flex items-center gap-1.5 mb-1"><Battery className="h-3.5 w-3.5" /><span className="font-medium">Note:</span></div>
                  <div className="space-y-1 ml-5">
                    <p>• Internal pull-ups (~40kΩ) work for most mechanical switches/buttons</p>
                    <p>• Disable if you have external pull-up resistors on your PCB</p>
                    <p>• Encoder pull-ups are configured separately in Encoder settings</p>
                    <p>• Keypad matrix uses row pull-ups internally when diodes are enabled</p>
                  </div>
                </div>
              </FormGrid>
            </Section>

            {selArch && (
              <div className="p-4 bg-muted/40 border border-border rounded-lg text-sm flex items-center gap-3">
                <Sparkles className="h-5 w-5 text-primary-soft shrink-0" />
                <div>
                  <div className="font-medium text-foreground">{selArch.label} Selected</div>
                  <div className="text-xs text-muted-foreground">{selArch.desc}</div>
                </div>
              </div>
            )}
          </StepContent>
        )
      }

      // Master Components Selection
      case 'master_components': {
        return (
          <StepContent title="Master Board Component Selection" icon={PanelRight} description="Choose which components are attached to the Master Board (Board 0). Enable components to configure their GPIO pins in the next steps.">
            <div className="grid gap-3">
              {COMPONENT_DEFINITIONS_MASTER.map((comp) => {
                const enabled = (m[comp.key as keyof MasterConfig] as any)?.enabled ?? false
                return (
                  <Card key={comp.key} className={cn('border-border transition-all cursor-pointer hover:border-primary/50', enabled && 'border-primary bg-primary/5')}>
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3.5">
                          <Checkbox
                            checked={enabled}
                            onCheckedChange={(c) => updateConfig(`master.${comp.key}.enabled`, c)}
                            className="h-5 w-5"
                          />
                          <div className="p-2 rounded-lg bg-background border border-border">
                            <comp.icon className="h-5 w-5 text-primary-soft" />
                          </div>
                          <div>
                            <div className="font-medium text-sm">{comp.label}</div>
                            <div className="text-xs text-muted-foreground">{comp.desc}</div>
                          </div>
                        </div>
                        <Badge variant={enabled ? 'default' : 'secondary'} className="text-xs">
                          {enabled ? 'Active' : 'Disabled'}
                        </Badge>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          </StepContent>
        )
      }

      // Slave Components Selection
      case 'slave_components': {
        if (!isDual || !s) return <div>Not applicable for single board setup</div>
        return (
          <StepContent title="Slave Board Component Selection" icon={PanelLeft} description="Choose which components are attached to the Slave Board (Board 1). Enable components to configure their pinouts next.">
            <div className="grid gap-3">
              {COMPONENT_DEFINITIONS_SLAVE.map((comp) => {
                const enabled = (s[comp.key as keyof SlaveConfig] as any)?.enabled ?? false
                return (
                  <Card key={comp.key} className={cn('border-border transition-all cursor-pointer hover:border-primary/50', enabled && 'border-primary bg-primary/5')}>
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3.5">
                          <Checkbox
                            checked={enabled}
                            onCheckedChange={(c) => updateConfig(`slave.${comp.key}.enabled`, c)}
                            className="h-5 w-5"
                          />
                          <div className="p-2 rounded-lg bg-background border border-border">
                            <comp.icon className="h-5 w-5 text-primary-soft" />
                          </div>
                          <div>
                            <div className="font-medium text-sm">{comp.label}</div>
                            <div className="text-xs text-muted-foreground">{comp.desc}</div>
                          </div>
                        </div>
                        <Badge variant={enabled ? 'default' : 'secondary'} className="text-xs">
                          {enabled ? 'Active' : 'Disabled'}
                        </Badge>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          </StepContent>
        )
      }

      // Master Display Config
      case 'master_display': {
        return (
          <StepContent title="Master Display Config" icon={Monitor} description="Configure the SPI display on Master Board">
            <FormGrid>
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label className="text-xs font-medium text-muted-foreground">Controller Model</Label>
                <Select value={m.display.controller} onValueChange={(v) => updateConfig('master.display.controller', v)}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>{DISPLAY_CONTROLLERS.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <NumberInput label="Width (px)" value={m.display.width} onChange={(v) => updateConfig('master.display.width', v)} min={1} max={480} />
              <NumberInput label="Height (px)" value={m.display.height} onChange={(v) => updateConfig('master.display.height', v)} min={1} max={480} />
              
              {/* Rotation as Degrees Dropdown - CHANGED */}
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label className="text-xs font-medium text-muted-foreground">Rotation</Label>
                <Select value={m.display.rotation.toString()} onValueChange={(v) => updateConfig('master.display.rotation', parseInt(v))}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue>{ROTATION_OPTIONS.find(o => o.value === m.display.rotation)?.label ?? `${m.display.rotation}°`}</SelectValue></SelectTrigger>
                  <SelectContent>
                    {ROTATION_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value.toString()}>{opt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              
              <NumberInput label="SPI Freq (MHz)" value={m.display.spi.frequency_mhz} onChange={(v) => updateConfig('master.display.spi.frequency_mhz', v)} min={1} max={60} />
            </FormGrid>
            <Separator />
            <p className="text-xs font-semibold text-muted-foreground">SPI Control Pins (Master Pico):</p>
            <FormGrid>
              {['cs', 'dc', 'rst', 'sck', 'mosi', 'blk'].map((pin) => (
                <PinSelect key={pin} label={pin.toUpperCase()} value={m.display.pins[pin as keyof typeof m.display.pins]} onChange={(v) => updateConfig(`master.display.pins.${pin}`, v)} />
              ))}
            </FormGrid>
          </StepContent>
        )
      }

      // Master Encoder Config
      case 'master_encoder': {
        return (
          <StepContent title="Master Encoder Config" icon={SlidersHorizontal} description="Rotary encoder pins & quadrature settings on Master Board">
            <FormGrid>
              <PinSelect label="Pin A" value={m.encoder.pin_a} onChange={(v) => updateConfig('master.encoder.pin_a', v)} />
              <PinSelect label="Pin B" value={m.encoder.pin_b} onChange={(v) => updateConfig('master.encoder.pin_b', v)} />
              <PinSelect label="Button Pin" value={m.encoder.pin_btn} onChange={(v) => updateConfig('master.encoder.pin_btn', v)} />
              <NumberInput label="Pulses per Rev" value={m.encoder.pulses_per_revolution} onChange={(v) => updateConfig('master.encoder.pulses_per_revolution', v)} min={1} max={100} />
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label className="text-xs font-medium text-muted-foreground">States per Detent</Label>
                <Select value={m.encoder.quadrature_states_per_detent.toString()} onValueChange={(v) => updateConfig('master.encoder.quadrature_states_per_detent', parseInt(v))}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue>{m.encoder.quadrature_states_per_detent} states/detent</SelectValue></SelectTrigger>
                  <SelectContent>{[1, 2, 4].map((q) => <SelectItem key={q} value={q.toString()}>{q} states/detent</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label className="text-xs font-medium text-muted-foreground">Supply Voltage</Label>
                <Select value={m.encoder.voltage_supply} disabled={!!firmwareIgnores(capabilities, 'master.encoder.voltage_supply')} onValueChange={(v) => updateConfig('master.encoder.voltage_supply', v)}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>{VOLTAGE_OPTIONS.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                </Select>
                <FirmwareFixed reason={firmwareIgnores(capabilities, 'master.encoder.voltage_supply')} />
              </div>
              <div className="flex flex-col gap-1 sm:col-span-2 pt-2">
                <div className="flex items-center gap-2">
                  <Checkbox checked={m.encoder.pullup_external} disabled={!!firmwareIgnores(capabilities, 'master.encoder.pullup_external')} onCheckedChange={(c) => updateConfig('master.encoder.pullup_external', c)} />
                  <Label className="text-xs text-muted-foreground">External pull-up resistors fitted on PCB</Label>
                </div>
                <FirmwareFixed reason={firmwareIgnores(capabilities, 'master.encoder.pullup_external')} />
              </div>
            </FormGrid>
          </StepContent>
        )
      }

      // Master Faders Config - UPDATED with noise filter
      case 'master_faders': {
        return (
          <StepContent title="Master Faders Config" icon={SlidersHorizontal} description="ADC analog channels for faders on Master Board">
            <FormGrid>
              <NumberInput label="Fader Count" value={m.faders.count} onChange={(v) => updateConfig('master.faders.count', v)} min={0} max={8} />
              <NumberInput label="ADC Resolution (bits)" value={m.faders.adc_bits} onChange={(v) => updateConfig('master.faders.adc_bits', v)} min={8} max={16} step={2} />
              <NumberInput label="Min Raw ADC" value={m.faders.calibration.min_raw} onChange={(v) => updateConfig('master.faders.calibration.min_raw', v)} min={0} max={65535} />
              <NumberInput label="Max Raw ADC" value={m.faders.calibration.max_raw} onChange={(v) => updateConfig('master.faders.calibration.max_raw', v)} min={0} max={65535} />
              <p className="sm:col-span-2 text-xs text-muted-foreground">
                The raw reading at the bottom and the top of the travel. The build maps that span onto the full 0 to 127 range, so a fader that reads 64 at the bottom and 4030 at the top uses all of its travel.
              </p>
              
              {/* Pin Grid for Fader Pins - REPLACED comma input */}
              <PinGrid
                label="ADC GPIO Pins (select exactly Fader Count pins)"
                value={m.faders.pins}
                onChange={(v) => updateConfig('master.faders.pins', v)}
                requiredCount={m.faders.count}
                maxPin={29}
              />
              <p className="sm:col-span-2 text-xs text-muted-foreground">
                Only GP26 to GP29 have an ADC. A fader on any other pin reads nothing, and the generator will refuse it.
              </p>

              <div className="sm:col-span-2 space-y-2">
                <Label className="text-xs font-medium">Invert direction</Label>
                <div className="flex flex-wrap gap-4">
                  {Array.from({ length: Math.max(m.faders.count, 1) }).map((_, i) => {
                    const invert: boolean[] = Array.isArray((m.faders as any).invert) ? ((m.faders as any).invert as boolean[]) : []
                    return (
                      <label key={i} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={!!invert[i]}
                          onCheckedChange={(c) => {
                            const next = Array.from({ length: Math.max(m.faders.count, invert.length) }, (_, k) => !!invert[k])
                            next[i] = !!c
                            updateConfig('master.faders.invert', next)
                          }}
                        />
                        <span>F{i + 1}</span>
                      </label>
                    )
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Set per fader. An inverted fader reads 127 with the slider at the bottom, so the travel your hand makes is the travel that is reported.
                </p>
              </div>
            </FormGrid>

            {/* Noise Filter / Capacitor Options - NEW */}
            <Separator className="my-4" />
            <Section title="Noise Filtering (RC Filter)" icon={BatteryCharging} description="Record the capacitor and series resistor fitted on the board. The firmware filters in software (a moving average); these values document the hardware and are not read by the build.">
              <FormGrid>
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <div className="flex items-center gap-2">
                    <Checkbox checked={m.faders.noise_filter.enabled} disabled={!!firmwareIgnores(capabilities, 'master.faders.noise_filter')} onCheckedChange={(c) => updateConfig('master.faders.noise_filter.enabled', c)} />
                    <Label className="text-sm font-medium">RC filter fitted on the fader ADC pins</Label>
                  </div>
                  <FirmwareFixed reason={firmwareIgnores(capabilities, 'master.faders.noise_filter')} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label className="text-xs font-medium text-muted-foreground">Capacitor Value (µF)</Label>
                  <Select value={m.faders.noise_filter.capacitor_uf.toString()} onValueChange={(v) => updateConfig('master.faders.noise_filter.capacitor_uf', parseFloat(v))} disabled={!m.faders.noise_filter.enabled}>
                    <SelectTrigger className="h-8 text-sm"><SelectValue>{`${m.faders.noise_filter.capacitor_uf} µF`}</SelectValue></SelectTrigger>
                    <SelectContent>
                      {[0.01, 0.047, 0.1, 0.22, 0.47, 1.0].map((c) => <SelectItem key={c} value={c.toString()}>{c} µF</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label className="text-xs font-medium text-muted-foreground">Series Resistor (kΩ)</Label>
                  <Select value={m.faders.noise_filter.resistor_kohm.toString()} onValueChange={(v) => updateConfig('master.faders.noise_filter.resistor_kohm', parseFloat(v))} disabled={!m.faders.noise_filter.enabled}>
                    <SelectTrigger className="h-8 text-sm"><SelectValue>{`${m.faders.noise_filter.resistor_kohm} kΩ`}</SelectValue></SelectTrigger>
                    <SelectContent>
                      {[1, 2.2, 4.7, 10, 22, 47, 100].map((r) => <SelectItem key={r} value={r.toString()}>{r} kΩ</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2 p-3 bg-muted/40 rounded-lg border border-border/50 text-xs text-muted-foreground">
                  <div className="flex items-center gap-1.5 mb-1"><BatteryCharging className="h-3.5 w-3.5" /><span className="font-medium">RC Filter:</span></div>
                  <div className="space-y-1 ml-5">
                    <p>• Capacitor from ADC pin to GND, Resistor in series with fader wiper</p>
                    <p>• Cutoff frequency: fc = 1 / (2π × R × C)</p>
                    <p>• Example: 10 kΩ + 0.1 µF → fc ≈ 159 Hz (good for slow faders)</p>
                    <p>• Larger C = more filtering but slower response</p>
                  </div>
                </div>
              </FormGrid>
            </Section>
          </StepContent>
        )
      }

      // Master Discrete LEDs Config - UPDATED with PinGrid
      case 'master_leds': {
        return (
          <StepContent title="Master Discrete LEDs Config" icon={Sparkles} description="Discrete LED indicators connected to Master GPIO pins">
            <FormGrid>
              <NumberInput label="LED Count" value={m.leds.count} onChange={(v) => updateConfig('master.leds.count', v)} min={0} max={16} />
              
              {/* Pin Grid for LED Pins - REPLACED comma input */}
              <PinGrid
                label="GPIO Pins (select exactly LED Count pins)"
                value={m.leds.pins}
                onChange={(v) => updateConfig('master.leds.pins', v)}
                requiredCount={m.leds.count}
                maxPin={29}
              />
            </FormGrid>
          </StepContent>
        )
      }

      // Master WS2812 Strip Config
      case 'master_ws2812': {
        return (
          <StepContent title="Master WS2812 Strip Config" icon={Sparkles} description="Addressable RGB LED strip on Master Board">
            <FormGrid>
              <PinSelect label="Data GPIO Pin" value={m.ws2812.pin} onChange={(v) => updateConfig('master.ws2812.pin', v)} />
              <NumberInput label="Pixel Count" value={m.ws2812.pixel_count} onChange={(v) => updateConfig('master.ws2812.pixel_count', v)} min={1} max={256} />
              <div className="flex flex-col gap-1">
                <Label className="text-xs font-medium text-muted-foreground">Power Voltage</Label>
                <Select value={m.ws2812.voltage} onValueChange={(v) => updateConfig('master.ws2812.voltage', v)}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>{VOLTAGE_OPTIONS.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <NumberInput label="Brightness Limit (0-255)" value={m.ws2812.brightness_limit} onChange={(v) => updateConfig('master.ws2812.brightness_limit', v)} min={0} max={255} />
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label className="text-xs font-medium text-muted-foreground">Pixel Color Order</Label>
                <Select value={m.ws2812.pixel_order} onValueChange={(v) => updateConfig('master.ws2812.pixel_order', v)}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>{PIXEL_ORDERS.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2 pt-2">
                <Checkbox checked={m.ws2812.led_zero_sacrificial} onCheckedChange={(c) => updateConfig('master.ws2812.led_zero_sacrificial', c)} />
                <Label className="text-xs text-muted-foreground">Use sacrificial LED 0 for 3.3V to 5V level conversion</Label>
              </div>
            </FormGrid>
          </StepContent>
        )
      }

      // Slave Keypad Config - UPDATED with PinGrid
      case 'slave_keypad': {
        if (!isDual || !s) return <div>Not applicable</div>
        return (
          <StepContent title="Slave Keypad Matrix Config" icon={Keyboard} description="Keypad matrix configuration on Slave Board">
            <FormGrid>
              <NumberInput label="Rows" value={s.keypad.rows} onChange={(v) => updateConfig('slave.keypad.rows', v)} min={1} max={8} />
              <NumberInput label="Columns" value={s.keypad.cols} onChange={(v) => updateConfig('slave.keypad.cols', v)} min={1} max={8} />
              <div className="flex flex-col gap-1 sm:col-span-2 pt-2">
                <div className="flex items-center gap-2">
                  <Checkbox checked={s.keypad.diodes} disabled={!!firmwareIgnores(capabilities, 'slave.keypad.diodes')} onCheckedChange={(c) => updateConfig('slave.keypad.diodes', c)} />
                  <Label className="text-xs text-muted-foreground">Anti-ghosting diodes installed (N-key rollover)</Label>
                </div>
                <FirmwareFixed reason={firmwareIgnores(capabilities, 'slave.keypad.diodes')} />
              </div>
              
              {/* Pin Grid for Row Pins - REPLACED comma input */}
              <PinGrid
                label="Row Pins (select exactly Rows count pins)"
                value={s.keypad.row_pins}
                onChange={(v) => updateConfig('slave.keypad.row_pins', v)}
                requiredCount={s.keypad.rows}
                maxPin={29}
              />
              
              {/* Pin Grid for Column Pins - REPLACED comma input */}
              <PinGrid
                label="Column Pins (select exactly Columns count pins)"
                value={s.keypad.col_pins}
                onChange={(v) => updateConfig('slave.keypad.col_pins', v)}
                requiredCount={s.keypad.cols}
                maxPin={29}
              />
            </FormGrid>

            <Section
              title="Key Map"
              icon={Keyboard}
              description="One MIDI note and one WS2812 pixel per key. The chain strip shows the LEDs in wiring order, so a wrong pixel is visible here rather than on the bench."
            >
              <KeypadMapEditor config={config} updateConfig={updateConfig} />
            </Section>

            <Section
              title="Key Labels"
              icon={Keyboard}
              description="What each key does, in a word or two. The deck's Keypad Map page shows these, because the meaning of a key lives in OBS and the deck can only be told."
            >
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Array.from({ length: 16 }).map((_, index) => {
                  const labels: string[] = s.keypad.labels ?? Array(16).fill('')
                  return (
                    <div key={index} className="space-y-1">
                      <Label className="text-[11px] text-muted-foreground">Key {index + 1}</Label>
                      <Input
                        maxLength={11}
                        value={labels[index] ?? ''}
                        placeholder={`note ${s.keypad.key_notes?.[index] ?? 36 + index}`}
                        className="h-8 text-xs"
                        onChange={(event) => {
                          const next = Array.from({ length: 16 }, (_, i) => labels[i] ?? '')
                          next[index] = event.target.value.slice(0, 11)
                          updateConfig('slave.keypad.labels', next)
                        }}
                      />
                    </div>
                  )
                })}
              </div>
            </Section>
          </StepContent>
        )
      }

      // Slave Buttons Config - UPDATED with PinGrid
      case 'slave_buttons': {
        if (!isDual || !s) return <div>Not applicable</div>
        return (
          <StepContent title="Slave Extra Buttons Config" icon={Keyboard} description="Discrete buttons on Slave Board">
            <FormGrid>
              <NumberInput label="Button Count" value={s.buttons.count} onChange={(v) => updateConfig('slave.buttons.count', v)} min={0} max={16} />
              
              {/* Pin Grid for Button Pins - REPLACED comma input */}
              <PinGrid
                label="GPIO Pins (select exactly Button Count pins)"
                value={s.buttons.pins}
                onChange={(v) => updateConfig('slave.buttons.pins', v)}
                requiredCount={s.buttons.count}
                maxPin={29}
              />
            </FormGrid>
          </StepContent>
        )
      }

      // Slave Faders Config - UPDATED with PinGrid and noise filter
      case 'slave_faders': {
        if (!isDual || !s) return <div>Not applicable</div>
        return (
          <StepContent title="Slave Faders Config" icon={SlidersHorizontal} description="ADC analog channels for faders on Slave Board">
            <FormGrid>
              <NumberInput label="Fader Count" value={s.faders.count} onChange={(v) => updateConfig('slave.faders.count', v)} min={0} max={8} />
              <NumberInput label="ADC Resolution (bits)" value={s.faders.adc_bits} onChange={(v) => updateConfig('slave.faders.adc_bits', v)} min={8} max={16} step={2} />
              <NumberInput label="Min Raw ADC" value={s.faders.calibration.min_raw} onChange={(v) => updateConfig('slave.faders.calibration.min_raw', v)} min={0} max={65535} />
              <NumberInput label="Max Raw ADC" value={s.faders.calibration.max_raw} onChange={(v) => updateConfig('slave.faders.calibration.max_raw', v)} min={0} max={65535} />
              <p className="sm:col-span-2 text-xs text-muted-foreground">
                The raw reading at the bottom and the top of the travel. The build maps that span onto the full 0 to 127 range, so a fader that reads 64 at the bottom and 4030 at the top uses all of its travel.
              </p>
              
              {/* Pin Grid for Fader Pins - REPLACED comma input */}
              <PinGrid
                label="GPIO Pins (select exactly Fader Count pins)"
                value={s.faders.pins}
                onChange={(v) => updateConfig('slave.faders.pins', v)}
                requiredCount={s.faders.count}
                maxPin={29}
              />
              <p className="sm:col-span-2 text-xs text-muted-foreground">
                Only GP26 to GP29 have an ADC. A fader on any other pin reads nothing, and the generator will refuse it.
              </p>

              <div className="sm:col-span-2 space-y-2">
                <Label className="text-xs font-medium">Invert direction</Label>
                <div className="flex flex-wrap gap-4">
                  {Array.from({ length: Math.max(s.faders.count, 1) }).map((_, i) => {
                    const invert: boolean[] = Array.isArray((s.faders as any).invert) ? ((s.faders as any).invert as boolean[]) : []
                    return (
                      <label key={i} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={!!invert[i]}
                          onCheckedChange={(c) => {
                            const next = Array.from({ length: Math.max(s.faders.count, invert.length) }, (_, k) => !!invert[k])
                            next[i] = !!c
                            updateConfig('slave.faders.invert', next)
                          }}
                        />
                        <span>F{i + 1}</span>
                      </label>
                    )
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Set per fader. An inverted fader reads 127 with the slider at the bottom, so the travel your hand makes is the travel that is reported.
                </p>
              </div>
            </FormGrid>

            {/* Noise Filter / Capacitor Options - NEW */}
            <Separator className="my-4" />
            <Section title="Noise Filtering (RC Filter)" icon={BatteryCharging} description="Record the capacitor and series resistor fitted on the board. The firmware filters in software (a moving average); these values document the hardware and are not read by the build.">
              <FormGrid>
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <div className="flex items-center gap-2">
                    <Checkbox checked={s.faders.noise_filter.enabled} disabled={!!firmwareIgnores(capabilities, 'slave.faders.noise_filter')} onCheckedChange={(c) => updateConfig('slave.faders.noise_filter.enabled', c)} />
                    <Label className="text-sm font-medium">RC filter fitted on the fader ADC pins</Label>
                  </div>
                  <FirmwareFixed reason={firmwareIgnores(capabilities, 'slave.faders.noise_filter')} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label className="text-xs font-medium text-muted-foreground">Capacitor Value (µF)</Label>
                  <Select value={s.faders.noise_filter.capacitor_uf.toString()} onValueChange={(v) => updateConfig('slave.faders.noise_filter.capacitor_uf', parseFloat(v))} disabled={!s.faders.noise_filter.enabled}>
                    <SelectTrigger className="h-8 text-sm"><SelectValue>{`${s.faders.noise_filter.capacitor_uf} µF`}</SelectValue></SelectTrigger>
                    <SelectContent>
                      {[0.01, 0.047, 0.1, 0.22, 0.47, 1.0].map((c) => <SelectItem key={c} value={c.toString()}>{c} µF</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1">
                  <Label className="text-xs font-medium text-muted-foreground">Series Resistor (kΩ)</Label>
                  <Select value={s.faders.noise_filter.resistor_kohm.toString()} onValueChange={(v) => updateConfig('slave.faders.noise_filter.resistor_kohm', parseFloat(v))} disabled={!s.faders.noise_filter.enabled}>
                    <SelectTrigger className="h-8 text-sm"><SelectValue>{`${s.faders.noise_filter.resistor_kohm} kΩ`}</SelectValue></SelectTrigger>
                    <SelectContent>
                      {[1, 2.2, 4.7, 10, 22, 47, 100].map((r) => <SelectItem key={r} value={r.toString()}>{r} kΩ</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2 p-3 bg-muted/40 rounded-lg border border-border/50 text-xs text-muted-foreground">
                  <div className="flex items-center gap-1.5 mb-1"><BatteryCharging className="h-3.5 w-3.5" /><span className="font-medium">RC Filter:</span></div>
                  <div className="space-y-1 ml-5">
                    <p>• Capacitor from ADC pin to GND, Resistor in series with fader wiper</p>
                    <p>• Cutoff frequency: fc = 1 / (2π × R × C)</p>
                    <p>• Example: 10 kΩ + 0.1 µF → fc ≈ 159 Hz (good for slow faders)</p>
                  </div>
                </div>
              </FormGrid>
            </Section>
          </StepContent>
        )
      }

      // Slave Discrete LEDs Config - UPDATED with PinGrid
      case 'slave_leds': {
        if (!isDual || !s) return <div>Not applicable</div>
        return (
          <StepContent title="Slave Discrete LEDs Config" icon={Sparkles} description="Discrete LED indicators connected to Slave GPIO pins">
            <FormGrid>
              <NumberInput label="LED Count" value={s.leds.count} onChange={(v) => updateConfig('slave.leds.count', v)} min={0} max={16} />
              
              {/* Pin Grid for LED Pins - REPLACED comma input */}
              <PinGrid
                label="GPIO Pins (select exactly LED Count pins)"
                value={s.leds.pins}
                onChange={(v) => updateConfig('slave.leds.pins', v)}
                requiredCount={s.leds.count}
                maxPin={29}
              />
            </FormGrid>
          </StepContent>
        )
      }

      // Slave WS2812 Strip Config
      case 'slave_ws2812': {
        if (!isDual || !s) return <div>Not applicable</div>
        return (
          <StepContent title="Slave WS2812 Strip Config" icon={Sparkles} description="Addressable RGB LED strip on Slave Board">
            <FormGrid>
              <PinSelect label="Data Pin" value={s.ws2812.pin} onChange={(v) => updateConfig('slave.ws2812.pin', v)} />
              <NumberInput label="Pixel Count" value={s.ws2812.pixel_count} onChange={(v) => updateConfig('slave.ws2812.pixel_count', v)} min={1} max={256} />
              <div className="flex flex-col gap-1">
                <Label className="text-xs font-medium text-muted-foreground">Voltage</Label>
                <Select value={s.ws2812.voltage} disabled={!!firmwareIgnores(capabilities, 'slave.ws2812.voltage')} onValueChange={(v) => updateConfig('slave.ws2812.voltage', v)}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>{VOLTAGE_OPTIONS.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                </Select>
                <FirmwareFixed reason={firmwareIgnores(capabilities, 'slave.ws2812.voltage')} />
              </div>
              <NumberInput label="Brightness Limit" value={s.ws2812.brightness_limit} onChange={(v) => updateConfig('slave.ws2812.brightness_limit', v)} min={0} max={255} />
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label className="text-xs font-medium text-muted-foreground">Pixel Order</Label>
                <Select value={s.ws2812.pixel_order} onValueChange={(v) => updateConfig('slave.ws2812.pixel_order', v)}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>{PIXEL_ORDERS.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2 sm:col-span-2 pt-2">
                <Checkbox checked={s.ws2812.led_zero_sacrificial} onCheckedChange={(c) => updateConfig('slave.ws2812.led_zero_sacrificial', c)} />
                <Label className="text-xs text-muted-foreground">Sacrificial LED 0</Label>
              </div>
            </FormGrid>

            {(() => {
              const colours = s.ws2812.obs_colors ?? { base: Array(16).fill('#ff0000'), active: Array(16).fill('#00ff00') }
              const base = colours.base, active = colours.active
              const pushColour = (entries: Array<{ key: number; active: boolean; rgb: string }>) => {
                if (colourWriteTimer.current) window.clearTimeout(colourWriteTimer.current)
                colourWriteTimer.current = window.setTimeout(async () => {
                  const outcome = await writeObsColours(entries)
                  if ('reason' in outcome) setObsColourRead({ tone: 'error', text: outcome.reason })
                }, 200)
              }
              const setColour = (kind: 'base' | 'active', index: number, value: string) => {
                updateConfig(`slave.ws2812.obs_colors.${kind}.${index}`, value)
                pushColour([{ key: index, active: kind === 'active', rgb: value }])
              }
              return (
                <div className="mt-4 rounded-lg border border-border/60 p-3 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium">OBS effect colours</p>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        What each keypad pixel shows while the strip is in the OBS effect: one colour while its
                        state is off, another while it is on. Pick a key, then its two colours — they are written
                        to the deck as you choose them, and kept there.
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={obsColourReading}
                        title="Ask the deck which colours it is running, and take them into the configuration"
                        onClick={async () => {
                          setObsColourReading(true)
                          setObsColourRead(null)
                          const outcome = await readObsColours()
                          setObsColourReading(false)
                          if ('reason' in outcome) {
                            setObsColourRead({ tone: 'error', text: outcome.reason })
                          } else {
                            const next = JSON.parse(JSON.stringify(config))
                            next.slave.ws2812.obs_colors = { base: outcome.base, active: outcome.active }
                            commitConfig(() => next)
                            setObsColourRead({ tone: 'ok', text: 'Read the colours the deck is running.' })
                          }
                        }}
                      >
                        {obsColourReading ? 'Reading…' : 'Read from deck'}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        title="Send all sixteen keys' colours to the deck, as they are in this configuration"
                        onClick={async () => {
                          setObsColourRead(null)
                          const outcome = await writeObsColours([
                            ...Array.from({ length: 16 }, (_, k) => ({ key: k, active: false, rgb: base[k] ?? '#ff0000' })),
                            ...Array.from({ length: 16 }, (_, k) => ({ key: k, active: true, rgb: active[k] ?? '#00ff00' })),
                          ])
                          if ('reason' in outcome) setObsColourRead({ tone: 'error', text: outcome.reason })
                          else setObsColourRead({ tone: 'ok', text: 'All sixteen keys sent to the deck.' })
                        }}
                      >
                        Write to deck
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => {
                      const next = JSON.parse(JSON.stringify(config))
                      next.slave.ws2812.obs_colors = { base: Array(16).fill(base[obsColorKey]), active: Array(16).fill(active[obsColorKey]) }
                        commitConfig(() => next)
                        pushColour([
                          ...Array.from({ length: 16 }, (_, k) => ({ key: k, active: false, rgb: base[obsColorKey] })),
                          ...Array.from({ length: 16 }, (_, k) => ({ key: k, active: true, rgb: active[obsColorKey] })),
                        ])
                        setObsColourRead({ tone: 'ok', text: 'Every key now follows key ' + (obsColorKey + 1) + '.' })
                      }}>Apply to all keys</Button>
                    </div>
                  </div>
                  {obsColourRead && (
                    <p className={cn('text-[11px]', obsColourRead.tone === 'ok' ? 'text-muted-foreground' : 'text-destructive')}>
                      {obsColourRead.text}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {Array.from({ length: 16 }).map((_, i) => (
                        <button
                          key={i}
                          onClick={() => setObsColorKey(i)}
                          title={`Key ${i + 1}`}
                          className={cn(
                            'h-10 w-10 rounded border text-[10px] font-medium text-white/90',
                            obsColorKey === i ? 'border-primary ring-2 ring-primary/40' : 'border-border',
                          )}
                          style={{ background: `linear-gradient(135deg, ${base[i] ?? '#ff0000'} 50%, ${active[i] ?? '#00ff00'} 50%)` }}
                        >
                          {i + 1}
                        </button>
                      ))}
                    </div>
                    <div className="space-y-2">
                      <label className="flex items-center gap-2 text-xs">
                        <input type="color" value={base[obsColorKey] ?? '#ff0000'}
                          onChange={(e) => setColour('base', obsColorKey, e.target.value)}
                          className="h-8 w-12 cursor-pointer rounded border border-border bg-transparent p-0.5" />
                        <span>Off — key {obsColorKey + 1}</span>
                      </label>
                      <label className="flex items-center gap-2 text-xs">
                        <input type="color" value={active[obsColorKey] ?? '#00ff00'}
                          onChange={(e) => setColour('active', obsColorKey, e.target.value)}
                          className="h-8 w-12 cursor-pointer rounded border border-border bg-transparent p-0.5" />
                        <span>On — key {obsColorKey + 1}</span>
                      </label>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {([
                      ['base', 'Off', base[obsColorKey] ?? '#ff0000'],
                      ['active', 'On', active[obsColorKey] ?? '#00ff00'],
                    ] as const).map(([kind, label, current]) => (
                      <div key={kind} className="flex items-center gap-2">
                        <span className="w-6 shrink-0 text-[10px] text-muted-foreground">{label}</span>
                        <div className="flex flex-wrap gap-1">
                          {COLOUR_SWATCHES.map((swatch) => (
                            <button
                              key={`${kind}-${swatch.hex}`}
                              title={`${label}: ${swatch.name}`}
                              onClick={() => setColour(kind, obsColorKey, swatch.hex)}
                              className={cn(
                                'h-5 w-5 rounded border transition-transform hover:scale-110',
                                current.toLowerCase() === swatch.hex.toLowerCase()
                                  ? 'border-primary ring-2 ring-primary/40'
                                  : 'border-border/70',
                              )}
                              style={{ background: swatch.hex }}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })()}
          </StepContent>
        )
      }

      // Advanced Settings
      case 'advanced': {
        return (
          <StepContent title="Advanced Settings" icon={Wrench} description="I²C interconnect bus, USB MIDI identity, feature toggles, and OBS MIDI-MG integration">
            <div className="space-y-6">
              <Section title="Project Metadata" icon={FileJson} description="Information injected into header comments">
                <FormGrid>
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label className="text-xs font-medium text-muted-foreground">Project Name</Label>
                    <Input value={config.metadata.name} onChange={(e) => updateConfig('metadata.name', e.target.value)} placeholder="RebellDeck_v2" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label className="text-xs font-medium text-muted-foreground">Version</Label>
                    <Input value={config.metadata.version} onChange={(e) => updateConfig('metadata.version', e.target.value)} placeholder="1.0.0" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label className="text-xs font-medium text-muted-foreground">Author</Label>
                    <Input value={config.metadata.author} onChange={(e) => updateConfig('metadata.author', e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label className="text-xs font-medium text-muted-foreground">Date</Label>
                    <Input value={config.metadata.date} onChange={(e) => updateConfig('metadata.date', e.target.value)} type="date" />
                  </div>
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label className="text-xs font-medium text-muted-foreground">Description</Label>
                    <Textarea value={config.metadata.description} onChange={(e) => updateConfig('metadata.description', e.target.value)} rows={2} className="min-h-[60px]" />
                  </div>
                </FormGrid>
              </Section>

              <Section title="I²C Interconnect Bus" icon={SlidersHorizontal} description="Hardware communication between Master and Slave boards">
                <FormGrid>
                  <NumberInput label="Slave I²C Address (hex)" value={config.i2c.address} onChange={(v) => updateConfig('i2c.address', v)} min={8} max={119} />
                  <div className="flex flex-col gap-1">
                    <Label className="text-xs font-medium text-muted-foreground">Frequency</Label>
                    <Select value={config.i2c.frequency_khz.toString()} onValueChange={(v) => updateConfig('i2c.frequency_khz', parseInt(v))}>
                      <SelectTrigger className="h-8 text-sm"><SelectValue>{`${config.i2c.frequency_khz} kHz`}</SelectValue></SelectTrigger>
                      <SelectContent>{I2C_FREQ.map((f) => <SelectItem key={f} value={f.toString()}>{f} kHz</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <PinSelect label="SDA GPIO" value={config.i2c.sda_gpio} disabled={!!firmwareIgnores(capabilities, 'i2c.sda_gpio')} onChange={(v) => updateConfig('i2c.sda_gpio', v)} />
                    <FirmwareFixed reason={firmwareIgnores(capabilities, 'i2c.sda_gpio')} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <PinSelect label="SCL GPIO" value={config.i2c.scl_gpio} disabled={!!firmwareIgnores(capabilities, 'i2c.scl_gpio')} onChange={(v) => updateConfig('i2c.scl_gpio', v)} />
                    <FirmwareFixed reason={firmwareIgnores(capabilities, 'i2c.scl_gpio')} />
                  </div>
                </FormGrid>
              </Section>

              <Section title="Preset Names" icon={ListMusic} description="Shown on the display for the four slots. Eleven characters each; they travel in the generated header, so a reflash renames them without touching the stored presets.">
                <div className="grid grid-cols-2 gap-3">
                  {(config.presets?.names || ['Preset 1', 'Preset 2', 'Preset 3', 'Preset 4']).map((name, i) => (
                    <div key={i} className="space-y-1.5">
                      <Label className="text-xs">Slot {i + 1}</Label>
                      <Input
                        value={name}
                        maxLength={11}
                        onChange={(e) => {
                          const names = [...(config.presets?.names || ['Preset 1', 'Preset 2', 'Preset 3', 'Preset 4'])]
                          names[i] = e.target.value
                          updateConfig('presets.names', names)
                        }}
                      />
                    </div>
                  ))}
                </div>
              </Section>

              <Section title="MIDI Mapping" icon={Radio} description="Per-control mapping written into the headers and re-applied to the stored presets after a reflash">
                <div className="space-y-4">
                  {midiMappingSpec.groups.map((spec) => {
                    const map = (config.midi.mappings as any)?.[spec.group] || {}
                    const set = (field: string, value: any) => updateConfig(`midi.mappings.${spec.group}.${field}`, value)
                    // Fall back to the first allowed type if a loaded file carries one this build no longer offers.
                    const activeType = spec.types.includes(map.type) ? map.type : spec.types[0]
                    const channel = Number(map.channel ?? 0) + 1
                    const badge = [
                      activeType.replace(/_/g, ' '),
                      `ch ${channel}`,
                      ...spec.fields.map((f) => `${f.short} ${map[f.field] ?? 'unset'}`),
                    ].join(' · ')
                    return (
                      <div key={spec.group} className="rounded-lg border border-border/60 p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="text-sm font-medium">{spec.label}</span>
                          <Badge variant="outline" className="text-[11px] whitespace-nowrap">{badge}</Badge>
                        </div>
                        <FormGrid>
                          <div className="flex flex-col gap-1">
                            <Label className="text-xs font-medium text-muted-foreground">Message type</Label>
                            <Select value={activeType} onValueChange={(v) => set('type', v)}>
                              <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {spec.types.map((t) => (
                                  <SelectItem key={t} value={t}>{t.replace(/_/g, ' ')}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <NumberInput label="Channel (1-16 shown)" value={channel}
                            onChange={(v) => set('channel', Math.min(15, Math.max(0, v - 1)))} min={1} max={16} />
                          {spec.fields.map((f) => (
                            <NumberInput key={f.field} label={f.label} value={Number(map[f.field] ?? f.min)}
                              onChange={(v) => set(f.field, v)} min={f.min} max={f.max} />
                          ))}
                          {spec.flags.map((flag) => (
                            <div key={flag.field} className="flex items-center gap-2 sm:col-span-2">
                              <Checkbox checked={!!map[flag.field]} onCheckedChange={(c) => set(flag.field, c)} />
                              <Label className="text-xs text-muted-foreground">{flag.label}</Label>
                            </div>
                          ))}
                        </FormGrid>
                      </div>
                    )
                  })}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  Changing any of these changes the generated config revision, so the presets in EEPROM pick the new
                  mapping up on the next boot without a factory reset.
                </p>
              </Section>

              <Section title="USB MIDI Identity" icon={Keyboard} description="USB device descriptors sent to host computer">
                <FormGrid>
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Label className="text-xs font-medium text-muted-foreground">USB Product Name</Label>
                    <Input value={config.midi.usb_product_name} onChange={(e) => updateConfig('midi.usb_product_name', e.target.value)} />
                  </div>
                  <NumberInput label="Vendor ID (hex)" value={config.midi.vendor_id} onChange={(v) => updateConfig('midi.vendor_id', v)} min={0} max={0xFFFF} />
                  <NumberInput label="Product ID (hex)" value={config.midi.product_id} onChange={(v) => updateConfig('midi.product_id', v)} min={0} max={0xFFFF} />
                  <NumberInput label="MIDI Channel Base (0-15)" value={config.midi.channel_base} onChange={(v) => updateConfig('midi.channel_base', v)} min={0} max={15} />
                </FormGrid>
              </Section>

              <Section title="OBS Studio MIDI-MG Integration" icon={Radio} description="Generate profile mappings for the obs-midi-mg plugin">
                <FormGrid>
                  <div className="flex items-center gap-2 pt-4">
                    <Checkbox checked={config.obs_midi_mg.enabled} onCheckedChange={(c) => updateConfig('obs_midi_mg.enabled', c)} />
                    <span className="text-sm font-medium">Enable OBS MIDI-MG Profile Export</span>
                  </div>
                  <div className="sm:col-span-2">
                    <Label className="text-xs font-medium text-muted-foreground">Profile Name</Label>
                    <Input value={config.obs_midi_mg.profile_name} onChange={(e) => updateConfig('obs_midi_mg.profile_name', e.target.value)} placeholder="RebellDeck Profile" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label className="text-xs font-medium text-muted-foreground">OBS Scene Collection Target</Label>
                    <Input value={config.obs_midi_mg.scene_collection} onChange={(e) => updateConfig('obs_midi_mg.scene_collection', e.target.value)} placeholder="Main" />
                  </div>
                  <div className="sm:col-span-2 pt-2">
                    <Label className="text-xs font-medium text-muted-foreground">What the export contains</Label>
                    <div className="space-y-1 p-3 bg-muted/30 rounded-lg border border-border/50 text-xs text-muted-foreground">
                      <p>
                        One binding per control, with the MIDI message already filled in: the encoder as CC, the faders as
                        CC, the buttons and keypad as notes on their configured channel.
                      </p>
                      <p>
                        A control bound in the OBS Mapping section below ships with a real action and its target, resolved
                        to the UUIDs the plugin matches on from the connected OBS. Unbound controls keep the placeholder
                        action: pick the scene or source in obs-midi-mg after importing.
                      </p>
                      <p>
                        The device name is the one Windows enumerates, so the bindings attach to the deck without editing.
                      </p>
                    </div>
                  </div>
                </FormGrid>
              </Section>

              <Section
                title="OBS Mapping"
                icon={Radio}
                description="One target per control, transport-neutral: renders both the obs-midi-mg profile and the WebSocket bridge config"
              >
                <div className="space-y-3">
                  <ObsMappingEditor
                    config={config}
                    suggestions={{
                      scenes: obsSnapshot?.scenes?.names || [],
                      sources: (obsSnapshot?.sources?.items || []).map((item: any) => item.name),
                    }}
                    resolve={obsImportResolve}
                    onChange={(mapping) => updateConfig('obs.bindings', mapping.bindings as any)}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setShowObsOutputs(true)}>
                      <Layers className="mr-1.5 h-3.5 w-3.5" />
                      Preview both outputs
                    </Button>
                    <span className="text-[11px] text-muted-foreground">
                      {obsSnapshot?.connection?.phase === 'connected'
                        ? 'OBS connected — targets resolve to UUIDs'
                        : 'OBS not connected — the profile leaves targets for the plugin'}
                    </span>
                  </div>
                  {transportInfo?.effective === 'websocket' ? (
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      WebSocket mode is active: the bridge in this app executes these bindings from the deck&rsquo;s MIDI
                      {deckInput
                        ? deckInput.ports.length
                          ? ` (listening on ${deckInput.ports.join(', ')})`
                          : ` — ${deckInput.reason || 'no deck port found'}`
                        : '…'}.
                    </p>
                  ) : null}
                </div>
              </Section>

              <Section title="Feature Toggles" icon={Sparkles} description="Behavioural features are compiled into the firmware or left out of it by the generated headers — a change here needs Generate Headers and a flash to take effect.">
                <div className="space-y-3">
                  {(() => {
                    const caps = capabilities?.features || {}
                    const enabledFeatures = Object.entries(config.features || {})
                      .filter(([key]) => caps[key] !== false)
                      .sort(([a], [b]) => a.localeCompare(b))
                    return enabledFeatures.map(([key, value]) => {
                      const isSupported = caps[key] === true
                      // The ten per-component flags are still duplicates of the
                      // component steps, so the contract lists them as ignored and
                      // they keep the amber "fixed by firmware" note.
                      const ignored = firmwareIgnores(capabilities, `features.${key}`)
                      const wired = isSupported && !ignored
                      const label = key
                        .replace(/_/g, ' ')
                        .replace(/\b\w/g, (c) => c.toUpperCase())
                      const board = key.startsWith('master_') ? 'Master' : key.startsWith('slave_') ? 'Slave' : 'Global'
                      return (
                        <div key={key} className="flex flex-col gap-1 p-2 rounded-lg border border-border/60 bg-background/50">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <Badge variant={wired ? 'default' : 'secondary'} className="text-[10px] w-20 text-center shrink-0">
                                {board}
                              </Badge>
                              <Label className="text-sm font-medium capitalize truncate">{label}</Label>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {wired && (
                                <span className="text-[10px] uppercase tracking-wide text-green-500">wired</span>
                              )}
                              <Checkbox
                                checked={value}
                                onCheckedChange={(c) => updateConfig(`features.${key}`, c)}
                                disabled={!wired}
                              />
                            </div>
                          </div>
                          <FirmwareFixed reason={ignored} />
                        </div>
                      )
                    })
                  })()}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  "Wired" means the firmware gates that subsystem on the generated constant, so turning it off really removes
                  the behaviour. The rest are still documentation: the component steps above already decide what is fitted.
                </p>
              </Section>
            </div>
          </StepContent>
        )
      }

      // Build & Flash
      case 'build': {
        return (
          <StepContent title="Build Firmware & Flash" icon={HardDrive} description="Compile configuration with Python generator and flash to RP2040/RP2350 microcontrollers">
            <div className="space-y-6">
              <Card className="bg-card border-border shadow-sm">
                <CardHeader>
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Play className="h-4 w-4 text-primary-soft" /> Step 1: Generate C++ Header Files
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">Executes generator/cli.py to translate configuration JSON into C++ header files</p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <Button onClick={handleBuild} disabled={busy || contractMismatch || hasPinConflicts || hasValidationErrors} className="w-full py-3 text-base font-medium">
                    {buildStatus === 'building' && <Loader2 className="h-5 w-5 mr-2 animate-spin" />}
                    {buildStatus !== 'building' && <Play className="h-5 w-5 mr-2" />}
                    {buildStatus === 'building' ? 'Generating Headers...' : 'Generate Headers Now'}
                  </Button>
                  <Progress value={buildProgress} className="h-2" />
                  {firmwarePath && (
                    <div className="text-xs text-muted-foreground flex items-center gap-2 p-3 bg-muted/30 rounded border border-border">
                      <CheckCircle className="h-4 w-4 text-green-500 shrink-0" />
                      <span>Headers generated at: <code className="text-foreground">{firmwarePath}</code></span>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="bg-card border-border shadow-sm">
                <CardHeader>
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <FolderOpen className="h-4 w-4 text-primary-soft" /> Step 2: Firmware Project
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">Folder containing platformio.ini — generated headers are copied into its include/ before building</p>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={async () => {
                      const res: any = await platform.dialog.openFile({
                        properties: ['openDirectory'],
                        title: 'Select the RebellDeck firmware folder',
                      })
                      if (!res?.canceled && res?.filePaths?.[0]) {
                        setFirmwareProject(res.filePaths[0])
                        localStorage.setItem('rebelldeck.firmwareProject', res.filePaths[0])
                      }
                    }}
                  >
                    <FolderOpen className="h-4 w-4 mr-2" />{firmwareProject ? 'Change Firmware Folder' : 'Select Firmware Folder'}
                  </Button>
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={async () => {
                      // resources/firmware sits under Program Files, which is read-only:
                      // the main process copies it somewhere writable first, or the
                      // generate and flash steps die with EPERM.
                      const prepared: any = await platform.firmware.prepareBundled()
                      if (!prepared?.success) {
                        setCapabilities(null)
                        setCapabilityStatus(prepared?.error || 'This build has no bundled firmware — select the folder manually.')
                        return
                      }
                      setFirmwareProject(prepared.path)
                      localStorage.setItem('rebelldeck.firmwareProject', prepared.path)
                    }}
                  >
                    <HardDrive className="h-4 w-4 mr-2" />Use Bundled Firmware
                  </Button>
                  {firmwareProject ? (
                    <div className="text-xs text-muted-foreground flex items-center gap-2 p-3 bg-muted/30 rounded border border-border">
                      <CheckCircle className="h-4 w-4 text-green-500 shrink-0" />
                      <code className="text-foreground break-all">{firmwareProject}</code>
                    </div>
                  ) : (
                    <p className="text-xs text-amber-500">Not selected — flashing is disabled until you pick the firmware folder.</p>
                  )}
                  <p className={cn('text-xs', contractMismatch ? 'text-red-400' : 'text-muted-foreground')}>
                    {capabilityStatus}
                  </p>
                  {capabilities?.firmware_name && (
                    <p className="text-xs text-muted-foreground">
                      {capabilities.firmware_name} {capabilities.firmware_version || ''} ·{' '}
                      {Object.values(capabilities.features || {}).filter((v) => !v).length} features not supported
                    </p>
                  )}
                </CardContent>
              </Card>

              {/* Reading the deck is independent of flashing it, and it is the
                  first thing to do when one misbehaves, so it keeps its own card
                  now that a prebuilt image is no longer shipped: the recovery and
                  Build & Flash both compile from a configuration, and neither can
                  be stale. */}
              <Card className="bg-card border-border shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Connected deck
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <DeviceReport state={deviceState} onRead={readConnectedDeck} appContract={APP_CONTRACT_VERSION} />
                </CardContent>
              </Card>

              {firmwarePath && (
                <Card className="bg-card border-border shadow-sm">
                  <CardHeader>
                    <CardTitle className="text-sm font-semibold flex items-center gap-2">
                      <Play className="h-4 w-4 text-primary-soft" /> Step 3: Build &amp; flash this configuration
                    </CardTitle>
                    <p className="text-xs text-muted-foreground">
                      Compiles the generated headers with PlatformIO and uploads
                      {config.architecture.startsWith('dual') ? ' master + slave' : ' the board'} over USB.
                      Required whenever the prebuilt image does not match.
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <Button onClick={handleFlash} disabled={busy || !firmwareProject || hasPinConflicts || hasValidationErrors} className="w-full py-3 text-base font-medium bg-primary hover:bg-primary/90">
                      {buildStatus === 'building' && <Loader2 className="h-5 w-5 mr-2 animate-spin" />}
                      {buildStatus !== 'building' && <Upload className="h-5 w-5 mr-2" />}
                      {buildStatus === 'building' ? 'Compiling & Flashing...' : `Build & Flash ${config.architecture.startsWith('dual') ? 'Both Boards' : 'Board'}`}
                    </Button>
                    <p className="text-xs text-muted-foreground">Put the board(s) in BOOTSEL mode before flashing.</p>
                  </CardContent>
                </Card>
              )}

              {buildOutput && (
                <Card className="bg-card border-border">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                      {buildStatus === 'error' ? <XCircle className="h-4 w-4 text-red-500" /> : buildStatus === 'success' ? <CheckCircle className="h-4 w-4 text-green-500" /> : <Loader2 className="h-4 w-4 animate-spin" />}
                      Build Log Output
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <pre className="bg-muted/80 p-3.5 rounded-lg text-xs font-mono max-h-60 overflow-auto whitespace-pre-wrap text-foreground">{buildOutput}</pre>
                  </CardContent>
                </Card>
              )}

              {/* The recovery path outlives the prebuilt card it replaces: it
                  needs no shipped binary, so it cannot go stale, and it ignores
                  the configuration on this page — which is the whole point when
                  that configuration is what broke the board. */}
              <Card className="bg-card border-border shadow-sm">
                <CardHeader>
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Wrench className="h-4 w-4 text-amber-500" /> Recovery: restore a known-good build
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Rebuilds the configuration this app ships and flashes it, ignoring the wizard. Reach for it when a
                    build leaves a board silent: if the board comes back, the fault was in your configuration, not the
                    hardware. Your own pin map has to be built again afterwards.
                  </p>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Button
                    variant="outline"
                    onClick={handleRecovery}
                    disabled={recoveryStatus === 'running' || buildStatus === 'building'}
                    className="w-full py-2.5 border-amber-500/60 text-amber-500 hover:border-amber-500 hover:bg-amber-500/10 hover:text-amber-400 font-medium"
                  >
                    {recoveryStatus === 'running'
                      ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      : <Wrench className="h-4 w-4 mr-2" />}
                    {recoveryStatus === 'running' ? 'Rebuilding and flashing…' : 'Restore known-good build'}
                  </Button>
                  {recoveryOutput && (
                    <pre
                      className={cn(
                        'text-[11px] leading-snug whitespace-pre-wrap font-mono max-h-48 overflow-auto',
                        recoveryStatus === 'error' ? 'text-red-400' : recoveryStatus === 'success' ? 'text-green-500' : 'text-muted-foreground'
                      )}
                    >
                      {recoveryOutput}
                    </pre>
                  )}
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    Put the board in BOOTSEL mode first. The first run compiles the Pico SDK and takes several minutes.
                    Deliberately not blocked by pin conflicts or a failing validation: it has to work when this
                    configuration is the problem.
                  </p>
                </CardContent>
              </Card>
            </div>
          </StepContent>
        )
      }

      // Live view: the board's own account of its inputs, not the app's guess.
      case 'live': {
        return (
          <StepContent
            title="Live View"
            icon={Activity}
            description="Watch what the deck sees — switches, keypad, faders, encoder and LEDs — while you press things."
          >
            <LiveView />
          </StepContent>
        )
      }

      default:
        return <div className="p-8 text-center text-muted-foreground">Step content loading...</div>
    }
  }

  // Main Render Layout with Live Preview Panel
  return (
    <div className="flex h-screen bg-background font-sans antialiased select-none">
      {/* Custom Header / Drag Region */}
      {/* Custom Header / Drag Region. The window buttons are drawn by Windows over
          the top-right corner, so the header reserves their width: without it the
          last controls in the row sit underneath minimise/maximise/close. The env
          value is the draggable area Chromium reports, which already excludes them
          and follows the zoom factor — and a build without it falls back to the old
          full-width behaviour rather than to something arbitrary. */}
      <div
        className="drag-region fixed top-0 left-0 right-0 h-10 flex items-center justify-between z-50 bg-background/90 backdrop-blur-md border-b border-border"
        style={{
          paddingLeft: 16,
          paddingRight: 'calc(100% - env(titlebar-area-width, 100%) + 8px)',
        }}
      >
        <div className="flex items-center gap-2.5 no-drag">
          <div className="p-1 rounded bg-primary/20 text-primary-soft">
            <Zap className="h-4 w-4" />
          </div>
          <span className="font-semibold text-sm tracking-tight">RebellDeck Configurator</span>
          {appVersion && (
            <button
              type="button"
              onClick={() => setShowAbout(true)}
              className="hidden sm:inline text-[11px] font-mono text-muted-foreground border border-border/60 rounded px-1 py-0.5 leading-none transition-colors hover:border-border hover:bg-accent/60 hover:text-foreground"
              title={`Running ${appVersion} — click for About and updates`}
              aria-label={`About RebellDeck Configurator, running ${appVersion}`}
            >
              {appVersion}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2 no-drag">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate max-w-[220px]">{steps[step]?.label}</span>
            <span className="tabular-nums">({step + 1}/{steps.length})</span>
          </div>
          {/* Text size: the whole window is zoomed, so this is the one control
              that helps on a laptop screen, a projector or tired eyes. It is
              hidden on a narrow window, where the room is better spent on the
              step content. */}
          <div
            role="group"
            aria-label="Text size"
            className="hidden md:flex items-center gap-0.5 rounded-md border border-border/70 bg-card/40 p-0.5"
          >
            <Type aria-hidden className="h-3.5 w-3.5 mx-1 text-muted-foreground" />
            {ZOOM_PRESETS.map((percent) => {
              const active = zoomPercent === percent
              return (
                <button
                  key={percent}
                  type="button"
                  aria-pressed={active}
                  aria-label={`Text size ${percent} percent`}
                  title={percent === DEFAULT_ZOOM_PERCENT ? 'Text size: default' : `Text size: ${percent}%`}
                  onClick={() => changeZoom(percent)}
                  className={cn(
                    'h-6 min-w-[26px] rounded px-1 text-[11px] tabular-nums transition-colors',
                    active ? 'bg-primary text-primary-foreground font-medium' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                  )}
                >
                  {percent}
                </button>
              )
            })}
          </div>
          {/* Below xl the preview column is hidden, so a user on a small laptop
              lost the only visual cue in the app. This opens it as a drawer. */}
          <Button
            variant="outline"
            size="sm"
            className="xl:hidden h-7 gap-1.5 text-xs"
            aria-expanded={showPreview}
            onClick={() => setShowPreview((v) => !v)}
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            {showPreview ? 'Hide preview' : 'Preview'}
          </Button>
        </div>
      </div>

      {showAbout && <UpdateDialog version={appVersion} onClose={() => setShowAbout(false)} />}

      <DeckSettingsDialog
        open={deckSettingsOpen}
        onClose={() => setDeckSettingsOpen(false)}
        presetNames={config.presets?.names ?? []}
        transport={transportInfo}
        onTransportChange={chooseTransport}
        onOpenObsDiagnostics={() => {
          setDeckSettingsOpen(false)
          setShowObsDiagnostics(true)
        }}
      />

      {showFirstRun && transportInfo ? <FirstRunDialog info={transportInfo} onConfirm={chooseTransport} /> : null}

      <ObsDiagnosticsDialog open={showObsDiagnostics} onClose={() => setShowObsDiagnostics(false)} transport={transportInfo} />

      <ObsOutputsDialog
        open={showObsOutputs}
        onClose={() => setShowObsOutputs(false)}
        config={config}
        connected={obsSnapshot?.connection?.phase === 'connected'}
        resolve={
          obsSnapshot?.scenes && obsSnapshot?.sources
            ? {
                scenes: obsSnapshot.scenes.uuids || {},
                sources: Object.fromEntries((obsSnapshot.sources.items || []).map((item: any) => [item.name, item.uuid])) as Record<string, string>,
              }
            : null
        }
      />

      <PinEditorDialog
        open={pinEditorOpen}
        onClose={() => setPinEditorOpen(false)}
        config={config}
        onApplyToConfig={(patch) => commitConfig((prev) => applyPinPatch(prev, patch) as Config)}
      />

      <div className="flex h-full w-full pt-10 overflow-hidden">
        {/* Navigation Sidebar — grouped into phases: twelve flat items in a row
            gave no sense of where the user was in the job. Shown from 960px
            rather than lg because text size is a zoom: at 130% a 1280px window
            is only 985 CSS px wide, and hiding the nav there would leave a
            larger-text user paging through thirteen steps one at a time. Below
            960 the step content needs more than the 539px left over — measured,
            it wants 633 — so the nav gives way instead of the form. */}
        <aside className="w-[248px] border-r border-border bg-card/40 flex-col hidden min-[960px]:flex shrink-0">
          <div className="px-3 pt-3 pb-2 border-b border-border">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Configuration Pipeline</span>
              <span className="tabular-nums">{step + 1}/{steps.length}</span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-primary-soft transition-[width] duration-300"
                style={{ width: `${((step + 1) / steps.length) * 100}%` }}
              />
            </div>
          </div>
          {/* U0 — four workspaces: Deck, Controls, OBS, Build. The steps of the active
              workspace sit below; the old linear wizard is now one workspace at a time. */}
          <div className="px-2 pt-2 grid grid-cols-4 gap-1" role="tablist" aria-label="Workspaces">
            {WORKSPACES.map((w) => {
              const active = w.id === workspace
              return (
                <button
                  key={w.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Workspace: ${w.label}`}
                  title={w.hint}
                  onClick={() => goWorkspace(w.id)}
                  className={cn(
                    'rounded-md px-1 py-1.5 text-[11px] font-medium transition-colors',
                    active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  )}
                >
                  {w.label}
                </button>
              )
            })}
          </div>
          <div className="px-3 pt-1.5 pb-1 text-[10px] leading-snug text-muted-foreground">{WORKSPACES.find((w) => w.id === workspace)?.hint}</div>
          <nav className="flex-1 p-2 overflow-y-auto">
            {workspaceSteps.map(({ step: s, index: i }, position) => {
              const isActive = i === step
              const isDone = i < step
              const group = stepGroup(s.id)
              const prevGroup = position > 0 ? stepGroup(workspaceSteps[position - 1].step.id) : null
              return (
                <React.Fragment key={s.id}>
                  {group !== prevGroup && (
                    <div className={cn('px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70', i === 0 ? 'pt-1 pb-1' : 'pt-3 pb-1')}>
                      {group}
                    </div>
                  )}
                  <Button
                    variant={isActive ? 'default' : 'ghost'}
                    size="sm"
                    aria-current={isActive ? 'step' : undefined}
                    className={cn(
                      'w-full justify-start gap-2.5 text-left h-9 px-2 mb-0.5 transition-all',
                      isActive && 'bg-primary text-primary-foreground font-medium shadow-sm',
                      isDone && 'text-foreground hover:bg-accent/50'
                    )}
                    onClick={() => setStep(i)}
                  >
                    <div
                      className={cn(
                        'flex items-center justify-center w-6 h-6 shrink-0 rounded-md border text-[11px] font-semibold tabular-nums',
                        isActive && 'border-primary-foreground/40 bg-primary-foreground/15 text-primary-foreground',
                        isDone && 'border-transparent bg-transparent',
                        !isActive && !isDone && 'border-border/70 text-muted-foreground'
                      )}
                    >
                      {isDone ? <CheckCircleIcon className="h-4 w-4 text-green-500" /> : String(i + 1).padStart(2, '0')}
                    </div>
                    <span className="text-xs truncate flex-1">{s.label}</span>
                    {isActive && <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-80" />}
                  </Button>
                </React.Fragment>
              )
            })}
          </nav>
          <div className="p-3 border-t border-border bg-muted/20 text-xs text-muted-foreground flex flex-col gap-1">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Microchip className="h-3.5 w-3.5 text-primary-soft" />
              <span>{ARCHITECTURES.find(a => a.id === config.architecture)?.label}</span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              {boardCount} Board{boardCount > 1 ? 's' : ''} Setup
            </div>
          </div>
        </aside>

        {/* Dynamic Center Work Area + Live Hardware Preview */}
        <main className="flex-1 flex overflow-hidden">
          {/* Form Wizard Step Content */}
          <div className="flex-1 flex flex-col min-w-0 border-r border-border">
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <PinConflictBanner conflicts={pinConflicts} />
              <ValidationBanner validation={validation} />
              {renderStep()}
            </div>

            {/* Bottom Controls Bar */}
            <div className="p-4 border-t border-border bg-card/60 backdrop-blur-sm flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => { void saveText(
                    `${filenameStem(config.metadata.name, 'rebelldeck_config')}.json`,
                    JSON.stringify(config, null, 2),
                  )
                }}><FileJson className="h-3.5 w-3.5 mr-1.5" />Export</Button>
                <Button variant="outline" size="sm" onClick={() => {
                  const input = document.createElement('input')
                  input.type = 'file'
                  input.accept = '.json'
                  input.onchange = (e) => {
                    const file = (e.target as HTMLInputElement).files?.[0]
                    if (file) {
                      const reader = new FileReader()
                      reader.onload = () => {
                        try {
                          const loaded = JSON.parse(reader.result as string)
                          const arch = loaded?.architecture
                          if (!ARCH_IDS.includes(arch)) {
                            alert(
                              'Invalid RebellDeck configuration file.\n\n' +
                              'The file must have a top-level "architecture" of: ' + ARCH_IDS.join(', ') +
                              (loaded?.controller ? '\n\nThis looks like an old (pre-1.1) config — regenerate it in the app.' : '')
                            )
                            return
                          }
                          commitConfig(() => mergeOntoDefaults(loaded))
                          setStep(0)
                        } catch { alert('Failed to parse JSON file') }
                      }
                      reader.readAsText(file)
                    }
                  }
                  input.click()
                }}><FolderOpen className="h-3.5 w-3.5 mr-1.5" />Import</Button>
                <Button variant="outline" size="sm" title="Open a printable wiring sheet" onClick={() => { void saveText(
                    `${filenameStem(config.metadata.name, 'rebelldeck')}_wiring.html`,
                    buildWiringSheet(config),
                    'text/html',
                  )
                }}><Grid3X3 className="h-3.5 w-3.5 mr-1.5" />Wiring</Button>
                <Button variant="outline" size="sm" title="Export an obs-midi-mg profile: every control is bound; faders drive volume once you pick a source, buttons wait for a scene or source" onClick={() => { void saveText(
                    `${filenameStem(config.metadata.name, 'rebelldeck')}_obs-midi-mg.json`,
                    JSON.stringify(buildObsProfile(config), null, 2),
                  )
                }}><Radio className="h-3.5 w-3.5 mr-1.5" />OBS</Button>
                <Button variant="outline" size="sm" onClick={undo} title="Undo (Ctrl+Z)">
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
                <Button variant="outline" size="sm" onClick={redo} title="Redo (Ctrl+Shift+Z)">
                  <RotateCw className="h-3.5 w-3.5" />
                </Button>
                <Button variant="outline" size="sm" onClick={() => setPinEditorOpen(true)} title="Change what the deck is driving">
                  <CircuitBoard className="mr-1.5 h-3.5 w-3.5" />
                  Pin Editor
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDeckSettingsOpen(true)}
                  title="MIDI channel, brightness, RGB mode and speed — the settings the deck's own menu edits"
                >
                  <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
                  Deck Settings
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowObsOutputs(true)}
                  title="Preview and export both OBS outputs: the obs-midi-mg profile and the WebSocket bridge config"
                >
                  <Layers className="mr-1.5 h-3.5 w-3.5" />
                  OBS Outputs
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowObsDiagnostics(true)}
                  title="The OBS link: transport in use, version, scene and source counts, and the request types this OBS supports"
                >
                  <PlugZap className="mr-1.5 h-3.5 w-3.5" />
                  OBS Link
                </Button>
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-2">
                {step > 0 && (
                  <Button variant="outline" size="sm" onClick={goBack} className="gap-1.5">
                    <ArrowLeft className="h-3.5 w-3.5" />Back
                  </Button>
                )}
                {step < steps.length - 1 ? (
                  <Button size="sm" onClick={goNext} className="gap-1.5">
                    Next<ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button size="sm" onClick={handleBuild} disabled={busy || hasPinConflicts || hasValidationErrors} className="gap-1.5 bg-primary hover:bg-primary/90">
                    {buildStatus === 'building' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                    Build & Flash
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Live Hardware Preview Sidebar Panel */}
          <div className="w-full xl:w-[380px] shrink-0 bg-muted/10 flex flex-col h-full overflow-hidden hidden xl:flex">
            <HardwarePreview
              config={config}
              architecture={config.architecture}
              selectedBoard={activePreviewBoard}
              onSelectBoard={setSelectedPreviewBoard}
            />
          </div>
        </main>

        {/* Same preview as a drawer below xl, opened from the header button. */}
        {showPreview && (
          <div className="xl:hidden fixed inset-y-0 right-0 top-10 z-40 w-[360px] max-w-[90vw] bg-card border-l border-border shadow-2xl flex flex-col p-3">
            <div className="flex items-center justify-between pb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Hardware preview</span>
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setShowPreview(false)}>
                Close
              </Button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">
              <HardwarePreview
                config={config}
                architecture={config.architecture}
                selectedBoard={activePreviewBoard}
                onSelectBoard={setSelectedPreviewBoard}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
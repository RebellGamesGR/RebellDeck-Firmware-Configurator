import React from 'react'
import { cn } from '../../lib/utils'

interface BoardPreviewProps {
  boardIndex: 0 | 1
  label: string
  components: BoardComponents
  isActive: boolean
  boardType: 'master' | 'slave'
}

interface BoardComponents {
  display?: { enabled: boolean; width: number; height: number; controller: string; pins: Record<string, number> }
  encoder?: { enabled: boolean; pin_a: number; pin_b: number; pin_btn: number }
  faders?: { enabled: boolean; count: number; pins: number[] }
  leds?: { enabled: boolean; count: number; pins: number[] }
  ws2812?: { enabled: boolean; pin: number; pixel_count: number }
  keypad?: { enabled: boolean; rows: number; cols: number; row_pins: number[]; col_pins: number[] }
  buttons?: { enabled: boolean; count: number; pins: number[] }
}

const PIN_LABELS = ['GP0', 'GP1', 'GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9',
  'GP10', 'GP11', 'GP12', 'GP13', 'GP14', 'GP15', 'GP16', 'GP17', 'GP18', 'GP19',
  'GP20', 'GP21', 'GP22', 'GP23', 'GP24', 'GP25', 'GP26', 'GP27', 'GP28', 'GP29']

/**
 * One assigned GPIO, shown as a readable chip. It used to be a 12px dot with a
 * 6px number floating on its corner — 4px of actual glyph width, unreadable at
 * 100% zoom, and the user could not tell which pin a component used.
 */
function PinChip({ pin, color, label }: { pin: number; color: string; label?: string }) {
  return (
    <span
      className="inline-flex h-5 shrink-0 items-center rounded border px-1 font-mono text-[10px] leading-none tabular-nums"
      style={{ color, borderColor: `${color}66`, backgroundColor: `${color}1f` }}
      title={label || PIN_LABELS[pin]}
    >
      {pin}
    </span>
  )
}

function PinGrid({ usedPins, color, labelPrefix }: { usedPins: number[]; color: string; labelPrefix: string }) {
  return (
    <div className="flex flex-wrap gap-1" title={`${labelPrefix} pins: ${usedPins.join(', ')}`}>
      {usedPins.map((pin) => (
        <PinChip key={pin} pin={pin} color={color} label={`${labelPrefix} ${PIN_LABELS[pin]}`} />
      ))}
    </div>
  )
}

function ComponentBlock({ 
  icon, 
  label, 
  enabled, 
  pins, 
  color, 
  extraInfo 
}: { 
  icon: React.ReactNode
  label: string
  enabled: boolean
  pins: number[]
  color: string
  extraInfo?: string
}) {
  if (!enabled) return null
  
  return (
    <div className="flex flex-col gap-1.5 p-2 bg-background/50 rounded-lg border border-border/50">
      {/* Label and pins used to share one row inside a 180px card: the pin chips
          squeezed the name to 19px and clipped it. Pins now sit on their own
          row, and the detail line under the name instead of beside it. */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex-shrink-0 w-5 h-5 rounded bg-primary/15 flex items-center justify-center text-primary-soft">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium truncate">{label}</div>
          {extraInfo && (
            <div className="text-[10px] text-muted-foreground truncate" title={extraInfo}>{extraInfo}</div>
          )}
        </div>
      </div>
      <PinGrid usedPins={pins} color={color} labelPrefix={label} />
    </div>
  )
}

const DisplayIcon = () => <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/></svg>
const EncoderIcon = () => <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
const FaderIcon = () => <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="4" x2="12" y2="20"/><line x1="8" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="16" y2="14"/></svg>
const LedIcon = () => <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
const Ws2812Icon = () => <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="6 18 12 12 18 18"/><circle cx="6" cy="18" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="18" cy="18" r="2" fill="currentColor"/></svg>
const KeypadIcon = () => <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="8" y1="4" x2="8" y2="20"/><line x1="16" y1="4" x2="16" y2="20"/><line x1="2" y1="8" x2="22" y2="8"/><line x1="2" y1="14" x2="22" y2="14"/></svg>
const ButtonIcon = () => <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/></svg>

export function BoardPreview({ boardIndex, label, components, isActive, boardType }: BoardPreviewProps) {
  return (
    <div className={cn(
      // h-full + min-h-0: the card fills the (constrained) wrapper and lets the component
      // list scroll inside it. Without a bounded height the card grew past the board row on
      // a short window (1280x800 on the Debian VM) and its bottom — and pins — painted over
      // the GPIO Pin Usage Overview box below.
      'flex-1 min-h-0 h-full flex flex-col gap-4 p-4 bg-card rounded-xl border transition-all overflow-hidden',
      isActive ? 'border-primary shadow-[0_0_0_1px_hsl(var(--primary))]' : 'border-border'
    )}>
      <div className="flex items-center gap-3">
        <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold ring-1',
          boardType === 'master'
            // text-primary on this near-black canvas measured 2.8:1 — the slave's
            // text-secondary measured 1.4:1, i.e. invisible. Use the soft tints.
            ? 'bg-primary/20 text-primary-soft ring-primary/30'
            : 'bg-secondary-soft/10 text-secondary-soft ring-secondary-soft/30'
        )}>
          {boardIndex === 0 ? 'M' : 'S'}
        </div>
        <div>
          <div className="font-medium">{label}</div>
          <div className="text-xs text-muted-foreground">{boardType === 'master' ? 'Master Board' : 'Slave Board'}</div>
        </div>
      </div>

      <div className="space-y-2 flex-1 min-h-0 overflow-y-auto">
        <ComponentBlock
          icon={<DisplayIcon />}
          label="Display"
          enabled={components.display?.enabled ?? false}
          pins={components.display ? Object.values(components.display.pins).filter(p => p !== undefined) : []}
          color="#3b82f6"
          extraInfo={components.display ? `${components.display.width}×${components.display.height} ${components.display.controller}` : undefined}
        />
        <ComponentBlock
          icon={<EncoderIcon />}
          label="Encoder"
          enabled={components.encoder?.enabled ?? false}
          pins={components.encoder ? [components.encoder.pin_a, components.encoder.pin_b, components.encoder.pin_btn].filter(p => p !== undefined) : []}
          color="#8b5cf6"
          extraInfo={components.encoder ? `A:${PIN_LABELS[components.encoder.pin_a]} B:${PIN_LABELS[components.encoder.pin_b]} BTN:${PIN_LABELS[components.encoder.pin_btn]}` : undefined}
        />
        <ComponentBlock
          icon={<FaderIcon />}
          label="Faders"
          enabled={components.faders?.enabled ?? false}
          pins={components.faders?.pins ?? []}
          color="#f59e0b"
          extraInfo={components.faders ? `${components.faders.count} fader(s)` : undefined}
        />
        <ComponentBlock
          icon={<LedIcon />}
          label="Discrete LEDs"
          enabled={components.leds?.enabled ?? false}
          pins={components.leds?.pins ?? []}
          color="#ef4444"
          extraInfo={components.leds ? `${components.leds.count} LED(s)` : undefined}
        />
        <ComponentBlock
          icon={<Ws2812Icon />}
          label="WS2812 Strip"
          enabled={components.ws2812?.enabled ?? false}
          pins={components.ws2812 ? [components.ws2812.pin] : []}
          color="#ec4899"
          extraInfo={components.ws2812 ? `${components.ws2812.pixel_count} pixels` : undefined}
        />
        <ComponentBlock
          icon={<KeypadIcon />}
          label="Keypad Matrix"
          enabled={components.keypad?.enabled ?? false}
          pins={components.keypad ? [...(components.keypad.row_pins || []), ...(components.keypad.col_pins || [])] : []}
          color="#06b6d4"
          extraInfo={components.keypad ? `${components.keypad.rows}×${components.keypad.cols} (${components.keypad.rows * components.keypad.cols} keys)` : undefined}
        />
        <ComponentBlock
          icon={<ButtonIcon />}
          label="Extra Buttons"
          enabled={components.buttons?.enabled ?? false}
          pins={components.buttons?.pins ?? []}
          color="#84cc16"
          extraInfo={components.buttons ? `${components.buttons.count} button(s)` : undefined}
        />
      </div>

      <div className="pt-2 border-t border-border/50">
        <div className="text-xs text-muted-foreground flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-green-500" />
          <span>Connected pins shown above</span>
        </div>
      </div>
    </div>
  )
}

export function HardwarePreview({ 
  config, 
  architecture,
  selectedBoard,
  onSelectBoard,
}: { 
  config: any
  architecture: string
  selectedBoard: 0 | 1 | null
  /** Focus a board in the preview; the wizard's current step sets the default. */
  onSelectBoard?: (board: 0 | 1) => void
}) {
  const isDual = architecture.startsWith('dual_')
  const isPico2 = architecture.includes('pico2')
  const mcu = isPico2 ? 'RP2350 (Pico 2)' : 'RP2040 (Pico 1)'

  const masterComponents = {
    display: config.master?.display ? { enabled: true, ...config.master.display } : { enabled: false },
    encoder: config.master?.encoder ? { enabled: true, ...config.master.encoder } : { enabled: false },
    faders: config.master?.faders ? { enabled: config.master.faders.count > 0, ...config.master.faders } : { enabled: false },
    leds: config.master?.leds ? { enabled: config.master.leds.count > 0, ...config.master.leds } : { enabled: false },
    ws2812: config.master?.ws2812 ? { enabled: true, ...config.master.ws2812 } : { enabled: false },
  }

  const slaveComponents = isDual && config.slave ? {
    keypad: config.slave.keypad ? { enabled: true, ...config.slave.keypad } : { enabled: false },
    buttons: config.slave.buttons ? { enabled: config.slave.buttons.count > 0, ...config.slave.buttons } : { enabled: false },
    faders: config.slave.faders ? { enabled: config.slave.faders.count > 0, ...config.slave.faders } : { enabled: false },
    leds: config.slave.leds ? { enabled: config.slave.leds.count > 0, ...config.slave.leds } : { enabled: false },
    ws2812: config.slave.ws2812 ? { enabled: true, ...config.slave.ws2812 } : { enabled: false },
  } : { keypad: { enabled: false }, buttons: { enabled: false }, faders: { enabled: false }, leds: { enabled: false }, ws2812: { enabled: false } }

  return (
    <div className="flex-1 flex flex-col gap-4 h-full min-h-0 min-w-0 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between p-3 bg-card/50 rounded-lg border border-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center">
            <svg className="h-5 w-5 text-primary-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="3" width="8" height="8" rx="1"/><path d="M10 11h10v10H10z"/><path d="M2 11v10h10"/>
            </svg>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Live Hardware Preview</h3>
            <p className="text-xs text-muted-foreground">
              {architecture.replace(/_/g, ' ')} — {mcu} {isDual ? '• Dual Board' : '• Single Board'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="px-2 py-1 bg-primary/15 text-primary-soft rounded font-medium">LIVE</span>
        </div>
      </div>

      {/* Board Previews */}
      <div className={cn('flex gap-4 flex-1 min-h-0', isDual ? 'lg:flex-row flex-col' : 'flex-col')}>
        <div
          role="button"
          tabIndex={0}
          aria-pressed={selectedBoard === 0 || selectedBoard === null}
          title="Show the master board in the preview"
          onClick={() => onSelectBoard?.(0)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelectBoard?.(0) }}
          className="flex-1 min-w-0 min-h-0 flex flex-col cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <BoardPreview
            boardIndex={0}
            label={isPico2 ? 'Pico 2 (Master)' : 'Pico (Master)'}
            components={masterComponents}
            isActive={selectedBoard === 0 || selectedBoard === null}
            boardType="master"
          />
        </div>
        {isDual && (
          <div
            role="button"
            tabIndex={0}
            aria-pressed={selectedBoard === 1}
            title="Show the slave board in the preview"
            onClick={() => onSelectBoard?.(1)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSelectBoard?.(1) }}
            className="flex-1 min-w-0 min-h-0 flex flex-col cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <BoardPreview
              boardIndex={1}
              label={isPico2 ? 'Pico 2 (Slave)' : 'Pico (Slave)'}
              components={slaveComponents}
              isActive={selectedBoard === 1}
              boardType="slave"
            />
          </div>
        )}
      </div>

      {/* Pin Usage Summary: shrink-0 keeps its natural height out of the board row's way;
          the board row above takes the rest and scrolls its own list. */}
      <div className="shrink-0 p-3 bg-card/50 rounded-lg border border-border">
        <div className="text-xs font-medium text-muted-foreground mb-2">GPIO Pin Usage Overview</div>
        <PinUsageGrid config={config} architecture={architecture} selectedBoard={selectedBoard} />
      </div>
    </div>
  )
}

const COMPONENT_COLOURS: Record<string, { hex: string; short: string }> = {
  Display: { hex: '#3b82f6', short: 'DSP' },
  Encoder: { hex: '#8b5cf6', short: 'ENC' },
  Faders: { hex: '#f59e0b', short: 'FDR' },
  LEDs: { hex: '#ef4444', short: 'LED' },
  WS2812: { hex: '#ec4899', short: 'WST' },
  Keypad: { hex: '#06b6d4', short: 'KEY' },
  Buttons: { hex: '#84cc16', short: 'BTN' },
}

type PinUse = { component: string; pinName: string }

/** Collect the pins of one board. Each board is its own RP2040, so GP numbers repeat. */
function pinsFor(config: any, board: 'master' | 'slave'): Record<number, PinUse[]> {
  const used: Record<number, PinUse[]> = {}
  const add = (pin: number | undefined, component: string, pinName: string) => {
    if (pin !== undefined && pin !== null && pin >= 0 && pin <= 29) {
      ;(used[pin] ??= []).push({ component, pinName })
    }
  }
  const side = config?.[board]
  if (!side) return used

  // The firmware gives the master the display, encoder, faders, LEDs and WS2812 and gives the
  // slave the keypad, buttons, faders, LEDs and WS2812. Every config carries defaults for all
  // seven slots on both sides, so a disabled or out-of-role component must be skipped or the
  // grid invents pins that the board never uses.
  if (board === 'master') {
    if (side.display?.enabled !== false) {
      Object.entries(side.display?.pins ?? {}).forEach(([name, pin]) => add(pin as number, 'Display', name.toUpperCase()))
    }
    if (side.encoder?.enabled !== false) {
      add(side.encoder.pin_a, 'Encoder', 'A')
      add(side.encoder.pin_b, 'Encoder', 'B')
      add(side.encoder.pin_btn, 'Encoder', 'BTN')
    }
  } else {
    if (side.keypad?.enabled !== false) {
      side.keypad?.row_pins?.forEach((pin: number, i: number) => add(pin, 'Keypad', `R${i + 1}`))
      side.keypad?.col_pins?.forEach((pin: number, i: number) => add(pin, 'Keypad', `C${i + 1}`))
    }
    if (side.buttons?.enabled !== false) {
      side.buttons?.pins?.forEach((pin: number, i: number) => add(pin, 'Buttons', `BTN${i + 1}`))
    }
  }
  if (side.faders?.enabled !== false) {
    side.faders?.pins?.forEach((pin: number, i: number) => add(pin, 'Faders', `CH${i + 1}`))
  }
  if (side.leds?.enabled !== false) {
    side.leds?.pins?.forEach((pin: number, i: number) => add(pin, 'LEDs', `LED${i + 1}`))
  }
  if (side.ws2812?.enabled !== false && side.ws2812?.pin !== undefined) {
    add(side.ws2812.pin, 'WS2812', 'DATA')
  }
  return used
}

const PIN_ROWS = [
  [0, 1, 2, 3, 4, 5, 6, 7],
  [8, 9, 10, 11, 12, 13, 14, 15],
  [16, 17, 18, 19, 20, 21, 22, 23],
  [24, 25, 26, 27, 28, 29],
]

function BoardPinGrid({ used, dim }: { used: Record<number, PinUse[]>; dim: boolean }) {
  const pins = PIN_ROWS.flat()
  return (
    <div
      className={cn('grid gap-1 transition-opacity', dim && 'opacity-40')}
      // auto-fit keeps the 30 chips inside whatever width the card has. A fixed
      // 10-column row overflowed the 380px panel and pushed the last column off
      // the window edge; a fixed 8-column row overflowed the two side-by-side
      // board cards. This never does either.
      style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(22px, 1fr))' }}
    >
      {pins.map((pin) => {
        const uses = used[pin] ?? []
        const conflict = uses.length > 1
        const primary = uses[0]
        const colour = primary ? COMPONENT_COLOURS[primary.component] : undefined
        return (
          <div
            key={pin}
            title={uses.length ? uses.map((u) => `GP${pin} · ${u.component} ${u.pinName}`).join('\n') : `GP${pin} · free`}
            className={cn(
              'relative aspect-square rounded border flex items-center justify-center leading-none transition-colors',
              !primary && 'border-border/40 text-muted-foreground',
              conflict && 'border-red-500 ring-1 ring-red-500/40',
            )}
            style={primary ? { borderColor: conflict ? undefined : colour?.hex, backgroundColor: `${colour?.hex}24`, color: colour?.hex } : undefined}
          >
            <span className="text-[11px] font-mono tabular-nums leading-none">{pin}</span>
            {conflict && (
              <span className="absolute -right-1 -top-1 flex h-3 w-3 items-center justify-center rounded-full bg-red-500 text-[8px] font-bold text-white">!</span>
            )}
          </div>
        )
      })}
    </div>
  )
}

function PinUsageGrid({
  config,
  architecture,
  selectedBoard,
}: {
  config: any
  architecture: string
  selectedBoard: 0 | 1 | null
}) {
  const isDual = architecture.startsWith('dual_') && Boolean(config.slave)
  const focus: 'master' | 'slave' | null = !isDual ? 'master' : selectedBoard === 1 ? 'slave' : 'master'

  const masterPins = pinsFor(config, 'master')
  const slavePins = isDual ? pinsFor(config, 'slave') : {}

  const summary = (used: Record<number, PinUse[]>) => {
    const counts: Record<string, number> = {}
    Object.values(used).forEach((uses) => uses.forEach((u) => { counts[u.component] = (counts[u.component] ?? 0) + 1 }))
    const conflicts = Object.values(used).filter((u) => u.length > 1).length
    return { counts, conflicts }
  }

  const card = (board: 'master' | 'slave', used: Record<number, PinUse[]>) => {
    const { counts, conflicts } = summary(used)
    return (
      <div key={board} className="flex-1 min-w-0 rounded-lg border border-border/60 p-2.5">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-semibold capitalize">{board}</span>
          <span className="text-[10px] text-muted-foreground">
            {conflicts > 0 ? <span className="text-red-500">{conflicts} conflict{conflicts > 1 ? 's' : ''}</span> : 'no conflicts'}
          </span>
        </div>
        <BoardPinGrid used={used} dim={focus !== board} />
        <div className="mt-2 flex flex-wrap gap-x-2 gap-y-1">
          {Object.entries(counts).map(([component, count]) => (
            <span key={component} className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: COMPONENT_COLOURS[component]?.hex }} />
              {component} <span className="opacity-60">×{count}</span>
            </span>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-muted-foreground">
        GPIO usage {isDual ? 'per board' : ''}
        {isDual && <span className="ml-2 text-[10px] opacity-70">each Pico has its own GP0–29</span>}
      </div>
      <div className={cn('flex gap-2', isDual ? 'flex-col xl:flex-row' : '')}>
        {card('master', masterPins)}
        {isDual && card('slave', slavePins)}
      </div>
    </div>
  )
}

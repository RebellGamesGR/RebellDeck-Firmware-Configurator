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

function PinDot({ pin, color, label, used }: { pin: number; color: string; label?: string; used?: boolean }) {
  return (
    <div
      className={cn('relative w-3 h-3 rounded-full border transition-all', used ? 'scale-125' : '')}
      style={{ backgroundColor: color, borderColor: color }}
      title={label || PIN_LABELS[pin]}
    >
      {used && <span className="absolute -top-1 -right-1 text-[6px] font-bold text-white">{pin}</span>}
    </div>
  )
}

function PinGrid({ usedPins, color, labelPrefix }: { usedPins: number[]; color: string; labelPrefix: string }) {
  return (
    <div className="flex flex-wrap gap-1 max-w-xs" title={`${labelPrefix} pins: ${usedPins.join(', ')}`}>
      {usedPins.map((pin) => (
        <PinDot key={pin} pin={pin} color={color} used label={`${labelPrefix} ${PIN_LABELS[pin]}`} />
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
    <div className="flex items-center gap-2 p-2 bg-background/50 rounded-lg border border-border/50">
      <div className="flex-shrink-0 w-6 h-6 rounded bg-primary/10 flex items-center justify-center text-primary">
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-medium truncate">{label}</div>
        {extraInfo && <div className="text-[10px] text-muted-foreground">{extraInfo}</div>}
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
      'flex-1 flex flex-col gap-4 p-4 bg-card rounded-xl border transition-all',
      isActive ? 'border-primary shadow-[0_0_0_1px_hsl(var(--primary))]' : 'border-border'
    )}>
      <div className="flex items-center gap-3">
        <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold', 
          boardType === 'master' ? 'bg-primary/20 text-primary' : 'bg-secondary/20 text-secondary'
        )}>
          {boardIndex === 0 ? 'M' : 'S'}
        </div>
        <div>
          <div className="font-medium">{label}</div>
          <div className="text-xs text-muted-foreground">{boardType === 'master' ? 'Master Board' : 'Slave Board'}</div>
        </div>
      </div>

      <div className="space-y-2 flex-1 overflow-y-auto">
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
          extraInfo={components.encoder ? `A:${PIN_LABELS[components.encoder.pin_a]} B:${PIN_LABELS[components.encoder.pin_btn]}` : undefined}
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
    <div className="flex-1 flex flex-col gap-4 h-full min-h-0">
      {/* Header */}
      <div className="flex items-center justify-between p-3 bg-card/50 rounded-lg border border-border">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-primary to-primary/80 flex items-center justify-center">
            <svg className="h-5 w-5 text-primary-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="3" width="8" height="8" rx="1"/><path d="M10 11h10v10H10z"/><path d="M2 11v10h10"/>
            </svg>
          </div>
          <div>
            <h3 className="font-semibold">Live Hardware Preview</h3>
            <p className="text-xs text-muted-foreground">
              {architecture.replace(/_/g, ' ')} — {mcu} {isDual ? '• Dual Board' : '• Single Board'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="px-2 py-1 bg-primary/10 text-primary rounded">LIVE</span>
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
          className="flex-1 min-w-0 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
            className="flex-1 min-w-0 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

      {/* Pin Usage Summary */}
      <div className="p-3 bg-card/50 rounded-lg border border-border">
        <div className="text-xs font-medium text-muted-foreground mb-2">GPIO Pin Usage Overview</div>
        <PinUsageGrid config={config} architecture={architecture} />
      </div>
    </div>
  )
}

function PinUsageGrid({ config, architecture }: { config: any; architecture: string }) {
  const isDual = architecture.startsWith('dual_')
  const usedPins: Record<number, { board: 'master' | 'slave'; component: string; pinName: string }[]> = {}

  const addPin = (pin: number | undefined, board: 'master' | 'slave', component: string, pinName: string) => {
    if (pin !== undefined && pin !== null && pin >= 0 && pin <= 29) {
      if (!usedPins[pin]) usedPins[pin] = []
      usedPins[pin].push({ board, component, pinName })
    }
  }

  // Master pins
  if (config.master?.display?.pins) {
    Object.entries(config.master.display.pins).forEach(([name, pin]) => addPin(pin as number, 'master', 'Display', name.toUpperCase()))
  }
  if (config.master?.encoder) {
    addPin(config.master.encoder.pin_a, 'master', 'Encoder', 'A')
    addPin(config.master.encoder.pin_b, 'master', 'Encoder', 'B')
    addPin(config.master.encoder.pin_btn, 'master', 'Encoder', 'BTN')
  }
  if (config.master?.faders?.pins) {
    config.master.faders.pins.forEach((pin: number, i: number) => addPin(pin, 'master', 'Faders', `CH${i}`))
  }
  if (config.master?.leds?.pins) {
    config.master.leds.pins.forEach((pin: number, i: number) => addPin(pin, 'master', 'LEDs', `LED${i}`))
  }
  if (config.master?.ws2812?.pin !== undefined) {
    addPin(config.master.ws2812.pin, 'master', 'WS2812', 'DATA')
  }

  // Slave pins
  if (isDual && config.slave) {
    if (config.slave.keypad) {
      config.slave.keypad.row_pins?.forEach((pin: number, i: number) => addPin(pin, 'slave', 'Keypad', `R${i}`))
      config.slave.keypad.col_pins?.forEach((pin: number, i: number) => addPin(pin, 'slave', 'Keypad', `C${i}`))
    }
    if (config.slave.buttons?.pins) {
      config.slave.buttons.pins.forEach((pin: number, i: number) => addPin(pin, 'slave', 'Buttons', `BTN${i}`))
    }
    if (config.slave.faders?.pins) {
      config.slave.faders.pins.forEach((pin: number, i: number) => addPin(pin, 'slave', 'Faders', `CH${i}`))
    }
    if (config.slave.leds?.pins) {
      config.slave.leds.pins.forEach((pin: number, i: number) => addPin(pin, 'slave', 'LEDs', `LED${i}`))
    }
    if (config.slave.ws2812?.pin !== undefined) {
      addPin(config.slave.ws2812.pin, 'slave', 'WS2812', 'DATA')
    }
  }

  const pinRows = [
    [0,1,2,3,4,5,6,7,8,9],
    [10,11,12,13,14,15,16,17,18,19],
    [20,21,22,23,24,25,26,27,28,29],
  ]

  const componentColors: Record<string, string> = {
    'Display': '#3b82f6',
    'Encoder': '#8b5cf6',
    'Faders': '#f59e0b',
    'LEDs': '#ef4444',
    'WS2812': '#ec4899',
    'Keypad': '#06b6d4',
    'Buttons': '#84cc16',
  }

  return (
    <div className="space-y-1">
      {pinRows.map((row, rowIdx) => (
        <div key={rowIdx} className="flex gap-1" role="img" aria-label={`GPIO row ${rowIdx * 10} to ${rowIdx * 10 + 9}`}>
          {row.map((pin) => {
            const usage = usedPins[pin]
            const hasConflict = usage && usage.length > 1
            const primary = usage?.[0]
            const color = primary ? componentColors[primary.component] : 'transparent'
            const boardColor = primary?.board === 'slave' ? '#a855f7' : color
            
            return (
              <div
                key={pin}
                className={cn(
                  'relative w-8 h-8 flex items-center justify-center text-[10px] font-mono rounded border transition-all',
                  hasConflict ? 'border-red-500 bg-red-500/10 animate-pulse' : 
                  usage ? `border-${color} bg-[${color}]/10 text-[${color}]` : 'border-border/50 text-muted-foreground/30'
                )}
                title={usage 
                  ? usage.map(u => `${u.board}: ${u.component} ${u.pinName}`).join('\n')
                  : `GP${pin} - Available`}
              >
                {hasConflict ? (
                  <span className="text-red-500 font-bold">!</span>
                ) : usage ? (
                  <span className="font-medium">{primary?.board === 'slave' ? 'S' : 'M'}</span>
                ) : (
                  pin
                )}
              </div>
            )
          })}
        </div>
      ))}
      <div className="flex items-center gap-4 text-[10px] text-muted-foreground mt-2 flex-wrap">
        <span>M = Master board pins</span>
        <span>S = Slave board pins</span>
        <span className="text-red-500">! = Pin conflict</span>
        <span className="border border-border/50 px-1">Free</span>
      </div>
    </div>
  )
}
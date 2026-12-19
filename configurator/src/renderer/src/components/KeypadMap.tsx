import { useState } from 'react'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import type { Config } from '../lib/default-config'
import { actionLabel, actionSpec, bindingFor, mappingOf } from '../../../shared/obs-mapping'

// The PCB chain runs left to right, then right to left. Pixel 0 is the
// sacrificial booster and is never assigned, so positions start at 1.
const SERPENTINE = [1, 2, 3, 4, 8, 7, 6, 5, 9, 10, 11, 12, 16, 15, 14, 13]

function resolve(current: number[] | undefined, count: number, fallback: (index: number) => number): number[] {
  return Array.from({ length: count }, (_, index) => {
    const value = current?.[index]
    return typeof value === 'number' ? value : fallback(index)
  })
}

function duplicates(values: number[]): number[] {
  const seen = new Map<number, number>()
  for (const value of values) seen.set(value, (seen.get(value) || 0) + 1)
  return [...seen.entries()].filter(([value, count]) => value !== 0 && count > 1).map(([value]) => value)
}

/**
 * 4x4 key map: one MIDI note and one WS2812 pixel per key.
 *
 * The grid is drawn the way the board is wired (row-major, key 1 top-left) and
 * the strip below shows the actual LED chain, so a wrong pixel shows up as a
 * gap or a duplicate rather than as a silent mislight on the bench.
 */
export function KeypadMapEditor({
  config,
  updateConfig,
}: {
  config: Config
  updateConfig: (path: string, value: unknown) => void
}) {
  const keypad = config.slave?.keypad
  const [hoveredKey, setHoveredKey] = useState<number | null>(null)

  if (!keypad) return null

  const rows = Math.max(1, keypad.rows || 4)
  const cols = Math.max(1, keypad.cols || 4)
  const count = rows * cols
  const baseNote = config.midi?.mappings?.slave_keypad?.base_note ?? 36

  const notes = resolve(keypad.key_notes, count, (index) => Math.min(127, baseNote + index))
  const leds = resolve(keypad.led_map, count, (index) => SERPENTINE[index] ?? 0)

  // U2 — what each key does in OBS, straight from the mapping: the same label the
  // OBS page shows for that control, plus its target (a scene, a source, a hotkey).
  const mapping = mappingOf(config)
  const actionFor = (index: number): string | null => {
    const binding = bindingFor(mapping, `key.${index}`)
    if (!binding) return null
    const spec = actionSpec(binding.action)
    const label = spec ? actionLabel(spec) : binding.action
    const target = binding.target?.name
    return target ? `${label} — ${target}` : label
  }

  const pixelCount = Math.max(1, config.slave?.ws2812?.pixel_count || 17)
  const highestPixel = pixelCount - 1

  const setNote = (index: number, value: number) => {
    const next = [...notes]
    next[index] = Math.max(0, Math.min(127, Math.round(value || 0)))
    updateConfig('slave.keypad.key_notes', next)
  }

  const setLed = (index: number, value: number) => {
    const next = [...leds]
    const pixel = Math.max(0, Math.min(highestPixel, Math.round(value || 0)))
    next[index] = pixel
    updateConfig('slave.keypad.led_map', next)
  }

  const duplicatePixels = duplicates(leds)
  const duplicateNotes = duplicates(notes)
  const outOfRange = leds
    .map((pixel, index) => ({ pixel, index }))
    .filter(({ pixel }) => pixel > highestPixel)
  const ownerOf = (pixel: number) => leds.findIndex((value) => value === pixel)
  const gaps = Array.from({ length: highestPixel }, (_, i) => i + 1).filter((pixel) => !leds.includes(pixel))

  const cellState = (index: number) => {
    const pixel = leds[index]
    const hovered = hoveredKey !== null && leds[hoveredKey] === pixel && pixel !== 0
    const clash = duplicatePixels.includes(pixel) || pixel > highestPixel
    return { hovered, clash }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="secondary" className="text-[10px]">
          {count} keys · {rows} × {cols}
        </Badge>
        <Badge variant="secondary" className="text-[10px]">
          {pixelCount} pixels · 1 reserved
        </Badge>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => updateConfig('slave.keypad.led_map', SERPENTINE.slice(0, count))}>
            Serpentine order
          </Button>
          <Button variant="outline" size="sm" onClick={() => updateConfig('slave.keypad.led_map', Array.from({ length: count }, (_, i) => (i % highestPixel) + 1))}>
            Row-major order
          </Button>
          <Button variant="outline" size="sm" onClick={() => updateConfig('slave.keypad.led_map', Array.from({ length: count }, () => 0))}>
            No LEDs
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => updateConfig('slave.keypad.key_notes', Array.from({ length: count }, (_, i) => Math.min(127, baseNote + i)))}
          >
            Reset notes
          </Button>
        </div>
      </div>

      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {Array.from({ length: count }, (_, index) => {
          const state = cellState(index)
          const pixel = leds[index]
          return (
            <div
              key={index}
              onMouseEnter={() => setHoveredKey(index)}
              onMouseLeave={() => setHoveredKey(null)}
              className={[
                'rounded-lg border p-2 transition-colors',
                state.clash ? 'border-destructive/70 bg-destructive/5' : 'border-border/60 bg-background/50',
                state.hovered ? 'ring-2 ring-primary-soft border-primary-soft/60' : '',
              ].join(' ')}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[11px] text-muted-foreground">K{index + 1}</span>
                <span
                  className={[
                    'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-mono',
                    pixel === 0 ? 'bg-muted text-muted-foreground' : 'bg-primary/15 text-primary-soft',
                  ].join(' ')}
                  title={pixel === 0 ? 'This key lights nothing' : `Drives pixel ${pixel} of the chain`}
                >
                  L{pixel}
                </span>
              </div>
              {actionFor(index) ? (
                <p
                  className="mt-1 truncate text-[10px] text-primary-soft"
                  title={`OBS: ${actionFor(index)}`}
                  data-testid={`key-${
                    index + 1
                  }-action`}
                >
                  {actionFor(index)}
                </p>
              ) : null}
              <div className="mt-2 space-y-1">
                <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Note</Label>
                <Input
                  type="number"
                  min={0}
                  max={127}
                  value={notes[index]}
                  onChange={(event) => setNote(index, Number(event.target.value))}
                  className="h-7 px-2 text-xs"
                />
              </div>
              <div className="mt-1 space-y-1">
                <Label className="text-[10px] uppercase tracking-wide text-muted-foreground">Pixel</Label>
                <Input
                  type="number"
                  min={0}
                  max={highestPixel}
                  value={pixel}
                  onChange={(event) => setLed(index, Number(event.target.value))}
                  className="h-7 px-2 text-xs"
                />
              </div>
            </div>
          )
        })}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-medium">WS2812 chain</Label>
          <span className="text-[10px] text-muted-foreground">left to right as the strip is wired</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {Array.from({ length: pixelCount }, (_, pixel) => {
            const owner = pixel === 0 ? -1 : ownerOf(pixel)
            const active = hoveredKey !== null && leds[hoveredKey] === pixel && pixel !== 0
            if (pixel === 0) {
              return (
                <div
                  key={pixel}
                  title="Sacrificial booster pixel — never driven by a key"
                  className="flex h-9 w-9 items-center justify-center rounded border border-dashed border-border text-[10px] text-muted-foreground"
                >
                  SAC
                </div>
              )
            }
            return (
              <div
                key={pixel}
                onMouseEnter={() => owner >= 0 && setHoveredKey(owner)}
                onMouseLeave={() => setHoveredKey(null)}
                title={owner >= 0 ? `Pixel ${pixel} ← key ${owner + 1}` : `Pixel ${pixel} is unused`}
                className={[
                  'flex h-9 w-9 flex-col items-center justify-center rounded border text-[10px] leading-tight transition-colors',
                  owner >= 0 ? 'border-primary/40 bg-primary/10 text-primary-soft' : 'border-border/60 bg-background/40 text-muted-foreground',
                  active ? 'ring-2 ring-primary-soft' : '',
                ].join(' ')}
              >
                <span className="font-mono">{pixel}</span>
                <span>{owner >= 0 ? `K${owner + 1}` : '·'}</span>
              </div>
            )
          })}
        </div>
      </div>

      <div className="space-y-1 text-xs">
        {duplicatePixels.length > 0 && (
          <p className="text-destructive">
            Two keys drive pixel {duplicatePixels.join(', ')} — only one of them can light at a time.
          </p>
        )}
        {outOfRange.length > 0 && (
          <p className="text-destructive">
            Pixel above {highestPixel} is outside the fitted strip ({outOfRange.length} key{outOfRange.length > 1 ? 's' : ''}).
          </p>
        )}
        {duplicateNotes.length > 0 && (
          <p className="text-amber-500">Note {duplicateNotes.join(', ')} is used by more than one key — both will send it.</p>
        )}
        {gaps.length > 0 && duplicatePixels.length === 0 && outOfRange.length === 0 && (
          <p className="text-muted-foreground">
            {gaps.length} pixel{gaps.length > 1 ? 's' : ''} unlit: {gaps.slice(0, 8).join(', ')}
            {gaps.length > 8 ? '…' : ''}.
          </p>
        )}
        <p className="text-muted-foreground">
          Notes here override the base note in MIDI Mapping. Pixel 0 is the sacrificial booster and is never assigned.
        </p>
      </div>
    </div>
  )
}

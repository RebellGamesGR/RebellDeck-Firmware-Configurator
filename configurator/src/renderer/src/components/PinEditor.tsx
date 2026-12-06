import { useEffect, useMemo, useState } from 'react'
import { CircuitBoard, Loader2, RefreshCw, RotateCcw, Send, Upload, X } from 'lucide-react'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { cn } from '../lib/utils'
import { configRevision, configRevisionHex, pinTable } from '../lib/config-revision'
import type { Config } from '../lib/default-config'
import {
  ACK_MESSAGES,
  ADC_MAX,
  ADC_MIN,
  PIN_FIELDS,
  PIN_MAX,
  PIN_UNASSIGNED,
  checkPinTable,
  readPinTable,
  sendPinTable,
  type PinField,
} from '../lib/pin-table'

/**
 * The pin assignment editor.
 *
 * It edits the table the deck is *actually* driving, not a copy of the wizard: the
 * values start from the configuration, but what is sent is the live table, and the
 * deck answers with a status rather than the app assuming it worked.
 *
 * Honesty is the point of the two badges. Six white LEDs or the slave's buttons are
 * re-pointed the moment the deck accepts the table. The display, the encoder, the
 * strip and the I2C link are accepted and stored but only take effect after the next
 * flash, because re-initialising those peripherals is the phase this build has not
 * reached yet. Saying so is better than letting a user believe a moved SPI pin did
 * anything.
 */

type Props = {
  config: Config
  /** Write the accepted table back into the configuration, keeping the two in step. */
  onApplyToConfig?: (patch: Partial<Record<string, number>>) => void
  /** Shown in the header when the editor is in a dialog. */
  onClose?: () => void
}

const GROUPS = [...new Set(PIN_FIELDS.map((field) => field.group))]

/** Which configuration switch owns each group, so a fitted set can be told from a
 *  disabled one and the group dimmed. */
function groupEnabled(config: any, group: string): boolean {
  const master = config?.master ?? {}
  const slave = config?.slave ?? {}
  switch (group) {
    case 'Display':
      return master?.display?.enabled === true
    case 'Encoder':
      return master?.encoder?.enabled === true
    case 'Faders (master)':
      return master?.faders?.enabled === true
    case 'Faders (slave)':
      return slave?.faders?.enabled === true
    case 'White LEDs (master)':
      return master?.leds?.enabled === true
    case 'White LEDs (slave)':
      return slave?.leds?.enabled === true
    case 'Buttons (slave)':
      return slave?.buttons?.enabled === true
    case 'Keypad rows':
    case 'Keypad columns':
      return slave?.keypad?.enabled === true
    case 'WS2812 (master)':
      return master?.ws2812?.enabled === true
    case 'WS2812 (slave)':
      return slave?.ws2812?.enabled === true
    default:
      return true
  }
}

function groupBadge(group: string): { text: string; tone: 'live' | 'flash' | 'unused' } {
  const fields = PIN_FIELDS.filter((field) => field.group === group)
  if (fields.every((field) => field.unused)) return { text: 'not driven', tone: 'unused' }
  if (fields.every((field) => field.live)) return { text: 'applies now', tone: 'live' }
  return { text: 'after reflash', tone: 'flash' }
}

function pinOptions(field: PinField): number[] {
  if (field.kind === 'rotation') return [0, 1, 2, 3]
  if (field.kind === 'adc') return [PIN_UNASSIGNED, ADC_MIN, ADC_MIN + 1, ADC_MIN + 2, ADC_MIN + 3]
  return [PIN_UNASSIGNED, ...Array.from({ length: PIN_MAX + 1 }, (_, i) => i)]
}

export function PinEditor({ config, onApplyToConfig, onClose }: Props) {
  const initial = useMemo(() => pinTable(config), [config])
  const revision = useMemo(() => configRevision(config), [config])
  const [table, setTable] = useState<number[]>(initial)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  // Where the values came from. The editor used to start from the configuration and
  // call it "what the deck is driving", which is a lie the moment anything else moved a
  // pin — and then sending looked like it did nothing.
  const [source, setSource] = useState<'config' | 'deck' | 'reading'>('reading')

  const refresh = async () => {
    setSource('reading')
    const outcome = await readPinTable()
    if ('reason' in outcome) {
      setSource('config')
      setResult({ ok: false, text: `${outcome.reason} Showing your configuration instead.` })
      return
    }
    setTable(outcome.table)
    setSource('deck')
    setResult(null)
  }

  useEffect(() => {
    void refresh()
    // Only on open: the dialog mounts this fresh each time it is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const dirty = table.some((value, index) => value !== initial[index])
  const problems = checkPinTable(table, revision, revision)
  const flagged = new Set(problems.flatMap((problem) => problem.fields))

  const setPin = (field: PinField, value: number) => {
    setTable((current) => current.map((pin, index) => (index === field.index ? value : pin)))
    setResult(null)
  }

  const send = async () => {
    setSending(true)
    setResult(null)
    const outcome = await sendPinTable(table, revision)
    setSending(false)
    // `in` rather than `ok ?` : this project compiles with strictNullChecks off, where
    // a boolean literal does not narrow a union.
    if ('reason' in outcome) setResult({ ok: false, text: outcome.reason })
    else setResult({ ok: outcome.status === 0, text: outcome.message })
  }

  const restart = () => {
    setTable(initial)
    setSource('config')
    setResult(null)
  }

  const unassigned = PIN_FIELDS.filter((field) => field.kind !== 'rotation' && table[field.index] === PIN_UNASSIGNED)
  const canApply = !problems.length && unassigned.length === 0 && Boolean(onApplyToConfig)
  const apply = () => {
    if (!onApplyToConfig) return
    const patch: Record<string, number> = {}
    for (const field of PIN_FIELDS) {
      if (field.kind === 'rotation') continue
      patch[field.key] = table[field.index]
    }
    onApplyToConfig(patch)
    setResult({ ok: true, text: 'Written into the configuration. Regenerate to make it survive the next flash.' })
  }

  return (
    <Card className="border-border bg-card shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <CircuitBoard className="h-4 w-4 text-primary-soft" />
            Pin assignment
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="font-mono text-[10px]">
              {configRevisionHex(config)}
            </Badge>
            <Badge
              variant="secondary"
              className={cn(
                'text-[10px]',
                source === 'deck' && 'text-green-500',
                source === 'config' && 'text-amber-500',
              )}
              title={source === 'deck' ? 'Read from the deck itself' : 'The deck did not answer, so these are your configuration values'}
            >
              {source === 'reading' ? 'reading deck…' : source === 'deck' ? 'from deck' : 'from config'}
            </Badge>
            <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={source === 'reading' || sending} title="Ask the deck what it is driving">
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Read
            </Button>
            {dirty && (
              <Badge variant="secondary" className="text-[10px] text-amber-500">
                changed
              </Badge>
            )}
            <Button variant="outline" size="sm" onClick={restart} disabled={!dirty || sending}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              Reset
            </Button>
            <Button variant="outline" size="sm" onClick={apply} disabled={!canApply || sending}>
              <Upload className="mr-1.5 h-3.5 w-3.5" />
              Into config
            </Button>
            <Button size="sm" onClick={send} disabled={sending || problems.length > 0}>
              {sending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1.5 h-3.5 w-3.5" />}
              {sending ? 'Sending…' : 'Send to deck'}
            </Button>
            {onClose && (
              <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close the pin editor">
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">
          What the deck is driving now. A table is checked against the same rules the firmware
          applies — pins 0-{PIN_MAX}, faders on GP{ADC_MIN}-GP{ADC_MAX}, nothing twice on one board —
          and the deck answers with a status instead of the app assuming it worked.
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        {GROUPS.map((group) => {
          const fields = PIN_FIELDS.filter((field) => field.group === group)
          const badge = groupBadge(group)
          const enabled = groupEnabled(config, group)
          return (
            <div key={group} className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{group}</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    'text-[9px] uppercase',
                    badge.tone === 'live' && 'text-green-500',
                    badge.tone === 'flash' && 'text-amber-500',
                    badge.tone === 'unused' && 'text-muted-foreground/70',
                  )}
                >
                  {badge.text}
                </Badge>
                {!enabled && <span className="text-[10px] text-muted-foreground/70">not fitted in the configuration</span>}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {fields.map((field) => {
                  const value = table[field.index]
                  const bad = flagged.has(field.key)
                  return (
                    <label
                      key={field.key}
                      className={cn(
                        'flex items-center gap-1.5 rounded border bg-muted/20 px-1.5 py-1',
                        bad ? 'border-red-500/60' : 'border-border',
                        !enabled && 'opacity-60',
                      )}
                      title={`${group} ${field.label}`}
                    >
                      <span className="font-mono text-[10px] text-muted-foreground">{field.label}</span>
                      <select
                        className="h-6 rounded border border-border bg-background px-1 font-mono text-[11px] tabular-nums text-foreground"
                        value={value}
                        onChange={(event) => setPin(field, Number(event.target.value))}
                        aria-label={`${group} ${field.label} pin`}
                      >
                        {pinOptions(field).map((option) => (
                          <option key={option} value={option}>
                            {option === PIN_UNASSIGNED ? '—' : field.kind === 'rotation' ? option : `GP${option}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  )
                })}
              </div>
            </div>
          )
        })}

        {problems.length > 0 && (
          <div className="space-y-1 rounded border border-red-500/30 bg-red-500/10 p-3">
            {problems.map((problem, index) => (
              <p key={index} className="text-[11px] leading-snug text-red-400">
                {problem.message}
              </p>
            ))}
          </div>
        )}

        {result && (
          <div
            className={cn(
              'rounded border p-3 text-[11px] leading-snug',
              result.ok ? 'border-green-500/30 bg-green-500/10 text-green-500' : 'border-amber-500/30 bg-amber-500/10 text-amber-500',
            )}
          >
            {result.text}
            {!result.ok && result.text.includes('no answer') && (
              <span className="text-muted-foreground">
                {' '}
                The deck may still have applied it — check the lamp test below before re-sending.
              </span>
            )}
          </div>
        )}

        <p className="text-[10px] leading-snug text-muted-foreground/80">
          {ACK_MESSAGES[0]} Unassigned pins are a runtime setting only: the configuration needs a pin for every fitted
          component, so “Into config” waits until nothing is left unassigned.
        </p>
      </CardContent>
    </Card>
  )
}

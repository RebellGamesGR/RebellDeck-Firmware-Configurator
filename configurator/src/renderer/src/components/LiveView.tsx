import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Loader2, Play, Square } from 'lucide-react'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { cn } from '../lib/utils'
import { startLiveView, LAMP_TEST_MASK, type DeckSnapshot, type LiveViewSession } from '../lib/live-view'
import { PinEditor } from './PinEditor'
import type { Config } from '../lib/default-config'

/**
 * What the deck sees, not what it sent.
 *
 * The wizard knows what a build *should* send. Only the board knows which switch
 * it actually read, which fader it is actually reading, and which LED it is
 * actually driving — and when a key lights its LED but never sends its note, those
 * two answers differ. That difference is the whole reason this panel exists, so
 * every value here comes from the deck, including the ones the app could have
 * guessed.
 */

type Status = 'idle' | 'starting' | 'listening' | 'error'

const HOLD_MS = 260

function Pad({ label, on }: { label: string; on: boolean }) {
  return (
    <div
      className={cn(
        'flex h-9 items-center justify-center rounded border text-[11px] font-mono tabular-nums transition-colors',
        on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-muted/20 text-muted-foreground'
      )}
      aria-pressed={on}
      role="img"
      aria-label={`${label} ${on ? 'pressed' : 'released'}`}
    >
      {label}
    </div>
  )
}

function Dot({ on, label }: { on: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <span
        className={cn('h-2 w-2 rounded-full border', on ? 'border-green-500 bg-green-500' : 'border-border bg-muted')}
        aria-hidden
      />
      {label}
    </span>
  )
}

function Fader({ index, value, valid }: { index: number; value: number; valid: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-6 shrink-0 font-mono text-[11px] text-muted-foreground">F{index + 1}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full transition-[width] duration-75', valid ? 'bg-primary-soft' : 'bg-muted')}
          style={{ width: `${valid ? Math.round((value / 127) * 100) : 0}%` }}
        />
      </div>
      <span className="w-10 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
        {valid ? value : '—'}
      </span>
    </div>
  )
}

export function LiveView({
  config,
  onApplyPins,
}: {
  /** Passed in so the pin editor can start from what the configuration says. */
  config?: Config
  onApplyPins?: (patch: Record<string, number>) => void
} = {}) {
  const [status, setStatus] = useState<Status>('idle')
  const [failure, setFailure] = useState<{ reason: string; detail?: string } | null>(null)
  const [device, setDevice] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState<DeckSnapshot | null>(null)
  const [turns, setTurns] = useState(0)
  const [lost, setLost] = useState(0)
  const [, redraw] = useState(0)

  const session = useRef<LiveViewSession | null>(null)
  const lastAt = useRef(0)
  const openedAt = useRef(0)
  const lastSeq = useRef<number | null>(null)
  const mounted = useRef(true)

  const begin = useCallback(async () => {
    session.current?.stop()
    session.current = null
    lastSeq.current = null
    lastAt.current = 0
    setFailure(null)
    setSnapshot(null)
    setLost(0)
    setTurns(0)
    setStatus('starting')

    const result = await startLiveView({
      onOpen: ({ device: name }) => {
        if (!mounted.current) return
        openedAt.current = Date.now()
        setDevice(name)
        setStatus('listening')
      },
      onSnapshot: (next) => {
        if (!mounted.current) return
        lastAt.current = Date.now()
        const previous = lastSeq.current
        if (previous !== null) {
          const gap = (next.seq - previous + 128) % 128
          if (gap !== 1) setLost((count) => count + (gap === 0 ? 1 : gap - 1))
        }
        lastSeq.current = next.seq
        setSnapshot(next)
        setTurns((total) => total + next.encoderDelta)
      },
    })

    if (!mounted.current) {
      if (result.ok) result.session.stop()
      return
    }
    // strictNullChecks is off here, so `if (!result.ok)` does not narrow; the
    // discriminant has to be tested with `in` (see the 1.9.x pitfall list).
    if ('reason' in result) {
      setStatus('error')
      setFailure({ reason: result.reason, detail: result.detail })
      return
    }
    session.current = result.session
  }, [])

  useEffect(() => {
    mounted.current = true
    begin()
    const timer = setInterval(() => redraw((n) => n + 1), HOLD_MS)
    return () => {
      mounted.current = false
      clearInterval(timer)
      session.current?.stop()
      session.current = null
    }
  }, [begin])

  const stop = () => {
    session.current?.stop()
    session.current = null
    setStatus('idle')
    setSnapshot(null)
    lastSeq.current = null
    setLampMask(null)
  }

  // Lamp test: a mask while one is being held, null when the deck is in charge.
  const [lampMask, setLampMask] = useState<number | null>(null)

  useEffect(() => {
    if (lampMask === null) return
    // The deck holds the pattern only inside its lease, so the panel re-sends it
    // the way it re-sends the stream itself. Closing the panel puts the lamps
    // back under the normal mapping.
    const send = () => session.current?.lampTest(lampMask)
    send()
    const timer = setInterval(send, 500)
    return () => clearInterval(timer)
  }, [lampMask])

  const chooseLamp = (mask: number | null) => {
    if (mask === null) session.current?.lampTest(0)
    setLampMask(mask)
  }

  const age = lastAt.current ? Date.now() - lastAt.current : null
  // A port that is open and asked, with no report: either the deck has no live
  // view (contract 1) or it is not reaching this app. Silence has to say so.
  const stalled =
    status === 'listening' && (age === null ? Date.now() - openedAt.current > 2500 : age > 1200)

  const keypad = snapshot?.keypad ?? Array(16).fill(false)
  const buttons = snapshot?.buttons ?? Array(6).fill(false)
  const faders = snapshot?.faders ?? Array(6).fill(0)
  const faderValid = snapshot?.faderValid ?? Array(6).fill(false)
  const leds = snapshot?.leds ?? Array(6).fill(false)
  const flags = snapshot?.flags

  return (
    <div className="space-y-4">
      <Card className="border-border bg-card shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Activity className={cn('h-4 w-4', status === 'listening' ? 'text-green-500' : 'text-primary-soft')} />
              Deck input monitor
            </CardTitle>
            <div className="flex items-center gap-2">
              {status === 'listening' && (
                <Badge variant="secondary" className="text-[10px]">
                  {age === null ? 'waiting' : `${(age / 1000).toFixed(1)} s ago`}
                </Badge>
              )}
              {lost > 0 && (
                <Badge variant="secondary" className="text-[10px] text-amber-500">
                  lost {lost}
                </Badge>
              )}
              {status === 'listening' ? (
                <Button variant="outline" size="sm" onClick={stop}>
                  <Square className="mr-1.5 h-3.5 w-3.5" />
                  Stop
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={begin} disabled={status === 'starting'}>
                  {status === 'starting' ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {status === 'starting' ? 'Opening…' : 'Listen'}
                </Button>
              )}
            </div>
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            The deck reports its own switches, faders and LEDs ten times a second while this panel is open.
            {device ? ` Listening on ${device}.` : ''}
          </p>
        </CardHeader>

        <CardContent className="space-y-3">
          {status === 'error' && failure && (
            <div className="space-y-1 rounded border border-amber-500/30 bg-amber-500/10 p-3">
              <p className="text-[11px] leading-snug text-amber-500">{failure.reason}</p>
              {failure.detail && <p className="break-words font-mono text-[10px] leading-snug text-muted-foreground">{failure.detail}</p>}
            </div>
          )}

          {stalled && (
            <div className="space-y-1 rounded border border-border bg-muted/20 p-3">
              <p className="text-[11px] leading-snug text-amber-500">The port is open and the deck is being asked, but nothing has arrived.</p>
              <p className="text-[10px] leading-snug text-muted-foreground">
                Firmware built before contract 2 has no live view. Read the deck on Build &amp; Flash: if it reports contract v1, rebuild and flash it from this app.
              </p>
            </div>
          )}

          {!snapshot && status !== 'error' && !stalled && (
            <p className="text-[11px] text-muted-foreground">
              {status === 'starting' ? 'Opening the MIDI port…' : 'Waiting for the first report…'}
            </p>
          )}
        </CardContent>
      </Card>

      {config && (
        <PinEditor config={config} onApplyToConfig={onApplyPins} />
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Keypad</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-4 gap-1.5">
              {keypad.map((on: boolean, index: number) => (
                <Pad key={index} label={`K${index + 1}`} on={on} />
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Strip buttons</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-6 gap-1.5">
              {buttons.map((on: boolean, index: number) => (
                <Pad key={index} label={`B${index + 1}`} on={on} />
              ))}
            </div>
            <div className="flex flex-wrap gap-3 pt-1">
              {leds.map((on: boolean, index: number) => (
                <Dot key={index} on={on} label={`L${index + 1}`} />
              ))}
            </div>
            <p className="text-[10px] leading-snug text-muted-foreground">LEDs as the deck is driving them, not as the host asked.</p>
            {/* The six white LEDs mirror fader-mute state, so a carrier with no
                faders can never demonstrate them. This asks the deck to drive the
                outputs directly; it holds the pattern only inside its lease. */}
            {flags?.lampTest ? (
              <div className="flex flex-wrap items-center gap-1 border-t border-border/60 pt-2">
                <span className="mr-1 text-[10px] uppercase tracking-wider text-muted-foreground">Lamp test</span>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <button
                    key={index}
                    type="button"
                    aria-pressed={lampMask === 1 << index}
                    aria-label={`Light LED ${index + 1}`}
                    onClick={() => chooseLamp(lampMask === 1 << index ? null : 1 << index)}
                    className={cn(
                      'h-6 min-w-[26px] rounded border px-1 text-[11px] tabular-nums transition-colors',
                      lampMask === 1 << index
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border/70 text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                    )}
                  >
                    {index + 1}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={lampMask === LAMP_TEST_MASK}
                  onClick={() => chooseLamp(lampMask === LAMP_TEST_MASK ? null : LAMP_TEST_MASK)}
                  className={cn(
                    'h-6 rounded border px-1.5 text-[11px] transition-colors',
                    lampMask === LAMP_TEST_MASK
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border/70 text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                  )}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => chooseLamp(null)}
                  disabled={lampMask === null}
                  className="h-6 rounded border border-border/70 px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:opacity-40"
                >
                  Off
                </button>
              </div>
            ) : (
              snapshot && (
                <p className="border-t border-border/60 pt-2 text-[10px] leading-snug text-amber-500">
                  This deck predates the lamp test, so the LEDs can only be proved by pressing things.
                </p>
              )
            )}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm md:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Faders &amp; encoder</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2 sm:gap-x-6">
              {faders.map((value: number, index: number) => (
                <Fader key={index} index={index} value={value} valid={faderValid[index]} />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 pt-2">
              <span className="text-[11px] text-muted-foreground">encoder</span>
              <span className="font-mono text-xs tabular-nums">{snapshot ? turns : 0} detents since start</span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {snapshot ? (snapshot.encoderDelta > 0 ? `+${snapshot.encoderDelta}` : snapshot.encoderDelta) : 0} last report
              </span>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm md:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Deck state</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-x-5 gap-y-1.5">
              <Dot on={!!flags?.slaveOnline} label="slave board" />
              <Dot on={!!flags?.encoder} label="encoder fitted" />
              <Dot on={!!flags?.obsLink} label="OBS link" />
              <Dot on={!!flags?.menuOpen} label="menu open" />
              <Dot on={!!flags?.selfTest} label="self-test" />
              <Dot on={!!flags?.screenBlanked} label="screen blanked" />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

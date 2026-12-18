import React, { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Loader2, Radio, Wifi } from 'lucide-react'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { cn } from '../lib/utils'
import { TRANSPORT_DESCRIPTIONS, TRANSPORT_LABELS, type TransportInfo, type TransportMode } from '../../../shared/obs-transport'

/**
 * A0 — the first-run question.
 *
 * Nothing is guessed: a fresh install opens with neither card picked and Continue
 * disabled, an existing 2.x install opens with MIDI pre-answered, and an
 * unanswered question is asked again next launch. "Remember this" is opt-in
 * because the default is to keep asking rather than to silently hold a choice.
 * The same switch lives in Deck Settings for later.
 */
export function FirstRunDialog({
  info,
  onConfirm,
}: {
  info: TransportInfo
  onConfirm: (mode: TransportMode, remember: boolean) => Promise<void> | void
}) {
  const [selected, setSelected] = useState<TransportMode | null>(info.decision.preselected)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)

  const reasonLine =
    info.decision.reason === 'existing-install'
      ? 'This installation already has a setup from 2.8, so MIDI is pre-answered. Confirm it, or switch to WebSocket.'
      : info.decision.reason === 'not-remembered'
        ? 'You chose this last time without asking the app to remember it. Confirm it, or change it.'
        : 'A new installation. Pick how the deck should reach OBS — this is not chosen for you.'

  const twoDrivers = selected === 'websocket' && info.pluginInstalled

  const confirm = async () => {
    if (!selected) return
    setBusy(true)
    try {
      await onConfirm(selected, remember)
    } finally {
      setBusy(false)
    }
  }

  const Card = ({ mode, icon: Icon, tag }: { mode: TransportMode; icon: React.ComponentType<{ className?: string }>; tag: string }) => {
    const active = selected === mode
    return (
      <button
        type="button"
        role="radio"
        aria-checked={active}
        onClick={() => setSelected(mode)}
        className={cn(
          'flex w-full flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors',
          active ? 'border-primary bg-primary/10 ring-1 ring-primary/40' : 'border-border bg-card/40 hover:border-border hover:bg-accent/40',
        )}
      >
        <span className="flex items-center gap-2">
          <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-primary-soft' : 'text-muted-foreground')} />
          <span className="text-sm font-semibold">{TRANSPORT_LABELS[mode]}</span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className="rounded border border-border/70 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{tag}</span>
            {active ? <Check className="h-4 w-4 text-primary-soft" /> : null}
          </span>
        </span>
        <span className="text-xs leading-relaxed text-muted-foreground">{TRANSPORT_DESCRIPTIONS[mode]}</span>
      </button>
    )
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Choose how the deck reaches OBS"
    >
      <div className="w-full max-w-2xl rounded-xl border border-border bg-card shadow-2xl">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3">
          <Radio className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold">How should the deck reach OBS?</h2>
        </div>

        <div className="space-y-4 px-5 py-4">
          <p className="text-xs leading-relaxed text-muted-foreground">{reasonLine}</p>

          <div role="radiogroup" aria-label="OBS transport" className="grid gap-2 sm:grid-cols-2">
            <Card mode="midi" icon={Radio} tag="existing setup" />
            <Card mode="websocket" icon={Wifi} tag="no plugin" />
          </div>

          {twoDrivers ? (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] leading-relaxed">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
              <div>
                <p className="font-medium text-foreground">Two drivers are installed</p>
                <p className="text-muted-foreground">
                  obs-midi-mg is installed in OBS{info.pluginPath ? ` (${info.pluginPath})` : ''}. If it keeps answering the RebellDeck
                  while the app drives it over WebSocket, the two fight and the lamps flicker between them. One driver at a time: with
                  WebSocket selected here, switch the RebellDeck device off in obs-midi-mg so it stops answering — the plugin can stay
                  installed.
                </p>
              </div>
            </div>
          ) : null}

          <label className="flex items-start gap-2.5 rounded-lg border border-border/70 bg-muted/30 p-3">
            <Checkbox checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} className="mt-0.5" />
            <span className="space-y-0.5">
              <span className="block text-xs font-medium">Remember this choice</span>
              <span className="block text-[11px] leading-snug text-muted-foreground">
                Without this the app asks again next time it starts. Either way it can be changed later in Deck Settings.
              </span>
            </span>
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-3">
          <span className="text-[11px] text-muted-foreground">Saved in the app, not on the deck.</span>
          <Button size="sm" onClick={() => void confirm()} disabled={!selected || busy}>
            {busy ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}
            Continue
          </Button>
        </div>
      </div>
    </div>
  )
}

export default FirstRunDialog

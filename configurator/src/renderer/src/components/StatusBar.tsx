import { AlertTriangle, CheckCircle2, Cpu, CircleDot } from 'lucide-react'
import { cn } from '../lib/utils'
import { TRANSPORT_LABELS, type ObsSnapshot, type TransportInfo } from '../../../shared/obs-transport'
import type { DeviceReportState } from './DeviceReport'

/**
 * U2 — the status bar: what the app knows, before the user asks.
 *
 * Four facts, always visible at the bottom of the window: the version, the OBS
 * link (and transport), the deck on USB (its firmware, from the identity read), and
 * whether the configuration is valid — clickable, jumping to the banner that says
 * what is wrong. The same strings the tray menu uses.
 */

type ValidationLike = { status: 'idle' | 'checking' | 'ok' | 'error' | 'unavailable'; message: string }

export function StatusBar({
  version,
  snapshot,
  transport,
  deckInput,
  deviceState,
  validation,
  onJumpValidation,
}: {
  version: string | null
  snapshot: ObsSnapshot | null
  transport: TransportInfo | null
  deckInput: { ports: string[]; reason: string | null } | null
  deviceState: DeviceReportState
  validation: ValidationLike
  onJumpValidation: () => void
}) {
  const connected = snapshot?.connection?.phase === 'connected'
  const effective = transport?.effective ?? transport?.transport ?? null
  const obsText = connected
    ? `${snapshot?.obs ? `OBS ${snapshot.obs.version} · ` : 'OBS connected · '}${effective ? TRANSPORT_LABELS[effective] : 'no transport chosen'}`
    : snapshot?.connection?.phase === 'identifying' || snapshot?.connection?.phase === 'reconnecting'
      ? 'OBS connecting…'
      : 'OBS not connected'

  const deckText =
    deviceState.status === 'ready'
      ? `${deviceState.device || 'Deck'} · firmware ${deviceState.report.firmware}`
      : deviceState.status === 'reading'
        ? 'Deck: reading…'
        : deviceState.status === 'error'
          ? 'Deck: no answer'
          : deckInput?.ports?.length
            ? `${deckInput.ports.join(', ')} on MIDI`
            : 'Deck: not checked'

  return (
    <footer
      aria-label="Status"
      data-testid="status-bar"
      className="flex h-6 shrink-0 items-center gap-4 border-t border-border bg-card/70 px-3 text-[11px] text-muted-foreground"
    >
      <span className="font-medium text-foreground">RebellDeck {version || ''}</span>
      <span className="inline-flex items-center gap-1.5" data-testid="status-obs">
        <CircleDot className={cn('h-3 w-3', connected ? 'text-emerald-500' : 'text-amber-500')} />
        <span className="truncate">{obsText}</span>
      </span>
      <span className="inline-flex items-center gap-1.5" data-testid="status-deck">
        <Cpu className="h-3 w-3" />
        <span className="truncate">{deckText}</span>
      </span>
      <button
        type="button"
        onClick={onJumpValidation}
        data-testid="status-validation"
        title={validation.message || 'Configuration validation'}
        className={cn(
          'ml-auto inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 transition-colors',
          validation.status === 'error'
            ? 'text-red-400 hover:bg-red-500/10'
            : validation.status === 'ok'
              ? 'text-emerald-500'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
        )}
      >
        {validation.status === 'error' ? (
          <>
            <AlertTriangle className="h-3 w-3" />
            Configuration invalid — click to see
          </>
        ) : validation.status === 'ok' ? (
          <>
            <CheckCircle2 className="h-3 w-3" />
            Configuration valid
          </>
        ) : validation.status === 'checking' ? (
          'Checking configuration…'
        ) : validation.status === 'unavailable' ? (
          'Validation unavailable'
        ) : (
          'Not checked yet'
        )}
      </button>
    </footer>
  )
}

export default StatusBar

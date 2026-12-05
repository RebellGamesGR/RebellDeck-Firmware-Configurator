import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Loader2, Plug } from 'lucide-react'
import type { DeviceReport as Report } from '../lib/device-report'

export type DeviceReportState =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'error'; message: string; detail?: string }
  | { status: 'ready'; report: Report; device: string; expected: string | null; expectedError?: string | null }

/**
 * Ask the connected deck what it is running and compare it with the configuration
 * on screen. The comparison is the point: a board compiled from a different config
 * behaves differently, and until now the only way to find out was to notice.
 */
export function DeviceReport({ state, onRead, appContract }: { state: DeviceReportState; onRead: () => void; appContract?: number }) {
  const busy = state.status === 'reading'

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium">Connected deck</p>
          <p className="text-[11px] leading-snug text-muted-foreground">
            Reads the firmware version and config revision over USB MIDI.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onRead} disabled={busy} className="shrink-0">
          {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Plug className="mr-1.5 h-3.5 w-3.5" />}
          {busy ? 'Asking…' : 'Read deck'}
        </Button>
      </div>

      {state.status === 'error' && (
        <div className="space-y-1">
          <p className="text-[11px] leading-snug text-amber-500">{state.message}</p>
          {state.detail && <p className="break-words font-mono text-[10px] leading-snug text-muted-foreground">{state.detail}</p>}
        </div>
      )}

      {state.status === 'ready' && (
        <div className="space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="text-[10px]">
              firmware {state.report.firmware}
            </Badge>
            <Badge variant="secondary" className="text-[10px]">
              contract v{state.report.contract}
            </Badge>
            <Badge variant="secondary" className="font-mono text-[10px]">
              revision {state.report.revisionHex}
            </Badge>
            <span className="truncate text-[10px] text-muted-foreground">{state.device}</span>
          </div>

          {state.expected ? (
            <p className={`text-[11px] leading-snug ${state.expected === state.report.revisionHex ? 'text-green-500' : 'text-amber-500'}`}>
              {state.expected === state.report.revisionHex
                ? 'The board was built from this configuration.'
                : `The board was built from a different configuration (this one is ${state.expected}). Reflash to align it.`}
            </p>
          ) : (
            <div className="space-y-1">
              <p className="text-[11px] leading-snug text-muted-foreground">
                This configuration has no revision yet — fix any validation error, then read again.
              </p>
              {state.expectedError && (
                <p className="text-[10px] leading-snug text-amber-500">{state.expectedError}</p>
              )}
            </div>
          )}

          {state.report.missing.length > 0 ? (
            <p className="text-[11px] leading-snug text-amber-500">
              Compiled without: {state.report.missing.join(', ')}.
            </p>
          ) : (
            <p className="text-[11px] leading-snug text-muted-foreground">All nine behavioural features are compiled in.</p>
          )}

          {/* A deck older than the app is not broken, but it cannot do the new
              things — and the live view is the first of them. Say it here, where
              the version was just read, rather than leaving the panel silent. */}
          {appContract && state.report.contract < appContract && (
            <p className="text-[11px] leading-snug text-amber-500">
              This deck speaks contract {state.report.contract}; the app speaks {appContract}. Rebuild and flash it
              from this app to get the live view.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

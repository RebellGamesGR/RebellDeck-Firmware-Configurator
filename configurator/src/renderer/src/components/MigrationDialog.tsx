import React, { useState } from 'react'
import { ArrowRight, Check, Loader2 } from 'lucide-react'
import { Button } from './ui/button'
import { platform } from '../lib/platform'

/**
 * v4 migration from the Electron app.
 *
 * Shown once, on the Tauri shell, when the Electron profile exists on this machine
 * and no import or dismissal has been recorded yet. Import copies the mapping file,
 * the transport choice and the zoom into the new app, and seeds the renderer's
 * localStorage with the deck configuration read from the old profile's LevelDB —
 * the old app is never modified. Nothing happens unless the user clicks Import.
 */
export function MigrationDialog({ info, onDone }: { info: any; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const lines: string[] = []
  if (info.configName) lines.push(`Configuration “${info.configName}”${info.architecture ? ` (${info.architecture})` : ''}`)
  if (info.obsBindings) lines.push(`${info.obsBindings} OBS bindings`)
  if (info.transport) lines.push(`Transport: ${info.transport === 'websocket' ? 'OBS WebSocket' : 'MIDI (obs-midi-mg)'}`)
  if (info.zoomPercent) lines.push(`Zoom: ${info.zoomPercent}%`)

  const runImport = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await platform.migration.import()
      if (!result || !result.ok || !result.config) {
        setError('The configuration could not be read from the previous app. You can set it up here instead.')
        setBusy(false)
        return
      }
      localStorage.setItem('rebelldeck.config', result.config)
      if (result.zoomPercent) {
        try {
          await platform.ui.setZoom(result.zoomPercent)
        } catch {
          /* zoom is optional */
        }
      }
      window.location.reload()
    } catch (e: any) {
      setError(String(e?.message || e))
      setBusy(false)
    }
  }

  const dismiss = async () => {
    try {
      await platform.migration.dismiss()
    } catch {
      /* the marker is best-effort */
    }
    onDone()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Import your setup" data-testid="migration-dialog">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-2xl">
        <h2 className="text-base font-semibold">Bring over your setup?</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          A RebellDeck setup from the previous app was found on this PC. Importing it means nothing has to be rebuilt by hand.
        </p>
        {lines.length ? (
          <ul className="mt-3 space-y-1 rounded-lg border border-border/60 bg-background/40 p-3 text-sm" data-testid="migration-found">
            {lines.map((line) => (
              <li key={line} className="flex items-center gap-2">
                <Check className="h-3.5 w-3.5 text-primary" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
        <p className="mt-3 text-xs text-muted-foreground">Nothing in the old app is changed. After importing you can uninstall it from Windows Settings.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={dismiss} disabled={busy} data-testid="migration-dismiss">
            Start fresh
          </Button>
          <Button onClick={runImport} disabled={busy} data-testid="migration-import">
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-1.5 h-4 w-4" />}
            Import my setup
          </Button>
        </div>
      </div>
    </div>
  )
}

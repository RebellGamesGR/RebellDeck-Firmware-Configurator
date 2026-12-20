import { platform } from '../lib/platform'
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw, X } from 'lucide-react'
import { Button } from './ui/button'
import { cn } from '../lib/utils'

/**
 * About, in the only sense this app needs: the version it is running, and whether
 * a newer one exists.
 *
 * Nothing here is code-signed, and saying so is part of the feature. The first
 * install meets SmartScreen because there is no certificate; the updates that
 * follow are verified by the update signing key (minisign, in tauri-latest.json),
 * not by a publisher. A dialog that implied otherwise would be lying about the
 * one thing the user is deciding.
 *
 * The main process owns the update state and publishes it; this only renders the
 * latest thing it said, so a check started from the menu and one started here can
 * never disagree.
 */

type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current'; version: string }
  | { status: 'available'; version: string }
  | { status: 'downloading'; percent: number }
  | { status: 'ready'; version: string }
  | { status: 'restarting' }
  | { status: 'error'; message: string }

export function UpdateDialog({ version, onClose }: { version: string | null; onClose: () => void }) {
  const [state, setState] = useState<UpdateState>({ status: 'idle' })
  const [busy, setBusy] = useState(false)
  // 3.0 ships stable on Windows and Linux; the macOS build is marked beta in the About
  // dialog because it is unsigned and has not yet been verified on Apple hardware.
  const [macBeta, setMacBeta] = useState(false)
  useEffect(() => {
    let live = true
    try {
      platform.app
        .getPaths()
        .then((paths: any) => live && setMacBeta(paths?.platform === 'darwin'))
        .catch(() => {})
    } catch {
      /* no bridge: no badge */
    }
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    let live = true
    // A renderer built against an older preload has no `update` group; the dialog
    // then simply has nothing to say rather than throwing on open.
    try {
      platform.update.state().then((next: UpdateState) => live && setState(next)).catch(() => {})
      platform.update.onState((next: UpdateState) => live && setState(next))
    } catch {
      /* no bridge: idle */
    }
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const check = useCallback(async () => {
    setBusy(true)
    try {
      setState(await platform.update.check())
    } catch (error: any) {
      setState({ status: 'error', message: String(error?.message || error) })
    } finally {
      setBusy(false)
    }
  }, [])

  const download = useCallback(async () => {
    setBusy(true)
    try {
      await platform.update.download()
    } catch (error: any) {
      setState({ status: 'error', message: String(error?.message || error) })
    } finally {
      setBusy(false)
    }
  }, [])

  const body = () => {
    switch (state.status) {
      case 'checking':
        return (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Checking GitHub for a newer build…
          </p>
        )
      case 'current':
        return (
          <p className="flex items-start gap-2 text-sm text-green-500">
            <CheckCircle2 className="mt-px h-4 w-4 shrink-0" />
            <span>You are running the newest build. Nothing to install.</span>
          </p>
        )
      case 'available':
        return (
          <div className="space-y-3">
            <p className="text-sm">
              Version <span className="font-mono text-foreground">{state.version}</span> is available.
            </p>
            <Button onClick={download} disabled={busy} className="w-full">
              {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
              Download the update
            </Button>
            <p className="text-[11px] leading-snug text-muted-foreground">
              Downloads in the background; nothing installs until you choose to restart.
            </p>
          </div>
        )
      case 'downloading':
        return (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Downloading… {state.percent}%</p>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${state.percent}%` }} />
            </div>
          </div>
        )
      case 'ready':
        return (
          <div className="space-y-3">
            <p className="flex items-start gap-2 text-sm text-green-500">
              <CheckCircle2 className="mt-px h-4 w-4 shrink-0" />
              <span>Version {state.version} is downloaded. It installs when you restart.</span>
            </p>
            <Button
              onClick={async () => {
                setBusy(true)
                try {
                  await platform.update.install()
                } catch (error: any) {
                  setState({ status: 'error', message: String(error?.message || error) })
                } finally {
                  setBusy(false)
                }
              }}
              disabled={busy}
              className="w-full"
            >
              Restart and install
            </Button>
          </div>
        )
      case 'restarting':
        return (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Restarting into the new version…
          </p>
        )
      case 'error':
        return (
          <p className="flex items-start gap-2 text-sm text-amber-500">
            <AlertTriangle className="mt-px h-4 w-4 shrink-0" />
            <span className="break-words">{state.message}</span>
          </p>
        )
      default:
        return (
          <p className="text-sm text-muted-foreground">
            Check GitHub for a newer build. Nothing is downloaded until you ask.
          </p>
        )
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-6"
      role="dialog"
      aria-modal="true"
      aria-label="About RebellDeck Configurator"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-[460px] rounded-lg border border-border bg-card p-5 shadow-2xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-sm font-semibold">RebellDeck Configurator</h2>
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              {version || 'version unknown'}
              {macBeta && (
                <span
                  className="ml-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px align-middle font-sans text-[10px] font-medium text-amber-500"
                  title="The macOS build is beta: unsigned and not yet verified on Apple hardware."
                >
                  macOS beta
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-md border border-border/60 bg-background/40 p-3">{body()}</div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <Button variant="outline" size="sm" onClick={check} disabled={busy || state.status === 'downloading'}>
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', (busy || state.status === 'checking') && 'animate-spin')} />
            Check for updates
          </Button>
          <span className="text-right text-[10px] leading-snug text-muted-foreground">
            Not code-signed: the first install meets SmartScreen on Windows.
            <br />
            Updates are verified with the update signing key.
          </span>
        </div>
      </div>
    </div>
  )
}

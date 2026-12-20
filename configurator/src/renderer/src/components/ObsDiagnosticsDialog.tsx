import { platform } from '../lib/platform'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, CircleDot, Database, Loader2, PlugZap, Radio, RefreshCw, Search, X } from 'lucide-react'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { cn } from '../lib/utils'
import {
  TRANSPORT_LABELS,
  settleParityVerify,
  type ObsSnapshot,
  type TransportInfo,
} from '../../../shared/obs-transport'
import type { BridgeStatus, FeedbackStatus } from '../../../shared/obs-mapping'

/**
 * A1's deliverable: the OBS link diagnostics.
 *
 * Everything on this panel comes from the main process's own connection — the
 * same one the bridge will use — and from OBS's answers, not from a mock:
 * the OBS and obs-websocket versions, how many scenes and sources OBS reports,
 * and the request types GetVersion says this OBS supports. The last one also
 * settles the VERIFY rows in docs/PLUGIN-PARITY.md at run time, so the panel
 * shows that verdict next to the list it was derived from.
 */

function bytesAgo(at: number): string {
  if (!at) return 'never'
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (seconds < 2) return 'just now'
  if (seconds < 60) return `${seconds} s ago`
  const minutes = Math.round(seconds / 60)
  return `${minutes} min ago`
}

function Row({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
      <span className={cn('min-w-0 break-words text-right text-[11px] text-foreground', mono && 'font-mono')}>{value}</span>
    </div>
  )
}

function Section({ title, icon: Icon, children }: { title: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border/70 bg-card/40 p-3">
      <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {title}
      </h3>
      {children}
    </section>
  )
}

function StatusPill({ snapshot }: { snapshot: ObsSnapshot | null }) {
  const phase = snapshot?.connection.phase ?? 'idle'
  const tone =
    phase === 'connected'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
      : phase === 'connecting' || phase === 'identifying' || phase === 'reconnecting'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-500'
        : 'border-border bg-muted/40 text-muted-foreground'
  const label =
    phase === 'connected'
      ? 'Connected'
      : phase === 'identifying'
        ? 'Identified'
        : phase === 'connecting'
          ? 'Connecting'
          : phase === 'reconnecting'
            ? 'Reconnecting'
            : phase === 'unavailable'
              ? 'Not connectable'
              : 'Not connected'
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium', tone)} data-obs-phase={phase}>
      <CircleDot className="h-3 w-3" />
      {label}
    </span>
  )
}

/** U1 — the diagnostics content itself, without the modal frame, rendered on the OBS page.
 *  `active` gates the status fetch and subscription (the dialog passes its `open`). */
export function ObsDiagnosticsPanel({ transport, active = true }: { transport: TransportInfo | null; active?: boolean }) {
  const [snapshot, setSnapshot] = useState<ObsSnapshot | null>(null)
  const [bridge, setBridge] = useState<BridgeStatus | null>(null)
  const [feedback, setFeedback] = useState<FeedbackStatus | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState('')

  const pull = useCallback(async () => {
    try {
      const current = await platform.obs.status()
      if (current) setSnapshot(current)
      const status = await platform.bridge.status()
      if (status) setBridge(status)
      const fb = await platform.feedback.status()
      if (fb) setFeedback(fb)
    } catch {
      /* older preload: the panel stays empty rather than throwing */
    }
  }, [])

  useEffect(() => {
    if (!active) return
    void pull()
    let off: (() => void) | null = null
    try {
      off = platform.obs.onStatus((next) => setSnapshot(next)) ?? null
    } catch {
      /* no bridge */
    }
    return () => {
      if (off) off()
    }
  }, [active, pull])

  const refresh = async () => {
    setRefreshing(true)
    try {
      const next = await platform.obs.refresh()
      if (next) setSnapshot(next)
    } catch {
      /* keep what is on screen */
    } finally {
      await pull()
      setRefreshing(false)
    }
  }

  const requests = snapshot?.obs?.availableRequests ?? []
  const filtered = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    const sorted = [...requests].sort((a, b) => a.localeCompare(b))
    return needle ? sorted.filter((name) => name.toLowerCase().includes(needle)) : sorted
  }, [requests, filter])

  const parity = useMemo(() => settleParityVerify(snapshot?.obs ? requests : null), [snapshot?.obs, requests.length])
  const eventCounts = useMemo(() => {
    const entries = Object.entries(snapshot?.events.counts ?? {})
    entries.sort((a, b) => b[1] - a[1])
    return entries.slice(0, 8)
  }, [snapshot?.events.counts])

  const connection = snapshot?.connection
  const discovery = snapshot?.discovery
  const obs = snapshot?.obs
  const scenes = snapshot?.scenes
  const sources = snapshot?.sources
  const guidance = connection?.guidance ?? discovery?.guidance ?? null

  return (
    <div className="space-y-3" data-obs-diagnostics>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <StatusPill snapshot={snapshot} />
          {snapshot?.stale ? (
            <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-500">
              stale — showing the last session
            </span>
          ) : null}
        </div>
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={refreshing}>
          {refreshing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
          Reconnect
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground" data-obs-detail>
            {connection?.detail || 'No status yet.'}
          </p>

          {guidance ? (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3" role="status">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
              <div className="space-y-1">
                <p className="text-xs font-medium text-foreground">{guidance.title}</p>
                <ol className="list-decimal space-y-0.5 pl-4 text-[11px] leading-relaxed text-muted-foreground">
                  {guidance.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            <Section title="Transport in use" icon={Radio}>
              <Row
                label="Mode"
                value={
                  transport?.effective
                    ? TRANSPORT_LABELS[transport.effective]
                    : transport?.transport
                      ? TRANSPORT_LABELS[transport.transport]
                      : 'Not chosen yet'
                }
                data-testid="transport-mode"
              />
              <Row
                label="Choice stored"
                value={
                  transport
                    ? transport.transport
                      ? `${TRANSPORT_LABELS[transport.transport]}${transport.remembered ? ', remembered' : ', not remembered — asked again next launch'}`
                      : transport.existingInstall
                        ? 'Not answered yet — pre-answered as MIDI'
                        : 'Not answered yet'
                    : '—'
                }
              />
              <Row
                label="obs-midi-mg plugin"
                value={
                  discovery?.pluginInstalled || transport?.pluginInstalled
                    ? `installed — ${discovery?.pluginPath || transport?.pluginPath || 'plugin folder'}`
                    : 'not installed'
                }
              />
              {transport?.effective === 'websocket' && (discovery?.pluginInstalled || transport?.pluginInstalled) ? (
                <p className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug text-muted-foreground">
                  Two drivers are installed. One driver at a time: switch the RebellDeck device off in obs-midi-mg so it does not answer the
                  deck while the app drives it over WebSocket.
                </p>
              ) : null}
            </Section>

            <Section title="Discovery" icon={Search}>
              <Row label="OBS settings file" value={discovery?.configPath || '—'} mono />
              <Row label="WebSocket server" value={discovery ? (discovery.state === 'ok' ? 'enabled' : discovery.state === 'disabled' ? 'disabled' : discovery.state === 'needs-password' ? 'enabled, no password stored' : 'settings file missing') : '—'} />
              <Row label="Port" value={discovery?.port ?? '—'} mono />
              <Row label="Authentication" value={discovery ? (discovery.authRequired ? (discovery.passwordAvailable ? 'on — password read from OBS\'s file' : 'on — password missing') : 'off') : '—'} />
              <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                Read-only: the app reads what OBS wrote and never writes into OBS&rsquo;s configuration, so the password never leaves the main
                process.
              </p>
            </Section>

            <Section title="This OBS" icon={Database}>
              <Row label="OBS version" value={obs?.version || (snapshot?.session?.obsStudioVersion ?? '—')} mono />
              <Row label="obs-websocket" value={obs?.webSocketVersion || (snapshot?.session?.obsWebSocketVersion ?? '—')} mono />
              <Row label="RPC version" value={obs ? `${obs.rpcVersion} (negotiated ${snapshot?.session?.negotiatedRpcVersion ?? '—'})` : '—'} mono />
              <Row label="Platform" value={obs?.platformDescription || obs?.platform || '—'} />
              <Row label="Read at" value={obs ? bytesAgo(obs.fetchedAt) : '—'} />
            </Section>

            <Section title="What the session has done" icon={CircleDot}>
              <Row label="Sessions" value={connection?.sessions ?? 0} mono />
              <Row label="Connect attempts" value={connection?.attempts ?? 0} mono />
              <Row label="Requests sent / answered" value={`${snapshot?.requests.sent ?? 0} / ${snapshot?.requests.matched ?? 0}`} mono />
              <Row
                label="Request ids echoed as integers"
                value={`${snapshot?.requests.numericIdsEchoed ?? 0}${snapshot?.requests.unmatched ? ` — ${snapshot.requests.unmatched} unmatched` : ''}`}
                mono
              />
              <Row label="Events received" value={`${snapshot?.events.total ?? 0}${snapshot?.events.last ? ` — last ${snapshot.events.last.type}` : ''}`} />
              <Row label="Subscribed to" value="all events except high-volume (mask 2047)" />
            </Section>

            <Section title="Feedback (A3)" icon={Radio}>
              <Row
                label="Driver owning the lamps"
                value={feedback ? (feedback.owner ? 'WebSocket bridge (this app)' : 'obs-midi-mg (MIDI transport)') : '—'}
              />
              <Row label="Controlled buttons/keys" value={feedback ? `${feedback.controlled}` : '—'} mono />
              <Row label="Feedback notes sent" value={feedback ? feedback.notesSent : '—'} mono />
              <Row
                label="Last note"
                value={feedback?.lastNote ? `${feedback.lastNote.control} ${feedback.lastNote.velocity >= 64 ? 'on' : 'off'} — ${feedback.lastNote.reason}` : 'nothing sent yet'}
              />
              <Row
                label="Tracked state"
                value={
                  feedback
                    ? [
                        feedback.programScene ? `program ${feedback.programScene}` : null,
                        ...Object.entries(feedback.muted || {}).map(([name, muted]) => `${name} ${muted ? 'muted' : 'unmuted'}`),
                        typeof feedback.recording === 'boolean' ? `recording ${feedback.recording ? (feedback.recordingPaused ? 'paused' : 'on') : 'off'}` : null,
                        typeof feedback.streaming === 'boolean' ? `streaming ${feedback.streaming ? 'on' : 'off'}` : null,
                        typeof feedback.replayBuffer === 'boolean' ? `replay buffer ${feedback.replayBuffer ? 'active' : 'inactive'}` : null,
                        typeof feedback.virtualCam === 'boolean' ? `virtual camera ${feedback.virtualCam ? 'on' : 'off'}` : null,
                        typeof feedback.studioMode === 'boolean' ? `studio mode ${feedback.studioMode ? 'on' : 'off'}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'none read yet'
                    : '—'
                }
              />
              <Row label="Volume events seen" value={feedback ? feedback.volumeEvents : '—'} mono />
              {feedback?.lastIgnored ? <Row label="Last ignored" value={feedback.lastIgnored} mono /> : null}
              <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                In WebSocket mode the bridge reads the state the bound controls show (GetInputMute, GetCurrentProgramScene,
                GetRecordStatus, GetStreamStatus, GetReplayBufferStatus) when the session connects, then follows the OBS events and
                sends a note on the control&rsquo;s own number: button lamps follow their source&rsquo;s mute, a scene key is on only
                while its scene is the program scene, and a key bound to recording, pause, streaming or the replay buffer shows that
                state (or the state named by the binding&rsquo;s lamp). In MIDI mode none of this runs — obs-midi-mg drives the deck.
              </p>
            </Section>

            <Section title="Bridge (A2)" icon={Radio}>
              <Row label="Bindings in the active mapping" value={bridge ? bridge.bindings : '—'} mono />
              <Row label="Deck controls answered" value={bridge ? `${bridge.executed} request${bridge.executed === 1 ? '' : 's'}` : '—'} mono />
              <Row label="Failed" value={bridge ? bridge.failed : '—'} mono />
              <Row
                label="Last control"
                value={
                  bridge?.last
                    ? `${bridge.last.control} → ${bridge.last.action} ${bridge.last.ok ? '· ok' : `· code ${bridge.last.code ?? '—'}`}`
                    : 'nothing sent yet'
                }
              />
              <Row label="Last request" value={bridge?.last?.requests?.join(', ') || '—'} mono />
              {bridge?.lastIgnored ? <Row label="Last ignored" value={bridge.lastIgnored} mono /> : null}
              <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
                The renderer hears the deck&rsquo;s MIDI (Web MIDI) and forwards each control message; main plans the request
                from the mapping and sends it on this connection. A control bound to nothing, a release, or a fader that did
                not cross the middle is counted as ignored, not as a failure.
              </p>
            </Section>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <Section title={`Scenes — ${scenes ? scenes.count : '—'}`} icon={Database}>
              {scenes ? (
                <>
                  <Row label="Program scene" value={scenes.programScene ?? '—'} />
                  <Row label="Items in program scene" value={scenes.programSceneItems ?? '—'} mono />
                  <p className="mt-1 break-words text-[11px] leading-relaxed text-muted-foreground">
                    {scenes.names.length ? scenes.names.join(' · ') : 'OBS reports no scenes.'}
                  </p>
                </>
              ) : (
                <p className="text-[11px] text-muted-foreground">No scene list yet.</p>
              )}
            </Section>

            <Section title={`Sources (inputs) — ${sources ? sources.count : '—'}`} icon={Database}>
              {sources ? (
                sources.count ? (
                  <div className="max-h-28 space-y-0.5 overflow-y-auto pr-1">
                    {sources.items.map((item) => (
                      <div key={item.name} className="flex items-baseline justify-between gap-2 text-[11px]">
                        <span className="truncate">{item.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{item.kind}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">OBS reports no inputs.</p>
                )
              ) : (
                <p className="text-[11px] text-muted-foreground">No source list yet.</p>
              )}
            </Section>
          </div>

          {eventCounts.length ? (
            <Section title="Events seen by type" icon={CircleDot}>
              <div className="flex flex-wrap gap-1.5">
                {eventCounts.map(([type, count]) => (
                  <span key={type} className="rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 font-mono text-[10px]">
                    {type} ×{count}
                  </span>
                ))}
              </div>
            </Section>
          ) : null}

          <Section title={`Request types this OBS supports — ${obs ? requests.length : '—'}`} icon={Search}>
            <p className="mb-2 text-[10px] leading-snug text-muted-foreground">
              From <span className="font-mono">GetVersion</span> &rarr; <span className="font-mono">availableRequests</span>. There is no{' '}
              <span className="font-mono">DescribeRequest</span> on obs-websocket 5.7.6 — that name answers code 204, &ldquo;your request type
              is not valid&rdquo; — so this list is the description. The VERIFY rows of the parity list are checked against it below, and the
              bridge will never call a request that is not in it.
            </p>

            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={obs ? `Filter ${requests.length} request types…` : 'Connect to OBS to read its request list'}
                disabled={!obs}
                className="h-8 pl-7 text-xs"
                aria-label="Filter request types"
              />
            </div>

            {obs ? (
              <div className="max-h-44 overflow-y-auto rounded border border-border/60 bg-background/40 p-2" data-request-list>
                <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
                  {filtered.map((name) => (
                    <span key={name} className="truncate font-mono text-[10px] leading-5 text-muted-foreground" title={name}>
                      {name}
                    </span>
                  ))}
                </div>
                {filtered.length === 0 ? <p className="text-[11px] text-muted-foreground">No request type matches &ldquo;{filter}&rdquo;.</p> : null}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">No request list yet — the link is not connected.</p>
            )}
          </Section>

          <Section title={`Parity VERIFY rows, settled by this OBS — ${parity.length}`} icon={Check}>
            <div className="space-y-1.5">
              {parity.map((row) => {
                const badge =
                  row.outcome === 'poll'
                    ? row.available === true
                      ? `poll via ${row.pollRequest} — available on this OBS`
                      : row.available === false
                        ? `${row.pollRequest} is not on this OBS`
                        : `poll via ${row.pollRequest} — waiting for the request list`
                    : 'no request, no event — not reachable over WebSocket'
                return (
                  <div key={row.id} className="rounded border border-border/60 bg-muted/20 px-2 py-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-[11px] font-medium">
                        {row.category} · {row.entry}
                      </span>
                      <span className="text-[10px] text-muted-foreground">{row.side}</span>
                      <span
                        className={cn(
                          'ml-auto rounded border px-1.5 py-0.5 text-[10px]',
                          row.outcome === 'poll' && row.available !== false
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-500',
                        )}
                      >
                        {badge}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">{row.note}</p>
                  </div>
                )
              })}
            </div>
          </Section>
    </div>
  )
}

/** The same diagnostics in a modal, still opened from Deck Settings (which has no room for
 *  the panel inline) — the OBS page shows ObsDiagnosticsPanel directly. */
export function ObsDiagnosticsDialog({ open, onClose, transport }: { open: boolean; onClose: () => void; transport: TransportInfo | null }) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="OBS link diagnostics"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <PlugZap className="h-4 w-4 shrink-0 text-primary" />
            <h2 className="text-sm font-semibold">OBS link</h2>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <ObsDiagnosticsPanel transport={transport} active={open} />
        </div>
      </div>
    </div>
  )
}

export default ObsDiagnosticsDialog

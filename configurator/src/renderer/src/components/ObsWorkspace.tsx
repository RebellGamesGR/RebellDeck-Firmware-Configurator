import { useState } from 'react'
import { Activity, CircleDot, FileJson, Layers, Loader2, PlugZap, Radio, RefreshCw } from 'lucide-react'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { cn } from '../lib/utils'
import { ObsMappingEditor } from './ObsMappingEditor'
import { ObsDiagnosticsPanel } from './ObsDiagnosticsDialog'
import { ObsOutputsPanel } from './ObsOutputsDialog'
import { platform } from '../lib/platform'
import { TRANSPORT_LABELS, type ObsSnapshot, type TransportInfo } from '../../../shared/obs-transport'

/**
 * U1 — the OBS workspace: everything about OBS on one page.
 *
 * Until U1 the OBS pieces were spread over three places — the mapping editor inside
 * Advanced, the connection and feedback state inside a dialog, and the both-outputs
 * preview inside another. Here they are one page: the link (who is connected, on
 * which transport, and what the deck's MIDI is doing), the mapping (the same
 * editor, unchanged) with both outputs previewed as tabs right under it, the
 * diagnostics panel itself (request list, event counts, parity verdict — folded
 * in from its dialog, opened from the link card), and the obs-midi-mg profile
 * fields. No modal is involved; the dialog frames remain only for Deck Settings
 * and the footer OBS button.
 */

function Card({
  title,
  icon: Icon,
  description,
  children,
}: {
  title: string
  icon: React.ComponentType<{ className?: string }>
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-lg border border-border/70 bg-card/40 p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <Icon className="h-4 w-4 text-primary" />
        {title}
      </h3>
      {description ? <p className="mt-1 text-xs leading-snug text-muted-foreground">{description}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="shrink-0 text-[11px] text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right text-[11px] text-foreground">{value}</span>
    </div>
  )
}

export function ObsWorkspace({
  config,
  updateConfig,
  snapshot,
  resolve,
  transport,
  deckInput,
}: {
  config: any
  updateConfig: (path: string, value: any) => void
  snapshot: ObsSnapshot | null
  resolve: { scenes?: Record<string, string>; sources?: Record<string, string> }
  transport: TransportInfo | null
  deckInput: { ports: string[]; reason: string | null } | null
}) {
  const [refreshing, setRefreshing] = useState(false)
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  const outputsResolve =
    resolve && resolve.scenes && resolve.sources
      ? { scenes: resolve.scenes, sources: resolve.sources }
      : null
  const connected = snapshot?.connection?.phase === 'connected'
  const effective = transport?.effective ?? transport?.transport ?? null
  const guidance = !connected ? snapshot?.connection?.guidance || null : null

  const refresh = async () => {
    setRefreshing(true)
    try {
      await platform.obs.refresh()
    } catch {
      /* the status push will arrive when main has an answer */
    } finally {
      setTimeout(() => setRefreshing(false), 400)
    }
  }

  const deckLine =
    effective === 'websocket'
      ? deckInput
        ? deckInput.ports.length
          ? `Listening to the deck on ${deckInput.ports.join(', ')}`
          : deckInput.reason || 'No deck port found'
        : 'Starting to listen for the deck…'
      : effective === 'midi'
        ? 'obs-midi-mg drives the deck (the plugin answers the deck directly)'
        : 'No transport chosen yet'

  return (
    <div className="space-y-6" data-testid="obs-workspace">
      <Card
        title="OBS Link"
        icon={PlugZap}
        description="Whether the app is talking to OBS, on which transport, and what the deck's MIDI is doing."
      >
        <div className="divide-y divide-border/40">
          <Row
            label="Status"
            value={
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                  connected
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-500'
                )}
                data-testid="obs-link-status"
              >
                <CircleDot className="h-3 w-3" />
                {connected
                  ? `Connected${snapshot?.obs ? ` · OBS ${snapshot.obs.version} · obs-websocket ${snapshot.obs.webSocketVersion}` : ''}`
                  : snapshot?.connection?.phase === 'identifying'
                    ? 'Connecting…'
                    : snapshot?.connection?.phase === 'reconnecting'
                      ? 'Reconnecting…'
                      : snapshot?.connection?.phase === 'unavailable'
                        ? 'Not available — see diagnostics'
                        : 'Not connected'}
              </span>
            }
          />
          <Row label="Transport" value={effective ? TRANSPORT_LABELS[effective] : 'Not chosen yet — ask in Deck Settings'} />
          {connected && snapshot?.scenes ? (
            <Row
              label="OBS scenes"
              value={`${snapshot.scenes.count} scene${snapshot.scenes.count === 1 ? '' : 's'} · ${snapshot.sources?.count ?? 0} source${(snapshot.sources?.count ?? 0) === 1 ? '' : 's'}${snapshot.scenes.programScene ? ` · program: ${snapshot.scenes.programScene}` : ''}`}
            />
          ) : null}
          <Row label="Deck MIDI" value={deckLine} />
        </div>
        {guidance ? (
          <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-[11px] leading-snug text-amber-500/90">
            <p className="font-medium">{guidance.title}</p>
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={refreshing}>
            {refreshing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-expanded={showDiagnostics}
            onClick={() => setShowDiagnostics((v) => !v)}
          >
            OBS Link &amp; diagnostics
          </Button>
          <span className="text-[11px] text-muted-foreground">Change the transport in Deck Settings.</span>
        </div>
      </Card>

      <Card
        title="OBS Mapping"
        icon={Radio}
        description="One target per control, transport-neutral: renders both the obs-midi-mg profile and the WebSocket bridge config."
      >
        <div className="space-y-3">
          <ObsMappingEditor
            config={config}
            suggestions={{
              scenes: snapshot?.scenes?.names || [],
              sources: (snapshot?.sources?.items || []).map((item: any) => item.name),
            }}
            resolve={resolve}
            onChange={(mapping) => updateConfig('obs.bindings', mapping.bindings as any)}
          />
          <div className="border-t border-border/50 pt-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Layers className="h-3.5 w-3.5 text-primary" />
              Preview both outputs
            </div>
            <ObsOutputsPanel config={config} connected={connected} resolve={outputsResolve} />
          </div>
          {effective === 'websocket' ? (
            <p className="text-[11px] leading-snug text-muted-foreground">
              WebSocket mode is active: the bridge in this app executes these bindings from the deck&rsquo;s MIDI
              {deckInput
                ? deckInput.ports.length
                  ? ` (listening on ${deckInput.ports.join(', ')})`
                  : ` — ${deckInput.reason || 'no deck port found'}`
                : '…'}.
            </p>
          ) : null}
        </div>
      </Card>

      {showDiagnostics ? (
        <Card
          title="OBS link diagnostics"
          icon={Activity}
          description="The connection detail on this page rather than in a dialog: discovery, session counters, feedback and bridge state, scenes, sources, events, and the request types this OBS supports."
        >
          <div data-testid="obs-diagnostics-panel">
            <ObsDiagnosticsPanel transport={transport} active={showDiagnostics} />
          </div>
        </Card>
      ) : null}

      <Card
        title="obs-midi-mg profile"
        icon={FileJson}
        description="The exported plugin profile carries these values. They are only used when OBS is driven through obs-midi-mg."
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-2 pt-1">
            <Checkbox checked={config.obs_midi_mg.enabled} onCheckedChange={(c) => updateConfig('obs_midi_mg.enabled', c)} />
            <span className="text-sm font-medium">Enable OBS MIDI-MG Profile Export</span>
          </div>
          <div className="sm:col-span-1">
            <Label className="text-xs font-medium text-muted-foreground">Profile Name</Label>
            <Input
              value={config.obs_midi_mg.profile_name}
              onChange={(e) => updateConfig('obs_midi_mg.profile_name', e.target.value)}
              placeholder="RebellDeck Profile"
            />
          </div>
          <div className="sm:col-span-1">
            <Label className="text-xs font-medium text-muted-foreground">OBS Scene Collection Target</Label>
            <Input
              value={config.obs_midi_mg.scene_collection}
              onChange={(e) => updateConfig('obs_midi_mg.scene_collection', e.target.value)}
              placeholder="Main"
            />
          </div>
          <div className="sm:col-span-2 space-y-1 rounded-lg border border-border/50 bg-muted/30 p-3 text-xs text-muted-foreground">
            <p>
              One binding per control, with the MIDI message already filled in: the encoder as CC, the faders as CC, the
              buttons and keypad as notes on their configured channel.
            </p>
            <p>
              A control bound in the OBS Mapping above ships with a real action and its target, resolved to the UUIDs the
              plugin matches on from the connected OBS. Unbound controls keep the placeholder action: pick the scene or
              source in obs-midi-mg after importing.
            </p>
          </div>
        </div>
      </Card>
    </div>
  )
}

export default ObsWorkspace

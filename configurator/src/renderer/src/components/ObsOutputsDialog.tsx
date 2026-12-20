import { useMemo, useState } from 'react'
import { AlertTriangle, Check, Download, Layers, X } from 'lucide-react'
import { Button } from './ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './ui/tabs'
import { cn } from '../lib/utils'
import { saveText, filenameStem } from '../lib/download'
import { buildObsProfile } from '../lib/obs-profile'
import {
  MIDI_OUTPUT_KINDS,
  actionLabel,
  actionSpec,
  bindingFor,
  controlLabel,
  controlMessages,
  controlRefs,
  incompleteFields,
  layoutOf,
  mappingOf,
  midiOutputKind,
  renderBridgeConfig,
} from '../../../shared/obs-mapping'

/**
 * A2's "show both": the same mapping rendered into the two files a user can hand to
 * the two transports, side by side, with what each one can and cannot carry.
 *
 * The obs-midi-mg profile is the 2.8.x exporter, now with real actions and targets
 * filled in from the connected OBS's UUIDs; the bridge config is the WebSocket plan
 * with each binding's request type and a concrete example request at mid-travel.
 * Nothing is previewed that the emitters would not write.
 */
/** U1 — both outputs as tabs, rendered on the OBS page (the dialog below keeps the modal
 *  frame for the footer's OBS button). */
export function ObsOutputsPanel({
  config,
  connected,
  resolve,
}: {
  config: any
  connected: boolean
  resolve: { scenes: Record<string, string>; sources: Record<string, string> } | null
}) {
  const [tab, setTab] = useState<'midi' | 'bridge'>('midi')

  const layout = useMemo(() => layoutOf(config), [config])
  const refs = useMemo(() => controlRefs(layout), [layout])
  const messages = useMemo(() => controlMessages(config), [config])
  const mapping = useMemo(() => mappingOf(config), [config])
  const profile = useMemo(() => buildObsProfile(config, undefined, resolve || undefined), [config, resolve])
  const bridge = useMemo(() => renderBridgeConfig(config), [config])

  const profileJson = JSON.stringify(profile, null, 2)
  const bridgeJson = JSON.stringify(bridge, null, 2)
  const stem = filenameStem(config?.metadata?.name || 'rebelldeck', 'rebelldeck')

  const boundControls = refs.filter((ref) => bindingFor(mapping, ref))
  const placeholderCount = boundControls.filter((ref) => {
    const binding = bindingFor(mapping, ref)
    return binding ? midiOutputKind(binding.action) === 'placeholder' : false
  }).length
  const unresolved = boundControls.filter((ref) => {
    const binding = bindingFor(mapping, ref)
    if (!binding) return false
    const spec = actionSpec(binding.action)
    const kind = midiOutputKind(binding.action)
    const needs = MIDI_OUTPUT_KINDS[kind].needsUuid
    if (missingFor(binding, spec).length) return true
    if (kind === 'placeholder') return false
    if (!needs) return false
    const name = binding.target?.name
    return !(name && resolve && resolve[needs]?.[name])
  }).length

  return (
    <div className="space-y-2" data-obs-outputs>
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        one mapping, two files — {boundControls.length} of {refs.length} controls bound
      </div>
      <Tabs value={tab} onValueChange={(value) => setTab(value as 'midi' | 'bridge')}>
            <TabsList>
              <TabsTrigger value="midi">obs-midi-mg profile</TabsTrigger>
              <TabsTrigger value="bridge">WebSocket bridge config</TabsTrigger>
            </TabsList>

            <TabsContent value="midi" className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                For the MIDI transport: import this into obs-midi-mg. The plugin matches sources and scenes by UUID, so a
                binding&rsquo;s target is filled in only while the app is connected to OBS.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void saveText(`${stem}_obs-midi-mg.json`, profileJson, 'application/json')}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export profile
                </Button>
                {connected ? (
                  <span className="flex items-center gap-1 text-[11px] text-emerald-500">
                    <Check className="h-3.5 w-3.5" />
                    Connected to OBS — targets resolved to UUIDs
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-[11px] text-amber-500">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Not connected to OBS — targets are left for you to pick in the plugin
                  </span>
                )}
                {placeholderCount ? (
                  <span className="text-[11px] text-muted-foreground">
                    {placeholderCount} binding{placeholderCount === 1 ? '' : 's'} use the plugin&rsquo;s placeholder action
                  </span>
                ) : null}
                {unresolved ? (
                  <span className="text-[11px] text-amber-500">{unresolved} need a name or UUID from OBS</span>
                ) : null}
              </div>
              <div className="rounded-lg border border-border/70 bg-muted/20 p-2">
                {boundControls.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No control is bound, so the profile is the 2.8.x export unchanged.</p>
                ) : (
                  <ul className="space-y-1">
                    {boundControls.map((ref) => {
                      const binding = bindingFor(mapping, ref)!
                      const spec = actionSpec(binding.action)
                      const kind = MIDI_OUTPUT_KINDS[midiOutputKind(binding.action)]
                      const uuidReady = kind.needsUuid ? Boolean(binding.target?.name && resolve && resolve[kind.needsUuid]?.[binding.target.name]) : null
                      return (
                        <li key={ref} className="flex flex-wrap items-baseline gap-x-2 text-[11px]">
                          <span className="w-28 shrink-0 font-medium">{controlLabel(ref, layout)}</span>
                          <span className="text-muted-foreground">{spec ? actionLabel(spec) : binding.action}</span>
                          <span className="text-muted-foreground">→ {kind.label}</span>
                          {uuidReady === true ? (
                            <span className="text-emerald-500">UUID resolved</span>
                          ) : uuidReady === false ? (
                            <span className="text-amber-500">target not resolved</span>
                          ) : null}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
              <pre className="max-h-[42vh] overflow-auto rounded-lg border border-border/70 bg-background/50 p-3 font-mono text-[10px] leading-relaxed" data-output-json="midi">
                {profileJson}
              </pre>
            </TabsContent>

            <TabsContent value="bridge" className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                For the WebSocket transport: the bridge reads this plan in the main process. Targets are names, because
                OBS&rsquo;s WebSocket requests address sources and scenes by name; the example is what the bridge sends at
                mid-travel (or on a press).
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void saveText(`${stem}_obs-bridge.json`, bridgeJson, 'application/json')}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export bridge config
                </Button>
                <span className="text-[11px] text-muted-foreground">{bridge.bindings.length} binding(s) rendered</span>
              </div>
              <div className="rounded-lg border border-border/70 bg-muted/20 p-2">
                {bridge.bindings.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No control is bound, so the bridge config has no bindings.</p>
                ) : (
                  <ul className="space-y-1">
                    {bridge.bindings.map((binding) => (
                      <li key={binding.control} className="flex flex-wrap items-baseline gap-x-2 text-[11px]">
                        <span className="w-28 shrink-0 font-medium">{binding.controlLabel}</span>
                        <span className="font-mono text-[10px] text-muted-foreground">{binding.requestType || '—'}</span>
                        {binding.shape === 'range' && binding.value ? (
                          <span className="text-muted-foreground">
                            {Object.keys(binding.example?.requests?.[0]?.requestData || {}).map((key) => {
                              const value = binding.example?.requests?.[0]?.requestData?.[key]
                              return typeof value === 'number' ? `${key} ${value}${binding.value?.unit ? ' ' + binding.value.unit : ''}` : null
                            }).filter(Boolean).join(' · ')}
                          </span>
                        ) : null}
                        {binding.incomplete.length ? (
                          <span className={cn('flex items-center gap-1 text-amber-500')}>
                            <AlertTriangle className="h-3 w-3" />
                            needs {binding.incomplete.join(', ')}
                          </span>
                        ) : (
                          <Check className="h-3 w-3 text-emerald-500" />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <pre className="max-h-[42vh] overflow-auto rounded-lg border border-border/70 bg-background/50 p-3 font-mono text-[10px] leading-relaxed" data-output-json="bridge">
                {bridgeJson}
              </pre>
            </TabsContent>
      </Tabs>
    </div>
  )
}

/** The modal frame around ObsOutputsPanel (opened from the footer's OBS button). */
export function ObsOutputsDialog({
  open,
  onClose,
  config,
  connected,
  resolve,
}: {
  open: boolean
  onClose: () => void
  config: any
  connected: boolean
  resolve: { scenes: Record<string, string>; sources: Record<string, string> } | null
}) {
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="OBS outputs"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-xl border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Layers className="h-4 w-4 shrink-0 text-primary" />
            <h2 className="text-sm font-semibold">OBS outputs</h2>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <ObsOutputsPanel config={config} connected={connected} resolve={resolve} />
        </div>
      </div>
    </div>
  )
}

function missingFor(binding: { action: string; target?: any }, spec: ReturnType<typeof actionSpec>): string[] {
  return spec ? incompleteFields(spec, binding.target) : []
}

export default ObsOutputsDialog

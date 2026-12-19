import { platform } from '../lib/platform'
import { useMemo, useState } from 'react'
import { AlertTriangle, Plus, Trash2, Upload } from 'lucide-react'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { cn } from '../lib/utils'
import {
  DEFAULT_LED,
  LED_STATES,
  actionLabel,
  actionSpec,
  bindableActions,
  bindingFor,
  controlLabel,
  controlMessages,
  controlRefs,
  incompleteFields,
  incompleteLedFields,
  layoutOf,
  ledLabel,
  ledStateSpec,
  mappingOf,
  messageFor,
  normaliseLedId,
  type ObsBinding,
  type ObsMapping,
  type ObsTarget,
  type TargetFieldSpec,
} from '../../../shared/obs-mapping'
import { importObsMidiMgProfile, type ObsProfileImportResult } from '../../../shared/obs-profile-import'

/**
 * A2/A3 — the mapping editor: one row per deck control, one transport-neutral target.
 *
 * The action list is the input side of the 79-entry catalog (shared/obs-mapping.ts);
 * the target form is generated from the action's own field spec, so a filter asks for
 * a source and a filter filter, a scene item asks for its id, a transform asks for the
 * axis, and nothing here hard-codes what an action needs.
 *
 * The LED is its own choice, like obs-midi-mg's output binding: every bound button and
 * key shows the action's default state unless pointed at another row of the LED
 * catalogue (shared/obs-mapping.ts LED_STATES), with its own target when it needs one.
 */

const NONE = '__none__'
const AUTO = '__auto__'

function BindingFields({
  control,
  spec,
  target,
  suggestions,
  onChange,
}: {
  control: string
  spec: { id: string; fields?: TargetFieldSpec[] } | null
  target: ObsTarget
  suggestions: { scenes: string[]; sources: string[] }
  onChange: (next: ObsTarget) => void
}) {
  const fields = spec?.fields || []
  if (fields.length === 0) return null
  const set = (key: TargetFieldSpec['key'], value: any) => {
    const next: ObsTarget = { ...target }
    if (value === '' || value === undefined || value === null) delete (next as any)[key]
    else (next as any)[key] = value
    onChange(next)
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {fields.map((field) => {
        const value = (target as any)?.[field.key]
        // The control ref is part of the id: two rows can carry the same action, and
        // duplicate ids make labels and datalists point at the wrong row.
        const id = `${control.replace('.', '-')}-${spec?.id}-${field.key}`
        if (field.kind === 'choice') {
          return (
            <div key={field.key} className="flex flex-col gap-1">
              <Label className="text-[11px] font-medium text-muted-foreground">{field.label}{field.required ? ' *' : ''}</Label>
              <Select value={value ? String(value) : ''} onValueChange={(v) => set(field.key, v)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue>{field.choices?.find((c) => c.value === value)?.label || field.placeholder || 'Choose…'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {field.choices?.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        }
        const list = field.suggest === 'scenes' ? suggestions.scenes : field.suggest === 'sources' ? suggestions.sources : []
        return (
          <div key={field.key} className="flex flex-col gap-1">
            <Label className="text-[11px] font-medium text-muted-foreground" htmlFor={id}>
              {field.label}
              {field.required ? ' *' : ''}
            </Label>
            <Input
              id={id}
              value={value === undefined || value === null ? '' : String(value)}
              onChange={(e) => set(field.key, e.target.value)}
              placeholder={field.placeholder || ''}
              type={field.kind === 'number' ? 'number' : 'text'}
              list={list.length ? `obs-suggest-${id}` : undefined}
              className={cn('h-8 text-xs', field.kind === 'json' && 'font-mono')}
            />
            {list.length ? (
              <datalist id={`obs-suggest-${id}`}>
                {list.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

export function ObsMappingEditor({
  config,
  suggestions,
  resolve,
  onChange,
}: {
  config: any
  suggestions: { scenes: string[]; sources: string[] }
  /** A4: uuid → name maps from the connected OBS, so an imported profile's UUIDs become names */
  resolve?: { scenes?: Record<string, string>; sources?: Record<string, string> }
  onChange: (mapping: ObsMapping) => void
}) {
  const layout = useMemo(() => layoutOf(config), [config])
  const refs = useMemo(() => controlRefs(layout), [layout])
  const messages = useMemo(() => controlMessages(config), [config])
  const mapping = useMemo(() => mappingOf(config), [config])
  const actions = useMemo(() => bindableActions(), [])

  const bound = mapping.bindings.length
  const [imported, setImported] = useState<({ fileName: string } & ObsProfileImportResult) | null>(null)
  const [importError, setImportError] = useState<string | null>(null)

  const pickProfile = async () => {
    setImportError(null)
    setImported(null)
    try {
      const res: any = await platform.dialog.openFile({
        properties: ['openFile'],
        filters: [{ name: 'obs-midi-mg profile', extensions: ['json'] }],
      })
      if (!res || res.canceled || !res.filePaths?.length) return
      const file = String(res.filePaths[0])
      const read: any = await platform.fs.readFile(file)
      if (!read?.success) {
        setImportError(read?.error || 'Could not read that file.')
        return
      }
      let profile: any
      try {
        profile = JSON.parse(read.content)
      } catch {
        setImportError('That file is not JSON — pick the obs-midi-mg profile you exported (obs-midi-mg-config.json).')
        return
      }
      const result = importObsMidiMgProfile(profile, { messages, scenes: resolve?.scenes, sources: resolve?.sources })
      setImported({ fileName: file.split(/[\\/]/).pop() || file, ...result })
    } catch (error: any) {
      setImportError(String(error?.message || error))
    }
  }

  const write = (control: string, next: ObsBinding | null) => {
    const rest = mapping.bindings.filter((binding) => binding.control !== control)
    const merged = next ? [...rest, next] : rest
    const ordered = refs
      .map((ref) => merged.find((binding) => binding.control === ref))
      .filter(Boolean) as ObsBinding[]
    onChange({ bindings: ordered })
  }

  /** A binding keeping only the fields it actually has (no empty target / lamp clutter). */
  const tidy = (binding: ObsBinding): ObsBinding => {
    const next: ObsBinding = { control: binding.control, action: binding.action }
    if (binding.target && Object.keys(binding.target).length) next.target = binding.target
    if (binding.lamp) next.lamp = binding.lamp
    if (binding.lampTarget && Object.keys(binding.lampTarget).length) next.lampTarget = binding.lampTarget
    return next
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        One action per control, written once. The same mapping renders the obs-midi-mg profile and the WebSocket
        bridge config; the encoder is deck-only and has no row here. <span className="text-foreground">{bound}</span> of{' '}
        {refs.length} controls bound. Every button and key also chooses its own LED state, like the plugin&rsquo;s
        output binding: the action&rsquo;s state by default, or any OBS output.
      </p>
      {/* A4 — bring an obs-midi-mg profile in: its input bindings become the actions,
          its output bindings the LEDs of the same controls. Whatever cannot be
          translated is named, not dropped silently. */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => void pickProfile()}>
          <Upload className="mr-1.5 h-3.5 w-3.5" />
          Import obs-midi-mg profile…
        </Button>
        <span className="text-[10px] text-muted-foreground">
          Reads an exported plugin profile (obs-midi-mg-config.json) into this mapping, and says what it could not translate.
        </span>
      </div>
      {importError ? <p className="text-[11px] text-red-400">{importError}</p> : null}
      {imported ? (
        <div className="space-y-1.5 rounded-md border border-primary/40 bg-primary/5 p-2 text-[11px]">
          <p>
            <span className="font-medium">{imported.fileName}</span> — {imported.report.imported} control{imported.report.imported === 1 ? '' : 's'}:{' '}
            {imported.report.actions} action{imported.report.actions === 1 ? '' : 's'}, {imported.report.leds} LED{imported.report.leds === 1 ? '' : 's'}
            {imported.report.ledOnly ? ` (${imported.report.ledOnly} LED-only)` : ''}
            {imported.report.disabled ? ` · ${imported.report.disabled} disabled in the profile` : ''}
            {imported.report.empty ? ` · ${imported.report.empty} empty` : ''}
            {imported.report.unmatched.length ? ` · ${imported.report.unmatched.length} not for this deck` : ''}
            {imported.report.unsupported.length ? ` · ${imported.report.unsupported.length} not translated` : ''}
          </p>
          {[
            { title: 'Not translated — bind these by hand', items: imported.report.unsupported, tone: 'text-amber-500' },
            { title: 'Not for this configuration', items: imported.report.unmatched, tone: 'text-amber-500' },
            { title: 'Check these', items: imported.report.warnings, tone: 'text-muted-foreground' },
          ]
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <div key={group.title}>
                <p className={`text-[10px] font-medium uppercase tracking-wide ${group.tone}`}>{group.title}</p>
                <ul className="list-disc space-y-0.5 pl-4 text-[10px] text-muted-foreground">
                  {group.items.slice(0, 12).map((issue, index) => (
                    <li key={index}>
                      <span className="font-medium text-foreground">{issue.binding}</span> — {issue.message}
                    </li>
                  ))}
                  {group.items.length > 12 ? <li>…and {group.items.length - 12} more</li> : null}
                </ul>
              </div>
            ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => {
                onChange({ bindings: imported.mapping.bindings })
                setImported(null)
              }}
            >
              Apply — replace this mapping
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => setImported(null)}>
              Discard
            </Button>
          </div>
        </div>
      ) : null}
      {refs.length === 0 ? (
        <p className="text-xs text-muted-foreground">This configuration declares no faders, buttons or keys to bind.</p>
      ) : null}
      <div className="space-y-1.5">
        {refs.map((ref) => {
          const binding = bindingFor(mapping, ref)
          const spec = binding ? actionSpec(binding.action) : null
          const message = messageFor(messages, ref)
          const missing = binding && spec ? incompleteFields(spec, binding.target) : []
          const hasLed = ref.startsWith('key.') || ref.startsWith('button.')
          const defaultLed = binding ? normaliseLedId(DEFAULT_LED[binding.action]) : null
          const chosenLed = binding?.lamp || null
          const ledSpec = chosenLed ? ledStateSpec(chosenLed) : defaultLed ? ledStateSpec(defaultLed) : null
          const ledMissing = binding ? incompleteLedFields(binding) : []
          const messageLabel = message ? `${message.type === 'cc' ? 'CC' : 'Note'} ${message.number}${message.channel ? ` · ch ${message.channel + 1}` : ''}` : '—'
          const ledName = ref.startsWith('key.') ? 'LED shows' : 'Lamp shows'
          return (
            <div key={ref} className="rounded-md border border-border/70 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-32 shrink-0 text-xs font-medium">{controlLabel(ref, layout)}</span>
                <span className="w-20 shrink-0 font-mono text-[10px] text-muted-foreground">{messageLabel}</span>
                <div className="min-w-[190px] flex-1">
                  <Select
                    value={binding ? binding.action : NONE}
                    onValueChange={(value) => {
                      if (value === NONE) write(ref, null)
                      else if (binding) write(ref, tidy({ ...binding, action: value }))
                      else write(ref, { control: ref, action: value })
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs" aria-label={`Action for ${controlLabel(ref, layout)}`}>
                      <SelectValue>{binding?.action === 'none.action' ? 'No action (LED only)' : spec ? actionLabel(spec) : 'Not bound'}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Not bound</SelectItem>
                      {hasLed ? <SelectItem value="none.action">No action (LED only)</SelectItem> : null}
                      {actions.map((action) => (
                        <SelectItem key={action.id} value={action.id}>
                          {actionLabel(action)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {binding ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                    title="Unbind this control"
                    aria-label={`Unbind ${controlLabel(ref, layout)}`}
                    onClick={() => write(ref, null)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <span className="h-7 w-7 shrink-0" />
                )}
              </div>

              {binding && spec ? (
                <div className="mt-2 space-y-2 border-l-2 border-border/60 pl-3">
                  <BindingFields
                    control={ref}
                    spec={spec}
                    target={binding.target || {}}
                    suggestions={suggestions}
                    onChange={(target) => write(ref, tidy({ ...binding, target }))}
                  />
                  {binding.action === 'none.action' ? (
                    <p className="text-[10px] leading-snug text-muted-foreground">No action on press — this control only shows its LED.</p>
                  ) : spec.note ? (
                    <p className="text-[10px] leading-snug text-muted-foreground">{spec.note}</p>
                  ) : null}
                  {missing.length ? (
                    <p className="flex items-center gap-1.5 text-[10px] text-amber-500">
                      <AlertTriangle className="h-3 w-3" />
                      Still needed: {missing.join(', ')} — the bridge sends nothing until it is filled in.
                    </p>
                  ) : null}
                  {hasLed ? (
                    <div className="space-y-2 rounded-md border border-border/50 bg-muted/20 p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Label className="text-[11px] font-medium text-muted-foreground whitespace-nowrap">{ledName}</Label>
                        <Select
                          value={chosenLed || (defaultLed ? AUTO : NONE)}
                          onValueChange={(value) => {
                            if (value === AUTO || value === NONE || value === defaultLed) {
                              const next = tidy({ ...binding })
                              delete next.lamp
                              delete next.lampTarget
                              write(ref, next)
                            } else {
                              write(ref, tidy({ ...binding, lamp: value, lampTarget: undefined }))
                            }
                          }}
                        >
                          <SelectTrigger className="h-8 w-[280px] text-xs" aria-label={`${ledName} for ${controlLabel(ref, layout)}`}>
                            <SelectValue>
                              {chosenLed
                                ? ledLabel(ledStateSpec(chosenLed) || ledStateSpec('')!)
                                : defaultLed && ledStateSpec(defaultLed)
                                  ? `Same as action (${ledLabel(ledStateSpec(defaultLed)!)})`
                                  : 'No state (stays dark)'}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {defaultLed && ledStateSpec(defaultLed) ? (
                              <SelectItem value={AUTO}>Same as action ({ledLabel(ledStateSpec(defaultLed)!)})
                              </SelectItem>
                            ) : (
                              <SelectItem value={NONE}>No state (stays dark)</SelectItem>
                            )}
                            {LED_STATES.map((led) => (
                              <SelectItem key={led.id} value={led.id}>
                                {ledLabel(led)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {ledSpec?.note ? <span className="text-[10px] text-muted-foreground">{ledSpec.note}</span> : null}
                      </div>
                      {binding.lamp && ledSpec?.fields?.length ? (
                        <div className="space-y-1">
                          <p className="text-[10px] font-medium text-muted-foreground">LED target</p>
                          <BindingFields
                            control={ref}
                            spec={{ id: `led-${binding.lamp}`, fields: ledSpec.fields }}
                            target={binding.lampTarget || {}}
                            suggestions={suggestions}
                            onChange={(lampTarget) => write(ref, tidy({ ...binding, lampTarget }))}
                          />
                        </div>
                      ) : null}
                      {ledMissing.length ? (
                        <p className="flex items-center gap-1.5 text-[10px] text-amber-500">
                          <AlertTriangle className="h-3 w-3" />
                          LED still needs: {ledMissing.join(', ')}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
      {bound === 0 ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Plus className="h-3 w-3" />
          No control is bound yet. An unbound fader keeps the 2.8.x export behaviour (a volume action waiting for a source).
        </p>
      ) : null}
    </div>
  )
}

export default ObsMappingEditor

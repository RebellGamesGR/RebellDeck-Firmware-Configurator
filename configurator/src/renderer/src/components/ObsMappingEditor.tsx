import { useMemo } from 'react'
import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { cn } from '../lib/utils'
import {
  FEEDBACK_ACTIONS,
  actionLabel,
  actionSpec,
  bindableActions,
  bindingFor,
  controlLabel,
  controlMessages,
  controlRefs,
  incompleteFields,
  layoutOf,
  mappingOf,
  messageFor,
  type ObsBinding,
  type ObsMapping,
  type ObsTarget,
  type TargetFieldSpec,
} from '../../../shared/obs-mapping'

/**
 * A2 — the mapping editor: one row per deck control, one transport-neutral target.
 *
 * The action list is the input side of the 79-entry catalog (shared/obs-mapping.ts);
 * the target form is generated from the action's own field spec, so a filter asks for
 * a source and a filter filter, a scene item asks for its id, a transform asks for the
 * axis, and nothing here hard-codes what an action needs.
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
  spec: ReturnType<typeof actionSpec>
  target: ObsTarget
  suggestions: { scenes: string[]; sources: string[] }
  onChange: (next: ObsTarget) => void
}) {
  const fields = spec?.fields || []
  if (fields.length === 0) {
    return <p className="text-[11px] text-muted-foreground">This action needs no target — the request carries everything.</p>
  }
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
              onChange={(e) => set(field.key, field.kind === 'number' ? e.target.value : e.target.value)}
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
  onChange,
}: {
  config: any
  suggestions: { scenes: string[]; sources: string[] }
  onChange: (mapping: ObsMapping) => void
}) {
  const layout = useMemo(() => layoutOf(config), [config])
  const refs = useMemo(() => controlRefs(layout), [layout])
  const messages = useMemo(() => controlMessages(config), [config])
  const mapping = useMemo(() => mappingOf(config), [config])
  const actions = useMemo(() => bindableActions(), [])

  const bound = mapping.bindings.length

  const write = (control: string, next: ObsBinding | null) => {
    const rest = mapping.bindings.filter((binding) => binding.control !== control)
    const merged = next ? [...rest, next] : rest
    const ordered = refs
      .map((ref) => merged.find((binding) => binding.control === ref))
      .filter(Boolean) as ObsBinding[]
    onChange({ bindings: ordered })
  }

  // A3 — the state actions a lamp can show (for controls whose own action has none)
  const lampOptions = FEEDBACK_ACTIONS.map((id) => ({ id, label: actionLabel(actionSpec(id)) }))
  const withLamp = (binding: ObsBinding, lamp: string | undefined): ObsBinding => {
    const next: ObsBinding = { control: binding.control, action: binding.action, ...(binding.target ? { target: binding.target } : {}) }
    // Faders have no lamp: never carry a lamp override on one.
    if (lamp && (binding.control.startsWith('key.') || binding.control.startsWith('button.'))) next.lamp = lamp
    return next
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        One target per control, written once. The same mapping renders the obs-midi-mg profile and the WebSocket
        bridge config; the encoder is deck-only and has no row here. <span className="text-foreground">{bound}</span> of{' '}
        {refs.length} controls bound.
      </p>
      {refs.length === 0 ? (
        <p className="text-xs text-muted-foreground">This configuration declares no faders, buttons or keys to bind.</p>
      ) : null}
      <div className="space-y-1.5">
        {refs.map((ref) => {
          const binding = bindingFor(mapping, ref)
          const spec = binding ? actionSpec(binding.action) : null
          const message = messageFor(messages, ref)
          const missing = binding && spec ? incompleteFields(spec, binding.target) : []
          const messageLabel = message ? `${message.type === 'cc' ? 'CC' : 'Note'} ${message.number}${message.channel ? ` · ch ${message.channel + 1}` : ''}` : '—'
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
                      else {
                        // Changing the action drops a lamp override that the new action makes redundant.
                        const ownState = (FEEDBACK_ACTIONS as readonly string[]).includes(value)
                        const lamp = ownState ? undefined : binding?.lamp
                        write(ref, { control: ref, action: value, target: binding?.target || {}, ...(lamp ? { lamp } : {}) })
                      }
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs" aria-label={`Action for ${controlLabel(ref, layout)}`}>
                      <SelectValue>{spec ? actionLabel(spec) : 'Not bound'}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Not bound</SelectItem>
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
                    onChange={(target) => write(ref, withLamp(binding, binding.lamp))}
                  />
                  {ref.startsWith('key.') || ref.startsWith('button.') ? (
                    (() => {
                      const ownState = (FEEDBACK_ACTIONS as readonly string[]).includes(binding.action)
                      const lampLabel = ref.startsWith('key.') ? 'LED shows' : 'Lamp shows'
                      const lampValue = binding.lamp || (ownState ? AUTO : NONE)
                      return (
                        <div className="flex flex-wrap items-center gap-2">
                          <Label className="text-[11px] font-medium text-muted-foreground whitespace-nowrap">{lampLabel}</Label>
                          <Select
                            value={lampValue}
                            onValueChange={(value) => {
                              // "Same as action" is the absence of an override; picking the action's own state is the same thing.
                              const lamp = value === AUTO || value === NONE || value === binding.action ? undefined : value
                              write(ref, withLamp(binding, lamp))
                            }}
                          >
                            <SelectTrigger className="h-8 w-[240px] text-xs" aria-label={`${lampLabel} for ${controlLabel(ref, layout)}`}>
                              <SelectValue>
                                {binding.lamp
                                  ? actionLabel(actionSpec(binding.lamp))
                                  : ownState
                                    ? `Same as action (${actionLabel(actionSpec(binding.action))})`
                                    : 'No state (stays dark)'}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {ownState ? (
                                <SelectItem value={AUTO}>Same as action ({actionLabel(actionSpec(binding.action))})</SelectItem>
                              ) : (
                                <SelectItem value={NONE}>No state (stays dark)</SelectItem>
                              )}
                              {lampOptions.map((option) => (
                                <SelectItem key={option.id} value={option.id}>
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <span className="text-[10px] text-muted-foreground">Which OBS state this control shows. Defaults to the action&rsquo;s own state.</span>
                        </div>
                      )
                    })()
                  ) : null}
                  {spec.note ? <p className="text-[10px] leading-snug text-muted-foreground">{spec.note}</p> : null}
                  {missing.length ? (
                    <p className="flex items-center gap-1.5 text-[10px] text-amber-500">
                      <AlertTriangle className="h-3 w-3" />
                      Still needed: {missing.join(', ')} — the bridge sends nothing until it is filled in.
                    </p>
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

import { platform } from '../lib/platform'
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, PlugZap, RefreshCw, Send, SlidersHorizontal, Wifi, X } from 'lucide-react'
import { Button } from './ui/button'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { cn } from '../lib/utils'
import { TRANSPORT_DESCRIPTIONS, TRANSPORT_LABELS, type TransportInfo, type TransportMode } from '../../../shared/obs-transport'
import {
  RGB_MODES,
  VIEW_NAMES,
  FOCUS_VIEW_VALUE,
  SETTINGS_COMMAND_NONE,
  SETTINGS_COMMAND_SAVE,
  SETTINGS_COMMAND_LOAD,
  readDeckSettings,
  sendDeckSettings,
  type DeckSettings,
} from '../lib/deck-settings'

/**
 * The settings the deck's own menu edits, edited here instead.
 *
 * Three things make this more than a form. It asks the deck what it currently holds
 * when it opens, because a panel that shows the app's idea of the values is a lie the
 * moment someone used the knob. It checks every value with the same rules the firmware
 * applies, so a refusal is explained before it is sent rather than after. And the
 * values belong to the deck: sending them writes them to EEPROM, so they survive a
 * reflash — which is exactly why they are not in the generated headers.
 */

const DEFAULTS: DeckSettings = {
  midiChannel: 1,
  startupView: 0,
  displayBrightnessPercent: 50,
  rgbBrightnessPercent: 40,
  rgbPowerLimitPercent: 40,
  rgbMode: 3,
  effectSpeed: 20,
  staticColor: '#4040ff',
  screenSleepMinutes: 0,
  presetSlot: 1,
  command: SETTINGS_COMMAND_NONE,
}

type Source = 'deck' | 'sent' | 'defaults'

function Slider({
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: {
  label: string
  hint?: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between">
        <Label className="text-xs font-medium">{label}</Label>
        <span className="text-xs tabular-nums text-muted-foreground">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted accent-primary"
        aria-label={label}
      />
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

export function DeckSettingsDialog({
  open,
  onClose,
  presetNames = [],
  transport = null,
  onTransportChange,
  onOpenObsDiagnostics,
}: {
  open: boolean
  onClose: () => void
  /** The four profile names from the configuration: the deck carries them, the app knows them. */
  presetNames?: string[]
  /** A0: the app-level transport choice, and whether obs-midi-mg is also installed. */
  transport?: TransportInfo | null
  onTransportChange?: (mode: TransportMode, remember: boolean) => Promise<void> | void
  onOpenObsDiagnostics?: () => void
}) {
  const [settings, setSettings] = useState<DeckSettings>(DEFAULTS)
  const [source, setSource] = useState<Source>('defaults')
  const [busy, setBusy] = useState<'reading' | 'sending' | null>(null)
  const [status, setStatus] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null)
  // A5: opt-in start at login (a per-machine preference; the tray menu has the same checkbox).
  const [autostart, setAutostart] = useState<boolean | null>(null)

  const read = useCallback(async () => {
    setBusy('reading')
    setStatus(null)
    const result = await readDeckSettings()
    setBusy(null)
    // `strictNullChecks` is off here, so a boolean discriminant does not narrow:
    // ask the union which arm it is.
    if ('reason' in result) {
      setStatus({ tone: 'error', text: result.reason })
    } else {
      setSettings(result.settings)
      setSource('deck')
      setStatus({ tone: 'ok', text: 'Read from the deck.' })
    }
  }, [])

  useEffect(() => {
    if (!open) return
    void read()
  }, [open, read])

  useEffect(() => {
    if (!open) return
    let live = true
    try {
      void platform.app.getAutostart().then((value) => { if (live) setAutostart(Boolean(value)) }).catch(() => {})
    } catch {
      /* older preload: no autostart switch */
    }
    return () => { live = false }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  /** Save the values on screen into a profile, or load a profile over them. */
  const profile = async (action: 'save' | 'load', slot: number) => {
    setBusy('sending')
    setStatus(null)
    const result = await sendDeckSettings({
      ...settings,
      presetSlot: slot,
      command: action === 'save' ? SETTINGS_COMMAND_SAVE : SETTINGS_COMMAND_LOAD,
    })
    setBusy(null)
    if ('reason' in result) {
      setStatus({ tone: 'error', text: result.reason })
      return
    }
    setStatus({ tone: result.status === 0 ? 'ok' : 'error', text: result.message })
    if (result.status === 0) setTimeout(() => void read(), 250)
  }

  const send = async () => {
    setBusy('sending')
    setStatus(null)
    const result = await sendDeckSettings(settings)
    setBusy(null)
    if ('reason' in result) {
      setStatus({ tone: 'error', text: result.reason })
    } else {
      if (result.status === 0 || result.status === 5) setSource('sent')
      setStatus({ tone: result.status === 0 ? 'ok' : 'error', text: result.message })
    }
  }

  if (!open) return null

  const tone =
    status?.tone === 'ok' ? 'text-emerald-500' : status?.tone === 'error' ? 'text-destructive' : 'text-muted-foreground'

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Deck settings"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-xl rounded-xl border border-border bg-card shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold">Deck settings</h2>
            <span className="text-[11px] text-muted-foreground">
              {source === 'deck' ? 'showing the deck' : source === 'sent' ? 'just sent' : 'not read yet'}
            </span>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label className="text-xs font-medium">MIDI channel</Label>
              <Select
                value={String(settings.midiChannel)}
                onValueChange={(value) => setSettings({ ...settings, midiChannel: Number(value) })}
              >
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 16 }, (_, index) => (
                    <SelectItem key={index} value={String(index + 1)}>
                      Channel {index + 1}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium">Startup view</Label>
              <Select
                value={String(settings.startupView)}
                onValueChange={(value) => setSettings({ ...settings, startupView: Number(value) })}
              >
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VIEW_NAMES.map((name, index) => (
                    <SelectItem key={name} value={String(index === 0 ? 0 : FOCUS_VIEW_VALUE)}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs font-medium">Screen sleep</Label>
              <Select
                value={String(settings.screenSleepMinutes)}
                onValueChange={(value) => setSettings({ ...settings, screenSleepMinutes: Number(value) })}
              >
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[0, 1, 5, 15, 30, 60].map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {minutes === 0 ? 'Never' : `${minutes} minute${minutes === 1 ? '' : 's'}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label className="text-xs font-medium">Profiles</Label>
              <p className="text-[11px] leading-snug text-muted-foreground">
                Four profiles live on the deck. Load one to work on it, change anything above, then save
                it back here — the same two steps as the deck&rsquo;s own menu.
              </p>
              <div className="space-y-1">
                {[1, 2, 3, 4].map((slot) => {
                  const inUse = settings.presetSlot === slot
                  return (
                    <div key={slot} className="flex items-center gap-2 rounded border border-border/60 px-2 py-1">
                      <span className="w-6 shrink-0 text-[11px] text-muted-foreground">{slot}</span>
                      <span className="min-w-0 flex-1 truncate text-xs">
                        {presetNames[slot - 1] || `Preset ${slot}`}
                        {inUse ? <span className="ml-2 text-[10px] text-emerald-500">in use</span> : null}
                      </span>
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px]" disabled={busy !== null}
                        onClick={() => void profile('load', slot)}>Load</Button>
                      <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" disabled={busy !== null}
                        onClick={() => void profile('save', slot)}>Save here</Button>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          <Slider
            label="Display brightness"
            value={settings.displayBrightnessPercent}
            min={0}
            max={100}
            onChange={(value) => setSettings({ ...settings, displayBrightnessPercent: value })}
          />
          <Slider
            label="LED brightness"
            value={settings.rgbBrightnessPercent}
            min={0}
            max={100}
            onChange={(value) => setSettings({ ...settings, rgbBrightnessPercent: value })}
          />
          <Slider
            label="Power ceiling"
            hint="Ten percent is the floor: below it the strip reads as broken rather than dim."
            value={settings.rgbPowerLimitPercent}
            min={10}
            max={100}
            onChange={(value) => setSettings({ ...settings, rgbPowerLimitPercent: value })}
          />

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label className="text-xs font-medium">Effect</Label>
              <Select
                value={String(settings.rgbMode)}
                onValueChange={(value) => setSettings({ ...settings, rgbMode: Number(value) })}
              >
                <SelectTrigger className="h-8 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RGB_MODES.map((name, index) => (
                    <SelectItem key={name} value={String(index)}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <Slider
                label="Effect speed (higher is faster)"
                value={settings.effectSpeed}
                min={0}
                max={100}
                onChange={(value) => setSettings({ ...settings, effectSpeed: value })}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium">Colour</Label>
            <div className="flex items-center gap-3">
              <input
                type="color"
                value={settings.staticColor}
                onChange={(event) => setSettings({ ...settings, staticColor: event.target.value })}
                className="h-9 w-14 cursor-pointer rounded border border-border bg-transparent p-0.5"
                aria-label="Base colour"
              />
              <span className="font-mono text-xs text-muted-foreground">{settings.staticColor.toUpperCase()}</span>
              <span className="text-[11px] text-muted-foreground">
                Static shows it; Chase, Sparkle and Breath are built from it.
              </span>
            </div>
          </div>

          {/* A0 — the same switch the first run asked, for later. It is an app
              setting: it lives in the app's user data and is never sent to the
              deck, unlike everything above it. */}
          {transport ? (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <Wifi className="h-3.5 w-3.5 text-primary-soft" />
                  OBS connection
                </span>
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">saved in the app, not on the deck</span>
              </div>
              <div role="radiogroup" aria-label="OBS transport" className="grid gap-1.5 sm:grid-cols-2">
                {(['midi', 'websocket'] as TransportMode[]).map((mode) => {
                  const active = transport.effective === mode
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={busy !== null}
                      onClick={() => void onTransportChange?.(mode, transport.remembered)}
                      className={cn(
                        'flex flex-col gap-0.5 rounded-md border p-2 text-left transition-colors',
                        active ? 'border-primary bg-primary/10 ring-1 ring-primary/40' : 'border-border/70 hover:bg-accent/40',
                      )}
                    >
                      <span className="flex items-center gap-1.5 text-xs font-medium">
                        {TRANSPORT_LABELS[mode]}
                        {active ? <Check className="ml-auto h-3.5 w-3.5 text-primary-soft" /> : null}
                      </span>
                      <span className="text-[10px] leading-snug text-muted-foreground">{TRANSPORT_DESCRIPTIONS[mode]}</span>
                    </button>
                  )
                })}
              </div>
              <label className="flex items-start gap-2 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={transport.remembered}
                  disabled={busy !== null || !transport.transport}
                  onChange={(event) => {
                    if (transport.transport) void onTransportChange?.(transport.transport, event.target.checked)
                  }}
                />
                <span>
                  Remember this choice — unticked, the app asks again next launch
                  {transport.transport ? '' : ' (choose a transport first)'}.
                </span>
              </label>
              {transport.effective === 'websocket' && transport.pluginInstalled ? (
                <div className="flex gap-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                  <span className="text-muted-foreground">
                    Two drivers are installed: obs-midi-mg is in OBS and the app is set to WebSocket. Switch the RebellDeck device off in
                    obs-midi-mg so only one driver answers the deck, or the lamps will flicker between them.
                  </span>
                </div>
              ) : null}
              {onOpenObsDiagnostics ? (
                <Button variant="outline" size="sm" className="h-7 text-[11px]" onClick={onOpenObsDiagnostics}>
                  <PlugZap className="mr-1.5 h-3.5 w-3.5" />
                  OBS link diagnostics
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* A5 — the app lives in the tray: closing the window keeps the bridge and the deck running. */}
          {autostart !== null ? (
            <div className="space-y-1.5 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">Startup &amp; tray</span>
                <span className="text-[10px] uppercase tracking-wide text-muted-foreground">saved in the app, not on the deck</span>
              </div>
              <label className="flex items-start gap-2 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={autostart === true}
                  disabled={busy !== null}
                  onChange={(event) => {
                    const next = event.target.checked
                    setAutostart(next)
                    void platform.app.setAutostart(next).then((value) => setAutostart(Boolean(value))).catch(() => {})
                  }}
                />
                <span>Start RebellDeck when I sign in — it opens in the tray with the bridge running and no window.</span>
              </label>
              <p className="text-[10px] leading-snug text-muted-foreground">
                Closing the window hides RebellDeck to the system tray; the bridge, the deck and the LEDs keep working.
                Open the window from the tray icon, or quit for real from its menu.
              </p>
            </div>
          ) : null}

          <p className="rounded-lg border border-border/60 bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
            These live on the deck, not in the build, so they survive a reflash — including the ones you change
            with the knob. Sending writes them to EEPROM on the current preset.
          </p>

          {status ? <p className={`text-xs ${tone}`}>{status.text}</p> : null}
        </div>

        <div className="flex items-center justify-between border-t border-border px-5 py-3">
          <Button variant="outline" size="sm" onClick={() => void read()} disabled={busy !== null}>
            {busy === 'reading' ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
            Read from deck
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button size="sm" onClick={() => void send()} disabled={busy !== null}>
              {busy === 'sending' ? (
                <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="mr-2 h-3.5 w-3.5" />
              )}
              Send to deck
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default DeckSettingsDialog

/**
 * Text size for the whole window, as a Chromium zoom factor.
 *
 * The renderer is built from fixed pixel sizes (text-xs, h-10, w-[248px]) all
 * over, so scaling the type scale to rems would have meant touching every one of
 * them. Zooming the web contents scales layout, text and hit targets together for
 * a fraction of the work — and it is what Ctrl+= does in a browser, so it behaves
 * the way people expect.
 *
 * The main process owns the value (it applies the factor and persists it); the
 * renderer renders these presets and mirrors whatever the main process reports.
 * One list, so the control and the menu can never disagree about which sizes
 * exist.
 */

export const ZOOM_PRESETS = [90, 100, 115, 130] as const

export const DEFAULT_ZOOM_PERCENT = 100

/**
 * Snap an arbitrary value onto a preset.
 *
 * Anything that is not a number, or is far outside a sane range, is treated as
 * "no preference" and becomes the default — a corrupt settings file must open the
 * app at 100%, not at 30%.
 */
export function normaliseZoomPercent(value: unknown): number {
  const raw = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(raw) || raw < 50 || raw > 200) return DEFAULT_ZOOM_PERCENT
  let best: number = ZOOM_PRESETS[0]
  for (const preset of ZOOM_PRESETS) {
    if (Math.abs(preset - raw) < Math.abs(best - raw)) best = preset
  }
  return best
}

/** The next preset up or down, stopping at the ends rather than wrapping. */
export function stepZoomPercent(current: unknown, delta: number): number {
  const index = ZOOM_PRESETS.indexOf(normaliseZoomPercent(current) as (typeof ZOOM_PRESETS)[number])
  const step = delta > 0 ? 1 : delta < 0 ? -1 : 0
  const next = Math.min(ZOOM_PRESETS.length - 1, Math.max(0, index + step))
  return ZOOM_PRESETS[next]
}

/** The value `webFrame.setZoomFactor` / `webContents.setZoomFactor` wants. */
export function zoomFactor(percent: unknown): number {
  return normaliseZoomPercent(percent) / 100
}

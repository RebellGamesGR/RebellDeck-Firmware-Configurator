import { useEffect } from 'react'
import { PinEditor } from './PinEditor'
import type { Config } from '../lib/default-config'

/**
 * The pin editor, in a dialog.
 *
 * It used to sit under the live view, which made it feel like something the monitor
 * did. It is not: it changes what the deck drives, and it is useful from any step —
 * most of all from the last one, where you are deciding what to flash. Hence a footer
 * button and a dialog, opened from anywhere and closed without losing your place.
 *
 * The dialog scrolls rather than the page, because the table is taller than the window
 * on a small screen and a scrolled-under footer is a trap.
 */
export function PinEditorDialog({
  open,
  onClose,
  config,
  onApplyToConfig,
}: {
  open: boolean
  onClose: () => void
  config: Config
  onApplyToConfig?: (patch: Partial<Record<string, number>>) => void
}) {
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
      aria-label="Pin assignment"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-3xl">
        <PinEditor config={config} onApplyToConfig={onApplyToConfig} onClose={onClose} />
      </div>
    </div>
  )
}

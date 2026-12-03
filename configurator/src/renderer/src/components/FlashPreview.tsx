import type { ConfigChange } from '../lib/config-diff'

/**
 * What the next build would change against the shipped image.
 *
 * The prebuilt guard answers *whether* a flash differs; this answers what differs,
 * which is usually one pin or one flag and worth seeing before writing firmware.
 * `changes` is null until the shipped config has been read.
 */
export function FlashPreview({ changes }: { changes: ConfigChange[] | null }) {
  if (changes === null) return null

  if (changes.length === 0) {
    return (
      <p className="text-[11px] leading-snug text-muted-foreground">
        This build matches the shipped image exactly — nothing changes on the board beyond what is already there.
      </p>
    )
  }

  const shown = changes.slice(0, 8)
  const remaining = changes.length - shown.length

  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
      <p className="text-xs font-medium">
        This build changes {changes.length} setting{changes.length === 1 ? '' : 's'} compared with the shipped image
      </p>
      <ul className="mt-2 space-y-1">
        {shown.map((change) => (
          <li key={change.path} className="flex flex-wrap items-baseline gap-x-2 text-[11px] leading-snug">
            <span className="text-muted-foreground">{change.label}</span>
            <span className="font-mono text-foreground">{change.from}</span>
            <span className="text-muted-foreground">→</span>
            <span className="font-mono text-amber-500">{change.to}</span>
          </li>
        ))}
      </ul>
      {remaining > 0 && (
        <p className="mt-2 text-[11px] text-muted-foreground">and {remaining} more change{remaining === 1 ? '' : 's'}.</p>
      )}
    </div>
  )
}

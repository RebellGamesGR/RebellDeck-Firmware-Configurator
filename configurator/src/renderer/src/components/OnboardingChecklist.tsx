import { ArrowRight, CheckCircle2, Circle, ListChecks, X } from 'lucide-react'
import { Button } from './ui/button'
import { cn } from '../lib/utils'
import { checklistProgress, type ChecklistItem } from '../app/checklist'
import type { WorkspaceId } from '../app/workspaces'

/**
 * U2 — "Get started": four ticks, derived from the configuration (app/checklist.ts),
 * each with a button that opens the workspace that answers it. Hides itself once
 * everything is done, and the user can hide it sooner — the choice is remembered in
 * localStorage under `rebelldeck.checklist.hidden`.
 */
export function OnboardingChecklist({
  items,
  onGo,
  onHide,
}: {
  items: ChecklistItem[]
  onGo: (workspace: WorkspaceId) => void
  onHide: () => void
}) {
  const progress = checklistProgress(items)
  return (
    <section
      data-testid="onboarding-checklist"
      className="rounded-lg border border-primary/30 bg-primary/5 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ListChecks className="h-4 w-4 text-primary" />
          Get started
          <span className="text-xs font-normal text-muted-foreground">
            {progress.done} of {progress.total} done
          </span>
        </h3>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onHide} title="Hide this checklist">
          <X className="mr-1 h-3.5 w-3.5" />
          Hide
        </Button>
      </div>
      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onGo(item.workspace)}
              data-testid={`checklist-${item.id}`}
              data-done={item.done ? 'true' : 'false'}
              className={cn(
                'flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs transition-colors',
                item.done
                  ? 'border-emerald-500/30 bg-emerald-500/5 text-foreground'
                  : 'border-border/70 bg-background/40 text-foreground hover:bg-accent/50'
              )}
            >
              {item.done ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default OnboardingChecklist

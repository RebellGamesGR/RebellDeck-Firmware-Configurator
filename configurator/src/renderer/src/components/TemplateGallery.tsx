import { Card, CardContent, CardHeader, CardTitle } from './ui/card'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import templates from '../lib/templates.json'
import type { Config } from '../lib/default-config'

type Template = (typeof templates)[number]

const ARCH_LABEL: Record<string, string> = {
  single_pico: 'Single Pico',
  dual_pico: 'Dual Pico',
  single_pico2: 'Single Pico 2',
  dual_pico2: 'Dual Pico 2',
}

/**
 * Starting points that already work.
 *
 * Each one is a complete, generator-validated configuration: pins, components and
 * MIDI together. Picking one replaces the whole draft, which is why the button
 * says so rather than "Apply".
 */
export function TemplateGallery({ onPick }: { onPick: (template: Template) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {templates.map((template) => (
        <Card key={template.id} className="border-border/60 bg-card/60">
          <CardHeader className="pb-2">
            <div className="flex items-start justify-between gap-2">
              <CardTitle className="text-sm font-semibold">{template.name}</CardTitle>
              <Badge variant="secondary" className="shrink-0 text-[10px]">
                {ARCH_LABEL[template.config.architecture] || template.config.architecture}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs leading-snug text-muted-foreground">{template.description}</p>
            <div className="flex flex-wrap gap-1.5">
              {template.highlights.map((highlight) => (
                <span
                  key={highlight}
                  className="rounded-full border border-border/60 bg-background/60 px-2 py-0.5 text-[10px] text-muted-foreground"
                >
                  {highlight}
                </span>
              ))}
            </div>
            <Button variant="outline" size="sm" className="w-full" onClick={() => onPick(template)}>
              Start from this — replaces the current draft
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

export type { Template, Config as TemplateConfig }

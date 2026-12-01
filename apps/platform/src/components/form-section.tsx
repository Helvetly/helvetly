'use client'

import { HelpTip } from '@helvetly/ui/components/form-field'
import { type LucideIcon } from 'lucide-react'
import { type ReactNode } from 'react'

import { SectionIcon } from '@/components/section-form'

/**
 * A settings-style form row: the section's name and a short sentence in a 220px column, its fields in
 * a column of at most 560px. Sections are divided by a hairline; below `lg` the columns stack.
 * Put the sections directly in the scrolling form area.
 */
export function FormSection({
  icon,
  title,
  description,
  tip,
  action,
  children,
}: {
  /** The section's icon tile before the title, as in settings. */
  icon: LucideIcon
  title: string
  description?: string
  /** Help behind a (?) next to the title. */
  tip?: string
  /** E.g. a picker, under the description. */
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="grid gap-5 border-b border-border/60 px-5 py-8 last:border-b-0 md:px-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
      <header className="grid content-start gap-1">
        <span className="flex items-center gap-1.5">
          <SectionIcon icon={icon} className="mr-1" />
          <h3 className="text-[15px] font-semibold">{title}</h3>
          {tip && <HelpTip label={title}>{tip}</HelpTip>}
        </span>
        {description && (
          <p className="line-clamp-2 text-[13px] text-muted-foreground">{description}</p>
        )}
        {action && <div className="mt-2">{action}</div>}
      </header>
      {/* min-w-0: a wide row of controls shrinks to the column instead of scrolling the sheet sideways. */}
      <div className="grid max-w-[560px] min-w-0 content-start gap-5 [&>*]:min-w-0">{children}</div>
    </section>
  )
}

'use client'

import { HelpTip } from '@helvetly/ui/components/form-field'
import { cn } from '@helvetly/ui/lib/utils'
import { type LucideIcon } from 'lucide-react'
import { type ReactNode } from 'react'

import { SectionIcon } from '@/components/section-form'

/**
 * A settings-style form row: the section's name and a short sentence in a 220px column, its fields in
 * a column of at most 560px (`wide`: the rest of the row). Sections are divided by a hairline; the columns stack
 * when the section itself is narrower than 48rem, so a form in a sheet follows the sheet, not the screen.
 * Put the sections directly in the scrolling form area.
 */
export function FormSection({
  icon,
  title,
  description,
  tip,
  action,
  wide = false,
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
  /** The fields take the whole column instead of at most 560px. */
  wide?: boolean
  children: ReactNode
}) {
  return (
    <section className="@container border-b border-border/60 px-5 py-8 last:border-b-0 md:px-8">
      <div className="grid gap-5 @3xl:grid-cols-[220px_minmax(0,1fr)] @3xl:gap-10">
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
        <div
          className={cn('grid min-w-0 content-start gap-5 [&>*]:min-w-0', !wide && 'max-w-[560px]')}
        >
          {children}
        </div>
      </div>
    </section>
  )
}

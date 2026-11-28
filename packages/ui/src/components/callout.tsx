import { cn } from '@helvetly/ui/lib/utils'
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'

const TONES = {
  info: { box: 'bg-info-surface ring-info/20', accent: 'text-info', icon: Info },
  warning: {
    box: 'bg-warning-surface ring-warning-border',
    accent: 'text-warning',
    icon: TriangleAlert,
  },
  danger: {
    box: 'bg-destructive-surface ring-destructive/20',
    accent: 'text-destructive',
    icon: CircleAlert,
  },
  success: { box: 'bg-success-surface ring-success/20', accent: 'text-success', icon: CircleCheck },
  neutral: { box: 'bg-muted ring-border', accent: 'text-muted-foreground', icon: Info },
}

export type CalloutTone = keyof typeof TONES

/**
 * A tinted notice in the flow of a page: an icon (the tone's own unless one is given), a title, a
 * body and actions on the right.
 */
export function Callout({
  tone = 'info',
  icon,
  title,
  actions,
  children,
  className,
  ...props
}: {
  tone?: CalloutTone
  icon?: LucideIcon
  title?: ReactNode
  actions?: ReactNode
  children?: ReactNode
} & Omit<ComponentProps<'div'>, 'title'>) {
  const { box, accent, icon: toneIcon } = TONES[tone]
  const Icon = icon ?? toneIcon
  // Icon, text and actions share the first line's baseline, so a one-line notice sits level with its button and a
  // wrapped one centres its first line (and icon) on the button, the rest continuing below. The icon's box is one
  // line high and holds a zero-width space, giving it that line's baseline.
  return (
    <div
      data-slot="callout"
      data-tone={tone}
      className={cn(
        'flex items-baseline gap-3 rounded-xl px-4 py-3 text-body-sm ring-1 ring-inset',
        box,
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className={cn('flex h-lh shrink-0 items-center', title && 'text-body', accent)}
      >
        {'\u200b'}
        <Icon className="size-4" />
      </span>
      <div data-slot="callout-text" className="grid min-w-0 flex-1 gap-1">
        {title && <p className={cn('text-body font-medium', accent)}>{title}</p>}
        {children && <div className="text-pretty text-foreground">{children}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}

import { Callout } from '@helvetly/ui/components/callout'
import { cn } from '@helvetly/ui/lib/utils'
import { CircleAlert } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'

/** A standalone failure in the flow of a form or dialog: a compact destructive-tinted notice, announced as an alert. */
export function InlineError({
  className,
  children,
  ...props
}: { children: ReactNode } & Omit<ComponentProps<'div'>, 'title'>) {
  return (
    <Callout
      tone="danger"
      role="alert"
      className={cn('rounded-lg px-3 py-2', className)}
      {...props}
    >
      {children}
    </Callout>
  )
}

/** A field's error under its input: small, with the alert icon; it fades in rather than jumping into place. */
export function FieldError({ className, children, ...props }: ComponentProps<'p'>) {
  return (
    <p
      className={cn(
        'motion-safe:slide-in-from-top-0.5 flex items-start gap-1 text-xs text-destructive duration-200 motion-safe:animate-in motion-safe:fade-in-0',
        className,
      )}
      {...props}
    >
      <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
      {children}
    </p>
  )
}

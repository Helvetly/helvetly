'use client'

import { FieldError } from '@helvetly/ui/components/inline-error'
import { cn } from 'cn'
import { Check, type LucideIcon } from 'lucide-react'
import { useId, type ReactNode } from 'react'

export type Choice<T extends string> = {
  value: T
  title: string
  /** A sentence under the title, or more (the dates a choice gives). */
  text: ReactNode
  icon: LucideIcon
}

/**
 * Mutually exclusive choices as a stack of full-width rows (native radios: the arrow keys move the choice).
 * One column at every width, so a long title or a German description never wraps into a narrow card;
 * every row takes the tallest one's height.
 */
export function ChoiceCards<T extends string>({
  label,
  value,
  options,
  error,
  sideBySide = false,
  onChange,
}: {
  label: string
  value: T
  options: Choice<T>[]
  /** Shown under the choices, e.g. for an imported value that is none of them. */
  error?: string
  /** Two short choices next to each other where their column is wide enough (36rem), else stacked. */
  sideBySide?: boolean
  onChange: (value: T) => void
}) {
  const group = useId()
  const grid = (
    <div
      role="radiogroup"
      aria-label={label}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${group}-error` : undefined}
      className={cn('grid auto-rows-fr gap-2', sideBySide && '@xl:grid-cols-2')}
    >
      {options.map(({ value: option, title, text, icon: Icon }) => {
        const id = `${group}-${option}`
        return (
          <label
            key={option}
            className="group/choice flex cursor-pointer items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 transition-colors hover:border-foreground/20 hover:bg-muted/30 has-checked:border-brand-solid/45 has-checked:bg-brand-surface/40 has-focus-visible:ring-2 has-focus-visible:ring-ring/50"
          >
            <input
              type="radio"
              name={group}
              value={option}
              checked={option === value}
              onChange={() => onChange(option)}
              aria-labelledby={`${id}-title`}
              aria-describedby={`${id}-text`}
              className="sr-only"
            />
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground group-has-checked/choice:bg-card group-has-checked/choice:text-brand"
            >
              <Icon className="size-4 stroke-[1.75]" />
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span id={`${id}-title`} className="text-[13.5px] font-medium">
                {title}
              </span>
              <span id={`${id}-text`} className="text-[12.5px] text-muted-foreground">
                {text}
              </span>
            </span>
            <span
              aria-hidden
              className="flex size-4 shrink-0 items-center justify-center rounded-full border border-input group-has-checked/choice:border-brand-solid group-has-checked/choice:bg-brand-solid group-has-checked/choice:text-white"
            >
              <Check className="hidden size-2.5 stroke-[3] group-has-checked/choice:block" />
            </span>
          </label>
        )
      })}
    </div>
  )
  // The container is the column the choices sit in, so they go side by side only where it has room.
  const cards = sideBySide ? <div className="@container">{grid}</div> : grid
  if (!error) return cards
  return (
    <div className="grid gap-1.5">
      {cards}
      <FieldError id={`${group}-error`}>{error}</FieldError>
    </div>
  )
}

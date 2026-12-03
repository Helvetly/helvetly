'use client'
import { Button } from '@helvetly/ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@helvetly/ui/components/dropdown-menu'
import { CalendarDays, ChevronDown } from 'lucide-react'

/** A page's period in its header: one button naming the period (and its dates), a menu to change it. */
export function PeriodMenu<T extends string>({
  name,
  heading,
  value,
  options,
  dates,
  onChange,
}: {
  /** What the button chooses, for assistive tech. */
  name: string
  /** The menu's title. */
  heading: string
  value: T
  options: readonly { value: T; label: string }[]
  /** The chosen period's dates, muted after its name; hidden on a narrow page. */
  dates?: string | null
  onChange: (value: T) => void
}) {
  const label = options.find((option) => option.value === value)?.label
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="min-w-0 font-normal">
          <CalendarDays className="stroke-[1.5] text-muted-foreground" />
          <span className="sr-only">{name}</span>
          <span className="truncate">{label}</span>
          {dates && (
            <span className="truncate text-muted-foreground @max-[40rem]:hidden">{dates}</span>
          )}
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {heading}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            const option = options.find((entry) => entry.value === next)
            if (option) onChange(option.value)
          }}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

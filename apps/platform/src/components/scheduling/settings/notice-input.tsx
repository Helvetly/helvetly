'use client'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@helvetly/ui/components/input-group'
import { useState } from 'react'

import { translate } from '@/lib/i18n'
import { noticeAmount, noticeMinutes, type NoticeUnit } from '@/lib/scheduling-settings'

const UNITS: readonly NoticeUnit[] = ['hours', 'days']

/**
 * The free-cancellation notice as a whole number with its unit in one field. Switching the unit converts the number
 * and leaves the minutes as they are; only typing changes them, so a saved value is kept until it is typed over.
 */
export function NoticeInput({
  id,
  value,
  unit,
  onChange,
  onUnit,
  invalid,
}: {
  id: string
  value: number
  unit: NoticeUnit
  onChange: (minutes: number) => void
  onUnit: (unit: NoticeUnit) => void
  invalid?: boolean
}) {
  // What was typed, while the minutes are still what it gave (a reset of the form shows the value again).
  const [typed, setTyped] = useState<{ text: string; minutes: number } | null>(null)
  const shown = typed && Object.is(typed.minutes, value) ? typed.text : noticeAmount(value, unit)
  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        inputMode="numeric"
        autoComplete="off"
        className="tabular-nums"
        value={shown}
        onChange={(event) => {
          const minutes = noticeMinutes(event.target.value, unit)
          setTyped({ text: event.target.value, minutes })
          onChange(minutes)
        }}
      />
      <InputGroupAddon align="inline-end">
        <select
          aria-label={translate('schedulingSettingsCustomUnit')}
          className="h-7 cursor-pointer rounded-md bg-transparent pr-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          value={unit}
          onChange={(event) => {
            setTyped(null)
            onUnit(UNITS.find((one) => one === event.target.value) ?? unit)
          }}
        >
          {UNITS.map((one) => (
            <option key={one} value={one}>
              {translate('schedulingSettingsUnitBefore', { unit: one })}
            </option>
          ))}
        </select>
      </InputGroupAddon>
    </InputGroup>
  )
}

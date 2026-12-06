'use client'
import { Button } from '@helvetly/ui/components/button'
import { Calendar } from '@helvetly/ui/components/calendar'
import { Input } from '@helvetly/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@helvetly/ui/components/popover'
import { Segmented } from '@helvetly/ui/components/segmented'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { toCivil, toDate } from '@/components/invoices/date-fields'
import { translate } from '@/lib/i18n'
import { formatDay, formatRange } from '@/lib/invoices'
import type { Override } from '@/lib/scheduling-settings'
import {
  DEFAULT_RANGE,
  daysOf,
  exceptionsOf,
  MAX_EXCEPTION_DAYS,
  MAX_EXCEPTION_NOTE,
  MAX_OVERRIDES,
  nextRange,
  overridesOf,
  rangeProblems,
  type Exception,
  type Range,
} from '@/lib/weekly-schedule'

import { ClockSelect, IconAction } from './weekly-schedule'

/** "24 Dec 2026", or "22 Dec 2026 – 4 Jan 2027" for a range. */
export const exceptionDates = ({ from, until }: Pick<Exception, 'from' | 'until'>) =>
  from === until ? formatDay(from) : formatRange(from, until)

/** The first problem of the exceptions, "24 Dec 2026: …", or one about their number; null when all is well. */
export function overrideProblem(overrides: readonly Override[]): string | null {
  if (overrides.some((one) => !/^\d{4}-\d{2}-\d{2}$/.test(one.date)))
    return translate('schedulingSettingsHolidayDate')
  if (overrides.length > MAX_OVERRIDES)
    return translate('schedulingSettingsTooManyExceptionDays', { max: MAX_OVERRIDES })
  for (const one of exceptionsOf(overrides)) {
    const problem = rangeProblems(one.ranges).values().next().value
    if (problem)
      return `${exceptionDates(one)}: ${translate(problem === 'order' ? 'schedulingSettingsWindowOrder' : 'schedulingSettingsWindowOverlap')}`
  }
  return null
}

/**
 * Dates that differ from the weekly hours: each a day or a range of days, all off or all with their own time ranges.
 * The API keeps one override per day (and time range); consecutive days alike come back as one row.
 */
export function ExceptionList({
  value,
  onChange,
}: {
  value: readonly Override[]
  onChange: (overrides: Override[]) => void
}) {
  const exceptions = exceptionsOf(value)
  const set = (from: string, next: Exception | null) =>
    onChange(
      overridesOf(
        next
          ? exceptions.map((one) => (one.from === from ? next : one))
          : exceptions.filter((one) => one.from !== from),
      ),
    )
  return (
    <>
      {exceptions.length > 0 && (
        <ul
          className="grid divide-y rounded-lg border"
          aria-label={translate('schedulingSettingsOverrides')}
        >
          {exceptions.map((one) => (
            <ExceptionRow key={one.from} exception={one} onChange={(next) => set(one.from, next)} />
          ))}
        </ul>
      )}
      <AddException
        exceptions={exceptions}
        onAdd={(added) =>
          onChange(
            overridesOf([...exceptions, added].toSorted((a, b) => a.from.localeCompare(b.from))),
          )
        }
      />
    </>
  )
}

function ExceptionRow({
  exception,
  onChange,
}: {
  exception: Exception
  onChange: (next: Exception | null) => void
}) {
  const dates = exceptionDates(exception)
  const { ranges } = exception
  const problems = rangeProblems(ranges)
  const next = nextRange(ranges)
  const setRanges = (list: Range[]) => onChange({ ...exception, ranges: list })
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 px-3 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
      <span className="flex min-h-9 items-center text-body-sm font-medium">{dates}</span>
      <div className="col-span-full row-start-2 flex sm:col-span-1 sm:col-start-2 sm:row-start-1">
        <Segmented
          label={translate('schedulingSettingsExceptionKind', { dates })}
          value={ranges.length > 0 ? 'hours' : 'off'}
          options={[
            { value: 'off', label: translate('schedulingSettingsDayOff') },
            { value: 'hours', label: translate('schedulingSettingsOtherHours') },
          ]}
          onChange={(kind) => setRanges(kind === 'off' ? [] : [{ ...DEFAULT_RANGE }])}
        />
      </div>
      {ranges.length > 0 && (
        // Under the choice, not beside it: two whole 12-hour clocks need the row's width.
        <div className="col-span-full row-start-3 grid min-w-0 gap-2 sm:col-span-1 sm:col-start-2 sm:row-start-2">
          {ranges.map((range, index) => (
            // Ranges have no id; the index keeps a native select mounted while its value changes.
            <div key={index} className="flex items-center gap-2">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <ClockSelect
                  label={translate('schedulingSettingsFrom', { day: dates })}
                  value={range.start}
                  invalid={problems.has(index)}
                  onChange={(start) =>
                    setRanges(ranges.map((one, i) => (i === index ? { ...one, start } : one)))
                  }
                />
                <span aria-hidden className="text-muted-foreground">
                  –
                </span>
                <ClockSelect
                  label={translate('schedulingSettingsTo', { day: dates })}
                  value={range.end}
                  invalid={problems.has(index)}
                  onChange={(end) =>
                    setRanges(ranges.map((one, i) => (i === index ? { ...one, end } : one)))
                  }
                />
              </span>
              {index === 0 ? (
                <IconAction
                  label={translate('schedulingSettingsAddWindow', { day: dates })}
                  tip={translate('schedulingSettingsAddRange')}
                  disabled={!next}
                  onClick={() => next && setRanges([...ranges, next])}
                >
                  <Plus />
                </IconAction>
              ) : (
                <IconAction
                  label={translate('schedulingSettingsRemoveWindow', { day: dates })}
                  tip={translate('schedulingSettingsRemoveRange')}
                  onClick={() => setRanges(ranges.filter((_, i) => i !== index))}
                >
                  <Trash2 />
                </IconAction>
              )}
            </div>
          ))}
        </div>
      )}
      {/* Placed by the grid: under the time ranges when there are any, else under the choice. */}
      <Input
        aria-label={translate('schedulingSettingsExceptionNote', { dates })}
        placeholder={translate('schedulingSettingsExceptionNotePlaceholder')}
        maxLength={MAX_EXCEPTION_NOTE}
        value={exception.note ?? ''}
        onChange={(event) => onChange({ ...exception, note: event.target.value })}
        className="col-span-full sm:col-span-1 sm:col-start-2"
      />
      <div className="col-start-2 row-start-1 sm:col-start-3">
        <IconAction
          label={translate('schedulingSettingsRemoveOverride', { date: dates })}
          tip={translate('schedulingSettingsRemoveException')}
          onClick={() => onChange(null)}
        >
          <Trash2 />
        </IconAction>
      </div>
    </li>
  )
}

/** "Add exception": a calendar for one day (one click) or a range (a first and a last click), added as days off. */
function AddException({
  exceptions,
  onAdd,
}: {
  exceptions: readonly Exception[]
  onAdd: (added: Exception) => void
}) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<{ from: Date | undefined; to?: Date | undefined }>()
  const from = picked?.from ? toCivil(picked.from) : ''
  const until = picked?.to ? toCivil(picked.to) : from
  const problem = !from
    ? null
    : daysOf(from, until).length > MAX_EXCEPTION_DAYS
      ? translate('schedulingSettingsExceptionTooLong', { max: MAX_EXCEPTION_DAYS })
      : exceptions.some((one) => one.from <= until && from <= one.until)
        ? translate('schedulingSettingsExceptionOverlap')
        : null
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setPicked(undefined)
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="w-fit">
          <Plus />
          {translate('schedulingSettingsAddOverride')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="grid w-auto gap-2 p-3"
        aria-label={translate('schedulingSettingsOverrideDate')}
      >
        <Calendar
          mode="range"
          weekStartsOn={1}
          selected={picked}
          defaultMonth={exceptions.at(-1) ? toDate(exceptions.at(-1)?.until ?? '') : undefined}
          onSelect={setPicked}
        />
        <p className="max-w-72 text-body-sm text-muted-foreground">
          {from ? exceptionDates({ from, until }) : translate('schedulingSettingsExceptionPick')}
        </p>
        <p role="alert" className="max-w-72 text-body-sm text-destructive empty:hidden">
          {problem}
        </p>
        <Button
          type="button"
          size="sm"
          disabled={!from || !!problem}
          onClick={() => {
            onAdd({ from, until, ranges: [] })
            setOpen(false)
            setPicked(undefined)
          }}
        >
          {translate('schedulingSettingsAddDates')}
        </Button>
      </PopoverContent>
    </Popover>
  )
}

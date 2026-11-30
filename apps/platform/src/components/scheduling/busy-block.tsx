'use client'
import { Button } from '@helvetly/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@helvetly/ui/components/popover'
import { ArrowUpRight, CalendarClock, MapPin } from 'lucide-react'
import { useId } from 'react'

import { translate } from '@/lib/i18n'
import { calendarTint, clock, dayLabel, zoned, type Busy } from '@/lib/scheduling'

import { MapLink } from './address-input'
import { LinkedText } from './linked-text'

/**
 * A busy time from a host's own calendar, in its calendar's colour: the event's title and place when the viewer may
 * see them (the API decides), else "Busy". Opens a popover with the event, or whose calendar it is busy in.
 */
export function BusyBlock({
  block,
  start,
  end,
  top,
  height,
  zone,
  hostName,
}: {
  block: Busy
  /** Wall-clock minutes of the day shown. */
  start: number
  end: number
  top: number
  height: number
  zone: string
  hostName?: string
}) {
  const details = block.details ?? null
  const title = details?.title || translate('schedBusy')
  const tint = calendarTint(block.color)
  const titleId = useId()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="busy-block"
          className="absolute inset-x-0.5 flex cursor-pointer flex-col overflow-hidden rounded-md border-l-[3px] px-1.5 text-left text-caption leading-tight transition-[filter] outline-none hover:brightness-[0.97] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
          style={{ top, height, ...tint }}
        >
          <span className="sr-only">
            {translate('schedCalendarEventBlock', { title, start: clock(start), end: clock(end) })}
          </span>
          {height >= 18 && (
            <span
              aria-hidden
              className={`flex w-full min-w-0 items-center gap-1 font-medium ${height >= 34 ? 'pt-0.5' : 'my-auto'}`}
            >
              <CalendarClock aria-hidden className="size-3 shrink-0" />
              <span className="truncate">{title}</span>
            </span>
          )}
          {height >= 34 && (
            <span aria-hidden className="w-full truncate tabular-nums opacity-80">
              {details?.all_day ? translate('schedAllDay') : `${clock(start)}–${clock(end)}`}
              {details?.location && height < 50 ? ` · ${details.location}` : ''}
            </span>
          )}
          {height >= 50 && details?.location && (
            <span aria-hidden className="w-full truncate opacity-80">
              {details.location}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-labelledby={titleId}
        className="w-80 gap-3 p-4"
        data-slot="busy-details"
      >
        <BusyDetailsView block={block} zone={zone} hostName={hostName} titleId={titleId} />
      </PopoverContent>
    </Popover>
  )
}

function when(block: Busy, zone: string) {
  const from = zoned(block.starts_at, zone)
  if (block.details?.all_day) {
    // An all-day event ends at the next midnight: its last day is the minute before.
    const last = zoned(new Date(Date.parse(block.ends_at) - 60_000), zone)
    const days =
      last.date === from.date
        ? dayLabel(from.date)
        : `${dayLabel(from.date)} – ${dayLabel(last.date)}`
    return `${days} · ${translate('schedAllDay')}`
  }
  const to = zoned(block.ends_at, zone)
  return to.date === from.date
    ? `${dayLabel(from.date)}, ${clock(from.minutes)}–${clock(to.minutes)}`
    : `${dayLabel(from.date)} ${clock(from.minutes)} – ${dayLabel(to.date)} ${clock(to.minutes)}`
}

function BusyDetailsView({
  block,
  zone,
  hostName,
  titleId,
}: {
  block: Busy
  zone: string
  hostName?: string
  titleId: string
}) {
  const details = block.details
  const dot = (
    <span
      aria-hidden
      className="mt-1.5 size-2.5 shrink-0 rounded-full"
      style={{ backgroundColor: calendarTint(block.color).borderColor }}
    />
  )
  return (
    <>
      <div className="flex items-start gap-2.5">
        {dot}
        <div className="grid min-w-0 gap-0.5">
          <p id={titleId} className="text-sm font-medium break-words">
            {details?.title || translate('schedBusy')}
          </p>
          <p className="text-body-sm text-muted-foreground tabular-nums">{when(block, zone)}</p>
        </div>
      </div>
      {details ? (
        <>
          {details.location && (
            <div className="flex items-start gap-2 text-body-sm">
              <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 break-words">
                <LinkedText text={details.location} />
              </span>
              {/* A meeting link as the place is opened, not looked up on a map. */}
              {!/^https?:\/\//.test(details.location) && (
                <MapLink location={details.location} className="shrink-0" />
              )}
            </div>
          )}
          {details.description && (
            <p className="max-h-40 overflow-y-auto text-body-sm break-words whitespace-pre-line text-muted-foreground">
              <LinkedText text={details.description} />
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
              <CalendarClock aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{details.calendar}</span>
            </span>
            {details.url && (
              <Button asChild variant="outline" size="sm">
                <a href={details.url} target="_blank" rel="noreferrer">
                  {translate(
                    details.provider === 'microsoft' ? 'schedOpenInOutlook' : 'schedOpenInGoogle',
                  )}
                  <ArrowUpRight aria-hidden />
                </a>
              </Button>
            )}
          </div>
        </>
      ) : (
        <p className="text-body-sm text-muted-foreground">
          {hostName
            ? translate('schedBusyPrivate', { name: hostName })
            : translate('schedBusyPrivateUnknown')}
        </p>
      )}
    </>
  )
}

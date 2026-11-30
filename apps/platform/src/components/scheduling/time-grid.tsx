'use client'
import { Popover, PopoverAnchor, PopoverContent } from '@helvetly/ui/components/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { cn } from '@helvetly/ui/lib/utils'
import { Check, ChevronDown, ChevronUp, Lock, Plus } from 'lucide-react'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'

import { translate } from '@/lib/i18n'
import {
  clock,
  dayLabel,
  hostColor,
  hostTint,
  instantOf,
  isOpen,
  longDayLabel,
  timeLabel,
  zoned,
  type Busy,
  type Occurrence,
  type Person,
  withWhom,
} from '@/lib/scheduling'

import { hasStarted, HostDot, PAST_HATCH } from './bits'
import { BusyBlock } from './busy-block'
import { DAY_OFF_TINT, dayOffHint, type DaysOff } from './day-off'
import type { Hours } from './hours-menu'
import { clipToDay, fittedHour, layoutDay, notPast, snapMinutes } from './layout'
import { SessionPeek } from './session-peek'

const SNAP = 15
const MIN_LENGTH = 15
/** The hour axis' width; the heading row and the body share one column template with it. */
const AXIS = '3.5rem'

type Drag = {
  occurrence: Occurrence
  mode: 'move' | 'resize'
  x: number
  y: number
  /** The session's start and end on the grid's wall clock. */
  start: { date: string; minutes: number }
  end: { date: string; minutes: number }
  dMinutes: number
  dDays: number
  moved: boolean
}

/** Day or week as a time grid: sessions placed by their wall-clock time in `zone`, busy times from now on in their calendar's colour, `lanes` side by side. */
export function TimeGrid({
  days,
  zone,
  occurrences,
  busy,
  lanes,
  now,
  hours,
  daysOff,
  canWrite,
  onOpen,
  onCreate,
  onMove,
  onShowAll,
  hostName,
}: {
  days: string[]
  zone: string
  occurrences: Occurrence[]
  busy: Busy[]
  /** Hosts shown side by side in each day; null shows everyone in one column. */
  lanes: Person[] | null
  now: Date
  /** The hours shown; sessions outside them are counted at the column's top or bottom edge. */
  hours: Hours
  daysOff: DaysOff
  canWrite: boolean
  onOpen: (occurrence: Occurrence) => void
  /** Without minutes (a day's heading), the page picks a sensible start. */
  onCreate: (date: string, minutes?: number, hostId?: string) => void
  onMove: (occurrence: Occurrence, startsAt: Date, endsAt: Date) => void
  /** Shows the full day, from an edge's count of hidden sessions. */
  onShowAll: () => void
  /** A host's name, for whose calendar a busy time is from. */
  hostName?: (id: string) => string | undefined
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLDivElement>(null)
  const firstDay = useRef<HTMLDivElement>(null)
  // The height under the sticky headings, kept current as the window or the headings change size.
  const [space, setSpace] = useState(0)
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    const measure = () => setSpace(element.clientHeight - (heading.current?.offsetHeight ?? 0))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (heading.current) observer.observe(heading.current)
    return () => observer.disconnect()
  }, [])
  const [drag, setDrag] = useState<Drag | null>(null)
  const hintId = useId()
  const today = zoned(now, zone)

  const first = hours.from * 60
  const last = hours.to * 60
  /** A wall-clock minute's offset from the top of the grid. */
  const hour = fittedHour(space, hours.to - hours.from)
  const y = (minutes: number) => ((minutes - first) / 60) * hour
  const template = `${AXIS} repeat(${days.length}, minmax(0, 1fr))`
  const showsToday = days.includes(today.date)
  const nowShown = showsToday && today.minutes >= first && today.minutes <= last
  // Now (today on show) or 08:00, a third of the way down.
  const openAt = y(Math.min(last, Math.max(first, showsToday ? today.minutes : 8 * 60)))
  // The page gives each range its own grid (key), so this runs on open and on another range.
  useLayoutEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = Math.max(0, openAt - element.clientHeight / 3)
  }, [openAt])
  /** Minutes of `day` that have passed: no new session starts there, and none is moved there. */
  const pastUntil = (day: string) =>
    day < today.date ? 1440 : day === today.date ? today.minutes : 0

  const upcomingBusy = notPast(busy, now)
  const laneList = lanes ?? [null]
  const laneOf = (hostId: string | null | undefined) =>
    lanes
      ? Math.max(
          0,
          lanes.findIndex((lane) => lane.id === hostId),
        )
      : 0

  const shifted = (occurrence: Occurrence) => {
    if (drag?.occurrence.id !== occurrence.id) return null
    const startDate = days[days.indexOf(drag.start.date) + drag.dDays] ?? drag.start.date
    const startMinutes =
      drag.mode === 'move' ? drag.start.minutes + drag.dMinutes : drag.start.minutes
    const length =
      drag.mode === 'move'
        ? lengthOf(occurrence)
        : Math.max(MIN_LENGTH, lengthOf(occurrence) + drag.dMinutes)
    return { startDate, startMinutes, length }
  }

  const finish = (target: Drag) => {
    const startDate = days[days.indexOf(target.start.date) + target.dDays] ?? target.start.date
    const length =
      target.mode === 'move'
        ? lengthOf(target.occurrence)
        : Math.max(MIN_LENGTH, lengthOf(target.occurrence) + target.dMinutes)
    const startMinutes =
      target.mode === 'move' ? target.start.minutes + target.dMinutes : target.start.minutes
    const startsAt =
      target.mode === 'move' || target.dDays !== 0
        ? instantOf(startDate, startMinutes, zone)
        : new Date(target.occurrence.starts_at)
    if (startsAt.getTime() !== Date.parse(target.occurrence.starts_at) && startsAt < now) return
    onMove(target.occurrence, startsAt, new Date(startsAt.getTime() + length * 60_000))
  }

  /** Open sessions that have not started move; a started one keeps its time. */
  const movable = (occurrence: Occurrence) =>
    canWrite && isOpen(occurrence.status) && !hasStarted(occurrence, now)

  const pointerDown = (
    event: PointerEvent<HTMLElement>,
    occurrence: Occurrence,
    mode: Drag['mode'],
  ) => {
    if (!movable(occurrence) || event.button !== 0) return
    event.stopPropagation()
    setDrag({
      occurrence,
      mode,
      x: event.clientX,
      y: event.clientY,
      start: zoned(occurrence.starts_at, zone),
      end: zoned(occurrence.ends_at, zone),
      dMinutes: 0,
      dDays: 0,
      moved: false,
    })
  }
  // The session whose short card is open: a click shows it, its "Session details" opens the drawer.
  const [peek, setPeek] = useState<string | null>(null)
  const pointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!drag) return
    const width = firstDay.current?.clientWidth ?? 0
    const dMinutes = snapMinutes(event.clientY - drag.y, hour, SNAP)
    const dDays =
      drag.mode === 'move' && width > 0 ? Math.round((event.clientX - drag.x) / width) : 0
    const index = days.indexOf(drag.start.date)
    const clamped = Math.min(days.length - 1 - index, Math.max(-index, dDays))
    const moved =
      drag.moved || Math.abs(event.clientY - drag.y) > 4 || Math.abs(event.clientX - drag.x) > 4
    setDrag({ ...drag, dMinutes, dDays: index === -1 ? 0 : clamped, moved })
  }
  const pointerUp = () => {
    if (!drag) return
    setDrag(null)
    if (drag.moved && (drag.dMinutes !== 0 || drag.dDays !== 0)) finish(drag)
    else if (!drag.moved) setPeek(drag.occurrence.id)
  }

  const keyDown = (event: KeyboardEvent<HTMLElement>, occurrence: Occurrence) => {
    if (!event.altKey || !movable(occurrence)) return
    const vertical = { ArrowUp: -SNAP, ArrowDown: SNAP }[event.key]
    const horizontal = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (vertical === undefined && horizontal === undefined) return
    event.preventDefault()
    const start = new Date(occurrence.starts_at)
    const end = new Date(occurrence.ends_at)
    if (event.shiftKey && vertical !== undefined) {
      const nextEnd = new Date(end.getTime() + vertical * 60_000)
      if (nextEnd.getTime() - start.getTime() >= MIN_LENGTH * 60_000)
        onMove(occurrence, start, nextEnd)
      return
    }
    const local = zoned(start, zone)
    const index = days.indexOf(local.date)
    const date = horizontal ? (days[index + horizontal] ?? local.date) : local.date
    const startsAt = instantOf(date, local.minutes + (vertical ?? 0), zone)
    if (startsAt < now) return
    onMove(occurrence, startsAt, new Date(startsAt.getTime() + lengthOf(occurrence) * 60_000))
  }

  return (
    <div className="flex min-h-80 flex-1 flex-col overflow-hidden border-t bg-card">
      <p id={hintId} className="sr-only">
        {translate('schedKeyboardHint')}
      </p>
      {/* The inset on the right keeps the last column's focus rings inside the scroller; headings share it. */}
      <div ref={scroller} data-grid-scroller className="min-h-0 flex-1 overflow-y-auto pr-1">
        {/* Day (and host) headings stick in the same scroller and share the body's column template. */}
        <div
          ref={heading}
          className="sticky top-0 z-40 grid border-b bg-card"
          style={{ gridTemplateColumns: template }}
        >
          <div />
          {days.map((day) => {
            const dayOff = daysOff.get(day)
            const addLabel = translate('schedNewSessionOn', { day: longDayLabel(day) })
            return (
              <div
                key={day}
                data-day-heading={day}
                data-day-off={dayOff ? true : undefined}
                className={cn(
                  'group/head relative grid min-w-0 border-l px-1 py-1.5 text-center',
                  dayOff && DAY_OFF_TINT,
                )}
              >
                <span
                  className={cn(
                    'truncate text-body-sm',
                    day === today.date ? 'font-semibold text-brand' : 'text-muted-foreground',
                  )}
                >
                  {dayLabel(day)}
                </span>
                {dayOff && (
                  <span title={dayOffHint(dayOff)} className="truncate text-caption text-warning">
                    <span className="sr-only">{translate('schedDayOff')}: </span>
                    {dayOff}
                  </span>
                )}
                {canWrite && day >= today.date && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={dayOff ? `${addLabel}. ${dayOffHint(dayOff)}` : addLabel}
                        data-add-day={day}
                        onClick={() => onCreate(day)}
                        className="absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover/head:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{addLabel}</TooltipContent>
                  </Tooltip>
                )}
                {lanes && (
                  <span
                    className="grid"
                    style={{ gridTemplateColumns: `repeat(${lanes.length}, minmax(0, 1fr))` }}
                  >
                    {lanes.map((lane) => (
                      <span
                        key={lane.id}
                        className="flex min-w-0 items-center justify-center gap-1 text-caption text-muted-foreground"
                      >
                        <HostDot id={lane.id} />
                        <span className="truncate">{lane.name.split(' ')[0]}</span>
                      </span>
                    ))}
                  </span>
                )}
              </div>
            )
          })}
        </div>

        <div
          data-grid-body
          className="relative grid"
          style={{ gridTemplateColumns: template, height: y(last) }}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={() => setDrag(null)}
        >
          <div className="relative" aria-hidden>
            {/* Every hour of the range, the first under the headings and the last above the bottom edge. */}
            {Array.from({ length: hours.to - hours.from + 1 }, (_, i) => hours.from + i).map(
              (at) => (
                <span
                  key={at}
                  data-hour-label={at}
                  className={cn(
                    'absolute right-2 text-caption text-muted-foreground tabular-nums',
                    at === hours.from
                      ? 'translate-y-0.5'
                      : at === hours.to
                        ? '-translate-y-full'
                        : '-translate-y-1/2',
                  )}
                  style={{ top: y(at * 60) }}
                >
                  {clock((at % 24) * 60)}
                </span>
              ),
            )}
            {nowShown && (
              <span
                data-now-pill
                className="absolute right-1 z-10 -translate-y-1/2 rounded-full bg-primary px-1.5 py-0.5 text-caption leading-none font-semibold text-primary-foreground tabular-nums"
                style={{ top: y(today.minutes) }}
              >
                {clock(today.minutes)}
              </span>
            )}
          </div>
          {/* Hour lines across the day columns. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ gridColumn: '2 / -1' }}
          >
            {Array.from({ length: hours.to - hours.from }, (_, i) => (
              <div key={i} className="border-t border-border/60" style={{ height: hour }} />
            ))}
          </div>
          {days.map((day, index) => (
            <div
              key={day}
              ref={index === 0 ? firstDay : undefined}
              data-day-column={day}
              data-day-off={daysOff.has(day) || undefined}
              title={daysOff.has(day) ? dayOffHint(daysOff.get(day) ?? '') : undefined}
              className={cn('relative grid border-l', day === today.date && 'bg-brand/5')}
              style={{ gridTemplateColumns: `repeat(${laneList.length}, minmax(0, 1fr))` }}
            >
              {daysOff.has(day) && (
                <div
                  aria-hidden
                  className={cn('pointer-events-none absolute inset-0', DAY_OFF_TINT)}
                />
              )}
              {pastUntil(day) > first && (
                <div
                  aria-hidden
                  data-past
                  className={cn('pointer-events-none absolute inset-x-0 top-0', PAST_HATCH)}
                  style={{ height: y(Math.min(last, pastUntil(day))) }}
                />
              )}
              {laneList.map((lane, laneIndex) => (
                <DayColumn
                  key={lane?.id ?? 'all'}
                  day={day}
                  zone={zone}
                  lane={lane}
                  hours={hours}
                  divided={laneIndex > 0}
                  occurrences={occurrences.filter(
                    (entry) => !lanes || laneOf(entry.host?.id) === laneIndex,
                  )}
                  busy={upcomingBusy.filter(
                    (block) => !lanes || laneOf(block.host_id) === laneIndex,
                  )}
                  canWrite={canWrite}
                  movable={movable}
                  now={now}
                  pastUntil={pastUntil(day)}
                  hintId={hintId}
                  shifted={shifted}
                  dragging={drag?.moved ? drag.occurrence.id : null}
                  onCreate={onCreate}
                  onOpen={onOpen}
                  peek={peek}
                  onPeek={setPeek}
                  onPointerDown={pointerDown}
                  onKeyDown={keyDown}
                  onShowAll={onShowAll}
                  hostName={hostName}
                  hour={hour}
                />
              ))}
              {day === today.date && nowShown && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 z-20 h-0.5 -translate-y-px bg-primary"
                  style={{ top: y(today.minutes) }}
                />
              )}
            </div>
          ))}
          {nowShown && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 z-20 h-px bg-brand/50"
              style={{ gridColumn: '2 / -1', top: y(today.minutes) }}
            />
          )}
        </div>
      </div>
    </div>
  )
}

const lengthOf = (occurrence: Occurrence) =>
  Math.round((Date.parse(occurrence.ends_at) - Date.parse(occurrence.starts_at)) / 60_000)

function DayColumn({
  day,
  zone,
  lane,
  hours,
  divided,
  occurrences,
  busy,
  canWrite,
  movable,
  now,
  pastUntil,
  hintId,
  shifted,
  dragging,
  onCreate,
  onOpen,
  peek,
  onPeek,
  onPointerDown,
  onKeyDown,
  onShowAll,
  hostName,
  hour,
}: {
  day: string
  zone: string
  lane: Person | null
  hours: Hours
  divided: boolean
  occurrences: Occurrence[]
  busy: Busy[]
  canWrite: boolean
  movable: (occurrence: Occurrence) => boolean
  now: Date
  pastUntil: number
  hintId: string
  shifted: (
    occurrence: Occurrence,
  ) => { startDate: string; startMinutes: number; length: number } | null
  dragging: string | null
  onCreate: (date: string, minutes: number, hostId?: string) => void
  onOpen: (occurrence: Occurrence) => void
  peek: string | null
  onPeek: (id: string | null) => void
  onPointerDown: (
    event: PointerEvent<HTMLElement>,
    occurrence: Occurrence,
    mode: 'move' | 'resize',
  ) => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>, occurrence: Occurrence) => void
  onShowAll: () => void
  hostName?: (id: string) => string | undefined
  /** An hour's height in pixels. */
  hour: number
}) {
  const first = hours.from * 60
  const last = hours.to * 60
  const y = (minutes: number) => ((minutes - first) / 60) * hour
  /** A block clipped to the shown hours; null when it lies wholly outside them. */
  const shown = <T extends { start: number; end: number }>(block: T) => {
    const start = Math.max(first, block.start)
    const end = Math.min(last, block.end)
    return end > start ? { ...block, start, end } : null
  }
  const inDay = occurrences.flatMap((occurrence) => {
    const moved = shifted(occurrence)
    const start = zoned(occurrence.starts_at, zone)
    const end = zoned(occurrence.ends_at, zone)
    const clipped = moved
      ? moved.startDate === day
        ? { start: moved.startMinutes, end: Math.min(1440, moved.startMinutes + moved.length) }
        : null
      : clipToDay(start.date, start.minutes, end.date, end.minutes, day)
    return clipped ? [{ id: occurrence.id, occurrence, ...clipped }] : []
  })
  const earlier = inDay.filter((span) => span.end <= first).length
  const later = inDay.filter((span) => span.start >= last).length
  const spans = inDay.flatMap((span) => shown(span) ?? [])
  const placed = layoutDay(spans)
  const busyBlocks = busy.flatMap((block, index) => {
    const start = zoned(block.starts_at, zone)
    const end = zoned(block.ends_at, zone)
    const clipped = clipToDay(start.date, start.minutes, end.date, end.minutes, day)
    const visible = clipped && shown(clipped)
    return visible
      ? [{ ...visible, busy: block, key: `${block.host_id}-${block.starts_at}-${index}` }]
      : []
  })

  return (
    <div className={cn('relative', divided && 'border-l border-dashed border-border/60')}>
      {canWrite &&
        Array.from({ length: (hours.to - hours.from) * 2 }, (_, i) => hours.from * 2 + i)
          .filter((i) => (i + 1) * 30 > pastUntil)
          .map((i) => (
            <button
              key={i}
              type="button"
              tabIndex={-1}
              aria-label={translate('schedNewSessionAt', {
                day: dayLabel(day),
                time: clock(i * 30),
              })}
              onClick={() => onCreate(day, i * 30, lane?.id)}
              className="absolute inset-x-0 cursor-cell hover:bg-muted/50"
              style={{ top: y(i * 30), height: hour / 2 }}
            />
          ))}
      {busyBlocks.map((block) => (
        <BusyBlock
          key={block.key}
          block={block.busy}
          start={block.start}
          end={block.end}
          top={Math.round(y(block.start))}
          height={Math.round(y(block.end)) - Math.round(y(block.start))}
          zone={zone}
          hostName={hostName?.(block.busy.host_id)}
        />
      ))}
      {placed.map((block) => {
        const occurrence = spans.find((span) => span.id === block.id)?.occurrence
        if (!occurrence) return null
        const color = hostColor(occurrence.host?.id)
        const canMove = movable(occurrence)
        const started = hasStarted(occurrence, now)
        const closed = occurrence.status.startsWith('cancelled') || occurrence.status === 'declined'
        // Whole pixels: a fitted hour is fractional, and a label must sit in the middle of its box.
        const top = Math.round(y(block.start))
        const height = Math.max(Math.round(y(block.end)) - top, 20)
        return (
          <div
            key={block.id}
            className={cn('absolute z-10 px-0.5', dragging === block.id && 'z-30 opacity-90')}
            style={{
              top,
              height,
              left: `${(block.col / block.cols) * 100}%`,
              width: `${100 / block.cols}%`,
            }}
          >
            <Popover
              open={peek === block.id}
              onOpenChange={(open) => !open && peek === block.id && onPeek(null)}
            >
              <PopoverAnchor asChild>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={peek === block.id}
                  aria-describedby={canMove ? hintId : undefined}
                  data-locked={started || undefined}
                  onPointerDown={(event) => onPointerDown(event, occurrence, 'move')}
                  onClick={(event) => {
                    // A movable block opens on pointer-up (a drag must not open it); Enter, Space and fixed blocks here.
                    if (event.detail === 0 || !canMove) onPeek(occurrence.id)
                  }}
                  onKeyDown={(event) => onKeyDown(event, occurrence)}
                  className={cn(
                    'flex size-full touch-none flex-col items-start overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left text-caption outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset',
                    // A title-only block centres its one line at the caption's paired line height; two lines stack tight.
                    height >= 34 ? 'leading-tight' : 'justify-center',
                    canMove ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
                    occurrence.status === 'requested' && 'border border-l-[3px] border-dashed',
                    closed && 'opacity-60',
                  )}
                  style={{
                    backgroundColor: hostTint(occurrence.host?.id, closed ? 12 : 22),
                    borderColor: color,
                  }}
                >
                  <span
                    className={cn(
                      'flex w-full items-center gap-1 font-medium',
                      closed && 'line-through',
                    )}
                  >
                    {occurrence.status === 'attended' && (
                      <Check
                        aria-label={translate('schedStatusAttended')}
                        className="size-3 shrink-0"
                      />
                    )}
                    <span className="truncate">{occurrence.title}</span>
                    {started && (
                      <Lock
                        aria-label={translate('schedTimeLocked')}
                        className="ml-auto size-3 shrink-0 opacity-70"
                      />
                    )}
                  </span>
                  {height >= 34 && (
                    <span className="w-full truncate text-muted-foreground">
                      {timeLabel(occurrence.starts_at, zone)} · {withWhom(occurrence)}
                    </span>
                  )}
                </button>
              </PopoverAnchor>
              <PopoverContent
                align="start"
                aria-labelledby={`peek-${block.id}`}
                className="w-80 gap-3 p-4"
                data-slot="session-peek"
              >
                <SessionPeek
                  occurrence={occurrence}
                  zone={zone}
                  color={color}
                  titleId={`peek-${block.id}`}
                  onDetails={() => {
                    onPeek(null)
                    onOpen(occurrence)
                  }}
                />
              </PopoverContent>
            </Popover>
            {canMove && (
              <span
                aria-hidden
                onPointerDown={(event) => onPointerDown(event, occurrence, 'resize')}
                className="absolute inset-x-1 bottom-0 h-1.5 cursor-ns-resize touch-none"
              />
            )}
          </div>
        )
      })}
      {earlier > 0 && (
        <EdgeCount
          edge="top"
          label={translate('schedEarlier', { count: earlier })}
          onClick={onShowAll}
        />
      )}
      {later > 0 && (
        <EdgeCount
          edge="bottom"
          label={translate('schedLater', { count: later })}
          onClick={onShowAll}
        />
      )}
    </div>
  )
}

/** "2 earlier" or "1 later" at a day column's edge: sessions outside the shown hours, one click from the full day. */
function EdgeCount({
  edge,
  label,
  onClick,
}: {
  edge: 'top' | 'bottom'
  label: string
  onClick: () => void
}) {
  const Icon = edge === 'top' ? ChevronUp : ChevronDown
  return (
    <button
      type="button"
      onClick={onClick}
      title={translate('schedShowFullDay')}
      className={cn(
        'absolute inset-x-0.5 z-20 flex items-center justify-center gap-0.5 rounded-sm bg-muted px-1 text-caption text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground',
        edge === 'top' ? 'top-0.5' : 'bottom-0.5',
      )}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  )
}

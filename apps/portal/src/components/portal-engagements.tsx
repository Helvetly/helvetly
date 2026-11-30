'use client'
import { type Tone } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { Loader } from '@helvetly/ui/components/loader'
import { Meter } from '@helvetly/ui/components/meter'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@helvetly/ui/components/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { byDay, formatDay } from '@helvetly/ui/lib/days'
import { fragmentId } from '@helvetly/ui/lib/fragment-id'
import { cn } from '@helvetly/ui/lib/utils'
import { useQuery } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Gauge,
  History,
  MessageSquareHeart,
} from 'lucide-react'
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react'

import { civilToday, daysLeftText, formatPeriod } from '@/lib/dates'
import { entryCount, isActive, usageTone, usedShare } from '@/lib/engagements'
import { translate } from '@/lib/i18n'
import {
  listPortalEngagementHistory,
  listPortalEngagements,
  portalKeys,
  type PortalEngagement,
  type PortalEngagementPeriod,
} from '@/lib/portal'
import { amountOf, shortAmount } from '@/lib/units'

import {
  cardClass,
  EmptyState,
  labelClass,
  metaClass,
  PageHeader,
  RetryAlert,
  StatusDot,
} from './portal-bits'

/** The most the overage segment may take of the bar (as the staff engagement bar). */
const MAX_OVER_SHARE = 0.5

export function UsageBar({ engagement }: { engagement: PortalEngagement }) {
  const period = engagement.current_period
  if (!period) return null
  const quantity = Number(engagement.quantity)
  return (
    <Meter
      label={translate('ofUsed', {
        used: Number(period.used),
        total: amountOf(quantity, engagement.unit),
      })}
      value={Math.min(Number(period.used), quantity * (1 + MAX_OVER_SHARE))}
      max={quantity}
      tone="progress"
    />
  )
}

const PER: Record<string, string> = {
  weekly: translate('dynamicWeek'),
  monthly: translate('dynamicMonth'),
  quarterly: translate('dynamicQuarter'),
  yearly: translate('dynamicYear'),
}

/** "10 hours per month"; a one-off ('none') is "10 hours in total". */
const commitment = ({ quantity, unit, recurrence }: PortalEngagement) =>
  `${amountOf(quantity, unit)} ${PER[recurrence] ? translate('dynamicPer', { value1: PER[recurrence] }) : translate('inTotal')}`

/** Why a past engagement is over, with a dot that says how: amber for one that lapsed, else neutral. */
const PAST: Record<Exclude<PortalEngagement['status'], 'active'>, [string, Tone]> = {
  ended: [translate('ended'), 'neutral'],
  cancelled: [translate('statusCancelled'), 'neutral'],
  expired: [translate('statusExpired'), 'amber'],
  used_up: [translate('statusUsedUp'), 'neutral'],
}

type Entry = PortalEngagementPeriod['entries'][number]

/** Sums decimal quantities without float noise ("0.1" + "0.2" is 0.3). */
const total = (entries: Entry[]) =>
  Math.round(entries.reduce((sum, entry) => sum + Number(entry.quantity) * 1000, 0)) / 1000

const STROKE: Record<ReturnType<typeof usageTone>, string> = {
  brand: 'stroke-violet-solid',
  success: 'stroke-success-solid',
  warning: 'stroke-warning-solid',
  neutral: 'stroke-muted-foreground/60',
}

const RING_RADIUS = 27
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

/** The share used as a ring around its percentage; full (in warning) past the limit. Decorative: the text says it. */
function UsageRing({ engagement }: { engagement: PortalEngagement }) {
  const share = usedShare(engagement)
  const tone = usageTone(engagement)
  return (
    <div className="relative grid size-18 shrink-0 place-items-center">
      <svg aria-hidden viewBox="0 0 64 64" data-ring={tone} className="absolute inset-0 -rotate-90">
        <circle
          cx="32"
          cy="32"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="6"
          className="stroke-muted"
        />
        {share > 0 && (
          <circle
            cx="32"
            cy="32"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={RING_LENGTH}
            // A sliver for any use, so 1 of 1000 still shows.
            strokeDashoffset={RING_LENGTH * (1 - Math.max(Math.min(share, 1), 0.02))}
            className={cn('transition-[stroke-dashoffset] duration-500', STROKE[tone])}
          />
        )}
      </svg>
      <span className="text-body-sm font-medium tabular-nums">{Math.round(share * 100)}%</span>
    </div>
  )
}

/** The use as the card's centrepiece: the ring, "4 of 10 h" in large type, what is left (or over) below. */
function Usage({ engagement }: { engagement: PortalEngagement }) {
  const period = engagement.current_period!
  const active = isActive(engagement)
  const quantity = Number(engagement.quantity)
  const overage = Number(period.overage)
  const remaining = Number(period.remaining)
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-muted/50 p-4 sm:min-w-72">
      <progress
        className="sr-only"
        aria-label={translate('ofUsed', {
          used: Number(period.used),
          total: amountOf(quantity, engagement.unit),
        })}
        max={quantity}
        value={Math.min(Number(period.used), quantity)}
      />
      <UsageRing engagement={engagement} />
      <div className="grid min-w-0 gap-0.5">
        <p className={labelClass}>
          {active && engagement.recurrence !== 'none'
            ? translate('listsUsedThisPeriod')
            : translate('used')}
        </p>
        <p data-usage className="tabular-nums">
          <span className="text-page font-semibold tracking-tight">{Number(period.used)}</span>{' '}
          <span className="text-body text-muted-foreground">
            {translate('ofTotal', { total: shortAmount(engagement.quantity, engagement.unit) })}
          </span>
        </p>
        {overage > 0 ? (
          <p className="text-body-sm text-warning">
            {translate('overage')}
            {amountOf(overage, engagement.unit)}
          </p>
        ) : (
          active && (
            <p className="text-body-sm text-muted-foreground">
              {remaining > 0
                ? translate('amountLeft', { amount: amountOf(remaining, engagement.unit) })
                : translate('statusUsedUp')}
            </p>
          )
        )}
      </div>
    </div>
  )
}

/**
 * One logged delivery as a row: the note (or a calm "Work logged" when there is neither note nor a word for the
 * client) with the quantity on the right, the supplier's word for the client as a soft quote under it (in the note's
 * place when there is none).
 */
function ActivityEntry({ entry, unit }: { entry: Entry; unit: string | null }) {
  const note = entry.note?.trim()
  const forYou = entry.client_performance?.trim()
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="flex items-start justify-between gap-4">
        {note ? (
          <p className="min-w-0 text-body-sm break-words">{note}</p>
        ) : forYou ? (
          <ForYou text={forYou} />
        ) : (
          <p className="text-body-sm text-muted-foreground">{translate('workLogged')}</p>
        )}
        <span className="shrink-0 text-body-sm font-medium tabular-nums">
          {shortAmount(entry.quantity, unit)}
        </span>
      </div>
      {note && forYou && <ForYou text={forYou} />}
    </li>
  )
}

/** The supplier's word for the client as a soft violet quote. */
function ForYou({ text }: { text: string }) {
  return (
    <figure className="flex w-fit max-w-full min-w-0 gap-2 rounded-xl bg-violet-surface px-3 py-2 text-body-sm">
      <MessageSquareHeart aria-hidden className="mt-0.5 size-4 shrink-0 text-violet" />
      <figcaption className="min-w-0 break-words">
        <span className="font-medium text-violet">{translate('clientPerformance')}</span>
        <span className="sr-only">:</span> <q>{text}</q>
      </figcaption>
    </figure>
  )
}

/** A period's days as a timeline, newest first: a dot and the date with the day's total, its entries in rows below. */
function Days({ entries, unit }: { entries: Entry[]; unit: string | null }) {
  return (
    <ol className="grid gap-5">
      {byDay(entries).map((day) => (
        <li
          key={day.date}
          className="relative grid gap-2 pl-6 before:absolute before:top-5 before:-bottom-5 before:left-[4.5px] before:w-px before:bg-border last:before:hidden"
        >
          <span
            aria-hidden
            className="absolute top-1.5 left-0 size-2.5 rounded-full bg-violet-solid ring-4 ring-violet-surface"
          />
          <p className="flex items-baseline justify-between gap-3 text-body-sm">
            <time dateTime={day.date} className="font-medium">
              {formatDay(day.date)}
            </time>
            <span className="text-muted-foreground tabular-nums">
              {translate('dayTotal', { total: shortAmount(total(day.items), unit) })}
            </span>
          </p>
          <ul className="grid divide-y divide-border/60 rounded-2xl border bg-card">
            {day.items.map((entry) => (
              <ActivityEntry key={entry.id} entry={entry} unit={unit} />
            ))}
          </ul>
        </li>
      ))}
    </ol>
  )
}

/** An arrow to the earlier or later period, named by its tooltip. */
function PeriodStep({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * Every logged delivery, one period at a time: this period first (the card above has its numbers), the earlier ones
 * a step back with the arrows.
 */
function Activity({ engagement }: { engagement: PortalEngagement }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const query = useQuery({
    queryKey: portalKeys.engagementHistory(engagement.id),
    queryFn: () => listPortalEngagementHistory(engagement.id),
  })
  if (query.isPending) return <Loader className="min-h-20" />
  if (query.error)
    return <RetryAlert what={translate('theHistory')} onRetry={() => void query.refetch()} />
  if (query.data.every((period) => period.entries.length === 0))
    return <p className="text-body-sm text-muted-foreground">{translate('nothingLoggedYet')}</p>
  const periods = query.data.toSorted((a, b) => b.starts_on.localeCompare(a.starts_on))
  const running = isActive(engagement) ? engagement.current_period?.starts_on : undefined
  const at = Math.max(
    0,
    periods.findIndex((period) => period.starts_on === (chosen ?? running)),
  )
  const period = periods[at]!
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-body-sm font-medium">
          {period.starts_on === running
            ? translate('thisPeriod')
            : formatPeriod(period.starts_on, period.ends_on)}
        </h3>
        <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">
          {shortAmount(total(period.entries), null)} /{' '}
          {shortAmount(engagement.quantity, engagement.unit)}
        </span>
        {periods.length > 1 && (
          <span className="flex shrink-0 gap-1">
            <PeriodStep
              label={translate('earlierPeriod')}
              disabled={at === periods.length - 1}
              onClick={() => setChosen(periods[at + 1]!.starts_on)}
            >
              <ChevronLeft aria-hidden />
            </PeriodStep>
            <PeriodStep
              label={translate('laterPeriod')}
              disabled={at === 0}
              onClick={() => setChosen(periods[at - 1]!.starts_on)}
            >
              <ChevronRight aria-hidden />
            </PeriodStep>
          </span>
        )}
      </div>
      {period.entries.length > 0 ? (
        <Days entries={period.entries} unit={engagement.unit} />
      ) : (
        <p className="text-body-sm text-muted-foreground">
          {translate('nothingLoggedInThisPeriod')}
        </p>
      )}
    </div>
  )
}

/**
 * One engagement as its own card: name with its status dot and what was agreed on the left, the use as a ring and a
 * large figure on the right (below on phones), and "Show activity (N)" at its foot, which opens the logged work
 * inside the same card; a deep link opens it at once. Past ones keep the same surface, only their ring is quieter.
 */
function EngagementRow({
  engagement,
  today,
  linked,
}: {
  engagement: PortalEngagement
  today: string
  linked: boolean
}) {
  const [open, setOpen] = useState(linked)
  const id = useId()
  // The same query the activity reads, so the count is ready before the card opens and opening loads nothing more.
  const history = useQuery({
    queryKey: portalKeys.engagementHistory(engagement.id),
    queryFn: () => listPortalEngagementHistory(engagement.id),
  })
  const count = history.data ? entryCount(history.data) : undefined
  const period = engagement.current_period
  const [status, tone] =
    engagement.status === 'active'
      ? [translate('activeBadge'), 'green' as const]
      : PAST[engagement.status]
  const past = engagement.status !== 'active'
  return (
    <li
      id={engagement.id}
      data-open={open || undefined}
      className={cn(
        cardClass,
        'scroll-mt-24 overflow-hidden transition-colors data-open:border-violet-solid/40',
      )}
    >
      <div className="grid gap-5 p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-6">
        <div className="grid min-w-0 gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 id={`${id}-title`} className="truncate text-title-sm font-medium">
              {engagement.name}
            </h2>
            <StatusDot tone={tone}>{status}</StatusDot>
          </div>
          <p className={metaClass}>
            {commitment(engagement)}
            {period ? (
              <>
                <span className="tabular-nums">
                  {' '}
                  · {formatPeriod(period.starts_on, period.ends_on)}
                </span>
                {!past && <> · {daysLeftText(period.ends_on, today)}</>}
              </>
            ) : (
              <> · {translate('noPeriodIsRunningRightNow')}</>
            )}
          </p>
        </div>
        {period && <Usage engagement={engagement} />}
      </div>
      <div className="border-t border-border/60 px-3 py-2 sm:px-4">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={`${id}-activity`}
          onClick={() => setOpen(!open)}
          className="text-muted-foreground"
        >
          <History data-icon="inline-start" aria-hidden />
          {open
            ? translate('hideActivity')
            : count === undefined
              ? translate('showActivity')
              : translate('showActivityCount', { count })}
          <ChevronDown
            data-icon="inline-end"
            aria-hidden
            className={cn('transition-transform duration-200', open && 'rotate-180')}
          />
        </Button>
      </div>
      {open && (
        <section
          id={`${id}-activity`}
          aria-labelledby={`${id}-title`}
          data-engagement-details={engagement.id}
          className="border-t border-border/60 bg-muted/30 px-5 py-5 duration-200 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 sm:px-6 sm:py-6"
        >
          <Activity engagement={engagement} />
        </section>
      )}
    </li>
  )
}

type Tab = 'active' | 'past'
const isTab = (value: string): value is Tab => value === 'active' || value === 'past'

const onHashChange = (change: () => void) => {
  window.addEventListener('hashchange', change)
  return () => window.removeEventListener('hashchange', change)
}

/** The engagement a link names (`/engagements#eng_1`); nothing while the page is prerendered. */
const useLinkedId = () => useSyncExternalStore(onHashChange, fragmentId, () => '')

export function PortalEngagements() {
  const query = useQuery({ queryKey: portalKeys.engagements, queryFn: listPortalEngagements })
  const today = civilToday()
  const linked = useLinkedId()
  const [chosen, setChosen] = useState<Tab | null>(null)
  const target = query.data?.find((engagement) => engagement.id === linked)
  const tab: Tab = chosen ?? (target && !isActive(target) ? 'past' : 'active')

  useEffect(() => {
    if (target) document.getElementById(target.id)?.scrollIntoView({ block: 'start' })
  }, [target])

  const body = () => {
    if (query.isPending) return <Loader className="min-h-52" />
    if (query.error)
      return (
        <div className={cn(cardClass, 'p-5 sm:p-6')}>
          <RetryAlert what={translate('yourEngagements')} onRetry={() => void query.refetch()} />
        </div>
      )
    const lists: Record<Tab, PortalEngagement[]> = {
      active: query.data.filter(isActive),
      past: query.data.filter((engagement) => !isActive(engagement)),
    }
    const empty: Record<Tab, [string, string]> = {
      active: [
        translate('noActiveEngagements'),
        translate('agreedWorkSuchAsAMonthlySupportRetainerShows'),
      ],
      past: [translate('noPastEngagements'), translate('pastEngagementsMoveHere')],
    }
    const shown = lists[tab]
    return (
      <Tabs
        value={tab}
        onValueChange={(value) => isTab(value) && setChosen(value)}
        className="gap-4"
      >
        <TabsList aria-label={translate('show')} className="max-w-full overflow-x-auto">
          {(['active', 'past'] as const).map((key) => (
            <TabsTrigger key={key} value={key}>
              {key === 'active' ? translate('activeEngagements') : translate('pastEngagements')}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {lists[key].length}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab}>
          {shown.length === 0 ? (
            <EmptyState icon={tab === 'active' ? Gauge : History} title={empty[tab][0]}>
              {empty[tab][1]}
            </EmptyState>
          ) : (
            <ul className="grid gap-3">
              {shown.map((engagement) => (
                <EngagementRow
                  key={`${engagement.id}-${engagement.id === linked}`}
                  engagement={engagement}
                  today={today}
                  linked={engagement.id === linked}
                />
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    )
  }

  return (
    <div className="grid gap-6 sm:gap-8">
      <PageHeader title={translate('engagements')}>
        {translate('theWorkAgreedWithYouAndHowMuchOf')}
      </PageHeader>
      {body()}
    </div>
  )
}

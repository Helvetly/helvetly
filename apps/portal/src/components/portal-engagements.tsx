'use client'
import { Button } from '@helvetly/ui/components/button'
import { Loader } from '@helvetly/ui/components/loader'
import { Meter } from '@helvetly/ui/components/meter'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@helvetly/ui/components/tabs'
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
import { useEffect, useId, useState, useSyncExternalStore } from 'react'

import { civilToday, daysLeftText, formatPeriod } from '@/lib/dates'
import { isActive, usedShare } from '@/lib/engagements'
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

/** Why a past engagement is over; every past one reads grey. */
const PAST: Record<Exclude<PortalEngagement['status'], 'active'>, string> = {
  ended: translate('ended'),
  cancelled: translate('statusCancelled'),
  expired: translate('statusExpired'),
  used_up: translate('statusUsedUp'),
}

type Entry = PortalEngagementPeriod['entries'][number]

/** Sums decimal quantities without float noise ("0.1" + "0.2" is 0.3). */
const total = (entries: Entry[]) =>
  Math.round(entries.reduce((sum, entry) => sum + Number(entry.quantity) * 1000, 0)) / 1000

/**
 * One logged delivery as a compact row: the note (or a calm "Work logged" when there is neither note nor a word for
 * the client), the supplier's word for the client as a quote chip under it, the quantity on the right.
 */
function ActivityEntry({ entry, unit }: { entry: Entry; unit: string | null }) {
  const note = entry.note?.trim()
  const forYou = entry.client_performance?.trim()
  return (
    <li className="flex items-start justify-between gap-4 py-2.5">
      <div className="grid min-w-0 gap-1.5">
        {note && <p className="text-body-sm break-words">{note}</p>}
        {!note && !forYou && (
          <p className="text-body-sm text-muted-foreground">{translate('workLogged')}</p>
        )}
        {forYou && (
          <figure className="flex w-fit max-w-full gap-2 rounded-md border-l-2 border-brand bg-brand-surface px-2.5 py-1.5 text-body-sm">
            <MessageSquareHeart aria-hidden className="mt-0.5 size-3.5 shrink-0 text-brand" />
            <figcaption className="min-w-0 break-words">
              <span className="font-medium">{translate('clientPerformance')}</span>
              <span className="sr-only">:</span> <q className="italic">{forYou}</q>
            </figcaption>
          </figure>
        )}
      </div>
      <span className="shrink-0 pt-px text-body-sm text-muted-foreground tabular-nums">
        {shortAmount(entry.quantity, unit)}
      </span>
    </li>
  )
}

/** A period's days, newest first: the date with the day's total on the right, its entries in a quiet box below. */
function Days({ entries, unit }: { entries: Entry[]; unit: string | null }) {
  return (
    <ol className="grid gap-3">
      {byDay(entries).map((day) => (
        <li key={day.date} className="grid gap-1">
          <p className="flex items-baseline justify-between gap-3 text-body-sm">
            <time dateTime={day.date} className="font-medium">
              {formatDay(day.date)}
            </time>
            <span className="text-muted-foreground tabular-nums">
              {translate('dayTotal', { total: shortAmount(total(day.items), unit) })}
            </span>
          </p>
          <ul className="grid divide-y divide-border/50 rounded-lg bg-card px-3 ring-1 ring-border/60">
            {day.items.map((entry) => (
              <ActivityEntry key={entry.id} entry={entry} unit={unit} />
            ))}
          </ul>
        </li>
      ))}
    </ol>
  )
}

/**
 * Every logged delivery, one period at a time: this period first (the row above has its numbers), the earlier ones
 * a step back with the arrows, each headed with the engagement's name so the panel says whose it is.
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
    return (
      <p className="py-2 text-body-sm text-muted-foreground">{translate('nothingLoggedYet')}</p>
    )
  const periods = query.data.toSorted((a, b) => b.starts_on.localeCompare(a.starts_on))
  const running = isActive(engagement) ? engagement.current_period?.starts_on : undefined
  const at = Math.max(
    0,
    periods.findIndex((period) => period.starts_on === (chosen ?? running)),
  )
  const period = periods[at]!
  const label =
    period.starts_on === running
      ? translate('engagementThisPeriod', { name: engagement.name })
      : translate('engagementPeriod', {
          name: engagement.name,
          period: formatPeriod(period.starts_on, period.ends_on),
        })
  return (
    <section aria-label={label} className="grid gap-3">
      <div className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-body-sm font-medium">{label}</h3>
        <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">
          {shortAmount(total(period.entries), null)} /{' '}
          {shortAmount(engagement.quantity, engagement.unit)}
        </span>
        {periods.length > 1 && (
          <span className="flex shrink-0 gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={translate('earlierPeriod')}
              disabled={at === periods.length - 1}
              onClick={() => setChosen(periods[at + 1]!.starts_on)}
            >
              <ChevronLeft aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={translate('laterPeriod')}
              disabled={at === 0}
              onClick={() => setChosen(periods[at - 1]!.starts_on)}
            >
              <ChevronRight aria-hidden />
            </Button>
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
    </section>
  )
}

/**
 * One engagement as its own card: name with its status, what was agreed with the period and days left, the use so
 * far as a large figure over a thin bar. A click anywhere on it (or Details, for the keyboard) opens its activity
 * inside the same card, on a tinted panel under a brand accent; a deep link opens it at once. Past ones sit quieter.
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
  const period = engagement.current_period
  const past = engagement.status !== 'active' ? PAST[engagement.status] : null
  const overage = period ? Number(period.overage) : 0
  return (
    <li
      id={engagement.id}
      data-open={open || undefined}
      className={cn(cardClass, 'relative scroll-mt-24 overflow-hidden', past && 'bg-transparent')}
    >
      {open && <span aria-hidden className="absolute inset-y-0 left-0 z-20 w-1 bg-brand" />}
      {/* Details stretches over the whole card, above the usage bar, so a click anywhere on it opens the activity. */}
      <div className="relative grid gap-4 p-5 transition-colors has-[[data-toggle]:hover]:bg-muted/40 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="grid min-w-0 flex-1 gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <h2
                id={`${id}-title`}
                // Not cn(): tailwind-merge would drop the type-scale size for the colour.
                className={`truncate text-title-sm font-medium ${past ? 'text-muted-foreground' : ''}`}
              >
                {engagement.name}
              </h2>
              <StatusDot tone={past ? 'neutral' : 'green'}>
                {past ?? translate('activeBadge')}
              </StatusDot>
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
                  {overage > 0 && (
                    <span className="text-warning">
                      {' · '}
                      {translate('overage')}
                      {amountOf(overage, engagement.unit)}
                    </span>
                  )}
                </>
              ) : (
                <> · {translate('noPeriodIsRunningRightNow')}</>
              )}
            </p>
          </div>
          <Button
            data-toggle
            variant="ghost"
            size="sm"
            aria-expanded={open}
            aria-controls={`${id}-activity`}
            onClick={() => setOpen(!open)}
            className="-my-1 -mr-2 shrink-0 text-muted-foreground after:absolute after:inset-0 after:z-10"
          >
            <span className="max-sm:sr-only">{translate('details')}</span>
            <ChevronDown
              data-icon="inline-end"
              aria-hidden
              className={cn('transition-transform duration-200', open && 'rotate-180')}
            />
          </Button>
        </div>
        {period && (
          <div className="grid gap-2">
            <div className="flex items-end justify-between gap-3">
              <div className="grid gap-1">
                <p className={labelClass}>{translate('listsUsedThisPeriod')}</p>
                <p data-usage className="tabular-nums">
                  <span className="text-page font-light tracking-tight">{Number(period.used)}</span>
                  <span className="text-body text-muted-foreground">
                    {' '}
                    / {shortAmount(engagement.quantity, engagement.unit)}
                  </span>
                </p>
              </div>
              <span className="text-body text-muted-foreground tabular-nums">
                {Math.round(usedShare(engagement) * 100)}%
              </span>
            </div>
            <UsageBar engagement={engagement} />
          </div>
        )}
      </div>
      {open && (
        <section
          id={`${id}-activity`}
          aria-labelledby={`${id}-title`}
          data-engagement-details={engagement.id}
          className="border-t border-border/60 bg-muted/40 px-5 pt-4 pb-5 duration-200 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 sm:px-6 sm:pb-6"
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

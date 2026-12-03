'use client'
import { Loader } from '@helvetly/ui/components/loader'
import { formatPercent } from '@helvetly/ui/lib/format'
import { cn } from '@helvetly/ui/lib/utils'
import {
  ArrowDownRight,
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  FilePlus2,
  FileText,
  Percent,
  Receipt,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { createContext, use, useMemo, type CSSProperties, type ReactNode } from 'react'

import { HelpTip } from '@/components/settings/help-tip'
import { useExpenseSummary } from '@/lib/expenses'
import { translate } from '@/lib/i18n'
import {
  SUMMARY_PERIODS,
  chartNumber,
  formatWholeAmount,
  useInvoiceSummary,
  type SummaryPeriod,
} from '@/lib/invoices'
import { useCan } from '@/lib/permissions'

import { TONES, ToneTile, type Tone } from './dashboard-card'
import { kpiRowSizes, type OptionalKpi } from './dashboard-layout'
import { barHeights, change, share } from './figures'

/** Each card's row size at every width (`--kpi-s1` … `--kpi-s7`), by its id; the row's container queries pick one. */
const Basis = createContext<Record<string, CSSProperties>>({})

/** What a running period's change is measured against: the same span of the one before, to the same date. */
const COMPARED: Record<SummaryPeriod, () => string> = {
  this_month: () => translate('vsSameDateLastMonth'),
  last_month: () => translate('vsMonthBefore'),
  this_quarter: () => translate('vsSameDateLastQuarter'),
  this_year: () => translate('vsSameDateLastYear'),
  last_12_months: () => translate('vsYearEarlier'),
}

/**
 * The dashboard's key figures as separate cards: what is owed, overdue and paid in the chosen period,
 * how much gets collected and this month's spending, and the optional ones turned on under Customize
 * (`extras`). Each opens the list behind it. Rows share the cards evenly, so none is left alone stretched.
 */
export function DashboardKpis({
  period,
  extras,
}: {
  period: SummaryPeriod
  extras: readonly OptionalKpi[]
}) {
  const canReadInvoices = useCan('read:invoices')
  const canReadExpenses = useCan('read:expenses')
  if (!canReadInvoices && !canReadExpenses) return null
  const ids = [
    ...(canReadInvoices
      ? [
          'outstanding',
          'overdue',
          ...(extras.includes('invoiced') ? ['invoiced'] : []),
          'paid',
          ...(extras.includes('collected') ? ['collected'] : []),
          'collection-rate',
        ]
      : []),
    ...(canReadExpenses ? ['spent'] : []),
  ]
  return (
    <KpiRow ids={ids}>
      {canReadInvoices && <InvoiceCards period={period} extras={extras} />}
      {canReadExpenses && <SpentCard />}
    </KpiRow>
  )
}

/** A row of key figures (`KpiCard`s, by their ids in order), shared out evenly at every width. */
export function KpiRow({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
  const key = ids.join(' ')
  const basis = useMemo(() => {
    const order = key.split(' ')
    const sizes = kpiRowSizes(order.length)
    return Object.fromEntries(
      order.map((id, i) => [
        id,
        Object.fromEntries((sizes[i] ?? []).map((size, fit) => [`--kpi-s${fit + 1}`, size])),
      ]),
    )
  }, [key])
  return (
    <section aria-label={translate('keyFigures')} className="@container/kpis flex flex-wrap gap-4">
      <Basis value={basis}>{children}</Basis>
    </section>
  )
}

const plural = (count: number) =>
  `${count} ${count === 1 ? translate('invoice3') : translate('invoices3')}`

/** A card's place while its figures load. */
const pendingCard = (
  <Loader className="min-h-[132px] min-w-0 flex-[1_1_220px] rounded-xl border bg-card" />
)

function InvoiceCards({
  period,
  extras,
}: {
  period: SummaryPeriod
  extras: readonly OptionalKpi[]
}) {
  const summary = useInvoiceSummary(undefined, period).data
  if (!summary) return pendingCard
  const chosen = summary.period
  const named = SUMMARY_PERIODS.find((entry) => entry.value === chosen?.name)
  const phrase = named?.phrase ?? translate('thisMonth')
  const compared = COMPARED[chosen?.name ?? 'this_month']()
  const paid = chosen?.paid ?? summary.paid_this_month
  const previous = chosen?.paid_previous ?? summary.paid_last_month
  const paidChange = change(paid.amount, previous.amount)
  const invoiced = chosen?.invoiced
  const invoicedChange = invoiced && change(invoiced.amount, chosen.invoiced_previous.amount)
  const collected = summary.collected_this_year
  const collectedChange = change(collected.amount, summary.collected_last_year.amount)
  const year = summary.monthly.at(-1)?.month.slice(0, 4)
  const oldest = summary.overdue.oldest_days
  const avgDays = chosen ? chosen.avg_days_to_pay : summary.avg_days_to_pay
  const collectionRate = chosen ? chosen.collection_rate : summary.collection_rate
  const overdueShare = share(summary.overdue.amount, summary.outstanding.amount)
  return (
    <>
      <KpiCard
        id="outstanding"
        href="/invoices?status=open"
        icon={FileText}
        tone="brand"
        label={translate('outstanding')}
        unit={summary.currency}
        value={formatWholeAmount(summary.outstanding.amount)}
        context={translate('open3', { count: summary.outstanding.count })}
        chart={
          <MiniBars
            values={summary.monthly.map((month) => ({
              key: month.month,
              value: chartNumber(month.invoiced),
            }))}
          />
        }
      />
      <KpiCard
        id="overdue"
        href="/invoices?status=overdue"
        icon={CircleAlert}
        tone="warning"
        label={translate('overdue3')}
        unit={summary.currency}
        value={formatWholeAmount(summary.overdue.amount)}
        context={
          oldest == null
            ? plural(summary.overdue.count)
            : `${plural(summary.overdue.count)} · ${translate('overdueOldestDaysLate', { days: oldest })}`
        }
        chart={<ShareBar value={overdueShare} />}
      />
      {invoiced && extras.includes('invoiced') && (
        <KpiCard
          id="invoiced"
          href="/invoices"
          icon={FilePlus2}
          tone="brand"
          label={translate('invoicedPeriod', { value1: phrase })}
          unit={summary.currency}
          value={formatWholeAmount(invoiced.amount)}
          context={
            invoicedChange == null ? (
              plural(invoiced.count)
            ) : (
              <Change value={invoicedChange} good={invoicedChange >= 0}>
                {compared}
              </Change>
            )
          }
          chart={
            <MiniBars
              values={summary.monthly.map((month) => ({
                key: month.month,
                value: chartNumber(month.invoiced),
              }))}
            />
          }
        />
      )}
      <KpiCard
        id="paid"
        href="/invoices?status=paid"
        icon={CircleCheck}
        tone="success"
        label={translate('paid2', { value1: phrase })}
        unit={summary.currency}
        value={formatWholeAmount(paid.amount)}
        context={
          paidChange === null ? (
            plural(paid.count)
          ) : (
            <Change value={paidChange} good={paidChange >= 0}>
              {compared}
            </Change>
          )
        }
        chart={
          <MiniBars
            values={summary.monthly.map((month) => ({
              key: month.month,
              value: chartNumber(month.paid),
            }))}
          />
        }
      />
      {extras.includes('collected') && (
        <KpiCard
          id="collected"
          href="/invoices?status=paid"
          icon={Wallet}
          tone="success"
          label={translate('collectedThisYear')}
          unit={summary.currency}
          value={formatWholeAmount(collected.amount)}
          context={
            collectedChange === null ? (
              plural(collected.count)
            ) : (
              <Change value={collectedChange} good={collectedChange >= 0}>
                {translate('vsSameDateLastYear')}
              </Change>
            )
          }
          chart={
            <MiniBars
              values={summary.monthly
                .filter((month) => month.month.startsWith(`${year}-`))
                .map((month) => ({ key: month.month, value: chartNumber(month.paid) }))}
            />
          }
        />
      )}
      <KpiCard
        id="collection-rate"
        href="/invoices?status=paid"
        icon={Percent}
        tone="info"
        label={translate('collectionRate')}
        value={collectionRate == null ? '—' : formatPercent(collectionRate)}
        context={
          avgDays == null
            ? translate('noneFullyPaidYet')
            : translate('avgDaysToPayValue', { days: Math.round(avgDays) })
        }
        chart={<ShareBar value={collectionRate ?? 0} />}
      />
    </>
  )
}

function SpentCard() {
  const spending = useExpenseSummary().data
  if (!spending) return pendingCard
  const spentChange = change(spending.this_month.amount, spending.last_month_to_date.amount)
  return (
    <KpiCard
      id="spent"
      href="/expenses"
      icon={Receipt}
      tone="violet"
      label={translate('spentThisMonth')}
      unit={spending.currency}
      value={formatWholeAmount(spending.this_month.amount)}
      context={
        spentChange === null ? (
          translate('expensesCount', { count: spending.this_month.count })
        ) : (
          <Change value={spentChange} good={spentChange <= 0}>
            {translate('vsSameDateLastMonth')}
          </Change>
        )
      }
      chart={
        <MiniBars
          values={spending.monthly.map((month) => ({
            key: month.month,
            value: chartNumber(month.amount),
          }))}
        />
      }
    />
  )
}

/**
 * Where 2, 3, … 7 cards of 220px with 1rem between fit in the row (236 × n − 16 px), the card takes its row size
 * at that fit as its share of the row: rows split evenly at every width from the first paint, nothing measured.
 */
const KPI_BASIS =
  'flex-[1_1_calc((100%_-_(var(--kpi-size,1)_-_1)_*_1rem)_/_var(--kpi-size,1)_-_0.5px)] [--kpi-size:var(--kpi-s1)] @min-[28.5rem]/kpis:[--kpi-size:var(--kpi-s2)] @min-[43.25rem]/kpis:[--kpi-size:var(--kpi-s3)] @min-[58rem]/kpis:[--kpi-size:var(--kpi-s4)] @min-[72.75rem]/kpis:[--kpi-size:var(--kpi-s5)] @min-[87.5rem]/kpis:[--kpi-size:var(--kpi-s6)] @min-[102.25rem]/kpis:[--kpi-size:var(--kpi-s7)]'

/**
 * One figure on its own card; the whole card opens the list behind it. With a `help` (?) or a link in its
 * `note`, the card's label carries the link and stretches over the card, so the controls inside stay
 * clickable; without `href` the card opens nothing.
 */
export function KpiCard({
  id,
  href,
  icon,
  tone,
  label,
  help,
  unit,
  value,
  context,
  note,
  chart,
}: {
  /** Its place in its KpiRow. */
  id: string
  href?: string
  icon: LucideIcon
  tone: Tone
  label: string
  /** Explains the figure in a (?) tooltip. */
  help?: string
  /** Shown small and muted before the number, e.g. "CHF". */
  unit?: string
  value: string
  /** One short line under the number: a count, or the change against before. */
  context: ReactNode
  /** A second line under the context, e.g. a count or a link. */
  note?: ReactNode
  chart: ReactNode
}) {
  const card =
    'group flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 transition-colors duration-150'
  const whole = !help && !note && href
  const labelText = <span className="truncate text-body-sm text-muted-foreground">{label}</span>
  const content = (
    <>
      <span className="flex items-center gap-2.5">
        <ToneTile icon={icon} tone={tone} />
        {whole || !href ? (
          labelText
        ) : (
          <Link
            href={href}
            className="min-w-0 truncate text-body-sm text-muted-foreground outline-none after:absolute after:inset-0 after:rounded-xl"
          >
            {label}
          </Link>
        )}
        {help && (
          <span className="relative z-10 flex">
            <HelpTip label={translate('aboutDynamic', { title: label })}>{help}</HelpTip>
          </span>
        )}
        {href && (
          <ArrowUpRight
            aria-hidden
            className="ml-auto size-4 shrink-0 stroke-[1.5] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-has-[a:focus-visible]:opacity-100"
          />
        )}
      </span>
      {/* A long amount in a narrow card keeps every digit: the chart moves under it instead. The note
          has no width of its own (contain-inline-size), so only the amount can move the chart. */}
      <span className="mt-auto flex flex-wrap items-end justify-between gap-3">
        <span className="grid min-w-0 grow gap-1.5">
          <span className="flex items-baseline gap-1.5 text-display leading-none tracking-[-0.02em] tabular-nums">
            {unit && (
              <span className="text-body-sm tracking-normal text-muted-foreground">{unit}</span>
            )}
            <span className="truncate" title={value}>
              {value}
            </span>
          </span>
          <span className="truncate text-body-sm text-muted-foreground contain-inline-size">
            {context}
          </span>
          {note && (
            <span className="relative z-10 truncate text-body-sm text-muted-foreground contain-inline-size">
              {note}
            </span>
          )}
        </span>
        <span className={cn('ml-auto h-9 w-16 shrink-0', TONES[tone].chart)}>{chart}</span>
      </span>
    </>
  )
  if (whole) {
    return (
      <Link
        href={href}
        style={use(Basis)[id]}
        className={cn(
          KPI_BASIS,
          card,
          'hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        )}
      >
        {content}
      </Link>
    )
  }
  return (
    <div
      style={use(Basis)[id]}
      className={cn(
        KPI_BASIS,
        card,
        'relative',
        href && 'hover:bg-muted/40 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring',
      )}
    >
      {content}
    </div>
  )
}

/** "↗ +12 % vs the same date last month": arrow and signed change green when good, red when not; the rest muted. */
export function Change({
  value,
  good,
  children,
}: {
  value: number
  good: boolean
  children: string
}) {
  const Arrow = value >= 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={cn(
          'inline-flex items-center font-medium tabular-nums',
          good ? 'text-success' : 'text-destructive',
        )}
      >
        <Arrow aria-hidden className="size-3.5" strokeWidth={2} />
        {value >= 0 ? '+' : '−'}
        {formatPercent(Math.abs(value))}
      </span>
      {children}
    </span>
  )
}

/** Small bars, one per month, the latest in full colour. */
export function MiniBars({ values }: { values: { key: string; value: number }[] }) {
  const heights = barHeights(values.map((entry) => entry.value))
  const step = 100 / Math.max(heights.length, 1)
  return (
    <svg viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden className="size-full">
      {heights.map((height, i) => (
        <rect
          key={values[i]?.key}
          x={i * step + step * 0.18}
          width={step * 0.64}
          y={36 - height * 36}
          height={height * 36}
          rx={1.5}
          fill="currentColor"
          opacity={i === heights.length - 1 ? 1 : 0.32}
        />
      ))}
    </svg>
  )
}

/** A short rounded bar filled to `share` (0 to 1), with its percentage above. */
function ShareBar({ value }: { value: number }) {
  const label = formatPercent(Math.min(Math.max(value, 0), 1))
  return (
    <span className="flex size-full flex-col justify-end gap-1.5">
      <span className="text-right text-xs text-muted-foreground tabular-nums">{label}</span>
      <span className="block h-1.5 overflow-hidden rounded-full bg-current/15">
        <span
          className="block h-full rounded-full bg-current"
          style={{ width: `${Math.round(Math.min(Math.max(value, 0), 1) * 100)}%` }}
        />
      </span>
    </span>
  )
}

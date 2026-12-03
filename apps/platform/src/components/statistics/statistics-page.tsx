'use client'
import { dateLocale, numberLocale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@helvetly/ui/components/chart'
import { EmptyState } from '@helvetly/ui/components/empty-state'
import { Loader } from '@helvetly/ui/components/loader'
import { Segmented } from '@helvetly/ui/components/segmented'
import { formatDate, formatMoney, formatWhole } from '@helvetly/ui/lib/format'
import { cn } from '@helvetly/ui/lib/utils'
import {
  ChartColumn,
  ChartNoAxesColumn,
  Clock,
  FileText,
  HandCoins,
  Landmark,
  Receipt,
  Scale,
  ShoppingBag,
  Truck,
  Users,
} from 'lucide-react'
import Link from 'next/link'
import { isValidElement, useState, type ReactElement } from 'react'
import { Bar, CartesianGrid, ComposedChart, XAxis, YAxis } from 'recharts'

import { LegendChip } from '@/components/dashboard/cash-flow-card'
import { BAR_LIST, BarRow, DashboardCard, SERIES } from '@/components/dashboard/dashboard-card'
import { Change, KpiCard, KpiRow, MiniBars } from '@/components/dashboard/dashboard-kpis'
import { PeriodMenu } from '@/components/dashboard/period-menu'
import { Money } from '@/components/invoices/invoice-bits'
import { RecordLink } from '@/components/record-link'
import { HelpTip } from '@/components/settings/help-tip'
import { PageHeader } from '@/components/shell/page-header'
import { errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import {
  amountOf,
  barWidth,
  changeOf,
  changeTone,
  hasFigures,
  sameDayBefore,
  useStatistics,
  type AgeingKey,
  type Statistics,
  type StatisticsEntry,
  type StatisticsFigure,
  type StatisticsRanking,
  type VATPeriod,
} from '@/lib/statistics'

const percent = new Intl.NumberFormat(numberLocale, {
  style: 'percent',
  maximumFractionDigits: 0,
  signDisplay: 'exceptZero',
})
const compact = new Intl.NumberFormat(numberLocale, {
  notation: 'compact',
  maximumFractionDigits: 1,
})
const monthName = (month: string, style: 'short' | 'long') =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(dateLocale, {
    month: style,
    timeZone: 'UTC',
  })
const whole = (value: string, currency: string) => `${currency} ${formatWhole(amountOf(value))}`

const SOURCE_LABELS: Record<string, string> = {
  one_off: translate('statsSourceOneOff'),
  engagements: translate('statsSourceEngagements'),
  sessions: translate('statsSourceSessions'),
  instalments: translate('statsSourceInstalments'),
}
const AGEING: { key: AgeingKey; label: string; href: string; color: string }[] = [
  {
    key: 'current',
    label: translate('statsAgeingCurrent'),
    href: '/invoices?status=open',
    color: SERIES[0],
  },
  {
    key: '1_30',
    label: translate('statsAgeing1to30'),
    href: '/invoices?status=overdue',
    color: 'var(--warning-solid)',
  },
  {
    key: '31_60',
    label: translate('statsAgeing31to60'),
    href: '/invoices?status=overdue',
    color: 'var(--destructive)',
  },
  {
    key: '61_90',
    label: translate('statsAgeing61to90'),
    href: '/invoices?status=overdue',
    color: 'var(--destructive)',
  },
  {
    key: 'over_90',
    label: translate('statsAgeingOver90'),
    href: '/invoices?status=overdue',
    color: 'var(--destructive)',
  },
]

/** The year's figures: what came in, what went out, the VAT and where the money comes from and goes. */
export function StatisticsPage() {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const statistics = useStatistics(year)
  const data = statistics.data
  const years = [
    ...new Set(data?.years.includes(year) ? data.years : [year, ...(data?.years ?? [])]),
  ]

  return (
    <>
      <PageHeader
        tabs={[translate('statistics')]}
        tabIcons={[ChartColumn]}
        savedViews={false}
        actions={
          <PeriodMenu
            name={translate('statsYear')}
            heading={translate('statsYear')}
            value={String(year)}
            options={years.map((value) => ({ value: String(value), label: String(value) }))}
            onChange={(value) => setYear(Number(value))}
          />
        }
      />
      {/* The dashboard's page: on an ultrawide screen the content stops at 120rem, centred. */}
      <div className="grid flex-1 grid-cols-[minmax(0,120rem)] content-start justify-center gap-4 p-4 md:p-6">
        {statistics.error ? (
          <div className="grid justify-items-start gap-3">
            <p role="alert" className="text-sm text-muted-foreground">
              {translate('statsLoadError')} {errorMessage(statistics.error)}
            </p>
            <Button variant="outline" size="sm" onClick={() => void statistics.refetch()}>
              {translate('statsRetry')}
            </Button>
          </div>
        ) : !data ? (
          <Loader label={translate('statsLoading')} className="min-h-80" />
        ) : (
          <Year data={data} />
        )}
      </div>
    </>
  )
}

function Year({ data }: { data: Statistics }) {
  const empty = !hasFigures(data)
  return (
    <>
      <Summary data={data} />
      <HiddenNote hidden={data.hidden} />
      {empty ? (
        <EmptyState
          icon={ChartNoAxesColumn}
          title={translate('statsEmptyTitle', { year: String(data.year) })}
          description={translate('statsEmptyBody')}
          className="min-h-64 rounded-xl border bg-card"
        />
      ) : (
        <Figures data={data} />
      )}
      <Cards data={data} empty={empty} />
    </>
  )
}

/** The page's heading and the year in one sentence; what the amounts are and leave out sits in its (?). */
function Summary({ data }: { data: Statistics }) {
  const heading = translate(data.through ? 'statsHeadingSoFar' : 'statsHeading', {
    year: String(data.year),
  })
  const left = data.other_currencies
    .map(({ currency, count }) => translate('statsOtherCurrency', { count, currency }))
    .join(', ')
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex min-w-0 items-center gap-1.5">
        <h1 className="truncate text-page leading-tight font-medium tracking-[-0.01em]">
          {heading}
        </h1>
        <HelpTip label={translate('aboutDynamic', { title: heading })}>
          {translate('statsFinePrint', { currency: data.currency })}
          {left && ` ${translate('statsNotIncluded', { list: left })}`}
        </HelpTip>
      </div>
      {data.revenue && data.expenses && hasFigures(data) && (
        <p className="text-body-sm text-muted-foreground">
          {translate(data.through ? 'statsSummarySoFar' : 'statsSummary', {
            revenue: whole(data.revenue.amount, data.currency),
            expenses: whole(data.expenses.amount, data.currency),
          })}
        </p>
      )}
    </div>
  )
}

function HiddenNote({ hidden }: { hidden: Statistics['hidden'] }) {
  const lines = [
    hidden.includes('invoices') && translate('statsHiddenInvoices'),
    hidden.includes('expenses') && translate('statsHiddenExpenses'),
    hidden.includes('vat') && translate('statsHiddenVat'),
  ].filter(Boolean)
  if (lines.length === 0) return null
  return (
    <Callout tone="info" title={translate('statsHiddenTitle')}>
      {lines.join(' ')}
    </Callout>
  )
}

/** "↗ +107% vs Dec 3, 2025" in the dashboard's words: green when it is good news, red when it is not. */
function Versus({
  figure,
  upIsGood,
  data,
}: {
  figure: StatisticsFigure
  upIsGood: boolean
  data: Statistics
}) {
  const change = changeOf(figure.amount, figure.previous)
  if (change === null) return translate('statsNoComparison', { year: String(data.year - 1) })
  const versus = data.through
    ? translate('statsVsDate', { date: formatDate(sameDayBefore(data.through)) })
    : translate('statsVsYear', { year: String(data.year - 1) })
  return (
    <Change value={change} good={changeTone(change, upIsGood) !== 'bad'}>
      {versus}
    </Change>
  )
}

/** The months so far (the whole year once it is over), as the key figures' small bars. */
const monthsSoFar = (data: Statistics) =>
  data.months.filter((m) => !data.through || m.month <= data.through.slice(0, 7))

/** The year's key figures in the dashboard's cards: revenue, expenses, the estimated result and the VAT due now. */
function Figures({ data }: { data: Statistics }) {
  const { revenue, expenses, result } = data
  if (!revenue && !expenses) return null
  const months = monthsSoFar(data)
  const bars = (value: (m: Statistics['months'][number]) => number) => (
    <MiniBars values={months.map((m) => ({ key: m.month, value: value(m) }))} />
  )
  const vat = currentVAT(data)
  const ids = [
    revenue && 'revenue',
    expenses && 'expenses',
    result && 'result',
    vat && 'vat',
  ].filter((id): id is string => Boolean(id))
  const from = `${data.year}-01-01`
  const to = `${data.year}-12-31`
  return (
    <KpiRow ids={ids}>
      {revenue && (
        <KpiCard
          id="revenue"
          href="/invoices"
          icon={FileText}
          tone="brand"
          label={translate('statsRevenue')}
          help={translate('statsRevenueHelp')}
          unit={data.currency}
          value={formatWhole(amountOf(revenue.amount))}
          context={<Versus figure={revenue} upIsGood data={data} />}
          note={translate('statsInvoiceCount', { count: revenue.count })}
          chart={bars((m) => amountOf(m.revenue))}
        />
      )}
      {expenses && (
        <KpiCard
          id="expenses"
          href="/expenses"
          icon={Receipt}
          tone="violet"
          label={translate('statsExpenses')}
          help={translate('statsExpensesHelp')}
          unit={data.currency}
          value={formatWhole(amountOf(expenses.amount))}
          context={<Versus figure={expenses} upIsGood={false} data={data} />}
          note={
            data.expenses_to_check > 0 ? (
              <Link
                href={`/expenses?view=review&from=${from}&to=${to}`}
                className="text-link underline underline-offset-4"
              >
                {translate('statsExpensesToCheck', { count: data.expenses_to_check })}
              </Link>
            ) : (
              translate('statsExpenseCount', { count: expenses.count })
            )
          }
          chart={bars((m) => amountOf(m.expenses))}
        />
      )}
      {result && (
        <KpiCard
          id="result"
          icon={Scale}
          tone="success"
          label={translate('statsResult')}
          help={translate('statsResultHelp')}
          unit={data.currency}
          value={formatWhole(amountOf(result.amount))}
          context={<Versus figure={result} upIsGood data={data} />}
          note={translate('statsResultNote')}
          chart={bars((m) => amountOf(m.revenue) - amountOf(m.expenses))}
        />
      )}
      {vat && (
        <KpiCard
          id="vat"
          href="#vat"
          icon={Landmark}
          tone="info"
          label={translate(vat.credit ? 'statsVatCreditFor' : 'statsVatToPayFor', {
            period: periodName(vat.current),
          })}
          unit={data.currency}
          value={formatWhole(Math.abs(amountOf(vat.current.payable)))}
          context={translate('statsSoFar')}
          note={vat.current.due && translate('statsDueOn', { date: formatDate(vat.current.due) })}
          chart={
            <MiniBars
              values={vat.periods.map((p) => ({
                key: p.period,
                value: Math.abs(amountOf(p.payable)),
              }))}
            />
          }
        />
      )}
    </KpiRow>
  )
}

/** The running VAT period (and the ones before it this year); none for sales tax. */
function currentVAT(data: Statistics) {
  const vat = data.vat
  if (!vat || vat.kind !== 'vat') return null
  const all = vat.default === 'halves' ? vat.halves : vat.quarters
  const index = all.findIndex((p) => p.current)
  const current = all[index]
  if (!current) return null
  return { current, periods: all.slice(0, index + 1), credit: amountOf(current.payable) < 0 }
}

/**
 * The cards in the dashboard's grid: from 36rem two to a row, from 56rem the month chart beside where the
 * money comes from, the rankings three to a row, the VAT beside the unpaid invoices.
 */
function Cards({ data, empty }: { data: Statistics; empty: boolean }) {
  const canReadClients = useCan('read:clients')
  const rankings = empty
    ? []
    : [
        data.sources.length > 0 && <Sources key="sources" data={data} />,
        data.clients && data.clients.top.length > 0 && (
          <RankingCard
            key="clients"
            title={translate('statsClients')}
            help={translate('statsClientsHelp')}
            icon={Users}
            tone="brand"
            ranking={data.clients}
            currency={data.currency}
            upIsGood
            others={(count) => translate('statsOthersClients', { count })}
            name={(entry) => entry.name}
            href={(entry) =>
              canReadClients && entry.id ? `/clients?id=${encodeURIComponent(entry.id)}` : undefined
            }
          />
        ),
        data.categories && data.categories.top.length > 0 && (
          <RankingCard
            key="categories"
            title={translate('statsCategories')}
            help={translate('statsCategoriesHelp')}
            icon={ShoppingBag}
            tone="violet"
            ranking={data.categories}
            currency={data.currency}
            others={(count) => translate('statsOthersCategories', { count })}
            name={(entry) => entry.name || entry.id}
          />
        ),
        data.suppliers && data.suppliers.top.length > 0 && (
          <RankingCard
            key="suppliers"
            title={translate('statsSuppliers')}
            help={translate('statsSuppliersHelp')}
            icon={Truck}
            tone="warning"
            ranking={data.suppliers}
            currency={data.currency}
            others={(count) => translate('statsOthersSuppliers', { count })}
            name={(entry) => entry.name || translate('statsNoSupplier')}
          />
        ),
      ].filter((card): card is ReactElement => isValidElement(card))
  const hasSources = !empty && data.sources.length > 0
  // The rankings after the sources share a row of three, or of what there is.
  const rest = rankings.length - (hasSources ? 1 : 0)
  const restSpan = rest === 1 ? WIDE[12] : rest === 2 ? WIDE[6] : WIDE[4]
  const vat = data.vat !== null
  const ageing = data.ageing.some((b) => b.count > 0)
  return (
    <div className="@container/dashboard">
      <div className="grid grid-cols-1 gap-4 @xl/dashboard:grid-cols-12">
        {!empty && (
          <div className={cn('grid min-w-0', HALF[12], WIDE[hasSources ? 8 : 12])}>
            <Months data={data} />
          </div>
        )}
        {rankings.map((card, i) => (
          <div
            key={card.key}
            className={cn(
              'grid min-w-0',
              // Two to a row; the last of an odd number takes the row.
              HALF[i === rankings.length - 1 && rankings.length % 2 === 1 ? 12 : 6],
              hasSources && i === 0 ? WIDE[4] : restSpan,
            )}
          >
            {card}
          </div>
        ))}
        {vat && (
          <div className={cn('grid min-w-0', HALF[12], WIDE[ageing ? 8 : 12])}>
            <VATCard data={data} />
          </div>
        )}
        {ageing && (
          <div className={cn('grid min-w-0', HALF[12], WIDE[vat ? 4 : 12])}>
            <Ageing data={data} />
          </div>
        )}
      </div>
    </div>
  )
}

// Whole class names, so Tailwind sees each span (the dashboard grid's container and breakpoints).
const HALF = { 6: '@xl/dashboard:col-span-6', 12: '@xl/dashboard:col-span-12' }
const WIDE = {
  4: '@4xl/dashboard:col-span-4',
  6: '@4xl/dashboard:col-span-6',
  8: '@4xl/dashboard:col-span-8',
  12: '@4xl/dashboard:col-span-12',
}

const periodName = (p: VATPeriod) => {
  const [year = '', part = ''] = p.period.split('-')
  return part.startsWith('Q')
    ? translate('statsQuarterName', { n: part.slice(1), year })
    : part.startsWith('H')
      ? translate('statsHalfName', { n: part.slice(1), year })
      : translate('statsYearTotal', { year })
}

function VATCard({ data }: { data: Statistics }) {
  const vat = data.vat
  const [view, setView] = useState<'quarters' | 'halves'>()
  if (!vat) return null
  const shown = view ?? vat.default
  const periods = shown === 'halves' ? vat.halves : vat.quarters
  const sales = vat.kind === 'sales_tax'
  const money = 'px-3 py-2 text-right tabular-nums whitespace-nowrap'
  const row = (p: VATPeriod, total = false) => (
    <tr
      key={p.period}
      aria-current={p.current ? 'date' : undefined}
      className={cn(
        'border-b border-border/60 last:border-0',
        p.current && 'bg-brand-surface/50',
        total && 'font-medium',
      )}
    >
      <th scope="row" className="px-3 py-2 text-left font-normal">
        <span className={cn(total && 'font-medium')}>{periodName(p)}</span>
        {p.current && (
          <span className="ml-2 rounded-full bg-brand-surface px-2 py-0.5 text-caption text-brand">
            {translate('statsCurrentPeriod')}
          </span>
        )}
      </th>
      {!sales && <td className={money}>{formatMoney(p.output, data.currency)}</td>}
      {!sales && <td className={money}>{formatMoney(p.input, data.currency)}</td>}
      <td className={cn(money, 'font-medium')}>
        {formatMoney(sales ? p.output : p.payable, data.currency)}
      </td>
      {!sales && (
        <td className={cn(money, 'hidden text-muted-foreground sm:table-cell')}>
          {p.due ? formatDate(p.due) : ''}
        </td>
      )}
    </tr>
  )
  return (
    <div id="vat" className="grid scroll-mt-20">
      <DashboardCard
        title={translate(sales ? 'statsSalesTax' : 'statsVat')}
        icon={Landmark}
        tone="info"
        help={translate(sales ? 'statsSalesTaxHelp' : 'statsVatHelp')}
        viewAll={sales ? undefined : { href: '/books/vat-return', label: translate('vatReturn') }}
        actions={
          <Segmented
            size="sm"
            label={translate('statsVatPeriods')}
            value={shown}
            options={[
              { value: 'quarters', label: translate('statsQuarters') },
              { value: 'halves', label: translate('statsHalves') },
            ]}
            onChange={setView}
          />
        }
      >
        <section
          // a narrow screen scrolls the table sideways, by keyboard too
          tabIndex={0}
          aria-label={translate(sales ? 'statsSalesTax' : 'statsVat')}
          className="overflow-x-auto rounded-md px-1 pb-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <table className="w-full text-body-sm">
            <thead>
              <tr className="border-b border-border/60 text-caption text-muted-foreground">
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  {translate('statsPeriod')}
                </th>
                {!sales && (
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {translate('statsVatOnInvoices')}
                  </th>
                )}
                {!sales && (
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {translate('statsVatRecovered')}
                  </th>
                )}
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {translate(sales ? 'statsCollected' : 'statsToPay')}
                </th>
                {!sales && (
                  <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">
                    {translate('statsDue')}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => row(p))}
              {row({ ...vat.total, current: false }, true)}
            </tbody>
          </table>
        </section>
      </DashboardCard>
    </div>
  )
}

/** Revenue and expenses per month, the year before as grey bars behind them, and the figures as a table on request. */
function Months({ data }: { data: Statistics }) {
  const [table, setTable] = useState(false)
  const showRevenue = data.revenue !== null
  const showExpenses = data.expenses !== null
  const rows = data.months.map((m) => ({
    month: m.month,
    revenue: amountOf(m.revenue),
    expenses: amountOf(m.expenses),
    previousRevenue: amountOf(m.previous_revenue),
    previousExpenses: amountOf(m.previous_expenses),
  }))
  const sum = (key: 'revenue' | 'expenses' | 'previous_revenue' | 'previous_expenses') =>
    data.months.reduce((total, m) => total + amountOf(m[key]), 0)
  const previous = String(data.year - 1)
  const config = {
    revenue: { label: translate('statsRevenue'), color: SERIES[0] },
    expenses: { label: translate('statsExpenses'), color: SERIES[1] },
    previousRevenue: {
      label: `${translate('statsRevenue')} ${previous}`,
      color: 'var(--muted-foreground)',
    },
    previousExpenses: {
      label: `${translate('statsExpenses')} ${previous}`,
      color: 'var(--muted-foreground)',
    },
  } satisfies ChartConfig
  const radius: [number, number, number, number] = [4, 4, 0, 0]
  const bar = { radius, maxBarSize: 16 }

  return (
    <DashboardCard
      title={translate('statsMonthByMonth')}
      icon={ChartColumn}
      help={translate('statsMonthsHelp')}
      actions={
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={table}
          aria-controls="statistics-months"
          onClick={() => setTable(!table)}
          className="font-normal text-muted-foreground"
        >
          {translate(table ? 'statsHideFigures' : 'statsShowFigures')}
        </Button>
      }
    >
      <div className="grid gap-3 px-4 pb-4">
        <p className="flex flex-wrap items-center gap-1.5">
          {showRevenue && (
            <LegendChip color={SERIES[0]} label={translate('statsRevenue')}>
              {whole(String(sum('revenue')), data.currency)}
            </LegendChip>
          )}
          {showExpenses && (
            <LegendChip color={SERIES[1]} label={translate('statsExpenses')}>
              {whole(String(sum('expenses')), data.currency)}
            </LegendChip>
          )}
          <LegendChip
            color="color-mix(in oklab, var(--muted-foreground) 35%, transparent)"
            label={previous}
          >
            {undefined}
          </LegendChip>
        </p>
        <ChartContainer config={config} className="aspect-auto h-64 w-full">
          <ComposedChart data={rows} margin={{ left: 0, right: 4, top: 8, bottom: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="2 4" />
            <XAxis
              dataKey="month"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              minTickGap={8}
              tickFormatter={(month: string) => monthName(month, 'short')}
            />
            {/* The year before on its own axis over the same months: its bars stand right behind this year's. */}
            <XAxis xAxisId="before" dataKey="month" hide />
            <YAxis
              width={56}
              tickLine={false}
              axisLine={false}
              allowDecimals={false}
              domain={[(min: number) => Math.min(min, 0), (max: number) => Math.max(max, 1)]}
              tickFormatter={(value: number) => compact.format(value)}
            />
            <ChartTooltip
              cursor={{ fill: 'var(--muted)' }}
              content={
                <ChartTooltipContent
                  className="min-w-48"
                  labelFormatter={(_, payload) => {
                    const month: unknown = payload[0]?.payload?.month
                    return typeof month === 'string'
                      ? `${monthName(month, 'long')} ${data.year}`
                      : ''
                  }}
                />
              }
            />
            {showRevenue && (
              <Bar
                xAxisId="before"
                dataKey="previousRevenue"
                fill="var(--muted-foreground)"
                fillOpacity={0.18}
                {...bar}
              />
            )}
            {showExpenses && (
              <Bar
                xAxisId="before"
                dataKey="previousExpenses"
                fill="var(--muted-foreground)"
                fillOpacity={0.18}
                {...bar}
              />
            )}
            {showRevenue && <Bar dataKey="revenue" fill="var(--color-revenue)" {...bar} />}
            {showExpenses && (
              <Bar dataKey="expenses" fill="var(--color-expenses)" fillOpacity={0.85} {...bar} />
            )}
          </ComposedChart>
        </ChartContainer>
        {table && (
          <section
            id="statistics-months"
            tabIndex={0}
            aria-label={translate('statsMonthByMonth')}
            className="overflow-x-auto rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <table className="w-full text-body-sm">
              <caption className="sr-only">{translate('statsMonthByMonth')}</caption>
              <thead>
                <tr className="border-b border-border/60 text-caption text-muted-foreground">
                  <th scope="col" className="px-3 py-2 text-left font-medium">
                    {translate('statsMonth')}
                  </th>
                  {showRevenue && <MoneyHead>{translate('statsRevenue')}</MoneyHead>}
                  {showRevenue && (
                    <MoneyHead>{`${translate('statsRevenue')} ${previous}`}</MoneyHead>
                  )}
                  {showExpenses && <MoneyHead>{translate('statsExpenses')}</MoneyHead>}
                  {showExpenses && (
                    <MoneyHead>{`${translate('statsExpenses')} ${previous}`}</MoneyHead>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.months.map((m) => (
                  <tr key={m.month} className="border-b border-border/60 last:border-0">
                    <th scope="row" className="px-3 py-1.5 text-left font-normal">
                      {monthName(m.month, 'long')}
                    </th>
                    {showRevenue && <MoneyCell value={m.revenue} currency={data.currency} />}
                    {showRevenue && (
                      <MoneyCell value={m.previous_revenue} currency={data.currency} muted />
                    )}
                    {showExpenses && <MoneyCell value={m.expenses} currency={data.currency} />}
                    {showExpenses && (
                      <MoneyCell value={m.previous_expenses} currency={data.currency} muted />
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </DashboardCard>
  )
}

const MoneyHead = ({ children }: { children: string }) => (
  <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
    {children}
  </th>
)
const MoneyCell = ({
  value,
  currency,
  muted,
}: {
  value: string
  currency: string
  muted?: boolean
}) => (
  <td
    className={cn(
      'px-3 py-1.5 text-right whitespace-nowrap tabular-nums',
      muted && 'text-muted-foreground',
    )}
  >
    {formatMoney(value, currency)}
  </td>
)

/** A ranking's change against the year before, green when it is good news; "New" without one. */
function ChangeNote({ entry, upIsGood }: { entry: StatisticsEntry; upIsGood: boolean }) {
  const change = changeOf(entry.amount, entry.previous)
  const tone = changeTone(change, upIsGood)
  return (
    <span className={cn(tone === 'good' && 'text-success', tone === 'bad' && 'text-destructive')}>
      {change === null ? translate('statsNew') : percent.format(change)}
    </span>
  )
}

function RankingCard({
  title,
  help,
  icon,
  tone,
  ranking,
  currency,
  others,
  name,
  href,
  upIsGood = false,
}: {
  title: string
  help: string
  icon: typeof Users
  tone: 'brand' | 'warning' | 'violet' | 'success'
  ranking: StatisticsRanking
  currency: string
  others: (count: number) => string
  name: (entry: StatisticsEntry) => string
  href?: (entry: StatisticsEntry) => string | undefined
  upIsGood?: boolean
}) {
  const largest = ranking.top[0]?.amount ?? '0'
  return (
    <DashboardCard title={title} icon={icon} tone={tone} help={help}>
      <ul className={BAR_LIST}>
        {ranking.top.map((entry, index) => {
          const link = href?.(entry)
          return (
            <BarRow
              key={entry.id}
              name={
                link ? (
                  <RecordLink href={link} className="underline underline-offset-2">
                    {name(entry)}
                  </RecordLink>
                ) : (
                  name(entry)
                )
              }
              detail={<ChangeNote entry={entry} upIsGood={upIsGood} />}
              amount={<Money value={entry.amount} currency={currency} />}
              width={barWidth(entry.amount, largest)}
              color={SERIES[index % SERIES.length]}
            />
          )
        })}
        {ranking.others.count > 0 && (
          <li className="flex items-baseline gap-3 text-body-sm text-muted-foreground">
            <span className="min-w-0 truncate">{others(ranking.others.count)}</span>
            <Money value={ranking.others.amount} currency={currency} className="ml-auto" />
          </li>
        )}
      </ul>
    </DashboardCard>
  )
}

function Sources({ data }: { data: Statistics }) {
  const largest = data.sources[0]?.amount ?? '0'
  return (
    <DashboardCard
      title={translate('statsSources')}
      icon={HandCoins}
      tone="success"
      help={translate('statsSourcesHelp')}
    >
      <ul className={BAR_LIST}>
        {data.sources.map((entry, index) => (
          <BarRow
            key={entry.id}
            name={SOURCE_LABELS[entry.id] ?? entry.id}
            detail={<ChangeNote entry={entry} upIsGood />}
            amount={<Money value={entry.amount} currency={data.currency} />}
            width={barWidth(entry.amount, largest)}
            color={SERIES[index % SERIES.length]}
          />
        ))}
      </ul>
    </DashboardCard>
  )
}

/** What clients still owe today, by how long it is past due; hidden when nothing is open. */
function Ageing({ data }: { data: Statistics }) {
  const largest = data.ageing.reduce(
    (max, b) => (amountOf(b.amount) > amountOf(max) ? b.amount : max),
    '0',
  )
  return (
    <DashboardCard
      title={translate('statsAgeing')}
      icon={Clock}
      tone="warning"
      help={translate('statsAgeingHelp')}
    >
      <ul className={BAR_LIST}>
        {AGEING.map(({ key, label, href, color }) => {
          const bucket = data.ageing.find((b) => b.key === key)
          return (
            <BarRow
              key={key}
              name={
                <Link href={href} className="underline underline-offset-2">
                  {label}
                </Link>
              }
              detail={translate('statsInvoiceCount', { count: bucket?.count ?? 0 })}
              amount={<Money value={bucket?.amount ?? '0.00'} currency={data.currency} />}
              width={bucket?.count ? barWidth(bucket.amount, largest) : 0}
              color={color}
            />
          )
        })}
      </ul>
    </DashboardCard>
  )
}

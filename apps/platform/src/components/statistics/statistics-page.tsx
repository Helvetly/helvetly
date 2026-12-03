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
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChartColumn,
  ChartNoAxesColumn,
  Clock,
  HandCoins,
  Landmark,
  ShoppingBag,
  Truck,
  Users,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { Bar, CartesianGrid, ComposedChart, XAxis, YAxis } from 'recharts'

import { NativeSelect } from '@/components/clients/fields'
import { LegendChip } from '@/components/dashboard/cash-flow-card'
import { DashboardCard, SERIES } from '@/components/dashboard/dashboard-card'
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
const AGEING: { key: AgeingKey; label: string; href: string }[] = [
  { key: 'current', label: translate('statsAgeingCurrent'), href: '/invoices?status=open' },
  { key: '1_30', label: translate('statsAgeing1to30'), href: '/invoices?status=overdue' },
  { key: '31_60', label: translate('statsAgeing31to60'), href: '/invoices?status=overdue' },
  { key: '61_90', label: translate('statsAgeing61to90'), href: '/invoices?status=overdue' },
  { key: 'over_90', label: translate('statsAgeingOver90'), href: '/invoices?status=overdue' },
]

/** The year's figures: what came in, what went out, the VAT and where the money comes from and goes. */
export function StatisticsPage() {
  const [year, setYear] = useState(() => new Date().getFullYear())
  const statistics = useStatistics(year)
  const data = statistics.data
  const years = data?.years.includes(year) ? data.years : [year, ...(data?.years ?? [])]

  return (
    <>
      <PageHeader
        tabs={[translate('statistics')]}
        tabIcons={[ChartColumn]}
        savedViews={false}
        actions={
          <NativeSelect
            aria-label={translate('statsYear')}
            value={year}
            onChange={(event) => setYear(Number(event.target.value))}
          >
            {[...new Set(years)].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </NativeSelect>
        }
      />
      <div className="mx-auto grid w-full max-w-6xl min-w-0 content-start gap-4 p-4 md:p-6">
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
          className="min-h-64 rounded-xl border"
        />
      ) : (
        <>
          <Figures data={data} />
          <VATNow data={data} />
          <Months data={data} />
          <div className="grid gap-4 lg:grid-cols-2">
            {data.sources.length > 0 && <Sources data={data} />}
            {data.clients && data.clients.top.length > 0 && (
              <ClientsCard data={data} ranking={data.clients} />
            )}
            {data.categories && data.categories.top.length > 0 && (
              <RankingCard
                title={translate('statsCategories')}
                help={translate('statsCategoriesHelp')}
                icon={ShoppingBag}
                tone="warning"
                ranking={data.categories}
                currency={data.currency}
                others={(count) => translate('statsOthersCategories', { count })}
                name={(entry) => entry.name || entry.id}
              />
            )}
            {data.suppliers && data.suppliers.top.length > 0 && (
              <RankingCard
                title={translate('statsSuppliers')}
                help={translate('statsSuppliersHelp')}
                icon={Truck}
                tone="warning"
                ranking={data.suppliers}
                currency={data.currency}
                others={(count) => translate('statsOthersSuppliers', { count })}
                name={(entry) => entry.name || translate('statsNoSupplier')}
              />
            )}
          </div>
        </>
      )}
      <VATCard data={data} />
      <Ageing data={data} />
      <FinePrint data={data} />
    </>
  )
}

/** One sentence that says the year in words, before the figures. */
function Summary({ data }: { data: Statistics }) {
  const year = String(data.year)
  return (
    <div className="grid min-w-0 gap-1">
      <h1 className="text-page leading-tight font-medium tracking-[-0.01em]">
        {translate(data.through ? 'statsHeadingSoFar' : 'statsHeading', { year })}
      </h1>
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

/** "↗ +107 % vs 2025": green when it is good news, red when it is not. */
function Change({
  figure,
  upIsGood,
  data,
}: {
  figure: StatisticsFigure
  upIsGood: boolean
  data: Statistics
}) {
  const change = changeOf(figure.amount, figure.previous)
  const versus = data.through
    ? translate('statsVsDate', { date: formatDate(sameDayBefore(data.through)) })
    : translate('statsVsYear', { year: String(data.year - 1) })
  if (change === null) {
    return (
      <p className="text-caption text-muted-foreground">
        {translate('statsNoComparison', { year: String(data.year - 1) })}
      </p>
    )
  }
  const tone = changeTone(change, upIsGood)
  const Arrow = tone === 'flat' ? ArrowRight : change > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <p className="flex flex-wrap items-center gap-x-1 text-caption">
      <span
        className={cn(
          'inline-flex items-center gap-0.5 font-medium tabular-nums',
          tone === 'good' && 'text-success',
          tone === 'bad' && 'text-destructive',
          tone === 'flat' && 'text-muted-foreground',
        )}
      >
        <Arrow aria-hidden className="size-3.5" />
        {percent.format(change)}
      </span>
      <span className="text-muted-foreground">{versus}</span>
    </p>
  )
}

function Figure({
  label,
  help,
  figure,
  upIsGood = true,
  data,
  href,
  children,
}: {
  label: string
  help: string
  figure: StatisticsFigure
  upIsGood?: boolean
  data: Statistics
  href?: string
  children?: ReactNode
}) {
  const amount = (
    <output className="block text-display leading-none tracking-[-0.02em] whitespace-nowrap tabular-nums">
      <span className="mr-1.5 text-body-sm tracking-normal text-muted-foreground">
        {data.currency}
      </span>
      {formatWhole(amountOf(figure.amount))}
    </output>
  )
  return (
    <section
      aria-label={label}
      className="grid min-w-0 content-start gap-2 rounded-xl border bg-card p-4"
    >
      <div className="flex items-center gap-1.5">
        <h2 className="text-body-sm font-medium text-muted-foreground">{label}</h2>
        <HelpTip label={translate('aboutDynamic', { title: label })}>{help}</HelpTip>
      </div>
      {href ? (
        <Link
          href={href}
          className="rounded-md hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {amount}
        </Link>
      ) : (
        amount
      )}
      <Change figure={figure} upIsGood={upIsGood} data={data} />
      {children}
    </section>
  )
}

function Figures({ data }: { data: Statistics }) {
  const { revenue, expenses, result } = data
  if (!revenue && !expenses) return null
  const from = `${data.year}-01-01`
  const to = `${data.year}-12-31`
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {revenue && (
        <Figure
          label={translate('statsRevenue')}
          help={translate('statsRevenueHelp')}
          figure={revenue}
          data={data}
          href="/invoices"
        >
          <p className="text-caption text-muted-foreground">
            {translate('statsInvoiceCount', { count: revenue.count })}
          </p>
        </Figure>
      )}
      {expenses && (
        <Figure
          label={translate('statsExpenses')}
          help={translate('statsExpensesHelp')}
          figure={expenses}
          upIsGood={false}
          data={data}
          href="/expenses"
        >
          {data.expenses_to_check > 0 ? (
            <Link
              href={`/expenses?view=review&from=${from}&to=${to}`}
              className="text-caption text-link underline underline-offset-4"
            >
              {translate('statsExpensesToCheck', { count: data.expenses_to_check })}
            </Link>
          ) : (
            <p className="text-caption text-muted-foreground">
              {translate('statsExpenseCount', { count: expenses.count })}
            </p>
          )}
        </Figure>
      )}
      {result && (
        <Figure
          label={translate('statsResult')}
          help={translate('statsResultHelp')}
          figure={result}
          data={data}
        >
          <p className="text-caption text-muted-foreground">{translate('statsResultNote')}</p>
        </Figure>
      )}
    </div>
  )
}

const periodName = (p: VATPeriod) => {
  const [year = '', part = ''] = p.period.split('-')
  return part.startsWith('Q')
    ? translate('statsQuarterName', { n: part.slice(1), year })
    : part.startsWith('H')
      ? translate('statsHalfName', { n: part.slice(1), year })
      : translate('statsYearTotal', { year })
}

/** The running VAT period in one row: what it comes to so far and when it is due. */
function VATNow({ data }: { data: Statistics }) {
  const vat = data.vat
  if (!vat || vat.kind !== 'vat') return null
  const current = (vat.default === 'halves' ? vat.halves : vat.quarters).find((p) => p.current)
  if (!current) return null
  const credit = amountOf(current.payable) < 0
  return (
    <a
      href="#vat"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-card px-4 py-3 text-body-sm transition-colors hover:bg-muted/50"
    >
      <Landmark aria-hidden className="size-4 text-muted-foreground" />
      <span className="text-muted-foreground">
        {translate(credit ? 'statsVatCreditFor' : 'statsVatToPayFor', {
          period: periodName(current),
        })}
      </span>
      <span className="font-medium tabular-nums">
        {formatMoney(current.payable.replace(/^-/, ''), data.currency)}
      </span>
      {current.due && (
        <span className="text-muted-foreground">
          · {translate('statsDueOn', { date: formatDate(current.due) })}
        </span>
      )}
      <span className="ml-auto text-caption text-muted-foreground">{translate('statsSoFar')}</span>
    </a>
  )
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
    <div id="vat" className="scroll-mt-20">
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
        <div
          // a narrow screen scrolls the table sideways, by keyboard too
          tabIndex={0}
          role="region"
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
        </div>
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
          <div
            id="statistics-months"
            tabIndex={0}
            role="region"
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
          </div>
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

/** A row of a ranking: name, its share as a bar, the amount and its change. */
function RankRow({
  name,
  entry,
  largest,
  currency,
  upIsGood,
  href,
}: {
  name: string
  entry: Pick<StatisticsEntry, 'amount' | 'previous'>
  largest: string
  currency: string
  upIsGood: boolean
  href?: string
}) {
  const change = changeOf(entry.amount, entry.previous)
  const tone = changeTone(change, upIsGood)
  return (
    <li className="grid gap-1.5 px-4 py-2">
      <div className="flex min-w-0 items-baseline gap-2 text-body-sm">
        {href ? (
          <RecordLink href={href} className="min-w-0 truncate underline-offset-4 hover:underline">
            {name}
          </RecordLink>
        ) : (
          <span className="min-w-0 truncate">{name}</span>
        )}
        <span className="ml-auto shrink-0 tabular-nums">{whole(entry.amount, currency)}</span>
        <span
          className={cn(
            'w-12 shrink-0 text-right text-caption tabular-nums',
            tone === 'good'
              ? 'text-success'
              : tone === 'bad'
                ? 'text-destructive'
                : 'text-muted-foreground',
          )}
        >
          {change === null ? translate('statsNew') : percent.format(change)}
        </span>
      </div>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-brand-solid/70"
          style={{ width: `${barWidth(entry.amount, largest)}%` }}
        />
      </div>
    </li>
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
      <ul className="grid pb-2">
        {ranking.top.map((entry) => (
          <RankRow
            key={entry.id}
            name={name(entry)}
            entry={entry}
            largest={largest}
            currency={currency}
            upIsGood={upIsGood}
            href={href?.(entry)}
          />
        ))}
        {ranking.others.count > 0 && (
          <li className="flex items-baseline gap-2 px-4 py-2 text-body-sm text-muted-foreground">
            <span className="min-w-0 truncate">{others(ranking.others.count)}</span>
            <span className="ml-auto tabular-nums">{whole(ranking.others.amount, currency)}</span>
            <span className="w-12 shrink-0" />
          </li>
        )}
      </ul>
    </DashboardCard>
  )
}

function ClientsCard({ data, ranking }: { data: Statistics; ranking: StatisticsRanking }) {
  const canReadClients = useCan('read:clients')
  return (
    <RankingCard
      title={translate('statsClients')}
      help={translate('statsClientsHelp')}
      icon={Users}
      tone="brand"
      ranking={ranking}
      currency={data.currency}
      upIsGood
      others={(count) => translate('statsOthersClients', { count })}
      name={(entry) => entry.name}
      href={(entry) =>
        canReadClients && entry.id ? `/clients?id=${encodeURIComponent(entry.id)}` : undefined
      }
    />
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
      <ul className="grid pb-2">
        {data.sources.map((entry) => (
          <RankRow
            key={entry.id}
            name={SOURCE_LABELS[entry.id] ?? entry.id}
            entry={entry}
            largest={largest}
            currency={data.currency}
            upIsGood
          />
        ))}
      </ul>
    </DashboardCard>
  )
}

/** What clients still owe today, by how long it is past due; hidden when nothing is open. */
function Ageing({ data }: { data: Statistics }) {
  if (!data.ageing.some((b) => b.count > 0)) return null
  return (
    <DashboardCard
      title={translate('statsAgeing')}
      icon={Clock}
      tone="violet"
      help={translate('statsAgeingHelp')}
    >
      <ul className="grid grid-cols-2 gap-2 px-4 pb-4 sm:grid-cols-5">
        {AGEING.map(({ key, label, href }) => {
          const bucket = data.ageing.find((b) => b.key === key)
          const late = key !== 'current' && (bucket?.count ?? 0) > 0
          return (
            <li key={key}>
              <Link
                href={href}
                className="grid gap-1 rounded-lg border px-3 py-2.5 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="text-caption text-muted-foreground">{label}</span>
                <span
                  className={cn(
                    'text-body font-medium tabular-nums',
                    late && key !== '1_30' && 'text-destructive',
                  )}
                >
                  {whole(bucket?.amount ?? '0', data.currency)}
                </span>
                <span className="text-caption text-muted-foreground">
                  {translate('statsInvoiceCount', { count: bucket?.count ?? 0 })}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </DashboardCard>
  )
}

function FinePrint({ data }: { data: Statistics }) {
  const left = data.other_currencies
    .map(({ currency, count }) => translate('statsOtherCurrency', { count, currency }))
    .join(', ')
  return (
    <p className="text-caption text-pretty text-muted-foreground">
      <Wallet aria-hidden className="mr-1 inline size-3.5 align-[-2px]" />
      {translate('statsFinePrint', { currency: data.currency })}
      {left && ` ${translate('statsNotIncluded', { list: left })}`}
    </p>
  )
}

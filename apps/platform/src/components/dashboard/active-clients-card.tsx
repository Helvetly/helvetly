'use client'
import { dateLocale, numberLocale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@helvetly/ui/components/chart'
import { EmptyState } from '@helvetly/ui/components/empty-state'
import { Loader } from '@helvetly/ui/components/loader'
import { useQuery } from '@tanstack/react-query'
import { UsersRound } from 'lucide-react'
import type { ComponentProps } from 'react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import { api, errorMessage, type ActiveClientsMonth } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { queryKeys } from '@/lib/queries'

import { HEADLINE, LEGEND, LegendChip, SUMMARY_ROW } from './cash-flow-card'
import { CHART_BODY, CHART_PLOT, DashboardCard, SERIES } from './dashboard-card'

const chartConfig = {
  active: { label: translate('activeClientsActive'), color: SERIES[0] },
  new: { label: translate('activeClientsNew'), color: SERIES[2] },
  ended: { label: translate('activeClientsEnded'), color: SERIES[1] },
} satisfies ChartConfig
const signed = new Intl.NumberFormat(numberLocale, { signDisplay: 'exceptZero' })
const monthDate = (month: string) => new Date(`${month}-01T00:00:00Z`)

/** The headline: this month's active people and the change against the same month a year ago. */
export function activeClientsSummary(months: readonly ActiveClientsMonth[]) {
  const current = months.at(-1)
  const yearAgo = months.at(-13)
  return {
    active: current?.active ?? 0,
    change: current && yearAgo ? current.active - yearAgo.active : null,
    year: yearAgo ? monthDate(yearAgo.month).getUTCFullYear() : null,
    newThisMonth: current?.new ?? 0,
    endedThisMonth: current?.ended ?? 0,
  }
}

/** A month in the tooltip: its active people, then who started and who ended in it. */
function TooltipRows({ month }: { month: unknown }) {
  if (!isMonth(month)) return null
  const rows = [
    ['active', translate('activeClientsActive'), month.active],
    ['new', translate('activeClientsNew'), month.new],
    ['ended', translate('activeClientsEnded'), month.ended],
  ] as const
  return (
    <div className="grid w-full gap-1">
      {rows.map(([key, label, value]) => (
        <div key={key} className="flex items-center gap-2">
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ background: chartConfig[key].color }}
          />
          <span className="text-muted-foreground">{label}</span>
          <span className="ml-auto font-mono font-medium tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  )
}

const tooltipRows: NonNullable<ComponentProps<typeof ChartTooltipContent>['formatter']> = (
  _value,
  _name,
  item,
) => <TooltipRows month={item.payload} />

const isMonth = (value: unknown): value is ActiveClientsMonth =>
  typeof value === 'object' &&
  value !== null &&
  'month' in value &&
  'active' in value &&
  'new' in value &&
  'ended' in value

/**
 * How many people an engagement was running for, month by month over a year: a company's participants count one by
 * one, a person with several engagements once. Hidden until someone shows it under Customize.
 */
export function ActiveClientsCard({ className }: { className?: string }) {
  const query = useQuery({
    queryKey: [...queryKeys.engagements, 'active-clients'],
    queryFn: () => api.getActiveClients(),
  })
  const months = query.data?.months ?? []
  const year = months.slice(-12)
  const summary = activeClientsSummary(months)

  return (
    <DashboardCard
      title={translate('activeClients')}
      icon={UsersRound}
      help={translate('activeClientsHelp')}
      className={className}
    >
      <div className="flex flex-1 flex-col gap-4 px-4 pt-1 pb-4">
        {query.error ? (
          <div className={`grid content-center justify-items-start gap-3 ${CHART_BODY}`}>
            <p role="alert" className="text-sm text-muted-foreground">
              {translate('activeClientsCouldNotLoad')}
              {errorMessage(query.error)}
            </p>
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
              {translate('retry')}
            </Button>
          </div>
        ) : !query.data ? (
          <Loader className={CHART_BODY} />
        ) : year.every((month) => month.active === 0) ? (
          <EmptyState
            icon={UsersRound}
            title={translate('noEngagementsYet')}
            description={translate('activeClientsEmpty')}
            className={CHART_BODY}
          />
        ) : (
          <>
            <div className={SUMMARY_ROW}>
              <output aria-label={translate('activeClients')} className={HEADLINE}>
                {summary.active}
                <span className="truncate text-body-sm tracking-normal text-muted-foreground">
                  {summary.change !== null && summary.year !== null
                    ? translate('activeClientsThisMonthVs', {
                        change: signed.format(summary.change),
                        year: summary.year,
                      })
                    : translate('activeClientsThisMonth')}
                </span>
              </output>
              <p className={LEGEND}>
                <LegendChip color={SERIES[2]} label={translate('activeClientsNew')}>
                  {String(summary.newThisMonth)}
                </LegendChip>
                <LegendChip color={SERIES[1]} label={translate('activeClientsEnded')}>
                  {String(summary.endedThisMonth)}
                </LegendChip>
              </p>
            </div>
            <ChartContainer
              config={chartConfig}
              className={`mt-auto aspect-auto w-full ${CHART_PLOT}`}
            >
              <BarChart data={year} margin={{ left: 0, right: 4, top: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="2 4" />
                <XAxis
                  dataKey="month"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={24}
                  tickFormatter={(month: string) =>
                    monthDate(month).toLocaleDateString(dateLocale, {
                      month: 'short',
                      timeZone: 'UTC',
                    })
                  }
                />
                <YAxis
                  width={32}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                  domain={[0, (max: number) => Math.max(max, 1)]}
                />
                <ChartTooltip
                  cursor={{ fill: 'var(--muted)' }}
                  content={
                    <ChartTooltipContent
                      className="min-w-40"
                      formatter={tooltipRows}
                      labelFormatter={(_, payload) => {
                        const month: unknown = payload[0]?.payload?.month
                        return typeof month === 'string'
                          ? monthDate(month).toLocaleDateString(dateLocale, {
                              month: 'long',
                              year: 'numeric',
                              timeZone: 'UTC',
                            })
                          : ''
                      }}
                    />
                  }
                />
                <Bar
                  dataKey="active"
                  fill="var(--color-active)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={18}
                />
              </BarChart>
            </ChartContainer>
          </>
        )}
      </div>
    </DashboardCard>
  )
}

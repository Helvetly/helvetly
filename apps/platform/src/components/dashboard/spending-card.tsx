'use client'
import { Button } from '@helvetly/ui/components/button'
import { Loader } from '@helvetly/ui/components/loader'
import { formatPercent } from '@helvetly/ui/lib/format'
import { PieChart } from 'lucide-react'

import { Money } from '@/components/invoices/invoice-bits'
import { errorMessage } from '@/lib/api'
import { categoryLabel } from '@/lib/expense-categories'
import { useExpenseSummary } from '@/lib/expenses'
import { translate } from '@/lib/i18n'

import { BAR_LIST, BarRow, DashboardCard, SERIES } from './dashboard-card'
import { share } from './figures'

const SHOWN = 5

/** This month's spending by category, the largest first, each with its share of the month. */
export function SpendingCard({ className }: { className?: string }) {
  const summary = useExpenseSummary()
  const data = summary.data
  const rows = data?.by_category.slice(0, SHOWN) ?? []
  return (
    <DashboardCard
      title={translate('spendingByCategory')}
      icon={PieChart}
      tone="violet"
      help={translate('spendingByCategoryHelp')}
      viewAll={{ href: '/expenses', label: translate('allExpenses') }}
      className={className}
    >
      {summary.error ? (
        <div className="grid flex-1 content-center justify-items-start gap-3 px-4 pt-2 pb-4">
          <p role="alert" className="text-sm text-muted-foreground">
            {translate('spendingCouldnTBeLoaded')}
            {errorMessage(summary.error)}
          </p>
          <Button size="sm" variant="outline" onClick={() => void summary.refetch()}>
            {translate('retrySpending')}
          </Button>
        </div>
      ) : !data ? (
        <Loader className="min-h-40 flex-1" />
      ) : rows.length === 0 ? (
        <p className="grid min-h-40 flex-1 place-items-center px-4 pb-4 text-center text-body-sm text-muted-foreground">
          {translate('noExpensesThisMonthYet')}
        </p>
      ) : (
        <ul className={BAR_LIST}>
          {rows.map((row, index) => {
            const part = share(row.amount, data.this_month.amount)
            return (
              <BarRow
                key={row.category?.id ?? 'none'}
                name={row.category ? categoryLabel(row.category) : translate('uncategorisedFolder')}
                detail={formatPercent(part)}
                amount={<Money value={row.amount} currency={data.currency} />}
                width={Math.max(Math.round(part * 100), 2)}
                color={SERIES[index % SERIES.length]}
              />
            )
          })}
        </ul>
      )}
    </DashboardCard>
  )
}

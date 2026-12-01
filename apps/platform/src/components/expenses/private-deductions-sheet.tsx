'use client'
import { localizedHref } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { Loader } from '@helvetly/ui/components/loader'
import { Panel } from '@helvetly/ui/components/panel'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@helvetly/ui/components/sheet'
import { Download, Paperclip, UserRound } from 'lucide-react'
import { useState } from 'react'

import { Combobox } from '@/components/clients/fields'
import { LoadProblem } from '@/components/data/load-problem'
import { State } from '@/components/data/table-page'
import { deductionCategoryLabel } from '@/lib/deduction-categories'
import { privateDeductionsExportUrl, usePrivateDeductions } from '@/lib/expenses'
import { translate } from '@/lib/i18n'
import { formatDay, formatMoney, today } from '@/lib/invoices'

/** The tax years offered: this one and the five before it. */
const YEARS = 6

/** A tax year's private deductions in a drawer: totals per category, the deductions, and the ZIP for the return. */
export function PrivateDeductionsSheet({ onClose }: { onClose: () => void }) {
  const current = Number(today().slice(0, 4))
  const [year, setYear] = useState(current)
  const report = usePrivateDeductions(year)
  const data = report.data
  const years = Array.from({ length: YEARS }, (_, index) => String(current - index))

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="w-full! max-w-none! gap-0 p-0 sm:w-[640px]!">
        <SheetHeader className="border-b px-5 py-4 md:px-6">
          <SheetTitle>{translate('taxDeductions')}</SheetTitle>
          <SheetDescription>{translate('taxDeductionsHint')}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-wrap items-end gap-3 border-b px-5 py-3 md:px-6">
          <label className="grid min-w-40 gap-1.5 text-body-sm text-muted-foreground">
            {translate('taxYear')}
            <Combobox
              id="private-deductions-year"
              value={String(year)}
              options={years.map((value) => ({ value, label: value }))}
              placeholder={translate('taxYear')}
              onChange={(value) => setYear(Number(value))}
            />
          </label>
          <Button
            type="button"
            className="cursor-pointer"
            disabled={!data?.rows.length}
            onClick={() => window.location.assign(localizedHref(privateDeductionsExportUrl(year)))}
          >
            <Download />
            {translate('downloadForTaxReturn')}
          </Button>
        </div>
        <div className="grid flex-1 content-start gap-5 overflow-y-auto px-5 py-5 md:px-6">
          {report.error ? (
            <LoadProblem
              error={report.error}
              what={translate('theTaxDeductions')}
              onRetry={() => void report.refetch()}
            />
          ) : !data ? (
            <Loader className="py-10" />
          ) : data.rows.length === 0 ? (
            <State
              icon={<UserRound />}
              title={translate('noPrivateDeductionsInYear', { year })}
              text={translate('noPrivateDeductionsInYearHint')}
            />
          ) : (
            <>
              <Panel title={translate('totalsByCategory')}>
                <ul className="divide-y divide-border/60">
                  {data.totals.map((total) => (
                    <li
                      key={`${total.deduction_category}-${total.currency}`}
                      className="flex items-baseline justify-between gap-4 py-2 text-body-sm"
                    >
                      <span className="grid min-w-0">
                        <span className="truncate">
                          {deductionCategoryLabel(total.deduction_category)}
                        </span>
                        <span className="text-caption text-muted-foreground">
                          {translate('deductionsCount', { count: total.count })}
                        </span>
                      </span>
                      <span className="font-medium whitespace-nowrap tabular-nums">
                        {formatMoney(total.amount, total.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
              <table className="w-full text-body-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 text-left font-normal">{translate('date')}</th>
                    <th className="py-1 pr-3 text-left font-normal">{translate('description')}</th>
                    <th className="py-1 pr-3 text-right font-normal">{translate('amount')}</th>
                    <th className="py-1 text-right font-normal">
                      <Paperclip aria-label={translate('receipt')} className="ml-auto size-3.5" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {data.rows.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 align-top whitespace-nowrap text-muted-foreground tabular-nums">
                        {row.document_date ? formatDay(row.document_date) : '—'}
                      </td>
                      <td className="py-2 pr-3 align-top break-words">
                        {row.description ?? row.supplier_name ?? '—'}
                        <span className="block text-caption text-muted-foreground">
                          {[
                            row.description && row.supplier_name,
                            row.deduction_category &&
                              deductionCategoryLabel(row.deduction_category),
                            row.payment_status === 'unpaid' && translate('notPaidYet'),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-right align-top whitespace-nowrap tabular-nums">
                        {formatMoney(row.total, row.currency)}
                        {row.currency !== row.base.currency &&
                          !row.missing_fields.includes('exchange_rate') && (
                            <span className="block text-caption text-muted-foreground">
                              {formatMoney(row.base.total, row.base.currency)}
                            </span>
                          )}
                      </td>
                      <td className="py-2 text-right align-top text-muted-foreground tabular-nums">
                        {row.receipts_count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p className="text-xs text-muted-foreground">{translate('privateDeductionNote')}</p>
        </div>
      </SheetContent>
    </Sheet>
  )
}

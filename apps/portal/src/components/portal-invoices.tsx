'use client'
import { Callout } from '@helvetly/ui/components/callout'
import { IconTile } from '@helvetly/ui/components/icon-tile'
import { Loader } from '@helvetly/ui/components/loader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@helvetly/ui/components/tabs'
import { formatDate, formatMoney } from '@helvetly/ui/lib/format'
import { cn } from '@helvetly/ui/lib/utils'
import { useQuery } from '@tanstack/react-query'
import { FileText, SearchX } from 'lucide-react'
import { useState } from 'react'

import { civilToday, dueText } from '@/lib/dates'
import { translate } from '@/lib/i18n'
import { isOpen, sumByCurrency } from '@/lib/invoices'
import {
  listPortalInvoices,
  portalKeys,
  type PortalInvoice,
  type PortalInvoiceList,
} from '@/lib/portal'

import {
  cardClass,
  EmptyState,
  InvoiceStatus,
  type KeyFigure,
  invoiceStatusLabel,
  PageHeader,
  PdfLink,
  RetryAlert,
  rowClass,
} from './portal-bits'

const FILTERS = {
  all: { label: translate('all'), test: () => true },
  open: { label: translate('open'), test: isOpen },
  overdue: { label: translate('overdue'), test: (i: PortalInvoice) => i.is_overdue },
  paid: { label: translate('paid'), test: (i: PortalInvoice) => i.status === 'paid' },
} satisfies Record<string, { label: string; test: (invoice: PortalInvoice) => boolean }>
type Filter = keyof typeof FILTERS
const isFilter = (value: string): value is Filter => value in FILTERS

/** One line per currency, never broken inside an amount. */
const money = (sums: [string, string][]) =>
  sums.length === 0
    ? '—'
    : sums.map(([c, total]) => (
        <span key={c} className="block">
          {formatMoney(total, c)}
        </span>
      ))

/** The page header's key figures: what is due, what is overdue (only when something is), what was paid this year. */
function figures({ data: invoices, paid_in: paid }: PortalInvoiceList): KeyFigure[] {
  const overdue = invoices.filter((i) => i.is_overdue)
  const open = invoices.filter(isOpen)
  return [
    {
      key: 'due',
      label: translate('amountDue'),
      // Amber while something is open, so what is owed stands apart from what was paid.
      value: (
        <span className={open.length > 0 ? 'text-warning' : undefined}>
          {money(sumByCurrency(open, (i) => i.amount_due))}
        </span>
      ),
    },
    ...(overdue.length > 0
      ? [
          {
            key: 'overdue',
            label: translate('overdue'),
            value: (
              <span className="text-destructive">
                {money(sumByCurrency(overdue, (i) => i.amount_due))}
              </span>
            ),
          },
        ]
      : []),
    ...(paid
      ? [
          {
            key: 'paid',
            label: translate('paidIn', { year: paid.year }),
            value: <span className="text-success">{money(Object.entries(paid.totals))}</span>,
          },
        ]
      : []),
  ]
}

/** The kinds a client should tell apart from a plain invoice; a plain one names none. */
const KINDS: Record<string, string> = {
  partial: translate('listsKindPartial'),
  prepayment: translate('listsKindPrepayment'),
  corrected: translate('listsKindCorrected'),
  proforma: translate('listsKindProforma'),
  self_billed: translate('listsKindSelfBilled'),
  credit_note: translate('listsKindCreditNote'),
  debit_note: translate('listsKindDebitNote'),
}

function InvoiceRow({ invoice, today }: { invoice: PortalInvoice; today: string }) {
  const open = isOpen(invoice)
  const kind = KINDS[invoice.kind]
  return (
    <li className={rowClass}>
      <IconTile icon={FileText} variant="row" size="lg" className="max-sm:hidden" />
      <span className="grid min-w-0 flex-1 gap-1 leading-tight">
        <span className="truncate text-body">
          <span className="font-code font-medium">{invoice.number}</span>
          {kind && <span className="text-muted-foreground"> · {kind}</span>}
        </span>
        <span
          // Not cn(): tailwind-merge would drop the type-scale size for the colour.
          className={`truncate text-body-sm ${invoice.is_overdue ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {open && invoice.due_date ? (
            dueText(invoice.due_date, today)
          ) : (
            <>
              {/* Below sm the status column is hidden: "Paid · 2 Jan 2026" instead of "Issued 2 Jan 2026". */}
              <span className="sm:hidden">{invoiceStatusLabel(invoice)} · </span>
              <span className="max-sm:hidden">{translate('issued')}</span>
              {formatDate(invoice.issue_date)}
            </>
          )}
        </span>
      </span>
      {/* A column of its own, so statuses and amounts line up from row to row. */}
      <span className="w-28 shrink-0 max-sm:hidden">
        <InvoiceStatus invoice={invoice} />
      </span>
      <span className="grid shrink-0 gap-1 text-right leading-tight tabular-nums sm:min-w-36">
        <span className="text-title-sm">{formatMoney(invoice.total, invoice.currency)}</span>
        {open && invoice.amount_due !== invoice.total && (
          <span className="text-body-sm text-muted-foreground">
            {formatMoney(invoice.amount_due, invoice.currency)}
            {translate('open2')}
          </span>
        )}
      </span>
      {/* The PDF column stays when a row has none, so statuses and amounts line up. */}
      <span className="flex w-20 shrink-0 justify-end">
        {invoice.has_pdf !== false && <PdfLink invoice={invoice} />}
      </span>
    </li>
  )
}

export function PortalInvoices() {
  const [filter, setFilter] = useState<Filter>('all')
  const today = civilToday()
  const query = useQuery({ queryKey: portalKeys.invoices, queryFn: listPortalInvoices })

  const body = () => {
    if (query.isPending) return <Loader label={translate('loadingInvoices')} className="min-h-72" />
    if (query.error)
      return (
        <div className={cn(cardClass, 'p-5 sm:p-6')}>
          <RetryAlert what={translate('yourInvoices')} onRetry={() => void query.refetch()} />
        </div>
      )
    const invoices = query.data.data
    if (invoices.length === 0)
      return (
        <EmptyState icon={FileText} title={translate('noInvoicesYet')}>
          {translate('invoicesAppearHereAsSoonAsTheyAreIssued')}
        </EmptyState>
      )
    const shown = invoices.filter(FILTERS[filter].test)
    return (
      <Tabs
        value={filter}
        onValueChange={(value) => isFilter(value) && setFilter(value)}
        className="gap-4"
      >
        <TabsList aria-label={translate('show')} className="max-w-full overflow-x-auto">
          {Object.entries(FILTERS).map(([key, { label, test }]) => (
            <TabsTrigger key={key} value={key}>
              {label}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {invoices.filter(test).length}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={filter} className="grid gap-4">
          {shown.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title={translate('noInvoices', { value1: FILTERS[filter].label.toLowerCase() })}
            >
              {translate('chooseAllToSeeEveryInvoice')}
            </EmptyState>
          ) : (
            <ul className={cn(cardClass, 'grid divide-y overflow-hidden')}>
              {shown.map((invoice) => (
                <InvoiceRow key={invoice.id} invoice={invoice} today={today} />
              ))}
            </ul>
          )}
          <Callout tone="neutral" icon={FileText} className="bg-transparent">
            {translate('paymentDetailsInInvoicePdf')}
          </Callout>
        </TabsContent>
      </Tabs>
    )
  }

  return (
    <div className="grid gap-6 sm:gap-8">
      <PageHeader
        title={translate('invoices')}
        figures={query.data && query.data.data.length > 0 ? figures(query.data) : []}
      >
        {translate('everyInvoiceIssuedToYouEachWithItsPDF')}
      </PageHeader>
      {body()}
    </div>
  )
}

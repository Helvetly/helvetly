// The general ledger, typed by hand from docs/ledger-contract.md.
import { useQuery } from '@tanstack/react-query'

import { request } from '@/lib/api'
import type { Sort, SortValue } from '@/lib/list-sort'

export type LedgerAccounts = {
  /** The chart of accounts the numbers come from (a LedgerChart's id). */
  chart: string
  receivables: string
  revenue: string
  output_vat: string
  rounding: string
  payables: string
  member_payable: string
  input_vat_material: string
  input_vat_other: string
  bank: Record<string, string>
}
/** A chart of accounts: each posting role's account with its local name, and the settings it fills in. */
export type LedgerChart = {
  id: string
  name: string
  countries: string[]
  default: boolean
  language: string
  /** The account numbers it allows, as a regular expression. */
  pattern: string
  accounts: Record<string, { code: string; name: string }>
  /** Each expense role's account; none: the expense categories keep the catalogue's (Swiss KMU) numbers. */
  expenses?: Record<string, string>
  ledger: LedgerAccounts
}

/** The chart's name for an account number, or '' when the chart does not name it. */
export const chartAccountName = (chart: LedgerChart | undefined, code: string) =>
  Object.values(chart?.accounts ?? {}).find((account) => account.code === code)?.name ?? ''

export type LedgerBalance = {
  account: string
  name: string
  currency: string
  opening: string
  debit: string
  credit: string
  closing: string
}
export const SORT_FIELDS = ['account', 'name', 'opening', 'debit', 'credit', 'closing'] as const
export type SortField = (typeof SORT_FIELDS)[number]
export const DEFAULT_SORT: Sort<SortField> = { field: 'account', desc: false }

/** What a trial-balance column sorts by: amounts by size, account and name as text. */
export const balanceSortValue = (row: LedgerBalance, field: SortField): SortValue =>
  field === 'account' || field === 'name' ? row[field] : Number(row[field])

export type LedgerStatementLine = {
  date: string
  ref: string
  description: string
  contra: string
  debit: string
  credit: string
  balance: string
}
export type LedgerStatement = {
  account: string
  name: string
  currency: string
  opening: string
  closing: string
  lines: LedgerStatementLine[]
}
export type LedgerReport = {
  from: string
  to: string
  currency: string
  /** The chart the balances are named in. */
  chart: string
  balances: LedgerBalance[]
  unposted: { ref: string; reason: string }[]
}

type One<T> = { data: T }

const range = (from: string, to: string) =>
  `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`

export const fetchLedger = async (from: string, to: string) =>
  (await request<One<LedgerReport>>(`/ledger?${range(from, to)}`)).data

export const fetchStatement = async (code: string, currency: string, from: string, to: string) =>
  (
    await request<One<LedgerStatement>>(
      `/ledger/accounts/${encodeURIComponent(code)}?${range(from, to)}&currency=${encodeURIComponent(currency)}`,
    )
  ).data

export const fetchLedgerSettings = async () =>
  (await request<One<LedgerAccounts>>('/ledger/settings')).data

export const fetchLedgerCharts = async () =>
  (await request<One<LedgerChart[]>>('/ledger/charts')).data

/** The workspace's chart of accounts, once its settings and the charts have loaded (an unknown one reads as generic). */
export function useLedgerChart() {
  const settings = useQuery({ queryKey: ['ledger', 'settings'], queryFn: fetchLedgerSettings })
  const charts = useQuery({
    queryKey: ['ledger', 'charts'],
    queryFn: fetchLedgerCharts,
    staleTime: Infinity,
  })
  if (!settings.data || !charts.data) return undefined
  const id = settings.data.chart
  return charts.data.find((c) => c.id === id) ?? charts.data.find((c) => c.id === 'generic')
}

export const saveLedgerSettings = async (accounts: LedgerAccounts) =>
  (await request<One<LedgerAccounts>>('/ledger/settings', { method: 'PUT', json: accounts })).data

// A plain link so the browser sends the session cookie and saves the file.
export const ledgerExportUrl = (
  format: 'banana' | 'bexio' | 'abacus' | 'csv',
  from: string,
  to: string,
) => `/api/v1/ledger/export?${range(from, to)}&format=${format}`

/** US sellers only: a QuickBooks Online import file of the period's invoices or expenses (as bills). */
export const quickbooksExportUrl = (kind: 'invoices' | 'expenses', from: string, to: string) =>
  `/api/v1/ledger/quickbooks?${range(from, to)}&kind=${kind}`

/** US sellers only: the payees of a tax year, flagged at the 1099-NEC threshold. */
export const form1099Url = (year: number) => `/api/v1/ledger/1099?year=${year}`

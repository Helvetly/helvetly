import { keepPreviousData, useQuery } from '@tanstack/react-query'

import { request } from '@/lib/api'

/** A year's amount (exact decimal string) and the year before's, up to the same day while the year runs. */
export type StatisticsFigure = { amount: string; previous: string; count: number }
export type StatisticsMonth = {
  month: string
  revenue: string
  expenses: string
  previous_revenue: string
  previous_expenses: string
}
export type StatisticsEntry = { id: string; name: string; amount: string; previous: string }
export type StatisticsRanking = {
  top: StatisticsEntry[]
  others: { count: number; amount: string }
}
export type VATPeriod = {
  period: string
  from: string
  to: string
  due: string
  output: string
  input: string
  payable: string
  current: boolean
}
export type AgeingKey = 'current' | '1_30' | '31_60' | '61_90' | 'over_90'
export type Statistics = {
  year: number
  years: number[]
  currency: string
  /** The last day compared while the year runs (the year before up to the same day); empty for a past year. */
  through: string
  hidden: ('invoices' | 'expenses' | 'vat')[]
  revenue: StatisticsFigure | null
  expenses: StatisticsFigure | null
  result: StatisticsFigure | null
  expenses_to_check: number
  months: StatisticsMonth[]
  sources: StatisticsEntry[]
  clients: StatisticsRanking | null
  categories: StatisticsRanking | null
  suppliers: StatisticsRanking | null
  vat: {
    kind: 'vat' | 'sales_tax'
    default: 'quarters' | 'halves'
    quarters: VATPeriod[]
    halves: VATPeriod[]
    total: VATPeriod
  } | null
  ageing: { key: AgeingKey; amount: string; count: number }[]
  other_currencies: { currency: string; count: number }[]
}

export function useStatistics(year: number) {
  return useQuery({
    queryKey: ['statistics', year],
    queryFn: async () =>
      (await request<{ data: Statistics }>(`/reports/statistics?year=${year}`)).data,
    placeholderData: keepPreviousData,
  })
}

/** An exact amount for charts and bars, where a float is only drawn, never added up. */
export const amountOf = (value: string) => Number(value)

/** The change against the year before as a ratio (0.25 = +25 %); null when there is nothing to compare with. */
export function changeOf(amount: string, previous: string): number | null {
  const before = amountOf(previous)
  if (before === 0) return null
  return (amountOf(amount) - before) / Math.abs(before)
}

/** Whether a change is good news: more revenue and result, less spending. */
export function changeTone(change: number | null, upIsGood: boolean): 'good' | 'bad' | 'flat' {
  if (change === null || Math.abs(change) < 0.005) return 'flat'
  return change > 0 === upIsGood ? 'good' : 'bad'
}

/** A bar's width as a share of the largest, never below a sliver so a small amount still shows. */
export function barWidth(amount: string, largest: string): number {
  const max = amountOf(largest)
  if (max <= 0) return 0
  return Math.max(2, Math.min(100, (amountOf(amount) / max) * 100))
}

/** Whether a year shows anything at all: a new workspace's year is empty. */
export const hasFigures = (s: Statistics) =>
  [s.revenue, s.expenses].some(
    (f) => f && (amountOf(f.amount) !== 0 || amountOf(f.previous) !== 0),
  ) ||
  s.months.some((m) =>
    [m.revenue, m.expenses, m.previous_revenue, m.previous_expenses].some((v) => amountOf(v) !== 0),
  )

/** The same day a year earlier ("2026-12-03" → "2025-12-03"); 29 February becomes the 28th. */
export function sameDayBefore(day: string) {
  const year = Number(day.slice(0, 4)) - 1
  const rest = day.slice(4) === '-02-29' ? '-02-28' : day.slice(4)
  return `${year}${rest}`
}

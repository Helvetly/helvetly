import { expect, test } from 'vitest'

import {
  barWidth,
  changeOf,
  changeTone,
  hasFigures,
  sameDayBefore,
  type Statistics,
} from './statistics'

test('the change against the year before, none without one', () => {
  expect(changeOf('2070.00', '1000.00')).toBeCloseTo(1.07)
  expect(changeOf('500.00', '1000.00')).toBeCloseTo(-0.5)
  expect(changeOf('100.00', '-100.00')).toBeCloseTo(2) // a loss turned into a profit is up
  expect(changeOf('100.00', '0.00')).toBeNull()
})

test('more revenue is good, more spending is bad, no change is neither', () => {
  expect(changeTone(0.3, true)).toBe('good')
  expect(changeTone(0.3, false)).toBe('bad')
  expect(changeTone(-0.3, false)).toBe('good')
  expect(changeTone(0.001, true)).toBe('flat')
  expect(changeTone(null, true)).toBe('flat')
})

test('bars are a share of the largest, a sliver at least', () => {
  expect(barWidth('50.00', '200.00')).toBe(25)
  expect(barWidth('0.01', '200000.00')).toBe(2)
  expect(barWidth('10.00', '0.00')).toBe(0)
})

test('a year without records has no figures', () => {
  const month = {
    month: '2026-01',
    revenue: '0.00',
    expenses: '0.00',
    previous_revenue: '0.00',
    previous_expenses: '0.00',
  }
  const empty: Statistics = {
    year: 2026,
    years: [2026],
    currency: 'CHF',
    through: '2026-12-03',
    hidden: [],
    revenue: { amount: '0.00', previous: '0.00', count: 0 },
    expenses: null,
    result: null,
    expenses_to_check: 0,
    months: [month],
    sources: [],
    clients: null,
    categories: null,
    suppliers: null,
    vat: null,
    ageing: [],
    other_currencies: [],
  }
  expect(hasFigures(empty)).toBe(false)
  expect(hasFigures({ ...empty, months: [{ ...month, previous_expenses: '1.00' }] })).toBe(true)
  expect(hasFigures({ ...empty, revenue: { amount: '0.00', previous: '5.00', count: 0 } })).toBe(
    true,
  )
})

test('the same day a year earlier', () => {
  expect(sameDayBefore('2026-12-03')).toBe('2025-12-03')
  expect(sameDayBefore('2028-02-29')).toBe('2027-02-28')
})

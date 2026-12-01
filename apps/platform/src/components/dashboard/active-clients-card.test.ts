import { describe, expect, it } from 'vitest'

import { activeClientsSummary } from './active-clients-card'

const month = (m: string, active: number, added = 0, ended = 0) => ({
  month: m,
  active,
  new: added,
  ended,
})

describe('activeClientsSummary', () => {
  it('compares this month with the same month a year before', () => {
    const months = Array.from({ length: 24 }, (_, i) => {
      const date = new Date(Date.UTC(2025, i, 1))
      return month(date.toISOString().slice(0, 7), i)
    })
    months[23] = month('2026-12', 18, 3, 1)
    expect(activeClientsSummary(months)).toEqual({
      active: 18,
      change: 18 - 11,
      year: 2025,
      newThisMonth: 3,
      endedThisMonth: 1,
    })
  })

  it('has no comparison without a year of months', () => {
    expect(activeClientsSummary([month('2026-12', 2)])).toMatchObject({
      active: 2,
      change: null,
      year: null,
    })
    expect(activeClientsSummary([])).toMatchObject({ active: 0, change: null })
  })
})

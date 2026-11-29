import { describe, expect, it } from 'vitest'

import { jurisdictionLabel } from './sales-tax'

describe('jurisdictionLabel', () => {
  it.each([
    [{ name: 'California', level: 'state', rate: '6.0' }, 'California State 6.00%'],
    [{ name: 'Los Angeles', level: 'county', rate: '0.25' }, 'Los Angeles County 0.25%'],
    [{ name: 'Los Angeles County', level: 'county', rate: '0.25' }, 'Los Angeles County 0.25%'],
    [{ name: 'LA Metro', level: 'district', rate: '0.5' }, 'LA Metro 0.50%'],
    [{ name: 'Odd', level: 'city', rate: 'n/a' }, 'Odd City n/a%'],
  ])('%o reads as the PDF prints it', (j, want) => {
    expect(jurisdictionLabel(j)).toBe(want)
  })
})

import { describe, expect, it } from 'vitest'

import { expiryChoices, expiryText, secondsLeft } from './share-access'

describe('share expiry', () => {
  it('offers never and day presets, and an hour only for links', () => {
    expect(expiryChoices().map((choice) => [choice.label, choice.seconds])).toEqual([
      ['No expiry', null],
      ['1 day', 86_400],
      ['7 days', 604_800],
      ['30 days', 2_592_000],
      ['90 days', 7_776_000],
    ])
    expect(expiryChoices(true)[1]).toMatchObject({ label: '1 hour', seconds: 3600 })
  })

  it('gives an undo the time the share had left, at least a second', () => {
    const now = Date.parse('2026-11-30T10:00:00Z')
    expect(secondsLeft(null, now)).toBeUndefined()
    expect(secondsLeft('2026-11-30T11:00:00Z', now)).toBe(3600)
    expect(secondsLeft('2026-11-30T09:00:00Z', now)).toBe(1)
  })

  it('names the end or says there is none', () => {
    expect(expiryText(null)).toBe('No expiry')
    expect(expiryText('2027-01-31T12:00:00Z')).toMatch(/^Until .*2027/)
  })
})

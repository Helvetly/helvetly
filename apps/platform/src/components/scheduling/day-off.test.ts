import { describe, expect, it } from 'vitest'

import { dayMarks, dayOffHint, markedHost, wholeDaysOff, withDaysOff } from './day-off'

describe('withDaysOff', () => {
  it('adds marked days without sessions and keeps the days in date order', () => {
    const groups = new Map([
      ['2026-12-24', ['a']],
      ['2026-12-28', ['b']],
    ])
    const marks = dayMarks(
      new Map([
        ['2026-12-25', 'Christmas Day'],
        ['2026-12-24', 'Christmas Eve'],
      ]),
      [],
      'Anna',
    )
    expect(withDaysOff(groups, marks)).toEqual([
      ['2026-12-24', ['a']],
      ['2026-12-25', []],
      ['2026-12-28', ['b']],
    ])
  })

  it('leaves the groups alone without marked days', () => {
    expect(withDaysOff(new Map([['2026-12-24', ['a']]]), undefined)).toEqual([
      ['2026-12-24', ['a']],
    ])
  })
})

it('dayOffHint names the day', () => {
  expect(dayOffHint('Christmas Day')).toBe('Day off: no bookings (Christmas Day)')
})

it('wholeDaysOff keeps the exception days without hours of their own', () => {
  expect(
    wholeDaysOff([
      { date: '2027-01-04', start: null, end: null },
      { date: '2027-01-05', start: null, end: null },
      { date: '2027-01-06', start: '09:00', end: '12:00' },
      { date: '2027-01-07', start: '09:00', end: '10:00' },
      { date: '2027-01-07', start: '14:00', end: '15:00' },
    ]),
  ).toEqual([
    { date: '2027-01-04', start: null, end: null },
    { date: '2027-01-05', start: null, end: null },
  ])
})

describe('dayMarks', () => {
  it('marks a host’s days off and lets a workspace day off win', () => {
    const marks = dayMarks(
      new Map([['2027-01-01', 'New Year’s Day']]),
      [{ date: '2027-01-01' }, { date: '2027-01-04' }],
      'Anna',
    )
    expect(marks.get('2027-01-01')).toEqual({
      label: 'New Year’s Day',
      hint: 'Day off: no bookings (New Year’s Day)',
      line: 'Day off · New Year’s Day',
      tip: 'New Year’s Day: a day off for the whole workspace, such as a public holiday. Sessions can’t be booked that day unless you allow it.',
      kind: 'Day off',
    })
    expect(marks.get('2027-01-04')).toEqual({
      label: 'Not available',
      hint: 'Anna is not available',
      line: 'Anna is not available',
      tip: 'Anna is not available that day: a day off in their exceptions under Settings → Scheduling. Clients can’t book them then.',
    })
  })

  it('labels a host’s day off with its note and adds it to the tooltip', () => {
    const mark = dayMarks(new Map(), [{ date: '2027-01-04', note: 'Vacation' }], 'Anna').get(
      '2027-01-04',
    )
    expect(mark?.label).toBe('Vacation')
    expect(mark?.hint).toBe('Anna is not available (Vacation)')
    expect(mark?.tip).toMatch(/Clients can’t book them then\. Note: Vacation$/)
  })

  it('says only "Not available" until the host’s name is known', () => {
    const mark = dayMarks(new Map(), [{ date: '2027-01-04' }], '').get('2027-01-04')
    expect(mark?.hint).toBe('Not available')
    expect(mark?.tip).toMatch(/^The host is not available/)
  })
})

describe('markedHost', () => {
  it.each([
    ['me', [], false, 'me'],
    ['all', [], false, 'me'],
    ['pick', [], false, 'me'],
    ['pick', ['other'], true, 'other'],
    ['pick', ['other'], false, undefined],
    ['pick', ['me'], false, 'me'],
    ['pick', ['me', 'other'], false, 'me'],
    ['pick', ['other', 'third'], true, undefined],
  ] as const)('%s %j (manages: %s) → %s', (mode, picked, manages, expected) => {
    expect(markedHost(mode, picked, 'me', manages)).toBe(expected)
  })
})

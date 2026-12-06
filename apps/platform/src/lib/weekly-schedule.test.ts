import { describe, expect, it } from 'vitest'

import {
  clockOptions,
  copyDay,
  daysOf,
  exceptionsOf,
  overridesOf,
  defaultWeek,
  nextRange,
  rangeProblems,
  rangesOf,
  setRanges,
} from './weekly-schedule'

const clocks = (ranges: readonly { start: string; end: string }[]) =>
  ranges.map(({ start, end }) => ({ start, end }))

describe('weekly schedule', () => {
  it('starts new hosts on Monday to Friday, 09:00–17:00', () => {
    const week = defaultWeek()
    expect(week.map((one) => one.day)).toEqual([1, 2, 3, 4, 5])
    expect(clocks(rangesOf(week, 3))).toEqual([{ start: '09:00', end: '17:00' }])
    expect(rangesOf(week, 6)).toEqual([])
  })

  it('replaces one day and keeps the week in weekday order', () => {
    const week = setRanges([{ day: 5, start: '08:00', end: '12:00' }], 2, [
      { start: '13:00', end: '14:00' },
      { start: '09:00', end: '10:00' },
    ])
    expect(week).toEqual([
      { day: 2, start: '13:00', end: '14:00' },
      { day: 2, start: '09:00', end: '10:00' },
      { day: 5, start: '08:00', end: '12:00' },
    ])
    expect(setRanges(week, 2, [])).toEqual([{ day: 5, start: '08:00', end: '12:00' }])
    // The week's own entries are kept as they are, so the editor can follow them.
    expect(rangesOf(setRanges(week, 5, rangesOf(week, 5)), 5)[0]).toBe(week[2])
  })

  it.each([
    ['empty day', [], { start: '09:00', end: '17:00' }],
    ['after the latest end', [{ start: '09:00', end: '12:00' }], { start: '13:00', end: '14:00' }],
    ['late in the day', [{ start: '09:00', end: '22:30' }], { start: '22:59', end: '23:59' }],
    ['full day', [{ start: '00:00', end: '23:59' }], null],
  ])('suggests the next range: %s', (_, ranges, next) => {
    expect(nextRange(ranges)).toEqual(next)
  })

  it('copies a day onto others, replacing their hours, never itself', () => {
    const week = [
      { day: 1, start: '08:00', end: '12:00' },
      { day: 1, start: '13:00', end: '17:00' },
      { day: 3, start: '10:00', end: '11:00' },
    ]
    const copied = copyDay(week, 1, [1, 2, 3, 4, 5])
    for (const day of [1, 2, 3, 4, 5])
      expect(clocks(rangesOf(copied, day))).toEqual([
        { start: '08:00', end: '12:00' },
        { start: '13:00', end: '17:00' },
      ])
    expect(rangesOf(copied, 6)).toEqual([])
    // An empty day copied clears the targets.
    expect(copyDay(copied, 7, [2])).not.toContainEqual(expect.objectContaining({ day: 2 }))
  })

  it('names each broken range: order first, then overlaps', () => {
    expect(rangeProblems([{ start: '09:00', end: '17:00' }])).toEqual(new Map())
    const problems = rangeProblems([
      { start: '09:00', end: '12:00' },
      { start: '11:00', end: '13:00' },
      { start: '15:00', end: '14:00' },
      { start: '12:00', end: '12:30' },
    ])
    expect(Object.fromEntries(problems)).toEqual({
      0: 'overlap',
      1: 'overlap',
      2: 'order',
      3: 'overlap',
    })
    // Touching ranges are fine.
    expect(
      rangeProblems([
        { start: '09:00', end: '12:00' },
        { start: '12:00', end: '13:00' },
      ]).size,
    ).toBe(0)
  })

  it('offers quarter hours, the end of the day and an off-grid saved time', () => {
    const options = clockOptions('10:10')
    expect(options[0]).toBe('00:00')
    expect(options).toContain('10:10')
    expect(options.at(-1)).toBe('23:59')
    expect(options.indexOf('10:10')).toBe(options.indexOf('10:00') + 1)
    expect(clockOptions('10:15')).toHaveLength(97)
  })
})

const off = (date: string) => ({ date, start: null, end: null })
const at = (date: string, start: string, end: string) => ({ date, start, end })

describe('exceptions', () => {
  it.each([
    ['nothing', [], []],
    ['one day off', [off('2026-12-24')], [{ from: '2026-12-24', until: '2026-12-24', ranges: [] }]],
    [
      'consecutive days off, across a year',
      [off('2026-12-31'), off('2027-01-01'), off('2027-01-02')],
      [{ from: '2026-12-31', until: '2027-01-02', ranges: [] }],
    ],
    [
      'a gap splits a range',
      [off('2026-12-21'), off('2026-12-23')],
      [
        { from: '2026-12-21', until: '2026-12-21', ranges: [] },
        { from: '2026-12-23', until: '2026-12-23', ranges: [] },
      ],
    ],
    [
      'other hours split from days off; the same two ranges join',
      [
        off('2026-12-20'),
        at('2026-12-21', '08:00', '10:00'),
        at('2026-12-21', '14:00', '16:00'),
        at('2026-12-22', '08:00', '10:00'),
        at('2026-12-22', '14:00', '16:00'),
      ],
      [
        { from: '2026-12-20', until: '2026-12-20', ranges: [] },
        {
          from: '2026-12-21',
          until: '2026-12-22',
          ranges: [
            { start: '08:00', end: '10:00' },
            { start: '14:00', end: '16:00' },
          ],
        },
      ],
    ],
    [
      'days off with another note apart; the note kept on each day',
      [
        { ...off('2026-12-23'), note: 'Vacation' },
        { ...off('2026-12-24'), note: 'Vacation' },
        off('2026-12-25'),
      ],
      [
        { from: '2026-12-23', until: '2026-12-24', ranges: [], note: 'Vacation' },
        { from: '2026-12-25', until: '2026-12-25', ranges: [] },
      ],
    ],
  ])('groups %s', (_, overrides, want) => {
    expect(exceptionsOf(overrides)).toEqual(want)
    expect(overridesOf(exceptionsOf(overrides))).toEqual(overrides)
  })

  it('lists every day of a range, inclusive', () => {
    expect(daysOf('2027-02-27', '2027-03-01')).toEqual(['2027-02-27', '2027-02-28', '2027-03-01'])
  })
})

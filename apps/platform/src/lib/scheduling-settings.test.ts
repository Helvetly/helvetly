import { beforeEach, describe, expect, it, vi } from 'vitest'

import { request } from '@/lib/api'

import {
  DEFAULT_SETTINGS,
  durationMinutes,
  noticeAmount,
  noticeMinutes,
  noticeUnit,
  parseLeadTime,
  policySummary,
  policyText,
  presetText,
  schedulingApi,
  splitDuration,
  strictPolicy,
  syncedAgo,
  windowProblem,
} from './scheduling-settings'

describe('presetText', () => {
  it.each([
    [0, 'No minimum'],
    [30, '30 minutes'],
    [60, '1 hour'],
    [1440, '24 hours'],
    [2880, '48 hours'],
    [4320, '3 days'],
    [10080, '1 week'],
    [90, '1 hour 30 minutes'],
  ])('%j → %j', (minutes, text) => expect(presetText(minutes)).toBe(text))
})

describe('splitDuration and durationMinutes', () => {
  it.each([
    [2880, ['hours', 'days'], 2, 'days'],
    [1500, ['hours', 'days'], 25, 'hours'],
    [90, ['minutes', 'hours'], 90, 'minutes'],
    [120, ['minutes', 'hours'], 2, 'hours'],
    [30, ['hours', 'days'], 0.5, 'hours'],
  ] as const)('%j in %j → %j %s and back', (minutes, units, amount, unit) => {
    expect(splitDuration(minutes, units)).toEqual({ amount, unit })
    expect(durationMinutes(String(amount), unit)).toBe(minutes)
  })
  it('reads a comma and refuses nothing typed', () => {
    expect(durationMinutes('1,5', 'hours')).toBe(90)
    expect(durationMinutes(' ', 'hours')).toBeNaN()
    expect(durationMinutes('soon', 'days')).toBeNaN()
  })
})

describe('parseLeadTime', () => {
  it.each([
    ['90', 90],
    ['90m', 90],
    ['2h', 120],
    ['1d', 1440],
    [' 1 D ', 1440],
    ['0', null],
    ['soon', null],
    ['', null],
  ])('%j → %j', (text, minutes) => expect(parseLeadTime(text)).toBe(minutes))
})

describe('windowProblem', () => {
  it('accepts ordered, separate blocks', () =>
    expect(
      windowProblem([
        { day: 1, start: '08:00', end: '12:00' },
        { day: 1, start: '13:00', end: '17:00' },
      ]),
    ).toBeNull())
  it('refuses a block that ends before it starts', () =>
    expect(windowProblem([{ day: 1, start: '12:00', end: '08:00' }])).toBe(
      'The end must be after the start.',
    ))
  it('refuses overlapping blocks on one day only', () => {
    const a = { day: 1, start: '08:00', end: '12:00' }
    expect(windowProblem([a, { day: 1, start: '11:00', end: '14:00' }])).toBe(
      'Time ranges on one day can’t overlap.',
    )
    expect(windowProblem([a, { day: 2, start: '11:00', end: '14:00' }])).toBeNull()
  })
})

describe('policyText', () => {
  // The same cases and words as Go's TestPolicyText (internal/schedpolicy): the portal shows that sentence.
  const weekdays = [5, 1, 2, 3, 4]
  const policy = (
    notice_minutes: number,
    cutoff_time: string | null = null,
    cutoff_days = weekdays,
  ) => ({
    notice_minutes,
    cutoff_time,
    cutoff_days,
  })
  it.each([
    ['en', policy(0), 'Free cancellation until the session starts.'],
    ['en', policy(1440), 'Free cancellation up to 24 hours before the session.'],
    ['en', policy(60), 'Free cancellation up to 1 hour before the session.'],
    ['en', policy(2880), 'Free cancellation up to 2 days before the session.'],
    ['en', policy(90), 'Free cancellation up to 90 minutes before the session.'],
    ['en', policy(1), 'Free cancellation up to 1 minute before the session.'],
    [
      'en',
      policy(1440, '14:00'),
      'Free cancellation until 14:00 on the business day before the session.',
    ],
    [
      'en',
      policy(1440, '14:00', [1, 2, 3, 4, 5, 6, 7]),
      'Free cancellation until 14:00 on the day before the session.',
    ],
    [
      'en',
      policy(2880, '14:00'),
      'Free cancellation until the last business day at 14:00 that is at least 2 days before the session.',
    ],
    [
      'en',
      policy(0, '14:00', [5, 1]),
      'Free cancellation until the last Monday or Friday at 14:00 before the session.',
    ],
    [
      'en',
      policy(1440, '14:00', [5]),
      'Free cancellation until the last Friday at 14:00 that is at least 24 hours before the session.',
    ],
    [
      'en',
      policy(0, '14:00', [1, 3, 5]),
      'Free cancellation until the last Monday, Wednesday or Friday at 14:00 before the session.',
    ],
    ['de', policy(1440, '14:00'), 'Kostenlose Absage bis 14:00 Uhr am Werktag vor dem Termin.'],
    ['de', policy(60), 'Kostenlose Absage bis 1 Stunde vor dem Termin.'],
    [
      'fr',
      policy(1440, '14:00'),
      'Annulation gratuite jusqu’à 14:00 le jour ouvrable précédant la séance.',
    ],
    ['fr', policy(4320), 'Annulation gratuite jusqu’à 3 jours avant la séance.'],
    [
      'it',
      policy(1440, '14:00'),
      'Disdetta gratuita fino alle 14:00 del giorno feriale precedente la seduta.',
    ],
    ['it', policy(0), 'Disdetta gratuita fino all’inizio della seduta.'],
  ] as const)('%s %j → %s', (language, settings, text) =>
    expect(policyText(settings, language)).toBe(text),
  )

  // The same cases as Go's TestPolicyText with NoticeUnit: the saved unit words the window on both sides.
  it.each([
    ['en', 2880, 'hours', 'Free cancellation up to 48 hours before the session.'],
    ['en', 1440, 'days', 'Free cancellation up to 1 day before the session.'],
    ['en', 1500, 'days', 'Free cancellation up to 25 hours before the session.'],
    ['de', 4320, 'hours', 'Kostenlose Absage bis 72 Stunden vor dem Termin.'],
  ] as const)('%s %i in %s → %s', (language, minutes, unit, text) => {
    expect(policyText({ ...policy(minutes), notice_unit: unit }, language)).toBe(text)
    expect(policyText(policy(minutes), language, unit)).toBe(text)
  })
})

describe('policySummary', () => {
  it('names only the window when cancelling is free until the start', () => {
    const text = policySummary({ ...DEFAULT_SETTINGS, notice_minutes: 0 })
    expect(text).toMatch(/^Free cancellation until the session starts\. A no-show/)
    expect(text).not.toContain('later cancellation')
  })
  it('follows every switch', () => {
    const text = policySummary({
      ...DEFAULT_SETTINGS,
      late_cancel_counts: false,
      late_reschedule_counts: true,
      no_show_counts: false,
      auto_approve_on_time: false,
      make_up_offer: true,
    })
    expect(text).toBe(
      'Free cancellation up to 24 hours before the session. A later cancellation is still free. A later reschedule counts as used. A no-show doesn’t count as used. You review every cancellation request. A client who cancels a session of a series in the portal can add it at the end of the series instead.',
    )
  })
})

describe('strictPolicy', () => {
  it.each([
    [{}, true],
    [{ late_cancel_counts: false }, false],
    [{ no_show_counts: false }, false],
    [{ late_cancel_counts: false, cutoff_time: '14:00' }, true],
  ])('%j → %s', (over, strict) =>
    expect(strictPolicy({ ...DEFAULT_SETTINGS, ...over })).toBe(strict),
  )
})

describe('notice in hours or days', () => {
  it.each([
    [1440, 'hours', '24'],
    [4320, 'days', '3'],
    [10080, 'days', '7'],
    [2880, 'days', '2'],
    [0, 'hours', '0'],
    [90, 'hours', '1.5'],
  ] as const)('%j minutes load as %s', (minutes, unit, amount) => {
    expect(noticeUnit(minutes)).toBe(unit)
    expect(noticeAmount(minutes, unit)).toBe(amount)
  })
  it('converts every whole hour without loss', () => {
    for (let hours = 0; hours <= 336; hours++) {
      const minutes = hours * 60
      const unit = noticeUnit(minutes)
      expect(noticeMinutes(noticeAmount(minutes, unit), unit)).toBe(minutes)
      expect(noticeMinutes(noticeAmount(minutes, 'hours'), 'hours')).toBe(minutes)
    }
  })
  it.each([
    ['', NaN],
    ['1.5', NaN],
    ['abc', NaN],
    ['-1', -60],
    [' 36 ', 2160],
  ])('%j hours → %s minutes', (text, minutes) => expect(noticeMinutes(text, 'hours')).toBe(minutes))
})

vi.mock('@/lib/api', () => ({ request: vi.fn<typeof request>() }))

describe('scheduling settings request bodies', () => {
  beforeEach(() => {
    vi.mocked(request).mockReset()
  })

  it('does not write the policy text returned with settings', async () => {
    const saved = { ...DEFAULT_SETTINGS, policy_text: 'Free until 24 hours before.' }
    vi.mocked(request).mockResolvedValue({ data: saved })

    await schedulingApi.saveSettings(await schedulingApi.settings())

    expect(request).toHaveBeenLastCalledWith('/scheduling/settings', {
      method: 'PUT',
      json: DEFAULT_SETTINGS,
    })
  })

  it('puts the host ID in the route and sends only writable hours', async () => {
    const hours = {
      time_zone: null,
      bookable: true,
      color: null,
      weekly: [{ day: 1, start: '09:00', end: '17:00' }],
      overrides: [],
    }
    vi.mocked(request).mockResolvedValue({ data: { user_id: 'usr_1', ...hours } })

    await schedulingApi.saveHours({ ...(await schedulingApi.hours('usr_1')), userId: 'usr_1' })

    expect(request).toHaveBeenLastCalledWith('/scheduling/hosts/usr_1', {
      method: 'PUT',
      json: hours,
    })
  })
})

describe('syncedAgo', () => {
  const now = new Date('2026-11-27T12:00:00Z')
  it.each([
    ['2026-11-27T11:59:30Z', 'now'],
    ['2026-11-27T11:58:00Z', '2 minutes ago'],
    ['2026-11-27T09:00:00Z', '3 hours ago'],
    ['2026-11-26T10:00:00Z', 'yesterday'],
    ['2026-11-01T10:00:00Z', '1 Nov 2026'],
  ])('words %s as %s', (at, text) => {
    expect(syncedAgo(at, now)).toBe(text)
  })
})

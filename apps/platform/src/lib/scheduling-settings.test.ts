import { beforeEach, describe, expect, it, vi } from 'vitest'

import { request } from '@/lib/api'

import {
  advancedDeadline,
  cancelRule,
  deadlineProblems,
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
  type CancelDeadline,
  type CancelRule,
  type NoticeUnit,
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

const weekdays = [5, 1, 2, 3, 4]
const notice = (minutes: number, unit: NoticeUnit | '' = ''): CancelDeadline => ({
  rule: { ...cancelRule('notice'), notice_minutes: minutes, notice_unit: unit },
  weekend: null,
  skip_holidays: false,
})
const cutoff = (minutes: number, time = '14:00', days = weekdays): CancelDeadline => ({
  rule: { ...cancelRule('cutoff'), notice_minutes: minutes, time, days },
  weekend: null,
  skip_holidays: false,
})
const friday: CancelRule = { ...cancelRule('week'), weekday: 5, time: '18:00' }
const week = (weekday: number, time: string): CancelDeadline => ({
  rule: { ...cancelRule('week'), weekday, time },
  weekend: null,
  skip_holidays: false,
})
const month = (day: number, time: string): CancelDeadline => ({
  rule: { ...cancelRule('month'), day, time },
  weekend: null,
  skip_holidays: false,
})

describe('policyText', () => {
  // The same cases and words as Go's TestPolicyText (internal/schedpolicy): the portal shows that sentence.
  const split: CancelDeadline = { ...notice(1440), weekend: friday }
  it.each([
    ['en', notice(0), 'Free cancellation until the session starts.'],
    ['en', notice(1440), 'Free cancellation up to 24 hours before the session.'],
    ['en', notice(60), 'Free cancellation up to 1 hour before the session.'],
    ['en', notice(2880), 'Free cancellation up to 2 days before the session.'],
    ['en', notice(90), 'Free cancellation up to 90 minutes before the session.'],
    ['en', notice(1), 'Free cancellation up to 1 minute before the session.'],
    // The owner's unit: hours keep whole days in hours, days words even one day as a day.
    ['en', notice(2880, 'hours'), 'Free cancellation up to 48 hours before the session.'],
    ['en', notice(1440, 'days'), 'Free cancellation up to 1 day before the session.'],
    ['en', notice(1500, 'days'), 'Free cancellation up to 25 hours before the session.'],
    ['de', notice(4320, 'hours'), 'Kostenlose Absage bis 72 Stunden vor dem Termin.'],
    ['en', cutoff(1440), 'Free cancellation until 14:00 on the business day before the session.'],
    [
      'en',
      cutoff(1440, '14:00', [1, 2, 3, 4, 5, 6, 7]),
      'Free cancellation until 14:00 on the day before the session.',
    ],
    [
      'en',
      cutoff(2880),
      'Free cancellation until the last business day at 14:00 that is at least 2 days before the session.',
    ],
    [
      'en',
      cutoff(0, '14:00', [5, 1]),
      'Free cancellation until the last Monday or Friday at 14:00 before the session.',
    ],
    [
      'en',
      cutoff(0, '14:00', [7, 1]),
      'Free cancellation until the last Sunday or Monday at 14:00 before the session.',
    ],
    [
      'en',
      cutoff(1440, '14:00', [5]),
      'Free cancellation until the last Friday at 14:00 that is at least 24 hours before the session.',
    ],
    [
      'en',
      cutoff(0, '14:00', [1, 3, 5]),
      'Free cancellation until the last Monday, Wednesday or Friday at 14:00 before the session.',
    ],
    ['de', cutoff(1440), 'Kostenlose Absage bis 14:00 Uhr am Werktag vor dem Termin.'],
    ['de', notice(60), 'Kostenlose Absage bis 1 Stunde vor dem Termin.'],
    ['fr', cutoff(1440), 'Annulation gratuite jusqu’à 14:00 le jour ouvrable précédant la séance.'],
    ['fr', notice(4320), 'Annulation gratuite jusqu’à 3 jours avant la séance.'],
    [
      'it',
      cutoff(1440),
      'Disdetta gratuita fino alle 14:00 del giorno feriale precedente la sessione.',
    ],
    ['it', notice(0), 'Disdetta gratuita fino all’inizio della sessione.'],

    ['en', week(5, '18:00'), 'Free cancellation until Friday 18:00 of the week before.'],
    ['de', week(5, '18:00'), 'Kostenlose Absage bis Freitag, 18:00 Uhr, der Vorwoche.'],
    [
      'fr',
      week(5, '18:00'),
      'Annulation gratuite jusqu’au vendredi de la semaine précédente à 18:00.',
    ],
    [
      'it',
      week(5, '18:00'),
      'Disdetta gratuita fino alle 18:00 di venerdì della settimana precedente.',
    ],
    ['en', week(7, '24:00'), 'Free cancellation until Sunday 24:00 of the week before.'],
    ['en', month(0, '24:00'), 'Free cancellation until the last day of the month before, 24:00.'],
    ['en', month(31, '24:00'), 'Free cancellation until the last day of the month before, 24:00.'],
    ['de', month(0, '24:00'), 'Kostenlose Absage bis zum letzten Tag des Vormonats, 24:00 Uhr.'],
    [
      'fr',
      month(0, '24:00'),
      'Annulation gratuite jusqu’au dernier jour du mois précédent à 24:00.',
    ],
    [
      'it',
      month(0, '24:00'),
      'Disdetta gratuita fino alle 24:00 dell’ultimo giorno del mese precedente.',
    ],
    ['en', month(1, '12:00'), 'Free cancellation until the 1st of the month before, 12:00.'],
    ['en', month(22, '12:00'), 'Free cancellation until the 22nd of the month before, 12:00.'],
    ['en', month(13, '12:00'), 'Free cancellation until the 13th of the month before, 12:00.'],
    ['de', month(20, '12:00'), 'Kostenlose Absage bis zum 20. des Vormonats, 12:00 Uhr.'],
    ['fr', month(1, '12:00'), 'Annulation gratuite jusqu’au 1er du mois précédent à 12:00.'],
    [
      'it',
      month(20, '12:00'),
      'Disdetta gratuita fino alle 12:00 del giorno 20 del mese precedente.',
    ],
    [
      'en',
      split,
      'Sessions on weekdays: free cancellation up to 24 hours before the session. Sessions on weekends: free cancellation until Friday 18:00 of the week before.',
    ],
    [
      'de',
      split,
      'Termine unter der Woche: kostenlose Absage bis 24 Stunden vor dem Termin. Termine am Wochenende: kostenlose Absage bis Freitag, 18:00 Uhr, der Vorwoche.',
    ],
    [
      'fr',
      split,
      'Séances en semaine\u00a0: annulation gratuite jusqu’à 24 heures avant la séance. Séances le week-end\u00a0: annulation gratuite jusqu’au vendredi de la semaine précédente à 18:00.',
    ],
    [
      'it',
      split,
      'Sessioni nei giorni feriali: disdetta gratuita fino a 24 ore prima della sessione. Sessioni nel fine settimana: disdetta gratuita fino alle 18:00 di venerdì della settimana precedente.',
    ],
  ] as const)('%s %j → %s', (language, deadline, text) =>
    expect(policyText(deadline, language)).toBe(text),
  )

  it.each(['nl', 'sv', 'cs'] as const)('words every kind in %s', (language) => {
    for (const deadline of [week(5, '18:00'), month(0, '24:00'), month(2, '12:00'), split])
      expect(policyText(deadline, language)).toMatch(/^\S.*\.$/)
  })
})

describe('cancelRule and deadlineProblems', () => {
  it('fills a new kind with its usual values and keeps what still applies', () => {
    const days = { ...cancelRule('notice'), notice_minutes: 2880, notice_unit: 'days' as const }
    expect(cancelRule('cutoff', days)).toMatchObject({
      kind: 'cutoff',
      notice_minutes: 2880,
      notice_unit: 'days',
      time: '14:00',
      days: [1, 2, 3, 4, 5],
    })
    expect(cancelRule('week', days)).toMatchObject({ kind: 'week', weekday: 5, time: '18:00' })
    expect(cancelRule('month', days)).toMatchObject({ kind: 'month', day: 0, time: '24:00' })
    expect(cancelRule('notice', cancelRule('month'))).toMatchObject({ notice_minutes: 1440 })
  })
  it('keys problems as the API does', () => {
    const deadline: CancelDeadline = {
      rule: { ...cancelRule('cutoff'), time: '25:00', days: [] },
      weekend: { ...cancelRule('month'), time: '24:30' },
      skip_holidays: true,
    }
    expect(Object.keys(deadlineProblems(deadline, 'cancel_deadline.')).toSorted()).toEqual([
      'cancel_deadline.rule.days',
      'cancel_deadline.rule.time',
      'cancel_deadline.weekend.time',
    ])
    expect(deadlineProblems(DEFAULT_SETTINGS.cancel_deadline)).toEqual({})
  })
  it('opens Advanced only for more than a plain notice', () => {
    expect(advancedDeadline(DEFAULT_SETTINGS.cancel_deadline)).toBe(false)
    expect(
      advancedDeadline({ ...DEFAULT_SETTINGS.cancel_deadline, rule: cancelRule('month') }),
    ).toBe(true)
    expect(
      advancedDeadline({ ...DEFAULT_SETTINGS.cancel_deadline, weekend: cancelRule('notice') }),
    ).toBe(true)
  })
})

describe('policySummary', () => {
  it('names only the window when cancelling is free until the start', () => {
    const text = policySummary({
      ...DEFAULT_SETTINGS,
      cancel_deadline: {
        ...DEFAULT_SETTINGS.cancel_deadline,
        rule: { ...cancelRule('notice'), notice_minutes: 0 },
      },
    })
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
      cancel_policy: 'move_to_end',
    })
    expect(text).toBe(
      'Free cancellation up to 24 hours before the session. A later cancellation is still free. A later reschedule counts as used. A no-show doesn’t count as used. You review every cancellation request. A cancelled session of a series moves to the end of the series.',
    )
  })
  it('says holidays do not count once a deadline falls on a day', () => {
    const text = policySummary({
      ...DEFAULT_SETTINGS,
      cancel_deadline: { rule: cancelRule('month'), weekend: null, skip_holidays: true },
    })
    expect(text).toMatch(
      /^Free cancellation until the last day of the month before, 24:00\. Holidays and days off don’t count for the deadline\./,
    )
  })
})

describe('strictPolicy', () => {
  it.each([
    [{}, true],
    [{ late_cancel_counts: false }, false],
    [{ no_show_counts: false }, false],
    [
      {
        late_cancel_counts: false,
        cancel_deadline: { rule: cancelRule('cutoff'), weekend: null, skip_holidays: true },
      },
      true,
    ],
    [
      {
        late_cancel_counts: false,
        cancel_deadline: { ...DEFAULT_SETTINGS.cancel_deadline, weekend: cancelRule('week') },
      },
      true,
    ],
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

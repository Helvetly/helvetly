'use client'
// Scheduling settings, holidays, event types, host hours, calendar connections and the iCal feed, typed by hand from
// the scheduling contract. Go serves them; the handlers in src/mocks/scheduling-settings.ts are a test-only fake.
import { dateLocale, languageTag, locale, type Locale } from '@helvetly/i18n'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { request } from '@/lib/api'
import { translate, translateFor } from '@/lib/i18n'
import { queryKeys } from '@/lib/queries'

type One<T> = { data: T }
const send = (method: 'POST' | 'PATCH' | 'PUT', json: unknown) => ({ method, json }) as const

export type BookingMode = 'staff' | 'clients'
export type Confirmation = 'auto' | 'manual'
export type FeedDetails = 'full' | 'busy'

export type SchedulingSettings = {
  booking_mode: BookingMode
  confirmation: Confirmation
  notice_minutes: number
  /** `HH:MM` in the workspace zone, or null: no cut-off. */
  cutoff_time: string | null
  /** ISO weekdays, 1 = Monday. */
  cutoff_days: number[]
  cutoff_skips_holidays: boolean
  auto_approve_on_time: boolean
  late_cancel_counts: boolean
  no_show_counts: boolean
  late_reschedule_counts: boolean
  /** Minutes before the start. */
  client_reminders: number[]
  host_reminders: number[]
  auto_attended_after_hours: number | null
  feed_details: FeedDetails
  default_location: string | null
  /** What a cancelled session of a series becomes by default, for the client and the member alike. */
  cancel_policy: CancelPolicy
  /** The unit the owner gave the window in; null: days once it is several whole days (the portal words it alike). */
  notice_unit: NoticeUnit | null
  /**
   * The free-cancellation deadline. The notice and cut-off fields above mirror its rule; the platform edits only this.
   */
  cancel_deadline: CancelDeadline
}

/**
 * notice: a time before the start; cutoff: a time of day on chosen weekdays, at least the notice before; week: a
 * weekday and time of the week before (weeks start on Monday); month: a day and time of the month before.
 */
export type CancelKind = 'notice' | 'cutoff' | 'week' | 'month'

/** One deadline rule (Go's schedpolicy.Rule); fields its kind does not use stay zero. */
export type CancelRule = {
  kind: CancelKind
  notice_minutes: number
  notice_unit: NoticeUnit | ''
  /** `HH:MM` in the workspace zone; week and month may say 24:00, the end of the day. */
  time: string
  /** cutoff: ISO weekdays, 1 = Monday. */
  days: number[] | null
  /** week: the ISO weekday of the week before. */
  weekday: number
  /** month: the day of the month before, 1–31 (a shorter month's last day); 0 = its last day. */
  day: number
}

/** A free-cancellation policy: the workspace's, an event type's or a series' own. */
export type CancelDeadline = {
  rule: CancelRule
  /** The rule for sessions starting on a Saturday or Sunday; null: the same rule. */
  weekend: CancelRule | null
  /** A cutoff, week or month deadline on a holiday moves to the working day before. */
  skip_holidays: boolean
}

/** move_to_end: a make-up session at the series' end; cancel: just cancelled. */
export type CancelPolicy = 'move_to_end' | 'cancel'

type SchedulingSettingsResponse = SchedulingSettings & { policy_text?: string }

export type Holiday = { date: string; name: string }

export type Mode = 'online' | 'live'
export type MeetingProvider = 'manual' | 'google_meet' | 'teams' | 'zoom'

export type EventType = {
  id: string
  name: string
  description: string | null
  duration_minutes: number
  mode: Mode
  meeting_provider: MeetingProvider | null
  location: string | null
  product_id: string | null
  unit_price: string | null
  currency: string | null
  /** Empty: every host with availability. */
  host_ids: string[]
  buffer_before: number
  buffer_after: number
  min_notice_minutes: number
  max_horizon_days: number
  slot_step_minutes: number | null
  bookable: boolean
  color: string | null
  /** The type's own free-cancellation deadline; null: the workspace's. */
  cancel_deadline: CancelDeadline | null
  archived_at: string | null
}
export type EventTypeInput = Omit<EventType, 'id' | 'archived_at'>

export type Window = { day: number; start: string; end: string }
/** One day (or time range of a day) of a host's exceptions; `note` is their reason ("Vacation"), at most 100 characters. */
export type Override = {
  date: string
  start?: string | null
  end?: string | null
  note?: string | null
}
export type HostHours = {
  time_zone: string | null
  bookable: boolean
  color: string | null
  weekly: Window[]
  overrides: Override[]
  /** False only when the member never saved hours (and so cannot be booked yet). */
  saved?: boolean
}

type HostHoursResponse = HostHours & { user_id: string }

export type Provider = 'google' | 'microsoft'
export type CalendarInfo = { id: string; name: string; primary: boolean; color?: string | null }
export type Connection = {
  id: string
  provider: Provider
  account_email: string
  status: 'active' | 'revoked' | 'error'
  push_calendar_id: string | null
  busy_calendar_ids: string[]
  /** Calendars whose events' details the workspace's other members see. */
  shared_calendar_ids: string[]
  calendars: CalendarInfo[]
  last_synced_at: string | null
  error: string | null
}
/** The member's own Zoom account, which makes the meetings of their Zoom sessions. */
export type ZoomConnection = { account_email: string; status: 'active' | 'revoked' }
export type Connections = {
  providers: Provider[]
  data: Connection[]
  /** Null when this installation does not offer Zoom. */
  zoom: { connection: ZoomConnection | null } | null
}
export type Feed = { url: string; created_at: string; last_fetched_at: string | null }

export const schedulingKeys = {
  settings: ['scheduling', 'settings'] as const,
  holidays: queryKeys.schedulingHolidays,
  eventTypes: ['scheduling', 'event-types'] as const,
  hours: (userId: string) => ['scheduling', 'hosts', userId] as const,
  calendars: ['scheduling', 'calendars'] as const,
  feed: ['scheduling', 'feed'] as const,
}

const eventTypePath = (id: string) => `/scheduling/event-types/${encodeURIComponent(id)}`
const calendarPath = (id: string) => `/scheduling/calendars/${encodeURIComponent(id)}`

export type HolidaySettings = { days: Holiday[]; canton: string | null; default_canton: string }

export const schedulingApi = {
  settings: async () =>
    (await request<One<SchedulingSettingsResponse>>('/scheduling/settings')).data,
  saveSettings: async (settings: SchedulingSettingsResponse) => {
    const input = { ...settings }
    delete input.policy_text
    return (
      await request<One<SchedulingSettingsResponse>>('/scheduling/settings', send('PUT', input))
    ).data
  },
  holidays: async () => (await request<One<HolidaySettings>>('/scheduling/holidays')).data,
  saveHolidays: async (changes: { days?: Holiday[]; canton?: string }) =>
    (await request<One<HolidaySettings>>('/scheduling/holidays', send('PUT', changes))).data,
  /** Suggestions, not saved: the country's public holidays and the canton's (Switzerland). */
  suggestHolidays: async (year: number, canton: string) =>
    (
      await request<One<{ days: Holiday[] }>>(
        `/scheduling/holidays?suggest=CH&year=${year}&canton=${canton}`,
      )
    ).data.days,
  eventTypes: async () => (await request<One<EventType[]>>('/scheduling/event-types')).data,
  createEventType: async (input: EventTypeInput) =>
    (await request<One<EventType>>('/scheduling/event-types', send('POST', input))).data,
  updateEventType: async ({ id, ...input }: EventTypeInput & { id: string }) =>
    (await request<One<EventType>>(eventTypePath(id), send('PATCH', input))).data,
  deleteEventType: (id: string) => request<void>(eventTypePath(id), { method: 'DELETE' }),
  hours: async (userId: string) =>
    (await request<One<HostHoursResponse>>(`/scheduling/hosts/${encodeURIComponent(userId)}`)).data,
  saveHours: async ({
    userId,
    time_zone,
    bookable,
    color,
    weekly,
    overrides,
  }: HostHours & { userId: string }) =>
    (
      await request<One<HostHoursResponse>>(
        `/scheduling/hosts/${encodeURIComponent(userId)}`,
        send('PUT', { time_zone, bookable, color, weekly, overrides }),
      )
    ).data,
  calendars: () => request<Connections>('/scheduling/calendars'),
  patchCalendar: async ({
    id,
    ...input
  }: {
    id: string
    push_calendar_id?: string | null
    busy_calendar_ids?: string[]
    shared_calendar_ids?: string[]
  }) => (await request<One<Connection>>(calendarPath(id), send('PATCH', input))).data,
  syncCalendar: (id: string) => request<void>(`${calendarPath(id)}/sync`, { method: 'POST' }),
  disconnect: ({ id, keepEvents }: { id: string; keepEvents: boolean }) =>
    request<void>(`${calendarPath(id)}${keepEvents ? '?keep_events=true' : ''}`, {
      method: 'DELETE',
    }),
  disconnectZoom: () => request<void>('/scheduling/zoom', { method: 'DELETE' }),
  feed: async () => (await request<One<Feed | null>>('/scheduling/feed')).data,
  makeFeed: async () => (await request<One<Feed>>('/scheduling/feed', { method: 'POST' })).data,
  removeFeed: () => request<void>('/scheduling/feed', { method: 'DELETE' }),
}

export const useSchedulingSettings = () =>
  useQuery({ queryKey: schedulingKeys.settings, queryFn: schedulingApi.settings })
export const useHolidays = () =>
  useQuery({ queryKey: schedulingKeys.holidays, queryFn: schedulingApi.holidays })
export const useEventTypes = () =>
  useQuery({ queryKey: schedulingKeys.eventTypes, queryFn: schedulingApi.eventTypes })
export const useHostHours = (userId: string) =>
  useQuery({ queryKey: schedulingKeys.hours(userId), queryFn: () => schedulingApi.hours(userId) })
export const useCalendars = () =>
  useQuery({ queryKey: schedulingKeys.calendars, queryFn: schedulingApi.calendars })
export const useFeed = () =>
  useQuery({ queryKey: schedulingKeys.feed, queryFn: schedulingApi.feed })

/**
 * A mutation that puts its answer into one query, or refetches it when the answer is not the whole record. The
 * refetch is awaited, so a caller's onSuccess (closing a drawer) runs on fresh data: reopening at once showed the old.
 */
function useWrite<Input, Output>(
  write: (input: Input) => Promise<Output>,
  key: readonly unknown[],
  put?: (answer: Output) => unknown,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: write,
    onSuccess: (answer) => {
      if (put) queryClient.setQueryData(key, put(answer))
      else return queryClient.invalidateQueries({ queryKey: key })
    },
  })
}

export const useSaveSchedulingSettings = () =>
  useWrite(schedulingApi.saveSettings, schedulingKeys.settings, (saved) => saved)
export const useSaveHolidays = () =>
  useWrite(schedulingApi.saveHolidays, schedulingKeys.holidays, (saved) => saved)
export const useCreateEventType = () =>
  useWrite(schedulingApi.createEventType, schedulingKeys.eventTypes)
export const useUpdateEventType = () =>
  useWrite(schedulingApi.updateEventType, schedulingKeys.eventTypes)
export const useDeleteEventType = () =>
  useWrite(schedulingApi.deleteEventType, schedulingKeys.eventTypes)
export const usePatchCalendar = () =>
  useWrite(schedulingApi.patchCalendar, schedulingKeys.calendars)
/** Sync now imports before it answers: the connections ("Synced …") and the calendar's busy times refetch. */
export const useSyncCalendar = () => useWrite(schedulingApi.syncCalendar, ['scheduling'])
export const useDisconnectCalendar = () =>
  useWrite(schedulingApi.disconnect, schedulingKeys.calendars)
export const useDisconnectZoom = () =>
  useWrite(schedulingApi.disconnectZoom, schedulingKeys.calendars)

/**
 * Connects the member's Zoom in a window of its own, so the page (and a half-filled session form) stays as it is; the
 * connections are read again once that window closes. A blocked window falls back to a full page load.
 */
export function useConnectZoom() {
  const queryClient = useQueryClient()
  return () => {
    const popup = window.open(
      `${ZOOM_CONNECT}?popup=1`,
      'helvetly-zoom',
      'popup,width=560,height=720',
    )
    if (!popup) {
      window.location.assign(ZOOM_CONNECT)
      return
    }
    const timer = window.setInterval(() => {
      if (!popup.closed) return
      window.clearInterval(timer)
      void queryClient.invalidateQueries({ queryKey: schedulingKeys.calendars })
    }, 500)
  }
}

const ZOOM_CONNECT = '/api/v1/scheduling/zoom/connect'

export const useMakeFeed = () => useWrite(schedulingApi.makeFeed, schedulingKeys.feed, (f) => f)
export const useRemoveFeed = () =>
  useWrite(schedulingApi.removeFeed, schedulingKeys.feed, () => null)

export function useSaveHours(userId: string) {
  return useWrite(schedulingApi.saveHours, schedulingKeys.hours(userId), (saved) => saved)
}

// Pure helpers

export const DEFAULT_SETTINGS: SchedulingSettings = {
  booking_mode: 'staff',
  confirmation: 'auto',
  notice_minutes: 1440,
  cutoff_time: null,
  cutoff_days: [1, 2, 3, 4, 5],
  cutoff_skips_holidays: true,
  auto_approve_on_time: true,
  late_cancel_counts: true,
  no_show_counts: true,
  late_reschedule_counts: false,
  client_reminders: [1440, 60],
  host_reminders: [],
  auto_attended_after_hours: null,
  feed_details: 'full',
  default_location: null,
  cancel_policy: 'move_to_end',
  notice_unit: null,
  cancel_deadline: {
    rule: {
      kind: 'notice',
      notice_minutes: 1440,
      notice_unit: '',
      time: '',
      days: null,
      weekday: 0,
      day: 0,
    },
    weekend: null,
    skip_holidays: true,
  },
}

export const MAX_NOTICE_MINUTES = 20160

/** A weekday (1 = Monday) in the interface language: "Mon". */
export function weekdayName(day: number, width: 'short' | 'long' = 'short'): string {
  // 2024-01-01 was a Monday.
  return new Intl.DateTimeFormat(dateLocale, { weekday: width, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2024, 0, day)),
  )
}

/** "1 day", "2 h 30 min", "45 min": a lead time or a duration in the words people use. */
export function durationText(minutes: number): string {
  if (minutes <= 0) return translate('schedulingSettingsNoNotice')
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  const parts = [
    days > 0 && translate('schedulingSettingsDays', { count: days }),
    hours > 0 && translate('schedulingSettingsHours', { count: hours }),
    rest > 0 && translate('schedulingSettingsMinutes', { count: rest }),
  ].filter(Boolean)
  return parts.join(' ')
}

export const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 } as const
export type DurationUnit = keyof typeof UNIT_MINUTES

/** A preset as people say it: "1 week", "3 days", "48 hours" (up to two days in hours), else durationText. */
export function presetText(minutes: number): string {
  if (minutes > 0 && minutes % 10080 === 0)
    return translate('schedulingSettingsWeeks', { count: minutes / 10080 })
  if (minutes > 0 && minutes <= 2880 && minutes % 60 === 0)
    return translate('schedulingSettingsHours', { count: minutes / 60 })
  return durationText(minutes)
}

/** Minutes as an amount of the largest of `units` that holds them whole: 2880 → 2 days; 90 → 90 minutes. */
export function splitDuration(
  minutes: number,
  units: readonly DurationUnit[],
): { amount: number; unit: DurationUnit } {
  const fits = units.filter((unit) => minutes % UNIT_MINUTES[unit] === 0)
  const unit =
    fits.toSorted((a, b) => UNIT_MINUTES[b] - UNIT_MINUTES[a])[0] ??
    units.toSorted((a, b) => UNIT_MINUTES[a] - UNIT_MINUTES[b])[0] ??
    'minutes'
  return { amount: minutes / UNIT_MINUTES[unit], unit }
}

/** What a custom amount means in minutes; empty or not a number is NaN, which validation refuses. */
export function durationMinutes(amount: string, unit: DurationUnit): number {
  const text = amount.trim().replace(',', '.')
  return text === '' ? NaN : Math.round(Number(text) * UNIT_MINUTES[unit])
}

export type NoticeUnit = 'hours' | 'days'

/** The unit a saved notice shows in: days once it is several whole days (72 h → 3 days), else hours (24 h stays 24). */
export const noticeUnit = (minutes: number): NoticeUnit =>
  minutes > 1440 && minutes % 1440 === 0 ? 'days' : 'hours'

/** A typed notice in minutes: a whole number of `unit`, else NaN, which validation refuses. */
export function noticeMinutes(amount: string, unit: NoticeUnit): number {
  const text = amount.trim()
  return /^-?\d+$/.test(text) ? Number(text) * UNIT_MINUTES[unit] : NaN
}

/** Minutes as an amount of `unit`; a saved value not whole in it shows rounded, but stays as it is until typed over. */
export const noticeAmount = (minutes: number, unit: NoticeUnit) =>
  Number.isFinite(minutes) ? String(Math.round((minutes / UNIT_MINUTES[unit]) * 100) / 100) : ''

const BUSINESS_DAYS = '1,2,3,4,5'

/** A rule of `kind`, its fields filled from `from` where they apply, else from the usual defaults. */
export function cancelRule(kind: CancelKind, from?: CancelRule): CancelRule {
  const hasNotice = (one?: CancelKind) => one === 'notice' || one === 'cutoff'
  const notice = hasNotice(kind)
  const keep = hasNotice(from?.kind) ? from : undefined
  return {
    kind,
    notice_minutes: notice ? (keep?.notice_minutes ?? 1440) : 0,
    notice_unit: notice ? (keep?.notice_unit ?? '') : '',
    time:
      kind === 'notice'
        ? ''
        : from?.kind === kind
          ? from.time
          : { cutoff: '14:00', week: '18:00', month: '24:00' }[kind],
    days: kind === 'cutoff' ? (from?.days ?? [1, 2, 3, 4, 5]) : null,
    weekday: kind === 'week' ? from?.weekday || 5 : 0,
    day: kind === 'month' ? (from?.day ?? 0) : 0,
  }
}

/** Uses more than a plain notice: a cut-off, a week or month deadline, or its own rule for weekend sessions. */
export const advancedDeadline = (deadline: CancelDeadline) =>
  deadline.rule.kind !== 'notice' || deadline.weekend !== null

const rulesOf = (deadline: CancelDeadline) =>
  deadline.weekend ? [deadline.rule, deadline.weekend] : [deadline.rule]

/** "HH:MM" from 00:00 to 24:00. */
const isDayClock = (value: string) => isClock(value) || value === '24:00'

/** What is wrong with a deadline, by field (prefix + "rule.time", …), as Go's schedpolicy.Problems answers. */
export function deadlineProblems(deadline: CancelDeadline, prefix = ''): Record<string, string> {
  const problems: Record<string, string> = {}
  for (const [at, rule] of [
    ['rule', deadline.rule],
    ['weekend', deadline.weekend],
  ] as const) {
    if (!rule) continue
    const key = (field: string) => `${prefix}${at}.${field}`
    if (rule.kind === 'notice' || rule.kind === 'cutoff') {
      const minutes = rule.notice_minutes
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_NOTICE_MINUTES)
        problems[key('notice_minutes')] = translate('schedulingSettingsNoticeWindowRange')
    }
    if (rule.kind === 'cutoff') {
      if (!isClock(rule.time)) problems[key('time')] = translate('schedulingSettingsCutoffInvalid')
      if (!rule.days?.length)
        problems[key('days')] = translate('schedulingSettingsCutoffDaysNeeded')
    }
    if ((rule.kind === 'week' || rule.kind === 'month') && !isDayClock(rule.time))
      problems[key('time')] = translate('schedulingDeadlineTimeInvalid')
  }
  return problems
}

/**
 * The free-cancellation policy in words, as the client portal words it (Go's schedpolicy.PolicyText; keep the two
 * in step): one sentence, or one per rule when weekend sessions have their own.
 */
export function policyText(deadline: CancelDeadline, language: Locale = locale): string {
  const t = translateFor(language)
  if (!deadline.weekend) return ruleText(deadline.rule, language)
  const lower = (text: string) => text.charAt(0).toLocaleLowerCase(language) + text.slice(1)
  return t('schedulingPolicySplit', {
    weekdays: lower(ruleText(deadline.rule, language)),
    weekend: lower(ruleText(deadline.weekend, language)),
  })
}

function ruleText(rule: CancelRule, language: Locale): string {
  const t = translateFor(language)
  const minutes = rule.notice_minutes
  const named = new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' })
  // 2024-01-07 was a Sunday.
  const weekday = (day: number) => named.format(new Date(Date.UTC(2024, 0, 7 + (day % 7))))
  const time = rule.time
  if (rule.kind === 'week')
    return t('schedulingPolicyWeekBefore', { weekday: weekday(rule.weekday), time })
  if (rule.kind === 'month')
    return rule.day === 0 || rule.day >= 31
      ? t('schedulingPolicyMonthLast', { time })
      : t('schedulingPolicyMonthDay', { day: rule.day, time })
  const unit = rule.notice_unit
  const duration = () => {
    if (minutes > 0 && minutes % 1440 === 0 && (unit ? unit === 'days' : minutes > 1440))
      return t('schedulingSettingsDays', { count: minutes / 1440 })
    if (minutes % 60 === 0) return t('schedulingSettingsHours', { count: minutes / 60 })
    return t('schedulingSettingsMinutes', { count: minutes })
  }
  if (rule.kind !== 'cutoff')
    return minutes <= 0
      ? t('schedulingPolicyUntilStart')
      : t('schedulingPolicyNotice', { notice: duration() })
  // Sunday first, as Go sorts its weekdays.
  const days = [...new Set((rule.days ?? []).map((day) => day % 7))].toSorted((a, b) => a - b)
  const names = days.map(weekday)
  const whole = days.join(',') === BUSINESS_DAYS || days.length === 7
  const dayWord =
    days.join(',') === BUSINESS_DAYS
      ? t('schedulingPolicyBusinessDay')
      : days.length === 7
        ? t('schedulingPolicyAnyDay')
        : names.length < 2
          ? names.join('')
          : `${names.slice(0, -1).join(', ')} ${t('schedulingPolicyOr')} ${names.at(-1)}`
  if (minutes === 1440 && whole) return t('schedulingPolicyDayBefore', { time, day: dayWord })
  if (minutes <= 0) return t('schedulingPolicyLastDayNoNotice', { days: dayWord, time })
  return t('schedulingPolicyLastDay', { days: dayWord, time, notice: duration() })
}

const yes = (on: boolean) => (on ? 'yes' : 'no')

/** The whole policy for the settings' summary: the window as the portal says it, then what each switch does. */
export function policySummary(settings: SchedulingSettings): string {
  const deadline = settings.cancel_deadline
  const rules = rulesOf(deadline)
  const window = rules.some((rule) => rule.kind !== 'notice' || rule.notice_minutes > 0)
  return [
    policyText(deadline),
    deadline.skip_holidays &&
      rules.some((rule) => rule.kind !== 'notice') &&
      translate('schedulingPolicySkipsHolidays'),
    window && translate('schedulingPolicyLateCancel', { counts: yes(settings.late_cancel_counts) }),
    window &&
      translate('schedulingPolicyLateReschedule', {
        counts: yes(settings.late_reschedule_counts),
      }),
    translate('schedulingPolicyNoShow', { counts: yes(settings.no_show_counts) }),
    translate('schedulingPolicyApproval', { auto: yes(settings.auto_approve_on_time) }),
    settings.cancel_policy === 'move_to_end' && translate('schedulingPolicyMakeUp'),
  ]
    .filter(Boolean)
    .join(' ')
}

/** Strict for clients: late cancellations and no-shows both use the session, or a deadline on fixed days applies. */
export const strictPolicy = (settings: SchedulingSettings) =>
  (settings.late_cancel_counts && settings.no_show_counts) ||
  rulesOf(settings.cancel_deadline).some((rule) => rule.kind !== 'notice')

/** "HH:MM" must be a real wall-clock time. */
export const isClock = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

/** A reminder lead time such as "1d", "90m", "2h" or a bare number of minutes → minutes, or null. */
export function parseLeadTime(text: string): number | null {
  const match = /^\s*(\d+)\s*(m|min|h|d)?\s*$/i.exec(text)
  if (!match) return null
  const amount = Number(match[1])
  const unit = (match[2] ?? 'm').toLowerCase()
  const minutes = unit === 'd' ? amount * 1440 : unit === 'h' ? amount * 60 : amount
  return minutes > 0 && minutes <= MAX_NOTICE_MINUTES ? minutes : null
}

/** The Swiss cantons, for the holiday suggestions. */
export const CANTONS = [
  'AG',
  'AI',
  'AR',
  'BE',
  'BL',
  'BS',
  'FR',
  'GE',
  'GL',
  'GR',
  'JU',
  'LU',
  'NE',
  'NW',
  'OW',
  'SG',
  'SH',
  'SO',
  'SZ',
  'TG',
  'TI',
  'UR',
  'VD',
  'VS',
  'ZG',
  'ZH',
] as const

/** Time of day windows of one weekday, sorted; a window must start before it ends and not overlap the next. */
export function windowProblem(windows: readonly Window[]): string | null {
  const sorted = windows.toSorted((a, b) => a.day - b.day || a.start.localeCompare(b.start))
  for (const [i, w] of sorted.entries()) {
    if (!isClock(w.start) || !isClock(w.end) || w.start >= w.end)
      return translate('schedulingSettingsWindowOrder')
    const next = sorted[i + 1]
    if (next && next.day === w.day && next.start < w.end)
      return translate('schedulingSettingsWindowOverlap')
  }
  return null
}

/** "2 minutes ago", "yesterday": how long since a sync, in words; a date once it is a week or more. */
export function syncedAgo(at: string, now = new Date()): string {
  const seconds = Math.round((new Date(at).getTime() - now.getTime()) / 1000)
  const words = new Intl.RelativeTimeFormat(languageTag, { numeric: 'auto' })
  const ago = -seconds
  if (ago < 60) return words.format(0, 'second')
  if (ago < 3600) return words.format(-Math.floor(ago / 60), 'minute')
  if (ago < 86400) return words.format(-Math.floor(ago / 3600), 'hour')
  if (ago < 7 * 86400) return words.format(-Math.floor(ago / 86400), 'day')
  return new Intl.DateTimeFormat(dateLocale, { dateStyle: 'medium' }).format(new Date(at))
}

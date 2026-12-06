// Scheduling (occurrences, events, busy times, requests, settings), as the Go API answers per the scheduling contract.
// "Me" is the stories' signed-in person, Anna Muster (usr_story). Each call of `schedulingHandlers` keeps its own
// state, so a story's writes never leak into the next one.
import { delay, http, HttpResponse } from 'msw'

import {
  expandDates,
  instantOf,
  isOpen,
  minutesOf,
  type Busy,
  type CalendarLinkInput,
  type CalendarMatch,
  type EventInput,
  type EventType,
  type Occurrence,
  type RequestItem,
  type SchedEvent,
  type Settings,
} from '@/lib/scheduling'

/** The participants the stories' company clients have, by id. */
export const STORY_PARTICIPANTS: Record<string, string> = {
  con_lorenzo: 'Lorenzo Percic',
  con_liam: 'Liam Gallagher',
}

export const ME = { id: 'usr_story', name: 'Anna Muster' }
export const LUCA = { id: 'usr_2', name: 'Luca Rossi' }
export const MIA = { id: 'usr_3', name: 'Mia Keller' }
const ALPENGLOW = { id: 'cli_01', name: 'Alpenglow Studio GmbH' }
const KELLER = { id: 'cli_02', name: 'Keller Holzbau AG' }
const MEIER = { id: 'cli_03', name: 'Meier & Partner' }
const COACHING = { id: 'eng_1', number: 7, title: 'Coaching package', unit: 'piece' }

/** The stories' "now": Wednesday 2 December 2026, 09:30 in Zurich. */
export const STORY_NOW = new Date('2026-12-02T08:30:00Z')
const ZONE = 'Europe/Zurich'

const at = (date: string, time: string) => instantOf(date, minutesOf(time), ZONE).toISOString()

export const member = (person: { id: string; name: string }, role = 'member') => ({
  user_id: person.id,
  name: person.name,
  email: `${person.name.split(' ')[0]?.toLowerCase()}@example.com`,
  avatar_url: null,
  role,
  scopes: null,
  joined_at: '2026-01-01T00:00:00Z',
  last_active_at: null,
  is_you: person.id === ME.id,
})
export const TEAM = [member(ME, 'owner'), member(LUCA), member(MIA)]

export const settings = (over: Partial<Settings> = {}): Settings => ({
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
  default_location: 'Bahnhofstrasse 1, 8001 Zürich',
  cancel_policy: 'move_to_end',
  notice_unit: null,
  ...over,
})

export const eventType = (over: Partial<EventType> = {}): EventType => ({
  id: 'set_intro',
  name: 'Intro call',
  description: null,
  duration_minutes: 30,
  mode: 'online',
  meeting_provider: 'manual',
  location: null,
  unit_price: null,
  currency: null,
  host_ids: [],
  bookable: true,
  archived_at: null,
  ...over,
})

export const event = (over: Partial<SchedEvent> = {}): SchedEvent => ({
  id: 'sev_1',
  client: ALPENGLOW,
  engagement: null,
  event_type_id: null,
  host: ME,
  title: 'Strategy session',
  description: null,
  client_note: null,
  mode: 'live',
  meeting: null,
  location: 'Bahnhofstrasse 1, 8001 Zürich',
  time_zone: ZONE,
  starts_local: '2026-12-02T10:00',
  duration_minutes: 60,
  recurrence: null,
  skip_holidays: false,
  make_up: null,
  cancel_deadline: null,
  attendees: ['lena@alpenglow.example'],
  units_per_session: null,
  unit_price: null,
  currency: null,
  sequence: 0,
  created_at: '2026-11-20T10:00:00Z',
  updated_at: '2026-11-20T10:00:00Z',
  ...over,
})

export const occurrence = (over: Partial<Occurrence> = {}): Occurrence => {
  const starts = over.starts_at ?? at('2026-12-02', '10:00')
  return {
    id: 'soc_1',
    event_id: 'sev_1',
    original_start: starts,
    starts_at: starts,
    ends_at: new Date(Date.parse(starts) + 3_600_000).toISOString(),
    status: 'scheduled',
    late: false,
    counts: false,
    waived: null,
    title: 'Strategy session',
    location: 'Bahnhofstrasse 1, 8001 Zürich',
    meeting: null,
    host: ME,
    client: ALPENGLOW,
    engagement: null,
    is_exception: false,
    sequence: 0,
    request: null,
    entry_ids: [],
    invoice: null,
    updated_at: '2026-11-20T10:00:00Z',
    ...over,
  }
}

const session = (
  id: string,
  date: string,
  time: string,
  minutes: number,
  over: Partial<Occurrence> = {},
) => {
  const starts = at(date, time)
  return occurrence({
    id,
    starts_at: starts,
    original_start: starts,
    ends_at: new Date(Date.parse(starts) + minutes * 60_000).toISOString(),
    ...over,
  })
}

/** A week of three hosts: a weekly coaching series, overlaps on Wednesday, one past session to mark, a cancellation. */
export function sampleWeek(): Occurrence[] {
  const coaching = {
    event_id: 'sev_series',
    title: 'Coaching',
    client: KELLER,
    engagement: COACHING,
  }
  return [
    session('soc_mark', '2026-11-30', '14:00', 60, { title: 'Kick-off', client: MEIER }),
    session('soc_attended', '2026-12-01', '09:00', 60, {
      ...coaching,
      status: 'attended',
      counts: true,
      entry_ids: ['ent_1'],
    }),
    session('soc_1', '2026-12-02', '10:00', 60, { title: 'Strategy session' }),
    session('soc_overlap', '2026-12-02', '10:30', 60, {
      title: 'Design review',
      host: LUCA,
      client: MEIER,
    }),
    session('soc_overlap2', '2026-12-02', '11:00', 30, {
      title: 'Quick check-in',
      host: MIA,
      client: KELLER,
    }),
    session('soc_requested', '2026-12-03', '15:00', 30, {
      title: 'Intro call',
      status: 'requested',
      client: MEIER,
      request: {
        id: 'srq_booking',
        occurrence_id: 'soc_requested',
        kind: 'booking',
        status: 'pending',
        late: false,
        proposed_times: [],
        staff_proposal: null,
        note: null,
        reason: null,
        created_at: '2026-12-01T12:00:00Z',
        decided_at: null,
        make_up: false,
      },
    }),
    session('soc_series_2', '2026-12-08', '09:00', 60, {
      ...coaching,
      original_start: at('2026-12-08', '09:00'),
    }),
    session('soc_cancelled', '2026-12-04', '13:00', 60, {
      title: 'Workshop',
      status: 'cancelled_late',
      late: true,
      counts: true,
      host: LUCA,
    }),
    session('soc_series_1', '2026-12-04', '09:00', 60, { ...coaching }),
  ]
}

export const sampleRequests = (): RequestItem[] => [
  {
    id: 'srq_cancel',
    occurrence_id: 'soc_series_1',
    kind: 'cancel',
    status: 'pending',
    late: true,
    proposed_times: [],
    staff_proposal: null,
    note: 'Our team is at a trade fair that week.',
    reason: null,
    created_at: '2026-12-02T07:00:00Z',
    decided_at: null,
    make_up: true,
    occurrence: {
      id: 'soc_series_1',
      title: 'Coaching',
      starts_at: at('2026-12-04', '09:00'),
      ends_at: at('2026-12-04', '10:00'),
      client: KELLER,
      host: ME,
    },
  },
  {
    id: 'srq_move',
    occurrence_id: 'soc_series_2',
    kind: 'reschedule',
    status: 'pending',
    late: false,
    proposed_times: [at('2026-12-09', '14:00'), at('2026-12-10', '09:00')],
    staff_proposal: null,
    note: null,
    reason: null,
    created_at: '2026-12-01T16:00:00Z',
    decided_at: null,
    make_up: false,
    occurrence: {
      id: 'soc_series_2',
      title: 'Coaching',
      starts_at: at('2026-12-08', '09:00'),
      ends_at: at('2026-12-08', '10:00'),
      client: KELLER,
      host: ME,
    },
  },
]

/** An event of my own Google calendar: I see its details. */
export const ownEvent = {
  title: 'DDC online Clark',
  location: 'Lüssiweg 2B, 6300 Zug',
  description: 'Quarterly review.\nBring the signed offer.\n\nhttps://zoom.us/j/3372456163',
  url: 'https://calendar.google.com/calendar/event?eid=ev_story',
  calendar: 'anna@muster.ch',
  provider: 'google' as const,
}

/** A client whose lessons are only in my Google calendar so far: a weekly "DDC online Fatima". */
export const FATIMA = { id: 'cli_fatima', name: 'Fatima Umer' }

/** Thursday's lesson of that weekly series, suggested as Fatima's session. */
export const fatimaBusy = (): Busy => ({
  host_id: ME.id,
  starts_at: at('2026-12-03', '10:00'),
  ends_at: at('2026-12-03', '11:00'),
  color: null,
  details: { ...ownEvent, title: 'DDC online Fatima', location: undefined, description: undefined },
  link: {
    event_key: 'gev_fatima_1203',
    series_key: 'gser_fatima',
    series_count: 12,
    suggested_client: { ...FATIMA, participant: null },
  },
})

const match = (
  over: Partial<CalendarMatch> & Pick<CalendarMatch, 'key' | 'title'>,
): CalendarMatch => ({
  provider: 'google',
  calendar: 'anna@muster.ch',
  location: null,
  recurring: false,
  repeats: null,
  count: 1,
  first_starts_at: at('2026-12-09', '15:00'),
  last_starts_at: at('2026-12-09', '15:00'),
  duration_minutes: 60,
  starts: [at('2026-12-09', '15:00')],
  client: FATIMA,
  participant: null,
  matched_by: 'email',
  ...over,
})

/** What `calendar-matches` finds: Fatima's weekly series and one extra lesson, and the unmatched Clark event. */
export const sampleMatches = (): CalendarMatch[] => [
  match({
    key: 'gser_fatima',
    title: 'DDC online Fatima',
    recurring: true,
    repeats: { freq: 'weekly', interval: 1, by_day: ['TH'], until: null },
    count: 12,
    first_starts_at: at('2026-12-03', '10:00'),
    last_starts_at: at('2027-02-18', '10:00'),
    starts: ['03', '10', '17', '24', '31'].map((day) => at(`2026-12-${day}`, '10:00')),
    matched_by: 'name',
  }),
  match({ key: 'gev_fatima_extra', title: 'Fatima – extra lesson' }),
  match({
    key: 'gev_clark',
    title: 'DDC online Clark',
    first_starts_at: at('2026-12-02', '13:00'),
    last_starts_at: at('2026-12-02', '13:00'),
    starts: [at('2026-12-02', '13:00')],
    duration_minutes: 90,
    client: null,
    matched_by: null,
  }),
]

export const sampleBusy = (): Busy[] => [
  // Over before STORY_NOW: the grid leaves it out.
  { host_id: ME.id, starts_at: at('2026-12-01', '10:00'), ends_at: at('2026-12-01', '11:00') },
  {
    host_id: ME.id,
    starts_at: at('2026-12-02', '13:00'),
    ends_at: at('2026-12-02', '14:30'),
    color: null,
    details: ownEvent,
    link: { event_key: 'gev_clark', series_key: null, series_count: 1, suggested_client: null },
  },
  // Luca's calendar, not shared with me: busy only, in its colour.
  {
    host_id: LUCA.id,
    starts_at: at('2026-12-03', '08:00'),
    ends_at: at('2026-12-03', '09:00'),
    color: null,
    details: null,
  },
]

export type SchedulingState = {
  occurrences: Occurrence[]
  events: SchedEvent[]
  busy: Busy[]
  /** Calendar groups `calendar-matches` answers; dismissed ones keep their entry and leave the suggestions. */
  matches?: CalendarMatch[]
  dismissed?: string[]
  requests: RequestItem[]
  settings: Settings
  eventTypes: EventType[]
  /** Providers the host has connected (`GET /scheduling/calendars`), Zoom among them. */
  connected: ('google' | 'microsoft' | 'zoom')[]
  /** The host withdrew calendar access at Google or Microsoft: the check on opening finds it and their busy times go. */
  revokedOutside?: boolean
  /** The workspace's days off (`GET /scheduling/holidays`). */
  holidays?: { date: string; name: string }[]
  /** The host's own exceptions (`GET /scheduling/hosts/:id`); no hours is the day off. */
  overrides?: { date: string; start?: string | null; end?: string | null; note?: string | null }[]
}

export const sampleState = (over: Partial<SchedulingState> = {}): SchedulingState => ({
  occurrences: sampleWeek(),
  events: [
    event(),
    event({
      id: 'sev_series',
      title: 'Coaching',
      client: KELLER,
      engagement: COACHING,
      starts_local: '2026-12-01T09:00',
      recurrence: {
        freq: 'weekly',
        interval: 1,
        by_day: ['TU', 'FR'],
        count: 12,
        rrule: 'FREQ=WEEKLY;BYDAY=TU,FR;COUNT=12',
      },
    }),
  ],
  busy: sampleBusy(),
  matches: sampleMatches(),
  requests: sampleRequests(),
  settings: settings(),
  eventTypes: [
    eventType(),
    eventType({ id: 'set_session', name: 'Coaching session', duration_minutes: 60, mode: 'live' }),
  ],
  connected: ['google'],
  ...over,
})

export const emptyState = (): SchedulingState =>
  sampleState({
    occurrences: [],
    events: [],
    busy: [],
    matches: [],
    requests: [],
    eventTypes: [],
    connected: [],
  })

const fail = (status: number, code: string, message: string, details?: unknown) =>
  HttpResponse.json({ error: { code, message, ...(details ? { details } : {}) } }, { status })
const notFound = () => fail(404, 'not_found', 'Not found.')
const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) =>
  Date.parse(aStart) < Date.parse(bEnd) && Date.parse(bStart) < Date.parse(aEnd)
const hostsOf = (host: string | null) =>
  !host || host === 'all' ? null : host.split(',').map((id) => (id === 'me' ? ME.id : id))

/** The fake API over `state`; `now` decides what is past (the stories' fixed clock by default). */
export function schedulingHandlers(state: SchedulingState = sampleState(), now = STORY_NOW) {
  const find = (id: string) => state.occurrences.find((entry) => entry.id === id)
  const replace = (next: Occurrence) => {
    state.occurrences = state.occurrences.map((entry) => (entry.id === next.id ? next : entry))
    return next
  }
  const eventOf = (entry: Occurrence) =>
    state.events.find((candidate) => candidate.id === entry.event_id)
  const conflictsFor = (hostId: string, starts: string, ends: string, exclude?: string) => [
    ...state.occurrences
      .filter(
        (entry) =>
          entry.id !== exclude &&
          entry.host?.id === hostId &&
          isOpen(entry.status) &&
          overlaps(starts, ends, entry.starts_at, entry.ends_at),
      )
      .map((entry) => ({
        kind: 'event' as const,
        starts_at: entry.starts_at,
        ends_at: entry.ends_at,
        occurrence_id: entry.id,
        title: entry.title,
      })),
    ...state.busy
      .filter(
        (block) =>
          block.host_id === hostId && overlaps(starts, ends, block.starts_at, block.ends_at),
      )
      .map((block) => ({
        kind: 'busy' as const,
        starts_at: block.starts_at,
        ends_at: block.ends_at,
      })),
  ]

  return [
    http.get('/api/v1/scheduling/occurrences', ({ request }) => {
      const query = new URL(request.url).searchParams
      const from = query.get('from') ?? ''
      const to = query.get('to') ?? ''
      const hosts = hostsOf(query.get('host'))
      const statuses = query.get('status')?.split(',')
      const data = state.occurrences
        .filter(
          (entry) =>
            (!from || entry.ends_at > from) &&
            (!to || entry.starts_at < to) &&
            (!hosts || hosts.includes(entry.host?.id ?? '')) &&
            (!query.get('client_id') || entry.client.id === query.get('client_id')) &&
            (!query.get('engagement_id') || entry.engagement?.id === query.get('engagement_id')) &&
            (!statuses || statuses.includes(entry.status)) &&
            (query.get('to_mark') !== 'true' ||
              (isOpen(entry.status) && Date.parse(entry.ends_at) < now.getTime())),
        )
        .toSorted((a, b) => a.starts_at.localeCompare(b.starts_at))
      return HttpResponse.json({ data })
    }),
    http.get<{ id: string }>('/api/v1/scheduling/occurrences/:id', ({ params }) => {
      const found = find(params.id)
      if (!found) return notFound()
      const conflicts = found.host
        ? conflictsFor(found.host.id, found.starts_at, found.ends_at, found.id)
        : []
      return HttpResponse.json({ data: { ...found, conflicts } })
    }),
    http.get<{ id: string }>('/api/v1/scheduling/events/:id', ({ params }) => {
      const found = state.events.find((entry) => entry.id === params.id)
      return found ? HttpResponse.json({ data: found }) : notFound()
    }),
    http.put<{ id: string }, { make_up: SchedEvent['make_up'] }>(
      '/api/v1/scheduling/events/:id/make-up',
      async ({ params, request }) => {
        const found = state.events.find((entry) => entry.id === params.id)
        if (!found) return notFound()
        const { make_up } = await request.json()
        if (make_up !== null && make_up !== 'on' && make_up !== 'off')
          return fail(422, 'validation_failed', 'Check the fields.', {
            fields: { make_up: 'Choose on, off or the workspace default.' },
          })
        if (!found.recurrence)
          return fail(422, 'not_a_series', 'Only a series has make-up sessions.')
        const next = { ...found, make_up }
        state.events = state.events.map((entry) => (entry.id === next.id ? next : entry))
        return HttpResponse.json({ data: next })
      },
    ),
    http.put<{ id: string }, { cancel_deadline: SchedEvent['cancel_deadline'] }>(
      '/api/v1/scheduling/events/:id/cancel-deadline',
      async ({ params, request }) => {
        const found = state.events.find((entry) => entry.id === params.id)
        if (!found) return notFound()
        const { cancel_deadline } = await request.json()
        const next = { ...found, cancel_deadline }
        state.events = state.events.map((entry) => (entry.id === next.id ? next : entry))
        return HttpResponse.json({ data: next })
      },
    ),
    http.get('/api/v1/scheduling/busy', ({ request }) => {
      const query = new URL(request.url).searchParams
      const hosts = hostsOf(query.get('host'))
      const data = state.busy.filter(
        (block) =>
          (!hosts || hosts.includes(block.host_id)) &&
          overlaps(
            query.get('from') ?? '',
            query.get('to') ?? '9999',
            block.starts_at,
            block.ends_at,
          ),
      )
      return HttpResponse.json({ data })
    }),
    http.get('/api/v1/scheduling/calendar-matches', ({ request }) => {
      const query = new URL(request.url).searchParams
      const key = query.get('key')
      const clientId = query.get('client_id')
      const matches = state.matches ?? []
      if (key) {
        const found = matches.find((entry) => entry.key === key)
        // One event of a series is a group of its own.
        const block = state.busy.find((entry) => entry.link?.event_key === key)
        const single = block?.details && {
          ...match({ key, title: block.details.title, client: null }),
          first_starts_at: block.starts_at,
          last_starts_at: block.starts_at,
          starts: [block.starts_at],
        }
        return HttpResponse.json({ data: found ? [found] : single ? [single] : [] })
      }
      const data = matches.filter(
        (entry) =>
          entry.client &&
          !state.dismissed?.includes(entry.key) &&
          (!clientId || entry.client.id === clientId),
      )
      return HttpResponse.json({ data })
    }),
    http.post('/api/v1/scheduling/calendar-links', async ({ request }) => {
      const input = (await request.json()) as CalendarLinkInput
      if (!input.client_id)
        return fail(422, 'validation_failed', 'Check the fields.', {
          fields: { client_id: 'Choose a client.' },
        })
      const found = state.matches?.find((entry) => entry.key === input.key)
      const block = state.busy.find(
        (entry) => entry.link?.event_key === input.key || entry.link?.series_key === input.key,
      )
      if (!found && !block) return notFound()
      const series = block?.link?.series_key === input.key
      state.matches = state.matches?.filter((entry) => entry.key !== input.key)
      state.busy = state.busy.filter(
        (entry) => entry.link?.event_key !== input.key && entry.link?.series_key !== input.key,
      )
      return HttpResponse.json(
        {
          data: {
            event_id: `sev_${input.key}`,
            sessions: found?.count ?? (series ? (block?.link?.series_count ?? 1) : 1),
            as_series: Boolean(found?.repeats) || series,
          },
        },
        { status: 201 },
      )
    }),
    http.post('/api/v1/scheduling/calendar-matches/dismiss', async ({ request }) => {
      const { key } = (await request.json()) as { key: string }
      state.dismissed = [...(state.dismissed ?? []), key]
      return new HttpResponse(null, { status: 204 })
    }),
    http.get('/api/v1/scheduling/conflicts', ({ request }) => {
      const query = new URL(request.url).searchParams
      return HttpResponse.json({
        data: conflictsFor(
          query.get('host_id') ?? '',
          query.get('starts_at') ?? '',
          query.get('ends_at') ?? '',
          query.get('exclude') ?? undefined,
        ),
      })
    }),
    http.post('/api/v1/scheduling/events', async ({ request }) => {
      const input = (await request.json()) as EventInput
      const fields: Record<string, string> = {}
      if (!input.client_id) fields.client_id = 'Choose a client.'
      if (!input.title?.trim()) fields.title = 'Enter a title.'
      if (!(input.duration_minutes >= 5 && input.duration_minutes <= 720))
        fields.duration_minutes = 'Between 5 and 720 minutes.'
      if (Object.keys(fields).length > 0)
        return fail(422, 'validation_failed', 'Check the fields.', { fields })
      const offDay = (state.holidays ?? []).find(
        (day) => day.date === input.starts_local.slice(0, 10),
      )
      if (offDay && !input.recurrence && !input.allow_day_off)
        return fail(409, 'day_off', `This day is a day off (${offDay.name}).`, offDay)
      const id = `sev_${state.events.length + 1}`
      const host = TEAM.find((entry) => entry.user_id === input.host_id)
      const created = event({
        id,
        title: input.title,
        host: host ? { id: host.user_id, name: host.name } : ME,
        client: { id: input.client_id, name: 'Alpenglow Studio GmbH' },
        starts_local: input.starts_local,
        duration_minutes: input.duration_minutes,
        mode: input.mode,
        location: input.location,
        meeting: input.meeting,
        recurrence: input.recurrence,
        time_zone: input.time_zone,
        participant: input.participant_contact_id
          ? {
              id: input.participant_contact_id,
              name: STORY_PARTICIPANTS[input.participant_contact_id] ?? '',
            }
          : null,
      })
      state.events.push(created)
      const [date = '', time = '00:00'] = input.starts_local.split('T')
      const dates = input.recurrence ? expandDates(input.recurrence, date, 20) : [date]
      const made = dates.map((day, index) => {
        const starts = instantOf(day, minutesOf(time), input.time_zone).toISOString()
        return occurrence({
          id: `soc_${id}_${index}`,
          event_id: id,
          starts_at: starts,
          original_start: starts,
          ends_at: new Date(Date.parse(starts) + input.duration_minutes * 60_000).toISOString(),
          title: input.title,
          host: created.host,
          client: created.client,
          participant: created.participant,
        })
      })
      state.occurrences.push(...made)
      const first = made[0]
      const conflicts =
        first && created.host
          ? conflictsFor(created.host.id, first.starts_at, first.ends_at, first.id)
          : []
      return HttpResponse.json(
        { data: { event: created, occurrences: made, conflicts } },
        { status: 201 },
      )
    }),
    http.patch<{ id: string }>(
      '/api/v1/scheduling/occurrences/:id',
      async ({ params, request }) => {
        const found = find(params.id)
        if (!found) return notFound()
        if (!isOpen(found.status)) return fail(409, 'occurrence_closed', 'This session is closed.')
        const body = (await request.json()) as Partial<EventInput> & {
          scope: string
          dry_run?: boolean
        }
        // The preview of a series move: every session goes along (stories that list some override this).
        if (body.dry_run) return HttpResponse.json({ data: { moving: 1, sample: [], items: [] } })
        const zone = body.time_zone ?? eventOf(found)?.time_zone ?? ZONE
        let next: Occurrence = {
          ...found,
          sequence: found.sequence + 1,
          title: body.title ?? found.title,
        }
        if (body.starts_local || body.duration_minutes) {
          const [date = '', time = '00:00'] = (body.starts_local ?? '').split('T')
          const starts = body.starts_local
            ? instantOf(date, minutesOf(time), zone).toISOString()
            : found.starts_at
          const minutes =
            body.duration_minutes ??
            (Date.parse(found.ends_at) - Date.parse(found.starts_at)) / 60_000
          next = {
            ...next,
            starts_at: starts,
            ends_at: new Date(Date.parse(starts) + minutes * 60_000).toISOString(),
            status: starts === found.starts_at ? found.status : 'rescheduled',
            is_exception: body.scope === 'this' || found.is_exception,
          }
        }
        const retimed = next.starts_at !== found.starts_at || next.ends_at !== found.ends_at
        if (retimed && Date.parse(found.starts_at) <= STORY_NOW.getTime())
          return fail(409, 'occurrence_started', "This session has started; its time can't change.")
        if (body.host_id) {
          const host = TEAM.find((entry) => entry.user_id === body.host_id)
          if (host) next.host = { id: host.user_id, name: host.name }
        }
        replace(next)
        return HttpResponse.json({ data: next, details: body.scope === 'all' ? { kept: 1 } : {} })
      },
    ),
    http.get<{ id: string }>('/api/v1/scheduling/occurrences/:id/make-up', ({ params }) => {
      const found = find(params.id)
      if (!found) return notFound()
      const series = eventOf(found)
      const recurrence = series?.recurrence
      if (
        !series ||
        !recurrence ||
        (!recurrence.count && !recurrence.until) ||
        !isOpen(found.status)
      )
        return HttpResponse.json({
          data: { available: false, default: false, starts_at: null, ends_at: null },
        })
      // The fake's end is a week after the series' last session.
      const last = state.occurrences
        .filter((entry) => entry.event_id === series.id)
        .reduce((a, b) => (a.starts_at > b.starts_at ? a : b))
      const week = 7 * 24 * 3600 * 1000
      return HttpResponse.json({
        data: {
          available: true,
          default: series.make_up
            ? series.make_up === 'on'
            : state.settings.cancel_policy === 'move_to_end',
          starts_at: new Date(Date.parse(last.starts_at) + week).toISOString(),
          ends_at: new Date(Date.parse(last.ends_at) + week).toISOString(),
        },
      })
    }),
    http.post<{ id: string }>(
      '/api/v1/scheduling/occurrences/:id/cancel',
      async ({ params, request }) => {
        const found = find(params.id)
        if (!found) return notFound()
        if (!isOpen(found.status)) return fail(409, 'occurrence_closed', 'This session is closed.')
        const body = (await request.json()) as { as: 'on_time' | 'late' }
        const late = body.as === 'late'
        return HttpResponse.json({
          data: replace({
            ...found,
            status: late ? 'cancelled_late' : 'cancelled_on_time',
            late,
            counts: late,
          }),
        })
      },
    ),
    http.post<{ id: string }>(
      '/api/v1/scheduling/occurrences/:id/attendance',
      async ({ params, request }) => {
        const found = find(params.id)
        if (!found) return notFound()
        const body = (await request.json()) as {
          status?: Occurrence['status']
          waive?: boolean
          reason?: string
        }
        if (body.waive)
          return HttpResponse.json({
            data: replace({
              ...found,
              counts: false,
              entry_ids: [],
              waived: { by: ME, at: now.toISOString(), reason: body.reason ?? null },
            }),
          })
        if (!body.status)
          return fail(422, 'validation_failed', 'Check the fields.', {
            fields: { status: 'Choose a status.' },
          })
        if (body.status !== 'scheduled' && Date.parse(found.starts_at) > now.getTime())
          return fail(409, 'not_started', 'This session has not started yet.')
        const counts = body.status === 'attended' || body.status === 'no_show'
        return HttpResponse.json({
          data: replace({
            ...found,
            status: body.status,
            counts,
            entry_ids: counts && found.engagement ? ['ent_new'] : [],
          }),
        })
      },
    ),
    http.get('/api/v1/scheduling/requests', () =>
      HttpResponse.json({
        data: state.requests.filter(
          (entry) => entry.status === 'pending' || entry.status === 'proposed',
        ),
      }),
    ),
    ...(['approve', 'decline', 'propose'] as const).map((action) =>
      http.post<{ id: string }>(
        `/api/v1/scheduling/requests/:id/${action}`,
        async ({ params, request }) => {
          const found = state.requests.find((entry) => entry.id === params.id)
          if (!found) return notFound()
          const body = (await request.json()) as { starts_at?: string; reason?: string }
          if (action === 'propose' && !body.starts_at)
            return fail(422, 'validation_failed', 'Check the fields.', {
              fields: { starts_at: 'Pick a time.' },
            })
          const status =
            action === 'approve' ? 'approved' : action === 'decline' ? 'declined' : 'proposed'
          state.requests = state.requests.map((entry) =>
            entry.id === found.id
              ? { ...entry, status, staff_proposal: body.starts_at ?? null }
              : entry,
          )
          const target = find(found.occurrence_id)
          if (action !== 'approve' || !target) return HttpResponse.json({ data: target ?? null })
          if (found.kind === 'cancel') {
            const late = found.late
            return HttpResponse.json({
              data: replace({
                ...target,
                status: late ? 'cancelled_late' : 'cancelled_on_time',
                late,
                counts: late,
                request: null,
              }),
            })
          }
          const starts = body.starts_at ?? target.starts_at
          const length = Date.parse(target.ends_at) - Date.parse(target.starts_at)
          return HttpResponse.json({
            data: replace({
              ...target,
              starts_at: starts,
              ends_at: new Date(Date.parse(starts) + length).toISOString(),
              status: found.kind === 'booking' ? 'scheduled' : 'rescheduled',
              request: null,
            }),
          })
        },
      ),
    ),
    http.get('/api/v1/scheduling/settings', () => HttpResponse.json({ data: state.settings })),
    http.get('/api/v1/scheduling/holidays', () =>
      HttpResponse.json({ data: { days: state.holidays ?? [], canton: null, default_canton: '' } }),
    ),
    http.get('/api/v1/scheduling/event-types', () => HttpResponse.json({ data: state.eventTypes })),
    http.get<{ id: string }>('/api/v1/scheduling/hosts/:id', () =>
      HttpResponse.json({
        data: {
          time_zone: ZONE,
          bookable: true,
          color: null,
          weekly: [],
          overrides: state.overrides ?? [],
        },
      }),
    ),
    http.post('/api/v1/scheduling/calendars/check', async () => {
      if (!state.revokedOutside) return HttpResponse.json({ revoked: 0 })
      await delay(300) // the provider's answer: the busy times are drawn first
      state.revokedOutside = false
      state.busy = state.busy.filter((block) => block.host_id !== ME.id)
      state.connected = state.connected.filter((provider) => provider === 'zoom')
      return HttpResponse.json({ revoked: 1 })
    }),
    http.get('/api/v1/scheduling/calendars', () =>
      HttpResponse.json({
        providers: ['google', 'microsoft'],
        data: state.connected
          .filter((provider) => provider !== 'zoom')
          .map((provider, index) => ({ id: `cal_${index}`, provider, status: 'active' })),
        zoom: {
          connection: state.connected.includes('zoom')
            ? { account_email: 'anna@zoom.example', status: 'active' }
            : null,
        },
      }),
    ),
  ]
}

import { eventTypeDraft, eventTypeProblems, eventTypeSummary } from './event-types'

const input = {
  name: 'Intro call',
  description: null,
  duration_minutes: 30,
  mode: 'online' as const,
  meeting_provider: 'google_meet' as const,
  location: null,
  product_id: null,
  unit_price: null,
  currency: null,
  host_ids: [],
  buffer_before: 0,
  buffer_after: 0,
  min_notice_minutes: 720,
  max_horizon_days: 60,
  slot_step_minutes: null,
  bookable: true,
  color: null,
  cancel_deadline: null,
}

test.each([
  [input, '30 minutes · Online · Google Meet · bookable 12 hours–60 days ahead'],
  [
    { ...input, meeting_provider: 'manual' as const },
    '30 minutes · Online · bookable 12 hours–60 days ahead',
  ],
  [
    {
      ...input,
      mode: 'live' as const,
      location: ' Bahnhofstrasse 1 ',
      min_notice_minutes: 0,
      max_horizon_days: 1,
    },
    '30 minutes · In person · Bahnhofstrasse 1 · bookable up to 1 day ahead',
  ],
  [{ ...input, bookable: false }, '30 minutes · Online · Google Meet · not bookable by clients'],
  [{ ...input, duration_minutes: NaN, max_horizon_days: NaN }, 'Online · Google Meet'],
])('an event type reads as one line', (draft, line) => {
  expect(eventTypeSummary(draft)).toBe(line)
})

test('editing an event type sends only writable fields from the API response', () => {
  const fields = {
    ...input,
    name: 'Office visit',
    mode: 'live' as const,
    meeting_provider: null,
    location: 'Bern',
    host_ids: ['member-1'],
    min_notice_minutes: 0,
    bookable: false,
  }
  const response = {
    ...fields,
    id: 'type-1',
    archived_at: null,
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-02T10:00:00Z',
  }
  expect(eventTypeDraft(response)).toEqual(fields)
})

test.each([
  ['name', 100],
  ['description', 2000],
] as const)('%s uses the API character limit after trimming', (field, max) => {
  const boundary = '🌍'.repeat(max)
  expect(eventTypeProblems({ ...input, [field]: ` ${boundary} ` })).toEqual({})
  expect(eventTypeProblems({ ...input, [field]: `${boundary}a` })).toEqual({
    [field]: `Use at most ${max} characters.`,
  })
})

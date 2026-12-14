import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { useState } from 'react'
import { Toaster } from 'sonner'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'

import { RecordDrawersContext } from '@/components/record-link'
import { SeriesDialog } from '@/components/scheduling/bits'
import { CalendarSuggestions } from '@/components/scheduling/calendar-links'
import { RequestCard } from '@/components/scheduling/requests'
import { SessionDrawer, type DrawerTarget } from '@/components/scheduling/session-drawer'
import { SessionsPanel } from '@/components/scheduling/sessions-panel'
import { TodayCard } from '@/components/scheduling/today-card'
import type { MoveItem, MovePreview } from '@/lib/scheduling'
import {
  emptyState,
  FATIMA,
  sampleRequests,
  sampleState,
  schedulingHandlers,
  STORY_NOW,
  TEAM,
} from '@/mocks/scheduling'

import { engagement, page } from './pages/api'

const ZONE = 'Europe/Zurich'
const state = sampleState()
const ALPENGLOW = { id: 'cli_01', name: 'Alpenglow Studio GmbH' }
const team = http.get('/api/v1/members', () => HttpResponse.json({ data: TEAM }))
const clients = http.get('/api/v1/clients', () =>
  HttpResponse.json({
    data: [
      { id: 'cli_01', number: 1, name: 'Alpenglow Studio GmbH', city: 'Zürich', currency: 'CHF' },
    ],
    meta: { page: 1, page_size: 8, total: 1, total_pages: 1 },
  }),
)

/** The session form reads the client for its participants; the stories' clients have none unless one says so. */
const plainClient = http.get<{ id: string }>('/api/v1/clients/:id', ({ params }) =>
  HttpResponse.json({
    data: { id: params.id, name: 'Alpenglow Studio GmbH', is_company: false, contacts: [] },
  }),
)

function Drawer({ start }: { start: DrawerTarget }) {
  const [target, setTarget] = useState<DrawerTarget | null>(start)
  return (
    <>
      {target && (
        <SessionDrawer
          target={target}
          zone={ZONE}
          now={STORY_NOW}
          onClose={() => setTarget(null)}
          onView={(id) => setTarget({ kind: 'view', id })}
        />
      )}
      <Toaster />
    </>
  )
}

const create = (
  start: Partial<Extract<DrawerTarget, { kind: 'create' }>['start']> = {},
): DrawerTarget => ({
  kind: 'create',
  start: {
    date: '2026-12-03',
    minutes: 14 * 60,
    hostId: 'usr_story',
    client: ALPENGLOW,
    location: 'Office',
    ...start,
  },
})

const meta = {
  title: 'Scheduling/Session drawer',
  parameters: { msw: { handlers: [team, clients, ...schedulingHandlers(state), plainClient] } },
  // Every story starts from the same sessions, whatever the last one wrote.
  beforeEach: () => {
    Object.assign(state, sampleState())
  },
  render: () => <Drawer start={create()} />,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const drawer = async () => within(await screen.findByRole('dialog'))
/** A field of the session form by its id: date and time inputs have no text role. */
const field = (name: string) => {
  const element = document.getElementById(`session-${name}`)
  if (!element) throw new Error(`No field ${name}`)
  return element
}
const toastShows = (text: string) => waitFor(() => expect(screen.getByText(text)).toBeVisible())
const titleField = async () =>
  within(await screen.findByRole('dialog', { name: 'New session' })).getByRole('textbox', {
    name: /^Title/,
  })

/** A Combobox trigger by its label: its name is the label followed by the chosen value. */
const picker = (sheet: ReturnType<typeof within>, label: string) =>
  sheet.getByRole('button', { name: new RegExp(`^${label}`) })
/** A length from the duration select, whose options also name the end time ("1 h until 15:00"). */
const pickLength = async (sheet: ReturnType<typeof within>, option: RegExp) => {
  await userEvent.click(picker(sheet, 'Duration'))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}
const pick = async (sheet: ReturnType<typeof within>, label: string, option: string) => {
  // Event types and hosts load first: their rows appear then.
  await userEvent.click(await sheet.findByRole('button', { name: new RegExp(`^${label}`) }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

/** A one-off session: title, then Schedule; the drawer turns into the new session's details. */
export const CreateOneOff: Story = {
  play: async () => {
    const sheet = await drawer()
    await expect(sheet.getByRole('heading', { name: 'New session' })).toBeVisible()
    // Without a running engagement and with one member hosting there is nothing to choose: both stay out.
    await expect(sheet.queryByRole('button', { name: /^Engagement/ })).not.toBeInTheDocument()
    await expect(sheet.getByRole('button', { name: /^Repeat Does not repeat/ })).toBeVisible()
    await expect(sheet.getByText(/3 Dec · 14:00 – 15:00 \(Zurich\)/)).toBeVisible()
    await pickLength(sheet, /^45 min/)
    await expect(await sheet.findByText(/14:00 – 14:45/)).toBeVisible()
    await userEvent.type(await titleField(), 'Kick-off')
    await userEvent.click(sheet.getByRole('button', { name: 'Schedule' }))
    await toastShows('Session scheduled.')
    await expect(await sheet.findByRole('heading', { name: 'Kick-off' })).toBeVisible()
  },
}

export const CreateOneOffDark: Story = { ...CreateOneOff, parameters: { dark: true } }

/** An event type names the session (until a title is typed) and sets its length and place. */
export const EventTypePrefills: Story = {
  play: async () => {
    const sheet = await drawer()
    await pick(sheet, 'Event type', 'Intro call')
    await expect(await titleField()).toHaveValue('Intro call')
    await expect(sheet.getByRole('radio', { name: 'Online' })).toBeChecked()
    await expect(picker(sheet, 'Meeting platform')).toHaveAccessibleName(/My own link/)
    // A typed title stays when the type changes.
    await userEvent.clear(await titleField())
    await userEvent.type(await titleField(), 'First meeting')
    await pick(sheet, 'Event type', 'Coaching session')
    await expect(await titleField()).toHaveValue('First meeting')
  },
}

/** The length is a select whose options name the end time; an event type sets it, Custom… asks for minutes. */
export const EventTypeDuration: Story = {
  play: async () => {
    const sheet = await drawer()
    await expect(picker(sheet, 'Duration')).toHaveAccessibleName(/1 h/)
    await userEvent.click(picker(sheet, 'Duration'))
    await expect(await screen.findByRole('option', { name: /^1\.5 h until 15:30/ })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    // Radix restores focus after the popover exits. Opening the next picker during that handoff closes it.
    await waitFor(() => expect(picker(sheet, 'Duration')).toHaveFocus())
    await pick(sheet, 'Event type', 'Intro call')
    await expect(await sheet.findByText(/3 Dec · 14:00 – 14:30 \(Zurich\)/)).toBeVisible()
    await expect(picker(sheet, 'Duration')).toHaveAccessibleName(/30 min/)
    // The custom length's unit sits inside its field, beside the way back to the list.
    await pickLength(sheet, /^Custom/)
    const minutes = await sheet.findByRole('textbox', { name: 'Duration in minutes' })
    await waitFor(() => expect(minutes).toHaveFocus())
    await expect(minutes.closest('[data-slot=input-group]')).toHaveTextContent('min')
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '50')
    await expect(await sheet.findByText(/14:00 – 14:50/)).toBeVisible()
    await userEvent.click(sheet.getByRole('button', { name: 'Choose from common lengths' }))
    // A length of its own is one of the options.
    await expect(picker(sheet, 'Duration')).toHaveAccessibleName(/50 min/)
  },
}

/** Date, start and length share one row whose edges are the client field's. */
export const WhenRowAligned: Story = {
  play: async () => {
    const sheet = await drawer()
    const client = picker(sheet, 'Client').getBoundingClientRect()
    const date = field('date').getBoundingClientRect()
    const length = picker(sheet, 'Duration').getBoundingClientRect()
    await expect(Math.abs(date.left - client.left)).toBeLessThanOrEqual(1)
    await expect(Math.abs(length.right - client.right)).toBeLessThanOrEqual(1)
    await expect(
      Math.abs(field('time').getBoundingClientRect().top - date.top),
    ).toBeLessThanOrEqual(1)
    await expect(length.height).toBe(date.height)
  },
}

/** "Weekly on Thursday" from the repeat menu: the rule's panel and its summary, then a series is made. */
export const WeeklyViaSelect: Story = {
  play: async () => {
    const sheet = await drawer()
    await pick(sheet, 'Repeat', 'Weekly on Thursday')
    await expect(await sheet.findByText('Every week on Thu')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Thursday' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.type(await titleField(), 'Weekly check-in')
    await userEvent.click(sheet.getByRole('button', { name: 'Schedule' }))
    await toastShows('Session scheduled.')
    await expect(await sheet.findByText(/Every week on Thu/)).toBeVisible()
  },
}

/** Custom…: every 2 weeks on Tuesdays and Thursdays until a date; the menu then says Custom. */
export const RecurringSummary: Story = {
  render: () => <Drawer start={create({ date: '2026-12-01' })} />,
  play: async () => {
    const sheet = await drawer()
    await pick(sheet, 'Repeat', 'Custom…')
    await userEvent.click(sheet.getByRole('button', { name: 'Thursday' }))
    await pick(sheet, 'Every', '2')
    await userEvent.click(sheet.getByRole('radio', { name: 'On a date' }))
    fireEvent.change(field('until'), { target: { value: '2027-06-30' } })
    await expect(
      await sheet.findByText('Every 2 weeks on Tue and Thu until 30 Jun 2027, 31 sessions'),
    ).toBeVisible()
    await expect(picker(sheet, 'Repeat')).toHaveAccessibleName(/Custom…/)
  },
}

/** Custom monthly: on the first Tuesday, ten times. */
export const CustomMonthly: Story = {
  render: () => <Drawer start={create({ date: '2026-12-01' })} />,
  play: async () => {
    const sheet = await drawer()
    await pick(sheet, 'Repeat', 'Custom…')
    await pick(sheet, 'Frequency', 'month')
    await expect(await sheet.findByText('Every month on day 1')).toBeVisible()
    await pick(sheet, 'On', 'The first Tuesday')
    await userEvent.click(sheet.getByRole('radio', { name: 'After' }))
    await expect(
      await sheet.findByText('Every month on the first Tuesday, 10 sessions'),
    ).toBeVisible()
  },
}

/** The slot overlaps: a calm notice under the time lists each entry and offers the start after them. */
export const ConflictsWarning: Story = {
  render: () => <Drawer start={create({ date: '2026-12-02', minutes: 9 * 60 + 30 })} />,
  play: async () => {
    const sheet = await drawer()
    const notice = await sheet.findByText('This time overlaps one entry')
    const callout = notice.closest('[data-slot=callout]')
    if (!(callout instanceof HTMLElement)) throw new Error('No callout')
    await expect(within(callout).getByText('Strategy session')).toBeVisible()
    await userEvent.click(within(callout).getByRole('button', { name: 'Start at 11:00' }))
    await expect(field('time')).toHaveValue('11:00')
    await waitFor(() =>
      expect(sheet.queryByText('This time overlaps one entry')).not.toBeInTheDocument(),
    )
    // Moving the time onto the busy block names it without a title.
    fireEvent.change(field('time'), { target: { value: '14:00' } })
    await expect(await sheet.findByText('busy in the host’s calendar')).toBeVisible()
  },
}

export const ConflictsWarningDark: Story = { ...ConflictsWarning, parameters: { dark: true } }

export const ConflictsWarningPhone: Story = {
  ...ConflictsWarning,
  parameters: {
    viewport: {
      options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } },
    },
  },
  globals: { viewport: { value: 'phone' } },
}

/** Online: Google Meet works (my Google calendar is connected), its link is made on save. */
export const OnlineGoogleMeet: Story = {
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('radio', { name: 'Online' }))
    await pick(sheet, 'Meeting platform', 'Google Meet')
    await expect(
      sheet.getByText('The link is made in the host’s calendar when you save.'),
    ).toBeVisible()
  },
}

/** Online with a connected Microsoft calendar: Teams makes its link like Meet. */
export const OnlineTeams: Story = {
  beforeEach: () => {
    Object.assign(state, sampleState({ connected: ['google', 'microsoft'] }))
  },
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('radio', { name: 'Online' }))
    await pick(sheet, 'Meeting platform', 'Microsoft Teams')
    await expect(
      sheet.getByText('The link is made in the host’s calendar when you save.'),
    ).toBeVisible()
  },
}

/** Teams is offered but my Microsoft calendar is not connected: the option says so and the field links to connect it. */
export const OnlineTeamsNotConnected: Story = {
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('radio', { name: 'Online' }))
    await userEvent.click(picker(sheet, 'Meeting platform'))
    await userEvent.click(
      await screen.findByRole('option', { name: /^Microsoft Teams Not connected/ }),
    )
    await expect(
      sheet.getByText(/Connect your Microsoft 365 calendar in your account first/),
    ).toBeVisible()
    await expect(sheet.getByRole('link', { name: 'Connect calendar' })).toHaveAttribute(
      'href',
      '/settings/scheduling#calendars',
    )
  },
}

export const OnlineTeamsNotConnectedDark: Story = {
  ...OnlineTeamsNotConnected,
  parameters: { dark: true },
}

/** Online on Zoom with my Zoom connected: the meeting is made in my Zoom account on save. */
export const OnlineZoom: Story = {
  beforeEach: () => {
    Object.assign(state, sampleState({ connected: ['google', 'zoom'] }))
  },
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('radio', { name: 'Online' }))
    await pick(sheet, 'Meeting platform', 'Zoom')
    await expect(
      sheet.getByText('The Zoom meeting is made in the host’s Zoom account when you save.'),
    ).toBeVisible()
    await userEvent.type(await titleField(), 'Zoom check-in')
    await userEvent.click(sheet.getByRole('button', { name: 'Schedule' }))
    await toastShows('Session scheduled.')
    await expect(await sheet.findByRole('heading', { name: 'Zoom check-in' })).toBeVisible()
  },
}

/**
 * Zoom is offered but not connected: the option says so, and Connect Zoom opens Zoom in a window of its own, so the
 * half-filled form stays as it is.
 */
export const OnlineZoomNotConnected: Story = {
  play: async () => {
    // Zoom's window stands in as a frame: removing it closes it, as the callback page does.
    const frame = document.body.appendChild(document.createElement('iframe'))
    const original = window.open
    const open = fn(() => frame.contentWindow)
    window.open = open
    try {
      const sheet = await drawer()
      await userEvent.click(sheet.getByRole('radio', { name: 'Online' }))
      await userEvent.click(picker(sheet, 'Meeting platform'))
      await userEvent.click(await screen.findByRole('option', { name: /^Zoom Not connected/ }))
      await expect(sheet.getByText(/Connect your Zoom account first/)).toBeVisible()
      // Connected meanwhile in that window; once it closes the form reads the connection again.
      state.connected = ['google', 'zoom']
      await userEvent.click(sheet.getByRole('button', { name: 'Connect Zoom' }))
      await expect(open).toHaveBeenCalledWith(
        '/api/v1/scheduling/zoom/connect?popup=1',
        'helvetly-zoom',
        expect.stringContaining('popup'),
      )
      frame.remove()
      await expect(
        await sheet.findByText(
          'The Zoom meeting is made in the host’s Zoom account when you save.',
        ),
      ).toBeVisible()
      await expect(sheet.getByRole('heading', { name: 'New session' })).toBeVisible()
    } finally {
      window.open = original
    }
  },
}

export const OnlineZoomNotConnectedDark: Story = {
  ...OnlineZoomNotConnected,
  parameters: { dark: true },
}

/** Zoom did not make the meeting: the session is not saved and the reason shows under the platform, to try again. */
export const OnlineZoomFailed: Story = {
  beforeEach: () => {
    Object.assign(state, sampleState({ connected: ['zoom'] }))
  },
  parameters: {
    msw: {
      handlers: [
        team,
        clients,
        http.post('/api/v1/scheduling/events', () =>
          HttpResponse.json(
            {
              error: {
                code: 'meeting_unavailable',
                message:
                  'The calendar provider did not make the meeting link. Try again in a minute.',
              },
            },
            { status: 502 },
          ),
        ),
        ...schedulingHandlers(state),
        plainClient,
      ],
    },
  },
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('radio', { name: 'Online' }))
    await pick(sheet, 'Meeting platform', 'Zoom')
    await userEvent.type(await titleField(), 'Zoom check-in')
    await userEvent.click(sheet.getByRole('button', { name: 'Schedule' }))
    await expect(
      await sheet.findByText(
        'The calendar provider did not make the meeting link. Try again in a minute.',
      ),
    ).toBeVisible()
    await expect(sheet.getByRole('heading', { name: 'New session' })).toBeVisible()
  },
}

/** My own link: a field for the address of the meeting. */
export const OnlineOwnLink: Story = {
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('radio', { name: 'Online' }))
    await expect(picker(sheet, 'Meeting platform')).toHaveAccessibleName(/My own link/)
    await expect(sheet.getByRole('textbox', { name: 'Meeting link' })).toBeVisible()
  },
}

/** An installation without calendar keys: no Meet or Teams at all, only in person or one's own link. */
export const MeetHiddenWhenNotConfigured: Story = {
  parameters: {
    msw: {
      handlers: [
        team,
        clients,
        http.get('/api/v1/scheduling/calendars', () =>
          HttpResponse.json({ providers: [], data: [] }),
        ),
        ...schedulingHandlers(state),
        plainClient,
      ],
    },
  },
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(await sheet.findByRole('radio', { name: 'Online' }))
    await expect(sheet.getByRole('textbox', { name: 'Meeting link' })).toBeVisible()
    await userEvent.click(picker(sheet, 'Meeting platform'))
    await expect(await screen.findByRole('option', { name: /My own link/ })).toBeVisible()
    await expect(screen.queryByRole('option', { name: /Google Meet/ })).not.toBeInTheDocument()
    await expect(screen.queryByRole('option', { name: /Microsoft Teams/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(sheet.getByRole('radio', { name: 'In person' }))
    await expect(sheet.getByRole('textbox', { name: 'Location' })).toHaveValue('Office')
  },
}

/** The notes stay behind two quiet buttons until wanted. */
export const NotesExpand: Story = {
  play: async () => {
    const sheet = await drawer()
    await expect(sheet.queryByRole('textbox', { name: /Note for the client/ })).toBeNull()
    await userEvent.click(sheet.getByRole('button', { name: 'Add note for client' }))
    const note = await sheet.findByRole('textbox', { name: /Note for the client/ })
    await waitFor(() => expect(note).toHaveFocus())
    await userEvent.type(note, 'Bring the plans.')
    await expect(sheet.queryByRole('button', { name: 'Add note for client' })).toBeNull()
    await userEvent.click(sheet.getByRole('button', { name: 'Add internal note' }))
    await expect(await sheet.findByRole('textbox', { name: /Internal notes/ })).toBeVisible()
  },
}

/** The client comes first, before the event type. */
export const ClientFirst: Story = {
  play: async () => {
    const sheet = await drawer()
    const type = await sheet.findByRole('button', { name: /^Event type/ })
    const client = sheet.getByRole('button', { name: /^Client/ })
    await expect(
      client.compareDocumentPosition(type) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  },
}

/** Each row's icon sits on its first line: an open note's label, not the middle of its box. */
export const NotesAlignment: Story = {
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('button', { name: 'Add note for client' }))
    await sheet.findByRole('textbox', { name: /Note for the client/ })
    const label = sheet.getByText('Note for the client', { selector: 'label' })
    const icon = label.closest('[data-row]')?.querySelector('[data-row-icon]')
    if (!icon) throw new Error('No row icon')
    const box = icon.getBoundingClientRect()
    const text = label.getBoundingClientRect()
    await expect(Math.abs(box.top - text.top)).toBeLessThanOrEqual(1)
    await expect(
      Math.abs(box.top + box.height / 2 - (text.top + text.height / 2)),
    ).toBeLessThanOrEqual(1)
  },
}

/** Saving with nothing filled in names each missing field and focuses the first. */
export const Validation: Story = {
  render: () => <Drawer start={create({ client: null })} />,
  play: async () => {
    const sheet = await drawer()
    await userEvent.click(sheet.getByRole('button', { name: 'Schedule' }))
    await expect(await sheet.findByText('Choose a client.')).toBeVisible()
    await expect(sheet.getByText('Enter a title.')).toBeVisible()
    await waitFor(() => expect(sheet.getByRole('button', { name: /^Client/ })).toHaveFocus())
    // The client comes from a search.
    await userEvent.click(sheet.getByRole('button', { name: /^Client/ }))
    await userEvent.click(await screen.findByRole('option', { name: /Alpenglow Studio GmbH/ }))
    await waitFor(() => expect(sheet.queryByText('Choose a client.')).not.toBeInTheDocument())
  },
}

/** While the API answers, Schedule says so and cannot be pressed twice. */
export const PendingWrite: Story = {
  parameters: {
    msw: {
      handlers: [
        team,
        http.post('/api/v1/scheduling/events', async () => {
          await delay('infinite')
          return HttpResponse.json({})
        }),
        ...schedulingHandlers(state),
        plainClient,
      ],
    },
  },
  play: async () => {
    const sheet = await drawer()
    await userEvent.type(await titleField(), 'Kick-off')
    await userEvent.click(sheet.getByRole('button', { name: 'Schedule' }))
    await expect(await sheet.findByRole('button', { name: 'Saving…' })).toBeDisabled()
  },
}

/** A series session: editing the time asks which sessions take it. */
export const EditSeriesSession: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    const sheet = await drawer()
    await expect(await sheet.findByText(/Every week on Tue and Fri, 12 sessions/)).toBeVisible()
    // Edit lives in the "…" menu, in its Edit group after the view actions: no separate pencil in the header.
    await expect(sheet.queryByRole('button', { name: 'Edit session' })).not.toBeInTheDocument()
    await userEvent.click(sheet.getByRole('button', { name: 'More actions' }))
    const items = await screen.findAllByRole('menuitem')
    await expect(items.at(-1)).toHaveAccessibleName('Edit session')
    await userEvent.click(items.at(-1)!)
    await sheet.findByRole('heading', { name: 'Edit session' })
    fireEvent.change(field('time'), { target: { value: '10:00' } })
    await userEvent.click(sheet.getByRole('button', { name: 'Save changes' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Change a recurring session' }))
    await userEvent.click(dialog.getByRole('radio', { name: /All sessions/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Apply' }))
    await toastShows('Saved. 1 changed session kept its own time.')
  },
}

const blockedItem = (
  id: string,
  reason: MoveItem['reason'],
  extra: Partial<MoveItem> = {},
): MoveItem => ({
  occurrence_id: id,
  starts_at: '2026-12-22T08:00:00Z',
  ends_at: '2026-12-22T09:00:00Z',
  moves_to: '2026-12-22T09:00:00Z',
  status: 'scheduled',
  reason,
  moves: false,
  ...extra,
})
// Far ahead: a time picked by hand must not have passed, whenever the stories run.
const OWN_AT = '2030-01-08T12:00:00Z'
const BLOCKED: MovePreview = {
  moving: 9,
  sample: [],
  items: [
    blockedItem('soc_off', 'day_off', { day_off: 'Closing day' }),
    blockedItem('soc_own', 'exception', {
      starts_at: OWN_AT,
      ends_at: '2030-01-08T13:00:00Z',
      moves_to: '2030-01-08T09:00:00Z',
      status: 'rescheduled',
    }),
    blockedItem('soc_now', 'started', { starts_at: '2026-12-01T08:00:00Z', moves_to: null }),
    blockedItem('soc_busy', 'conflict', {
      moves: true,
      starts_at: '2027-01-05T08:00:00Z',
      ends_at: '2027-01-05T09:00:00Z',
      moves_to: '2027-01-05T09:00:00Z',
      conflicts: [
        {
          kind: 'event',
          title: 'Strategy call',
          starts_at: '2027-01-05T08:30:00Z',
          ends_at: '2027-01-05T09:30:00Z',
        },
      ],
    }),
  ],
}
const MONTHLY: MovePreview = {
  moving: 0,
  sample: [],
  items: [blockedItem('soc_series_2', 'monthly_rule', { moves_to: null })],
}
const patched = fn()
/** Answers the move's preview with `preview`; the save itself goes on to the fake. */
const previewWith = (preview: MovePreview) =>
  http.patch('/api/v1/scheduling/occurrences/:id', async ({ request }) => {
    const body = (await request.clone().json()) as Record<string, unknown>
    patched(body)
    if (body.dry_run) return HttpResponse.json({ data: preview })
    return undefined
  })
/** A time picked by hand at 11:00 on 8 Jan 2030 overlaps a team meeting; any other is free. */
const pickedCheck = http.get('/api/v1/scheduling/conflicts', ({ request }) => {
  const at = new URL(request.url).searchParams.get('starts_at')
  return HttpResponse.json({
    data:
      at === '2030-01-08T10:00:00.000Z'
        ? [
            {
              kind: 'event',
              title: 'Team meeting',
              starts_at: '2030-01-08T10:00:00Z',
              ends_at: '2030-01-08T11:00:00Z',
            },
          ]
        : [],
  })
})
const blockedParameters = (preview: MovePreview) => ({
  msw: {
    handlers: [
      previewWith(preview),
      pickedCheck,
      team,
      clients,
      ...schedulingHandlers(state),
      plainClient,
    ],
  },
})
/** Edits the series' session to 10:00 and applies it to all sessions: the preview answers. */
const moveAll = async () => {
  patched.mockClear()
  const sheet = await drawer()
  await userEvent.click(await sheet.findByRole('button', { name: 'More actions' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit session' }))
  await sheet.findByRole('heading', { name: 'Edit session' })
  fireEvent.change(field('time'), { target: { value: '10:00' } })
  await userEvent.click(sheet.getByRole('button', { name: 'Save changes' }))
  const scope = within(await screen.findByRole('dialog', { name: 'Change a recurring session' }))
  await userEvent.click(scope.getByRole('radio', { name: /All sessions/ }))
  await userEvent.click(scope.getByRole('button', { name: 'Apply' }))
}
const blockedRow = (reason: string) => {
  const row = document.querySelector<HTMLElement>(`[data-move-item="${reason}"]`)
  if (!row) throw new Error(`No ${reason} row`)
  return within(row)
}
const DECIDE = '3 sessions need your decision'
const summary = () => document.querySelector('[data-move-summary]')

/**
 * Sessions that need a look: each shows where it is, where it would go and why in plain words, with a decision.
 * Move anyway onto the day off, keep the overlapping one, pick another time for the one moved on its own (checked as
 * it changes), and the footer counts it all; Apply saves the decisions with the move.
 */
export const SeriesMoveDecisions: Story = {
  parameters: blockedParameters(BLOCKED),
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    await moveAll()
    const dialog = within(await screen.findByRole('dialog', { name: DECIDE }))
    await expect(
      dialog.getByText(
        'Moving the series from Tuesday 09:00 to Tuesday 10:00. 8 sessions move without problems.',
      ),
    ).toBeVisible()
    await expect(summary()).toHaveTextContent('8 move · 1 moved anyway · 1 kept · 1 skipped')
    // No status badge: the old "Moved" is gone, the reason says it.
    await expect(dialog.queryByText('Moved')).not.toBeInTheDocument()

    // Day off: skipped as the series does, unless moved anyway.
    const off = blockedRow('day_off')
    await expect(off.getByText('Tue 22 Dec, 09:00')).toBeVisible()
    await expect(off.getByText('Tue 22 Dec, 10:00')).toBeVisible()
    await expect(
      off.getByText('Tue 22 Dec is a day off (Closing day), and this series skips days off.'),
    ).toBeVisible()
    await expect(off.getByRole('button', { name: 'Skip this date' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(off.getByRole('button', { name: 'Move anyway' }))

    // Started: only told.
    await expect(
      blockedRow('started').getByText('This session has already started, so it keeps its time.'),
    ).toBeVisible()
    await expect(blockedRow('started').queryByRole('button')).not.toBeInTheDocument()

    // An overlap names what it overlaps; keep it on its day.
    const busy = blockedRow('conflict')
    await expect(busy.getByText('Overlaps “Strategy call”, 09:30–10:30.')).toBeVisible()
    await userEvent.click(busy.getByRole('button', { name: 'Keep on Tuesday' }))

    // Moved on its own: pick another time, checked live.
    const own = blockedRow('exception')
    await expect(
      own.getByText('You already moved this session on its own to Tue 8 Jan, 13:00.'),
    ).toBeVisible()
    await userEvent.click(own.getByRole('button', { name: 'Pick another time…' }))
    await expect(await own.findByText('Free at this time.')).toBeVisible()
    fireEvent.change(own.getByLabelText('New time'), { target: { value: '11:00' } })
    await expect(await own.findByText('Overlaps “Team meeting”, 11:00–12:00.')).toBeVisible()
    fireEvent.change(own.getByLabelText('New time'), { target: { value: '12:00' } })
    await expect(await own.findByText('Free at this time.')).toBeVisible()

    await expect(summary()).toHaveTextContent('8 move · 1 moved anyway · 1 kept · 1 rescheduled')
    await userEvent.click(dialog.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: DECIDE })).toBeNull())
    await expect(patched).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scope: 'all',
        starts_local: '2026-12-08T10:00',
        decisions: {
          soc_off: 'move_anyway',
          soc_busy: 'keep',
          soc_own: 'move_to:2030-01-08T11:00:00.000Z',
        },
      }),
    )
    await expect(patched.mock.lastCall?.[0]).not.toHaveProperty('dry_run')
  },
}

/** A time picked by hand that has passed is refused before saving. */
export const SeriesMovePickedTimePassed: Story = {
  parameters: blockedParameters(BLOCKED),
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    await moveAll()
    const dialog = within(await screen.findByRole('dialog', { name: DECIDE }))
    const own = blockedRow('exception')
    await userEvent.click(own.getByRole('button', { name: 'Pick another time…' }))
    fireEvent.change(own.getByLabelText('New date'), { target: { value: '2020-01-07' } })
    await expect(await own.findByText("Pick a time that hasn't passed.")).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled()
  },
}

/** Cancel in the list changes nothing: only the preview was asked. */
export const SeriesMoveBlockedCancel: Story = {
  parameters: blockedParameters(BLOCKED),
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    await moveAll()
    const dialog = within(await screen.findByRole('dialog', { name: DECIDE }))
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: DECIDE })).toBeNull())
    await expect(patched).toHaveBeenCalledTimes(1)
    await expect(patched.mock.lastCall?.[0]).toHaveProperty('dry_run', true)
  },
}

/** A rule on a day of the month can't move by days: nothing moves, and the repeat rule is one click away. */
export const SeriesMoveMonthlyRule: Story = {
  parameters: blockedParameters(MONTHLY),
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    await moveAll()
    const dialog = within(await screen.findByRole('dialog', { name: 'Check these sessions first' }))
    await expect(dialog.getByRole('button', { name: 'Apply' })).toBeDisabled()
    await userEvent.click(dialog.getByRole('button', { name: 'Change the repeat rule…' }))
    await waitFor(() => expect(document.activeElement).toBe(field('repeat')))
  },
}

const openRecord = fn()

/** "Open engagement" and the details' engagement and client open their drawers in place, stacked: no page change. */
export const OpenEngagementInPlace: Story = {
  render: () => (
    <RecordDrawersContext value={openRecord}>
      <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />
    </RecordDrawersContext>
  ),
  play: async () => {
    openRecord.mockClear()
    const sheet = await drawer()
    await userEvent.click(await sheet.findByRole('button', { name: 'More actions' }))
    const item = await screen.findByRole('menuitem', { name: 'Open engagement' })
    // A menu action, not a link to the engagements page.
    await expect(item).not.toHaveAttribute('href')
    await userEvent.click(item)
    await expect(openRecord).toHaveBeenLastCalledWith({ kind: 'engagement', id: 'eng_1' })
    await userEvent.click(await sheet.findByRole('link', { name: '#7 Coaching package' }))
    await expect(openRecord).toHaveBeenLastCalledWith({ kind: 'engagement', id: 'eng_1' })
    await userEvent.click(await sheet.findByRole('link', { name: 'Keller Holzbau AG' }))
    await expect(openRecord).toHaveBeenLastCalledWith({ kind: 'client', id: 'cli_02' })
    // The session stays open underneath.
    await expect(sheet.getByRole('heading', { name: 'Coaching' })).toBeVisible()
  },
}

/** A session that has started: its time shows a lock, and the edit form keeps date, start and length read-only. */
export const StartedSessionTimeLocked: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_mark' }} />,
  play: async () => {
    const sheet = await drawer()
    const reason = "This session has started; its time can't change."
    await expect(await sheet.findByLabelText(reason)).toBeVisible()
    await userEvent.click(sheet.getByRole('button', { name: 'More actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit session' }))
    await expect(await sheet.findByRole('heading', { name: 'Edit session' })).toBeVisible()
    await expect(field('date')).toHaveAttribute('readonly')
    await expect(field('time')).toHaveAttribute('readonly')
    await expect(picker(sheet, 'Duration')).toBeDisabled()
    const lock = sheet.getByLabelText(reason)
    await userEvent.hover(lock)
    await expect(await screen.findByRole('tooltip')).toHaveTextContent(reason)
  },
}

/** Attended is green, No-show amber, Cancel red, all soft tints; one the session cannot take yet is muted and says why. */
export const StatusActionColours: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_mark' }} />,
  play: async () => {
    const sheet = await drawer()
    const attended = await sheet.findByRole('button', { name: 'Attended' })
    await expect(attended).toHaveAttribute('data-variant', 'success-soft')
    await expect(attended).toBeEnabled()
    await expect(sheet.getByRole('button', { name: 'No-show' })).toHaveAttribute(
      'data-variant',
      'warning-soft',
    )
    const cancel = sheet.getByRole('button', { name: 'Cancel session' })
    await expect(cancel).toHaveAttribute('data-variant', 'destructive-soft')
    await expect(getComputedStyle(attended).backgroundColor).not.toBe(
      getComputedStyle(cancel).backgroundColor,
    )
  },
}

export const StatusActionColoursDark: Story = { ...StatusActionColours, parameters: { dark: true } }

/** Before the session starts, Attended and No-show stay in place, muted, and their tooltip says why. */
export const StatusActionNotYet: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    const sheet = await drawer()
    const attended = await sheet.findByRole('button', { name: 'Attended' })
    await expect(attended).toHaveAttribute('aria-disabled', 'true')
    const cancel = sheet.getByRole('button', { name: 'Cancel session' })
    await expect(getComputedStyle(attended).backgroundColor).not.toBe(
      getComputedStyle(cancel).backgroundColor,
    )
    await userEvent.hover(attended)
    await expect(
      await screen.findByRole('tooltip', { name: 'Possible once the session has started.' }),
    ).toBeInTheDocument()
  },
}

/**
 * Cancelling a session of a series with an end: the policy preselects "Move to the end", with the date it adds; the
 * member may just cancel instead; cancelling several sessions has no such choice. The choice is sent with the cancel.
 */
const cancelBodies: unknown[] = []
export const CancelMovesToEnd: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  parameters: {
    msw: {
      handlers: [
        http.post('/api/v1/scheduling/occurrences/:id/cancel', async ({ request }) => {
          cancelBodies.push(await request.clone().json())
          return undefined
        }),
        team,
        clients,
        ...schedulingHandlers(state),
        plainClient,
      ],
    },
  },
  play: async () => {
    cancelBodies.length = 0
    const sheet = await drawer()
    await userEvent.click(await sheet.findByRole('button', { name: 'Cancel session' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel this session?' }))
    const move = await dialog.findByRole('radio', { name: 'Move to the end of the series' })
    await expect(move).toBeChecked()
    await expect(move).toHaveAccessibleDescription(/^Adds a session on /)
    await userEvent.click(dialog.getByRole('radio', { name: 'Just cancel' }))
    await expect(move).not.toBeChecked()
    await userEvent.click(dialog.getByRole('radio', { name: 'This and following' }))
    await expect(dialog.queryByRole('radio', { name: 'Just cancel' })).toBeNull()
    await userEvent.click(dialog.getByRole('radio', { name: 'This session' }))
    await userEvent.click(dialog.getByRole('radio', { name: 'Move to the end of the series' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel session' }))
    await toastShows('Session cancelled and added at the end of the series.')
    await expect(cancelBodies).toEqual([expect.objectContaining({ scope: 'this', make_up: true })])
  },
}

/**
 * A series follows its event type's or the workspace's cancellation deadline until it gets its own; Save appears
 * once it changes, and the series keeps the policy.
 */
export const SeriesCancelDeadline: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    const sheet = await drawer()
    const fallback = await sheet.findByRole('radio', { name: 'Workspace default' })
    await expect(fallback).toBeChecked()
    await expect(sheet.queryByRole('button', { name: 'Save changes' })).toBeNull()
    await userEvent.click(sheet.getByRole('radio', { name: 'Custom' }))
    await userEvent.click(sheet.getByRole('button', { name: 'Advanced' }))
    await userEvent.selectOptions(
      sheet.getByRole('combobox', { name: 'Deadline' }),
      'By the end of the month before',
    )
    await userEvent.click(sheet.getByRole('button', { name: 'Save changes' }))
    await toastShows('Cancellation deadline updated.')
    await expect(
      state.events.find((event) => event.id === 'sev_series')?.cancel_deadline,
    ).toMatchObject({
      rule: { kind: 'month', day: 0, time: '24:00' },
    })
    await waitFor(() => expect(sheet.queryByRole('button', { name: 'Save changes' })).toBeNull())
  },
}

/** The series dialog alone: the three scopes, each with what it does; a rule change leaves out "This session". */
const chosen = fn()
export const SeriesScopes: Story = {
  render: () => <SeriesDialog onChoose={chosen} onCancel={() => undefined} />,
  play: async () => {
    const dialog = within(await screen.findByRole('dialog'))
    await expect(dialog.getByRole('radio', { name: /This session/ })).toBeChecked()
    await expect(dialog.getByText(/sessions changed on their own keep their time/)).toBeVisible()
    await userEvent.click(dialog.getByRole('radio', { name: /This and following/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Apply' }))
    await expect(chosen).toHaveBeenCalledWith('following')
  },
}

export const SeriesScopesRuleChange: Story = {
  render: () => <SeriesDialog onlySeries onChoose={() => undefined} onCancel={() => undefined} />,
  play: async () => {
    const dialog = within(await screen.findByRole('dialog'))
    await expect(dialog.queryByRole('radio', { name: /This session/ })).not.toBeInTheDocument()
    await expect(dialog.getByRole('radio', { name: /This and following/ })).toBeChecked()
  },
}

/** An engagement's sessions: the next one and the ones held, with "Schedule session" prefilled. */
export const EngagementSessions: Story = {
  render: () => (
    <div className="max-w-xl">
      <SessionsPanel
        client={{ id: 'cli_02', name: 'Keller Holzbau AG' }}
        engagement={{ id: 'eng_1', title: 'Coaching package' }}
        now={STORY_NOW}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const panel = within(canvasElement)
    await expect(await panel.findByText('Upcoming')).toBeVisible()
    await expect(await panel.findByText('Held or counted')).toBeVisible()
    await userEvent.click(panel.getByRole('button', { name: 'Schedule session' }))
    const sheet = await drawer()
    await expect(sheet.getByText('Keller Holzbau AG')).toBeVisible()
    await expect(sheet.getByRole('textbox', { name: /^Title/ })).toHaveValue('Coaching package')
  },
}

/** A client without sessions: the client detail leaves the panel out. */
export const ClientWithoutSessions: Story = {
  parameters: { msw: { handlers: [team, ...schedulingHandlers(emptyState()), plainClient] } },
  render: () => (
    <div className="max-w-xl" data-testid="panel">
      <SessionsPanel client={{ id: 'cli_09', name: 'Nobody AG' }} hideEmpty now={STORY_NOW} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await new Promise((resolve) => setTimeout(resolve, 200))
    await expect(within(canvasElement).queryByText('Sessions')).not.toBeInTheDocument()
  },
}

const fatimaEngagements = http.get('/api/v1/engagements', () =>
  HttpResponse.json(
    page([engagement({ id: 'eng_fatima', number: 9, title: 'German lessons', status: 'active' })]),
  ),
)
const withMatches = () => ({
  msw: {
    handlers: [
      team,
      fatimaEngagements,
      ...schedulingHandlers(sampleState({ occurrences: [] })),
      plainClient,
    ],
  },
})
const suggestionRow = (text: string | RegExp) =>
  waitFor(() => expect(screen.getByText(text)).toBeVisible())
const reviewDialog = async () =>
  within(await screen.findByRole('dialog', { name: 'Connect existing events' }))

/** An engagement without sessions whose lessons are in my calendar: review the found groups and connect the ticked. */
export const EngagementCalendarSuggestions: Story = {
  parameters: withMatches(),
  render: () => (
    <div className="max-w-xl">
      <SessionsPanel
        client={FATIMA}
        engagement={{ id: 'eng_fatima', title: 'German lessons' }}
        now={STORY_NOW}
      />
      <Toaster />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const panel = within(canvasElement)
    await suggestionRow(
      'We found 13 events in your calendar that look like sessions with Fatima Umer.',
    )
    await expect(panel.getByText('No sessions yet.')).toBeVisible()
    await userEvent.click(panel.getByRole('button', { name: 'Connect existing events' }))
    const dialog = await reviewDialog()
    // Fatima's groups only, the series first, all ticked; the unmatched Clark event is not offered.
    const boxes = dialog.getAllByRole('checkbox')
    await expect(boxes).toHaveLength(2)
    await expect(boxes[0]).toHaveAccessibleName(
      /DDC online Fatima.*Every week on Thu at 10:00 · 12 events/,
    )
    boxes.forEach((box) => expect(box).toBeChecked())
    await expect(dialog.queryByText(/Clark/)).not.toBeInTheDocument()
    // The engagement is this one: no engagement to choose.
    await expect(dialog.queryByText('Engagement')).not.toBeInTheDocument()
    await userEvent.click(dialog.getByRole('checkbox', { name: /extra lesson/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Connect 12 events' }))
    await waitFor(() =>
      expect(screen.getByText('12 sessions added from your calendar')).toBeVisible(),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // The unticked one is still suggested.
    await suggestionRow(
      'We found 1 event in your calendar that looks like a session with Fatima Umer.',
    )
  },
}

/** "Not a session" hides a group for good; the last one gone, the row goes too. */
export const CalendarSuggestionDismiss: Story = {
  parameters: withMatches(),
  render: () => (
    <div className="max-w-xl">
      <CalendarSuggestions client={FATIMA} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await suggestionRow(/We found 13 events/)
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Connect existing events' }),
    )
    const dialog = await reviewDialog()
    await userEvent.click(
      dialog.getByRole('button', { name: 'Not a session: Fatima – extra lesson' }),
    )
    await waitFor(() => expect(dialog.getAllByRole('checkbox')).toHaveLength(1))
    await expect(dialog.getByRole('button', { name: 'Connect 12 events' })).toBeEnabled()
    await userEvent.click(dialog.getByRole('button', { name: 'Not a session: DDC online Fatima' }))
    await waitFor(() => expect(dialog.queryAllByRole('checkbox')).toHaveLength(0))
    await expect(dialog.getByRole('button', { name: 'Connect 0 events' })).toBeDisabled()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(within(canvasElement).queryByText(/We found/)).not.toBeInTheDocument(),
    )
  },
}

/** On the client: the review offers the client's engagement, prefilled while exactly one is active. */
export const ClientCalendarSuggestions: Story = {
  parameters: withMatches(),
  render: () => (
    <div className="max-w-xl">
      <CalendarSuggestions client={FATIMA} />
      <Toaster />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await suggestionRow(/We found 13 events/)
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Connect existing events' }),
    )
    const dialog = await reviewDialog()
    await expect(await dialog.findByText('#9 German lessons')).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Connect 13 events' }))
    await waitFor(() =>
      expect(screen.getByText('13 sessions added from your calendar')).toBeVisible(),
    )
    await waitFor(() =>
      expect(within(canvasElement).queryByText(/We found/)).not.toBeInTheDocument(),
    )
  },
}

/** The dashboard's Today card: my sessions still to come today and the requests waiting. */
export const Today: Story = {
  render: () => (
    <div className="max-w-md">
      <TodayCard now={STORY_NOW} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const card = within(canvasElement)
    await expect(await card.findByRole('heading', { name: 'Today' })).toBeVisible()
    await expect(await card.findByRole('link', { name: '2 requests waiting' })).toBeVisible()
    await expect(card.getByRole('link', { name: /Strategy session/ }).getAttribute('href')).toMatch(
      /^\/scheduling\/?\?session=soc_1$/,
    )
  },
}

/** A company's participants: the session names who takes it, and its mail goes to them. */
export const ParticipantPicker: Story = {
  parameters: {
    msw: {
      handlers: [
        team,
        clients,
        http.get('/api/v1/clients/cli_01', () =>
          HttpResponse.json({
            data: {
              ...ALPENGLOW,
              is_company: true,
              contacts: [
                {
                  id: 'con_oliver',
                  name: 'Oliver Harvey',
                  roles: ['contact'],
                  email: 'oliver@alpenglow.ch',
                  is_primary: true,
                },
                {
                  id: 'con_lorenzo',
                  name: 'Lorenzo Percic',
                  roles: ['participant'],
                  email: 'lorenzo@alpenglow.ch',
                  is_primary: false,
                },
                {
                  id: 'con_liam',
                  name: 'Liam Gallagher',
                  roles: ['contact', 'participant'],
                  email: null,
                  is_primary: false,
                },
              ],
            },
          }),
        ),
        ...schedulingHandlers(state),
        plainClient,
      ],
    },
  },
  play: async () => {
    const sheet = await drawer()
    await pick(sheet, 'Participant', 'Lorenzo Percic lorenzo@alpenglow.ch')
    await expect(picker(sheet, 'Participant')).toHaveAccessibleName(/Lorenzo Percic/)
    await userEvent.type(await titleField(), 'German lesson')
    await userEvent.click(sheet.getByRole('button', { name: 'Schedule' }))
    await toastShows('Session scheduled.')
    await expect(await sheet.findByText('Lorenzo Percic')).toBeVisible()
  },
}

/** A series with an end: its own cancellation setting overrides the workspace's, in a compact select with a (?). */
export const MakeUpOverride: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    const sheet = await drawer()
    const select = await sheet.findByRole('button', { name: /^If cancelled/ })
    await expect(select).toHaveTextContent('Workspace default (move to end)')
    await expect(sheet.getByRole('button', { name: /^About If cancelled/ })).toBeVisible()
    await userEvent.click(select)
    await userEvent.click(await screen.findByRole('option', { name: 'Just cancel' }))
    await toastShows('Cancellation setting updated.')
    await waitFor(() =>
      expect(sheet.getByRole('button', { name: /^If cancelled/ })).toHaveTextContent('Just cancel'),
    )
    await expect(state.events.find((event) => event.id === 'sev_series')?.make_up).toBe('off')
  },
}

/** A one-off session has no series to add a make-up session to: no select. */
export const MakeUpHiddenForOneOff: Story = {
  render: () => <Drawer start={{ kind: 'view', id: 'soc_1' }} />,
  play: async () => {
    const sheet = await drawer()
    await sheet.findByRole('heading', { name: 'Strategy session' })
    await expect(sheet.queryByRole('button', { name: /^If cancelled/ })).not.toBeInTheDocument()
  },
}

/** The client's answer in their calendar (accept, decline, maybe) shows next to their name, muted. */
export const ClientCalendarReply: Story = {
  beforeEach: () => {
    const sample = sampleState()
    Object.assign(state, {
      ...sample,
      occurrences: sample.occurrences.map((occurrence) =>
        occurrence.id === 'soc_1'
          ? { ...occurrence, client_reply: { status: 'tentative', at: '2026-11-16T08:00:00Z' } }
          : occurrence,
      ),
    } satisfies typeof sample)
    return () => {
      Object.assign(state, sampleState())
    }
  },
  render: () => <Drawer start={{ kind: 'view', id: 'soc_1' }} />,
  play: async () => {
    const sheet = await drawer()
    const reply = await sheet.findByText(/Maybe in their calendar/)
    await expect(reply).toBeVisible()
    await expect(reply).toHaveClass('text-muted-foreground')
  },
}

/** A series without an end (no count, no until) has no end to add to: no select either. */
export const MakeUpHiddenOpenEnded: Story = {
  beforeEach: () => {
    const sample = sampleState()
    Object.assign(state, {
      ...sample,
      events: sample.events.map((event) =>
        event.recurrence
          ? { ...event, recurrence: { freq: 'weekly', interval: 1, by_day: ['TU', 'FR'] } }
          : event,
      ),
    } satisfies typeof sample)
  },
  render: () => <Drawer start={{ kind: 'view', id: 'soc_series_2' }} />,
  play: async () => {
    const sheet = await drawer()
    await sheet.findByText(/^Every week on Tue and Fri/)
    await expect(sheet.queryByRole('button', { name: /^If cancelled/ })).not.toBeInTheDocument()
  },
}

/** A client's cancel request that asks for a make-up session says that approving adds it. */
export const CancelRequestAsksMakeUp: Story = {
  render: () => <RequestCard request={sampleRequests()[0]!} zone={ZONE} />,
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(
        /The client asked for a make-up session at the end of the series\. Approving adds it\./,
      ),
    ).toBeVisible()
  },
}

import { Toaster } from '@helvetly/ui/components/sonner'
import { setCsrfToken } from '@helvetly/ui/lib/http'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { civilDay, type ClientSession } from '@/lib/scheduling'
import { portalHandlers, portalSession } from '@/mocks/portal'
import {
  cancelAnswer,
  germanUpcoming,
  oneOffSessions,
  request,
  schedulingHandlers,
  tomorrowSession,
  upcomingSessions,
  yogaCancelled,
} from '@/mocks/scheduling'

import { PortalSessions } from './portal-sessions'
import { PortalShell } from './portal-shell'

const S = '/api/v1/public/portal/scheduling'
const handlers = [...schedulingHandlers, ...portalHandlers]
const meta = {
  title: 'Portal/Sessions',
  component: PortalSessions,
  decorators: [
    (Story) => (
      <>
        <Story />
        <Toaster />
      </>
    ),
  ],
  beforeEach: () => setCsrfToken(portalSession.csrf_token),
  parameters: {
    msw: { handlers },
    viewport: {
      options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } },
    },
  },
} satisfies Meta<typeof PortalSessions>
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)
/** Chooses the Upcoming or Past tab and returns its panel. */
const openTab = async (name: 'Upcoming' | 'Past') => {
  await userEvent.click(await body().findByRole('tab', { name: new RegExp(`^${name}`) }))
  return body().getByRole('tabpanel')
}
/** Opens a one-off session's "…" menu and picks the item whose accessible name matches. */
const pick = async (canvas: ReturnType<typeof within>, title: string, item: RegExp) => {
  const card = (await canvas.findByText(title)).closest('li')!
  await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }))
  await userEvent.click(
    await within(await body().findByRole('menu')).findByRole('menuitem', { name: item }),
  )
}
const withUpcoming = (list: ClientSession[], ...more: typeof handlers) => ({
  ...meta.parameters,
  msw: {
    handlers: [
      ...more,
      http.get(`${S}/occurrences`, ({ request: req }) =>
        HttpResponse.json({
          data: new URL(req.url).searchParams.get('when') === 'past' ? [] : list,
        }),
      ),
      ...handlers,
    ],
  },
})
const [soon, onTime] = oneOffSessions as [ClientSession, ClientSession, ClientSession]
const hour = 3_600_000
/** The bodies of the cancellations a story sent (previews left out). */
const sentBodies: unknown[] = []

/** Upcoming and Past tabs with counts, the meeting link wherever there is one, deadlines in words, attendance. */
export const Filled: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Strategy call')).toBeVisible()
    // Three one-offs and the German series ahead; the Yoga series (every date cancelled) is past.
    await expect(canvas.getByRole('tab', { name: 'Upcoming 4' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await waitFor(() => expect(canvas.getByRole('tab', { name: 'Past 5' })).toBeVisible())
    await expect(canvas.getAllByRole('link', { name: /^Join/ })).toHaveLength(1)
    await expect(
      canvas.getByRole('link', { name: 'meet.example.com/abc-defg-hij' }),
    ).toHaveAttribute('href', 'https://meet.example.com/abc-defg-hij')
    await expect(canvas.getAllByText(/^Free cancellation until/).length).toBeGreaterThan(0)
    await expect(canvas.getByText('The free cancellation period has ended')).toBeVisible()
    await expect(canvas.getAllByText(/· Zurich time$/).length).toBeGreaterThan(0)
    await expect(canvas.getAllByText('Moved').length).toBeGreaterThan(0)
    await expect(canvas.getAllByRole('link', { name: /^Add to calendar: / })[0]).toHaveAttribute(
      'href',
      `${S}/occurrences/soc_soon/ics`,
    )
    await expect(await canvas.findByRole('link', { name: 'Book a session' })).toHaveAttribute(
      'href',
      '/book/',
    )
    const past = await openTab('Past')
    await expect(await within(past).findByText('Attended')).toBeVisible()
    await expect(within(past).getByText('Cancelled late')).toBeVisible()
    await expect(within(past).getByText('Missed')).toBeVisible()
    // Past sessions have nothing to ask: the only buttons open a series' dates.
    await expect(
      within(past)
        .queryAllByRole('button')
        .every((button) => button.hasAttribute('aria-expanded')),
    ).toBe(true)
  },
}
export const FilledDark: Story = { ...Filled, parameters: { ...meta.parameters, dark: true } }

/** The filled page on a phone: one column, nothing wider than the screen. */
export const Phone: Story = {
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('Strategy call')
    await waitFor(() =>
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
    )
    await within(await openTab('Past')).findAllByText('Attended')
    await waitFor(() =>
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
    )
  },
}

/** Ahead: when the next session is, in the header. */
export const HeaderFigures: Story = {
  play: async ({ canvasElement }) => {
    const summary = await within(canvasElement).findByLabelText('Summary')
    await expect(summary.querySelector('[data-figure="next"]')).not.toBeNull()
    await expect(within(summary).getByText('Next session')).toBeVisible()
  },
}

/** Past sessions are compact rows of one card, each with how it went and nothing to ask. */
export const PastSessions: Story = {
  play: async () => {
    const past = await openTab('Past')
    await within(past).findByText('Missed')
    const lists = past.querySelectorAll(':scope > ul')
    await expect(lists).toHaveLength(1)
    await expect(within(past).queryByRole('link', { name: /^Add to calendar/ })).toBeNull()
    await expect(within(past).queryByRole('button', { name: /^Actions for / })).toBeNull()
  },
}

/** A member's read-only preview: the session's writes stay in its menu, off with the reason. */
export const Preview: Story = {
  parameters: {
    ownMain: true,
    msw: {
      handlers: [
        http.get('/api/v1/public/portal/session', () =>
          HttpResponse.json({ ...portalSession, preview: { started_by: 'Olivia Muster' } }),
        ),
        ...withUpcoming([onTime]).msw.handlers,
      ],
    },
  },
  render: () => (
    <PortalShell>
      <PortalSessions />
    </PortalShell>
  ),
  play: async () => {
    const card = (await body().findByText('Coaching session')).closest('li')!
    await userEvent.click(within(card).getByRole('button', { name: /^Actions for / }))
    const menu = await body().findByRole('menu')
    await expect(
      within(menu).getByRole('menuitem', { name: /^Reschedule Coaching session/ }),
    ).toHaveAttribute('aria-disabled', 'true')
    await expect(
      within(menu).getByRole('menuitem', { name: /^Cancel session Coaching session/ }),
    ).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body().queryByRole('menu')).toBeNull())
  },
}

const upcomingRegion = () => body().getByRole('tabpanel')
const seriesCard = async (region: HTMLElement) =>
  waitFor(() => {
    const card = region.querySelector<HTMLElement>('[data-series-card="sev_german"]')
    if (!card) throw new Error('no series card yet')
    return card
  })

/** 53 upcoming dates of a weekly series are one card: its next date, the rule and dates left, the cancellation rule. */
export const SeriesCard: Story = {
  play: async () => {
    const upcoming = upcomingRegion()
    const card = await seriesCard(upcoming)
    await expect(upcoming.querySelectorAll('[data-series-card]')).toHaveLength(1)
    // Three one-off cards and the series' one.
    await expect(upcoming.querySelector('ul')!.children).toHaveLength(oneOffSessions.length + 1)
    await expect(within(upcoming).getAllByText('German lessons')).toHaveLength(1)
    const inCard = within(card)
    await expect(inCard.getByText(/^\p{L}+ · \d\d:\d\d–\d\d:\d\d · Zurich time$/u)).toBeVisible()
    await expect(inCard.getByText(/^Every \p{L}+ · 52 upcoming$/u)).toBeVisible()
    await expect(inCard.getByText('with Anna Keller')).toBeVisible()
    await expect(
      inCard.getByText('Free cancellation up to 24 hours before each session'),
    ).toBeVisible()
    await expect(inCard.getByRole('link', { name: /Limmatquai 4/ })).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps'),
    )
    await expect(
      inCard.getByRole('link', { name: 'Add series to calendar: German lessons' }),
    ).toHaveAttribute('href', `${S}/series/sev_german/ics`)
    // The first dates show as rows, each with its status and its own actions.
    await expect(inCard.getByRole('button', { name: /^Upcoming dates/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    const dates = inCard.getByRole('list', { name: 'German lessons' })
    await expect(within(dates).getAllByText('Confirmed').length).toBeGreaterThan(0)
    await expect(inCard.getAllByRole('button', { name: /^Actions for / }).length).toBeGreaterThan(0)
  },
}

/** The next five dates with the cancelled and the moved one marked, then all of them; the list folds away. */
export const SeriesExpanded: Story = {
  play: async () => {
    const card = within(await seriesCard(upcomingRegion()))
    const toggle = card.getByRole('button', { name: /^Upcoming dates/ })
    await userEvent.click(toggle)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(card.queryByRole('list', { name: 'German lessons' })).toBeNull()
    await userEvent.click(toggle)
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const dates = card.getByRole('list', { name: 'German lessons' })
    await expect(within(dates).getAllByRole('listitem')).toHaveLength(5)
    const cancelled = dates.querySelector<HTMLElement>('[data-exception="cancelled"]')!
    await expect(within(cancelled).getByText('Cancelled')).toBeVisible()
    await expect(within(cancelled).queryByRole('button')).toBeNull()
    const moved = dates.querySelector<HTMLElement>('[data-exception="moved"]')!
    await expect(within(moved).getByText(/^Moved from /)).toBeVisible()
    await expect(within(moved).getByText('Moved')).toBeVisible()
    await userEvent.click(card.getByRole('button', { name: 'Show all 53' }))
    await expect(within(dates).getAllByRole('listitem')).toHaveLength(germanUpcoming.length)
    await userEvent.click(card.getByRole('button', { name: 'Show fewer' }))
    await expect(within(dates).getAllByRole('listitem')).toHaveLength(5)
  },
}

/** One date of a series is cancelled from its "…" menu, whose destructive item comes last; the others stay. */
export const SeriesCancelOneDate: Story = {
  play: async () => {
    const card = within(await seriesCard(upcomingRegion()))
    const [first] = card.getAllByRole('button', { name: /^Actions for / })
    await userEvent.click(first!)
    const menu = await body().findByRole('menu')
    await expect(
      within(menu).getByRole('menuitem', { name: 'Add this date to calendar' }),
    ).toHaveAttribute('href', `${S}/occurrences/soc_german_5/ics`)
    const items = within(menu).getAllByRole('menuitem')
    await expect(items.map((item) => item.textContent)).toEqual([
      'Add this date to calendar',
      'Reschedule',
      'Cancel this session',
    ])
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Cancel this session' }))
    const dialog = await body().findByRole('dialog', { name: 'Cancel German lessons?' })
    // One session: no list to tick, but its own free or late mark and the series' make-up offer.
    await expect(within(dialog).queryByRole('list', { name: 'Sessions to cancel' })).toBeNull()
    // The policy moves it to the end of the series: preselected, with the date it gains; just cancelling is the other.
    await expect(
      await within(dialog).findByRole('radio', { name: 'Move it to the end of the series' }),
    ).toBeChecked()
    await expect(within(dialog).getByRole('radio', { name: 'Just cancel it' })).not.toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Illness' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel 1 session' }))
    await expect(await body().findByText('1 session cancelled.')).toBeInTheDocument()
  },
}

/** The whole series from its card's menu: every date still to come, ticked; one kept; make-up dates shown. */
export const SeriesCancelWhole: Story = {
  parameters: withUpcoming(
    upcomingSessions,
    http.post(`${S}/occurrences/cancel`, async (info) => {
      const sent = (await info.request.clone().json()) as { dry_run: boolean }
      if (!sent.dry_run) sentBodies.push(await info.request.clone().json())
      return cancelAnswer(info)
    }),
  ),
  play: async () => {
    sentBodies.length = 0
    const card = within(await seriesCard(upcomingRegion()))
    await userEvent.click(card.getByRole('button', { name: 'Manage the series German lessons' }))
    const menu = await body().findByRole('menu')
    const items = within(menu).getAllByRole('menuitem')
    await expect(items.at(-1)).toHaveTextContent('Cancel the whole series')
    await userEvent.click(items.at(-1)!)
    const dialog = await body().findByRole('dialog', {
      name: 'Cancel the whole series German lessons?',
    })
    const list = within(dialog).getByRole('list', { name: 'Sessions to cancel' })
    const boxes = within(list).getAllByRole('checkbox')
    // 53 upcoming dates, one cancelled already: 52 to cancel, all ticked.
    await expect(boxes).toHaveLength(52)
    await expect(boxes.every((box) => box.getAttribute('aria-checked') === 'true')).toBe(true)
    await userEvent.click(boxes[0]!)
    await expect(within(dialog).getByText('51 of 52 sessions selected')).toBeVisible()
    const makeUp = await within(dialog).findByRole('radio', {
      name: 'Move them to the end of the series',
    })
    await expect(makeUp).toBeChecked()
    const dates = within(dialog).getByRole('list', { name: 'New dates at the end of the series' })
    await waitFor(() => expect(within(dates).getAllByRole('listitem')).toHaveLength(51))
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Moving abroad')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel 51 sessions' }))
    await expect(await body().findByText('51 sessions cancelled.')).toBeInTheDocument()
    await expect(sentBodies).toEqual([
      expect.objectContaining({ reason: 'Moving abroad', make_up: true, dry_run: false }),
    ])
    await expect((sentBodies[0] as { occurrence_ids: string[] }).occurrence_ids).not.toContain(
      'soc_german_5',
    )
  },
}

/** The client picks "Just cancel" over the policy's move to the end: nothing is added to the series. */
export const CancelJustCancel: Story = {
  parameters: withUpcoming(
    germanUpcoming.slice(0, 3),
    http.post(`${S}/occurrences/cancel`, async (info) => {
      const sent = (await info.request.clone().json()) as { dry_run: boolean }
      if (!sent.dry_run) sentBodies.push(await info.request.clone().json())
      return cancelAnswer(info)
    }),
  ),
  play: async () => {
    sentBodies.length = 0
    const card = within(await seriesCard(upcomingRegion()))
    await userEvent.click(card.getByRole('button', { name: 'Manage the series German lessons' }))
    const menu = await body().findByRole('menu')
    await userEvent.click(within(menu).getAllByRole('menuitem').at(-1)!)
    const dialog = await body().findByRole('dialog', {
      name: 'Cancel the whole series German lessons?',
    })
    const plain = await within(dialog).findByRole('radio', { name: 'Just cancel them' })
    await expect(plain).not.toBeChecked()
    await userEvent.click(plain)
    await expect(plain).toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Holiday' }))
    await userEvent.click(within(dialog).getByRole('button', { name: /^Cancel \d+ sessions?$/ }))
    await waitFor(() =>
      expect(sentBodies).toEqual([
        expect.objectContaining({ reason: 'Holiday', make_up: false, dry_run: false }),
      ]),
    )
  },
}

/** A period across one-offs and the series: pick the dates, untick one, and the free ones are cancelled. */
export const CancelPeriod: Story = {
  parameters: withUpcoming(
    [onTime, ...germanUpcoming.slice(0, 3)],
    http.post(`${S}/occurrences/cancel`, async (info) => {
      const sent = (await info.request.clone().json()) as { dry_run: boolean }
      if (!sent.dry_run) sentBodies.push(await info.request.clone().json())
      return cancelAnswer(info)
    }),
  ),
  play: async ({ canvasElement }) => {
    sentBodies.length = 0
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Cancel sessions in a period…' }),
    )
    const dialog = await body().findByRole('dialog', { name: 'Cancel sessions in a period' })
    const from = within(dialog).getByLabelText('From')
    const to = within(dialog).getByLabelText('To')
    // Only the first few days: the series' first date (in 30 h) and the one-off (in 72 h); the third date is cancelled.
    await userEvent.clear(to)
    await userEvent.type(
      to,
      civilDay(new Date(Date.now() + 4 * 24 * hour).toISOString(), 'Europe/Zurich'),
    )
    await expect(from).toHaveValue(
      civilDay(new Date().toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone),
    )
    const list = within(dialog).getByRole('list', { name: 'Sessions to cancel' })
    await waitFor(() => expect(within(list).getAllByRole('checkbox')).toHaveLength(2))
    await userEvent.click(within(list).getByRole('checkbox', { name: /German lessons/ }))
    await expect(within(dialog).getByText('1 of 2 sessions selected')).toBeVisible()
    // Only the one-off is left: no series, so no make-up offer.
    await waitFor(() =>
      expect(within(dialog).queryByRole('radio', { name: /end of the series/ })).toBeNull(),
    )
    await expect(within(dialog).getByText(/does not count as a used session/)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Holiday' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel 1 session' }))
    await expect(await body().findByText('1 session cancelled.')).toBeInTheDocument()
    await expect(sentBodies).toEqual([
      { occurrence_ids: [onTime.id], reason: 'Holiday', make_up: false, dry_run: false },
    ])
  },
}

/** Nothing is sent without a reason; the field says so and takes the focus. */
export const CancelNeedsReason: Story = {
  parameters: withUpcoming([onTime]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pick(canvas, 'Coaching session', /^Cancel session Coaching/)
    const dialog = await body().findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel 1 session' }))
    await expect(within(dialog).getByText('Please add a reason.')).toBeVisible()
    await expect(within(dialog).getByLabelText(/^Reason/)).toHaveFocus()
    await expect(body().getByRole('dialog')).toBeVisible()
  },
}

/** The past dates of a series are one card too, each date with its attendance and nothing to ask. */
export const SeriesPast: Story = {
  play: async () => {
    const past = await openTab('Past')
    const card = within(await seriesCard(past))
    await userEvent.click(card.getByRole('button', { name: /^Dates/ }))
    const dates = card.getByRole('list', { name: 'German lessons' })
    await expect(within(dates).getAllByText('Attended')).toHaveLength(5)
    await expect(card.queryByRole('button', { name: /^Actions for / })).toBeNull()
    await expect(card.queryByRole('link', { name: /^Add series/ })).toBeNull()
  },
}

/** A series whose every upcoming date was cancelled is over: under Past, saying so, never "0 sessions (0 left)". */
export const SeriesAllCancelled: Story = {
  parameters: withUpcoming([onTime, ...yogaCancelled]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Coaching session')).toBeVisible()
    await expect(canvas.queryByText('Yoga')).toBeNull()
    await expect(canvas.getByRole('tab', { name: 'Upcoming 1' })).toBeVisible()
    const past = within(await openTab('Past'))
    const row = (await past.findByText('Yoga')).closest('li')!
    await expect(within(row).getByText('All upcoming dates cancelled')).toBeVisible()
    await expect(past.queryByText(/0 sessions|0 left/)).toBeNull()
    await userEvent.click(within(row).getByRole('button', { name: /^Dates/ }))
    await expect(within(row).getAllByText('Cancelled')).toHaveLength(3)
  },
}

/** A meeting already made shows at once, days or hours ahead: Join meeting and the link itself. */
export const JoinLink: Story = {
  parameters: withUpcoming([tomorrowSession]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = within((await canvas.findByText('Coaching session')).closest('li')!)
    await expect(
      card.getByRole('link', { name: /^Join meeting: Coaching session/ }),
    ).toHaveAttribute('href', 'https://zoom.us/j/81234567890')
    await expect(card.getByText('Join meeting')).toBeVisible()
    await expect(card.getByRole('link', { name: 'zoom.us/j/81234567890' })).toBeVisible()
    await expect(card.queryByText(/link shows here/)).toBeNull()
    await expect(card.getByText(/^Tomorrow · \d\d:00–\d\d:00 · Zurich time$/)).toBeVisible()
  },
}

/** A late cancellation is flagged and named as used; the request waits for the business. */
export const LateCancel: Story = {
  parameters: withUpcoming(
    [soon],
    http.post(`${S}/occurrences/cancel`, async (info) => {
      const sent = (await info.request.clone().json()) as { dry_run: boolean }
      if (!sent.dry_run) await delay(300)
      return cancelAnswer(info)
    }),
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pick(canvas, 'Strategy call', /^Cancel session Strategy call/)
    const dialog = body().getByRole('dialog', { name: 'Cancel Strategy call?' })
    await expect(within(dialog).getByText('Late')).toBeVisible()
    await expect(within(dialog).getByText('1 late cancellation')).toBeVisible()
    await expect(within(dialog).getByText(/Muster GmbH decides on it/)).toBeVisible()
    await expect(within(dialog).getByText('It counts as a used session.')).toBeVisible()
    await userEvent.type(within(dialog).getByLabelText(/^Reason/), 'Ill, sorry')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel 1 session' }))
    await expect(await within(dialog).findByRole('button', { name: 'Sending…' })).toBeDisabled()
    await waitFor(() => expect(body().queryByRole('dialog')).toBeNull())
    await expect(await body().findByText('1 request sent to Muster GmbH.')).toBeInTheDocument()
  },
}

/** On time: marked free, no warning, and the session is cancelled. */
export const OnTimeCancel: Story = {
  parameters: withUpcoming([onTime]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pick(canvas, 'Coaching session', /^Cancel session Coaching/)
    const dialog = body().getByRole('dialog')
    await expect(within(dialog).getByText('Free')).toBeVisible()
    await expect(within(dialog).getByText(/does not count as a used session/)).toBeVisible()
    await expect(within(dialog).queryByText(/late cancellation/)).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep session' }))
    await waitFor(() => expect(body().queryByRole('dialog')).toBeNull())
    await pick(canvas, 'Coaching session', /^Cancel session Coaching/)
    await userEvent.click(body().getByRole('button', { name: 'Holiday' }))
    await userEvent.click(body().getByRole('button', { name: 'Cancel 1 session' }))
    await expect(await body().findByText('1 session cancelled.')).toBeInTheDocument()
  },
}

/** Up to three times; sending needs at least one. */
export const Reschedule: Story = {
  parameters: withUpcoming([onTime]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pick(canvas, 'Coaching session', /^Reschedule /)
    const dialog = body().getByRole('dialog', { name: 'Reschedule Coaching session?' })
    const send = within(dialog).getByRole('button', { name: 'Send request' })
    await expect(send).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add another time' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add another time' }))
    await expect(within(dialog).queryByRole('button', { name: 'Add another time' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove time 3' }))
    await expect(within(dialog).getByRole('button', { name: 'Add another time' })).toBeVisible()
    await userEvent.type(within(dialog).getByLabelText('Time 1'), '2030-03-04T10:00')
    await expect(send).toBeEnabled()
    await userEvent.click(send)
    await waitFor(() => expect(body().queryByRole('dialog')).toBeNull())
    await expect(
      await body().findByText('Your request has been sent to Muster GmbH.'),
    ).toBeInTheDocument()
  },
}

/** An open request shows its state; a pending one can be withdrawn. */
export const OpenRequest: Story = {
  parameters: withUpcoming([
    { ...onTime, can_cancel: false, can_reschedule: false, request: request({ id: 'srq_open' }) },
  ]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('You asked to cancel this session. Waiting for Muster GmbH.'),
    ).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Actions for / })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Withdraw request' }))
    await expect(await body().findByText('Your request has been withdrawn.')).toBeInTheDocument()
  },
}

/** The business proposed another time: the client accepts or keeps the original. */
export const Proposal: Story = {
  parameters: withUpcoming([
    {
      ...onTime,
      can_cancel: false,
      can_reschedule: false,
      request: request({
        id: 'srq_prop',
        kind: 'reschedule',
        status: 'proposed',
        staff_proposal: new Date(Date.now() + 100 * hour).toISOString(),
      }),
    },
  ]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/^Muster GmbH proposes .* instead\.$/)).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Keep original time' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Accept new time' }))
    await expect(await body().findByText('The session has been moved.')).toBeInTheDocument()
  },
}

/** A booking waiting for confirmation: no cancel or move, it is withdrawn instead. */
export const PendingBooking: Story = {
  parameters: withUpcoming([
    {
      ...onTime,
      status: 'requested',
      can_cancel: false,
      can_reschedule: false,
      request: request({ id: 'srq_b', kind: 'booking' }),
    },
  ]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('Waiting for Muster GmbH to confirm your booking.'),
    ).toBeVisible()
    await expect(canvas.getAllByText('Waiting for confirmation')[0]).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Withdraw request' })).toBeVisible()
  },
}

/** Booking off: no Book button. */
export const BookingOff: Story = {
  parameters: withUpcoming(
    upcomingSessions,
    http.get(`${S}/booking`, () =>
      HttpResponse.json({ mode: 'staff', confirmation: 'auto', policy_text: '', event_types: [] }),
    ),
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Strategy call')
    await expect(canvas.queryByRole('link', { name: 'Book a session' })).toBeNull()
  },
}

export const Empty: Story = {
  parameters: withUpcoming([]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('No upcoming sessions')).toBeVisible()
    await openTab('Past')
    await expect(await canvas.findByText('No past sessions in the last 12 months.')).toBeVisible()
  },
}

export const Loading: Story = {
  parameters: {
    ...meta.parameters,
    msw: {
      handlers: [
        http.get(`${S}/occurrences`, async () => {
          await delay('infinite')
          return HttpResponse.json({ data: [] })
        }),
        ...handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(
        within(canvasElement).getAllByRole('status', { name: 'Loading sessions' }),
      ).toHaveLength(1),
    )
  },
}

export const ErrorState: Story = {
  parameters: {
    ...meta.parameters,
    msw: {
      handlers: [
        http.get(`${S}/occurrences`, () =>
          HttpResponse.json({ error: { code: 'internal', message: 'Down.' } }, { status: 500 }),
        ),
        ...handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const alerts = await within(canvasElement).findAllByRole('alert', {}, { timeout: 10000 })
    await expect(alerts[0]).toHaveTextContent('Your sessions couldn’t be loaded')
  },
}

import { Toaster } from '@helvetly/ui/components/sonner'
import { setCsrfToken } from '@helvetly/ui/lib/http'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import type { ClientSession } from '@/lib/scheduling'
import { portalHandlers, portalSession } from '@/mocks/portal'
import {
  germanUpcoming,
  oneOffSessions,
  request,
  schedulingHandlers,
  upcomingSessions,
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

/** Upcoming with the join link only within 24 h, deadlines in words, and past ones with their attendance. */
export const Filled: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Strategy call')).toBeVisible()
    await expect(canvas.getAllByRole('link', { name: /^Join/ })).toHaveLength(1)
    await expect(canvas.getAllByText(/^Free cancellation until/).length).toBeGreaterThan(0)
    await expect(canvas.getByText('The free cancellation period has ended')).toBeVisible()
    await expect(canvas.getAllByText(/· Zurich time$/).length).toBeGreaterThan(0)
    await expect(canvas.getByText('Moved')).toBeVisible()
    const past = canvas.getByRole('region', { name: 'Past' })
    await expect(await within(past).findByText('Attended')).toBeVisible()
    await expect(within(past).getByText('Cancelled late')).toBeVisible()
    await expect(within(past).getByText('Missed')).toBeVisible()
    // Past sessions have nothing to ask: the only buttons open a series' dates.
    await expect(
      within(past)
        .queryAllByRole('button')
        .every((button) => button.hasAttribute('aria-expanded')),
    ).toBe(true)
    await expect(canvas.getAllByRole('link', { name: /^Add to calendar: / })[0]).toHaveAttribute(
      'href',
      `${S}/occurrences/soc_soon/ics`,
    )
    await expect(await canvas.findByRole('link', { name: 'Book a session' })).toHaveAttribute(
      'href',
      '/book/',
    )
  },
}
export const FilledDark: Story = { ...Filled, parameters: { ...meta.parameters, dark: true } }

/** The filled page on a phone: one column, nothing wider than the screen. */
export const Phone: Story = {
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('Strategy call')
    await within(canvasElement).findAllByText('Attended')
    await waitFor(() =>
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
    )
  },
}

/** Ahead: how many sessions and when the next is, in the header. */
export const HeaderFigures: Story = {
  play: async ({ canvasElement }) => {
    const summary = await within(canvasElement).findByLabelText('Summary')
    await expect(summary.querySelector('[data-figure="upcoming"]')).not.toBeNull()
    await expect(within(summary).getByText('Next session')).toBeVisible()
  },
}

/** Past sessions are compact rows of one card, each with how it went and nothing to ask. */
export const PastSessions: Story = {
  play: async () => {
    const past = within(document.body).getByRole('region', { name: 'Past' })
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

const upcomingRegion = () => within(document.body).getByRole('region', { name: 'Upcoming' })
const seriesCard = async (region: HTMLElement) =>
  waitFor(() => {
    const card = region.querySelector<HTMLElement>('[data-series-card="sev_german"]')
    if (!card) throw new Error('no series card yet')
    return card
  })

/** 53 upcoming dates of a weekly series are one card: the rule, its span and counts, the cancellation rule. */
export const SeriesCollapsed: Story = {
  play: async () => {
    const upcoming = upcomingRegion()
    const card = await seriesCard(upcoming)
    await expect(upcoming.querySelectorAll('[data-series-card]')).toHaveLength(1)
    // Three one-off cards and the series' one.
    await expect(upcoming.querySelector('ul')!.children).toHaveLength(oneOffSessions.length + 1)
    await expect(within(upcoming).getAllByText('German lessons')).toHaveLength(1)
    const inCard = within(card)
    await expect(
      inCard.getByText(/^Every \p{L}+, \d\d:\d\d–\d\d:\d\d · Zurich time$/u),
    ).toBeVisible()
    await expect(inCard.getByText(/^from .+ · 57 sessions \(52 left\)$/)).toBeVisible()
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
    await expect(inCard.getByText(/^Next: /)).toBeVisible()
    // The dates stay folded: no per-date actions until asked.
    await expect(inCard.queryByRole('button', { name: /^Actions for / })).toBeNull()
  },
}

/** Expanded: the next five dates with the cancelled and the moved one marked, then all of them. */
export const SeriesExpanded: Story = {
  play: async () => {
    const card = within(await seriesCard(upcomingRegion()))
    const toggle = card.getByRole('button', { name: /^Upcoming dates/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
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

/** One date of a series is cancelled from its "…" menu; the others are untouched. */
export const SeriesCancelOneDate: Story = {
  play: async () => {
    const card = within(await seriesCard(upcomingRegion()))
    await userEvent.click(card.getByRole('button', { name: /^Upcoming dates/ }))
    const [first] = card.getAllByRole('button', { name: /^Actions for / })
    await userEvent.click(first!)
    const menu = await body().findByRole('menu')
    await expect(
      within(menu).getByRole('menuitem', { name: 'Add this date to calendar' }),
    ).toHaveAttribute('href', `${S}/occurrences/soc_german_5/ics`)
    await expect(within(menu).getByRole('menuitem', { name: 'Reschedule' })).toBeVisible()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Cancel this session' }))
    const dialog = await body().findByRole('dialog', { name: 'Cancel German lessons?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel session' }))
    await expect(await body().findByText('German lessons is cancelled.')).toBeInTheDocument()
  },
}

/** The past dates of a series are one card too, each date with its attendance and nothing to ask. */
export const SeriesPast: Story = {
  play: async () => {
    const past = within(document.body).getByRole('region', { name: 'Past' })
    const card = within(await seriesCard(past))
    await userEvent.click(card.getByRole('button', { name: /^Dates/ }))
    const dates = card.getByRole('list', { name: 'German lessons' })
    await expect(within(dates).getAllByText('Attended')).toHaveLength(5)
    await expect(card.queryByRole('button', { name: /^Actions for / })).toBeNull()
    await expect(card.queryByRole('link', { name: /^Add series/ })).toBeNull()
  },
}

/** A late cancellation names the consequence, and the request waits for the business. */
export const LateCancel: Story = {
  parameters: withUpcoming(
    [soon],
    http.post(`${S}/occurrences/:id/cancel-request`, async () => {
      await delay(300)
      return HttpResponse.json({ data: request({ id: 'srq_1', late: true }) }, { status: 201 })
    }),
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pick(canvas, 'Strategy call', /^Cancel session Strategy call/)
    const dialog = body().getByRole('dialog', { name: 'Cancel Strategy call?' })
    await expect(within(dialog).getByText(/decides on your request/)).toBeVisible()
    await expect(within(dialog).getByText('This counts as a used session.')).toBeVisible()
    await userEvent.type(within(dialog).getByLabelText('Note'), 'Ill, sorry')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel session' }))
    await expect(await within(dialog).findByRole('button', { name: 'Sending…' })).toBeDisabled()
    await waitFor(() => expect(body().queryByRole('dialog')).toBeNull())
    await expect(
      await body().findByText('Your request has been sent to Muster GmbH.'),
    ).toBeInTheDocument()
  },
}

/** On time: no warning, and the auto-approved cancellation says the session is cancelled. */
export const OnTimeCancel: Story = {
  parameters: withUpcoming([onTime]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await pick(canvas, 'Coaching session', /^Cancel session Coaching/)
    const dialog = body().getByRole('dialog')
    await expect(within(dialog).getByText(/within the free cancellation period/)).toBeVisible()
    await expect(within(dialog).queryByText('This counts as a used session.')).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep session' }))
    await waitFor(() => expect(body().queryByRole('dialog')).toBeNull())
    await pick(canvas, 'Coaching session', /^Cancel session Coaching/)
    await userEvent.click(await body().findByRole('button', { name: 'Cancel session' }))
    await expect(await body().findByText('Coaching session is cancelled.')).toBeInTheDocument()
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
    // The past list is its own request: wait for it too.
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
      ).toHaveLength(2),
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

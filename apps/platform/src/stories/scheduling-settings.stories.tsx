import { SidebarInset, SidebarProvider } from '@helvetly/ui/components/sidebar'
import { Toaster } from '@helvetly/ui/components/sonner'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { getRouter } from '@storybook/nextjs-vite/navigation.mock'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { billingFixture } from '@/components/billing/billing-fixture'
import { Calendars } from '@/components/scheduling/settings/calendars'
import { SchedulingSettingsPage } from '@/components/scheduling/settings/scheduling-settings'
import {
  googleConnection,
  resetSchedulingSettings,
  sampleEventType,
  savedEventTypes,
  savedHours,
  savedSettings,
  schedulingCalls,
  schedulingSettingsHandlers,
} from '@/mocks/scheduling-settings'

const session = (role: string) => ({
  user: { id: 'usr_story', email: 'anna@example.com', name: 'Anna Muster', avatar_url: null },
  workspace: { id: 'wrk_story', name: 'Muster AG', timezone: 'Europe/Zurich' },
  role,
  scopes: role === 'member' ? ['read:*'] : ['*:*'],
  onboarded: true,
  csrf_token: 'storybook-only',
})

const page = (role: string) => ({
  msw: {
    handlers: [
      http.get('/api/v1/session', () => HttpResponse.json(session(role))),
      http.get('/api/v1/members', () =>
        HttpResponse.json({
          data: [
            {
              user_id: 'usr_story',
              name: 'Anna Muster',
              email: 'anna@example.com',
              role: 'owner',
              scopes: ['*:*'],
              joined_at: '2026-01-05T09:00:00Z',
              last_active_at: null,
              is_you: true,
            },
          ],
        }),
      ),
      ...schedulingSettingsHandlers,
    ],
  },
})

const Shell = ({ children }: { children: ReactNode }) => (
  <SidebarProvider>
    <SidebarInset>{children}</SidebarInset>
  </SidebarProvider>
)

// The colours Google gives these calendars; one without a colour gets the neutral dot.
const PROVIDER_COLOURS: Record<string, string> = {
  primary: '#4285f4',
  team: '#33b679',
  holidays: '#f6bf26',
}
const colouredGoogle = {
  ...googleConnection,
  calendars: googleConnection.calendars.map((calendar) => ({
    ...calendar,
    color: PROVIDER_COLOURS[calendar.id] ?? null,
  })),
}

const meta = {
  title: 'Scheduling/Settings',
  parameters: {
    layout: 'fullscreen',
    ownMain: true,
    nextjs: { navigation: { pathname: '/settings/scheduling/' } },
  },
  beforeEach: () => resetSchedulingSettings(),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>
const body = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)

/** The one summary of the policy, under the window: amber while it is strict for clients, blue otherwise. */
const summary = (canvasElement: HTMLElement) =>
  waitFor(() => {
    const callout = canvasElement.querySelector<HTMLElement>(
      '#scheduling-policy [data-slot="callout"]',
    )
    if (!callout) throw new Error('No policy summary yet')
    return callout
  })

/** Owners and admins edit; the summary follows every switch before saving. */
export const PolicySummary: Story = {
  parameters: page('owner'),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const callout = await summary(canvasElement)
    // Late cancellations and no-shows both count by default: strict.
    await expect(callout).toHaveAttribute('data-tone', 'warning')
    await expect(callout).toHaveTextContent(
      'Free cancellation up to 24 hours before the session. A later cancellation counts as used.',
    )
    // The window is described once: no second sentence under the field.
    await expect(canvas.getAllByText(/Free cancellation up to/)).toHaveLength(1)

    await userEvent.click(canvas.getByRole('switch', { name: 'Late cancellations count as used' }))
    await expect(callout).toHaveTextContent('A later cancellation is still free.')
    await expect(callout).toHaveAttribute('data-tone', 'info')

    // New workspaces move a cancelled session of a series to its end; just cancelling drops it from the summary.
    const moveToEnd = canvas.getByRole('radio', { name: 'Move it to the end of the series' })
    await expect(moveToEnd).toBeChecked()
    await expect(callout).toHaveTextContent(
      'A cancelled session of a series moves to the end of the series.',
    )
    await userEvent.click(canvas.getByRole('radio', { name: 'Just cancel it' }))
    await expect(moveToEnd).not.toBeChecked()
    await expect(callout).not.toHaveTextContent(/end of the series/)
    await userEvent.click(moveToEnd)

    await userEvent.click(canvas.getByRole('button', { name: 'Advanced' }))
    await userEvent.selectOptions(
      canvas.getByRole('combobox', { name: 'Deadline' }),
      'By a time on the days before',
    )
    await expect(callout).toHaveAttribute('data-tone', 'warning')
    await expect(callout).toHaveTextContent(
      'Free cancellation until 14:00 on the business day before the session.',
    )
  },
}

/** The notice is a whole number in hours or days; switching the unit converts it, and the summary keeps the unit. */
export const NoticeHoursOrDays: Story = {
  parameters: page('owner'),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const amount = await canvas.findByRole('textbox', { name: 'Free cancellation until' })
    const unit = canvas.getByRole('combobox', { name: 'Unit' })
    // 24 hours stays 24 hours, never "1 day".
    await expect(amount).toHaveValue('24')
    await expect(unit).toHaveValue('hours')
    const callout = await summary(canvasElement)

    await userEvent.clear(amount)
    await userEvent.type(amount, '48')
    await expect(callout).toHaveTextContent('Free cancellation up to 48 hours before the session.')
    await userEvent.selectOptions(unit, 'days')
    await expect(amount).toHaveValue('2')
    await expect(callout).toHaveTextContent('Free cancellation up to 2 days before the session.')
    await userEvent.selectOptions(unit, 'hours')
    await expect(amount).toHaveValue('48')

    await userEvent.clear(amount)
    await userEvent.type(amount, '0')
    await expect(
      canvas.getByText('No notice: clients can cancel free of charge until the session starts.'),
    ).toBeVisible()
    await expect(callout).toHaveTextContent('Free cancellation until the session starts.')

    await userEvent.clear(amount)
    await userEvent.type(amount, '36')
    const policy = within(
      canvasElement.querySelector<HTMLElement>('#scheduling-policy') ?? canvasElement,
    )
    await userEvent.click(policy.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(schedulingCalls()).toContain('PUT /scheduling/settings'))
    // Saved as 2160 minutes, which loads again as 36 hours (not whole days).
    await waitFor(() =>
      expect(canvas.getByRole('textbox', { name: 'Free cancellation until' })).toHaveValue('36'),
    )
  },
}

/** Below 0 or above 14 days is refused at once, worded under the field, and never sent. */
export const NoticeValidation: Story = {
  parameters: page('owner'),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const amount = await canvas.findByRole('textbox', { name: 'Free cancellation until' })
    const error = 'Enter a whole number from 0 hours to 14 days.'
    await userEvent.clear(amount)
    await userEvent.type(amount, '-1')
    await expect(await canvas.findByText(error)).toBeVisible()
    await expect(amount).toHaveAttribute('aria-invalid', 'true')

    await userEvent.selectOptions(canvas.getByRole('combobox', { name: 'Unit' }), 'days')
    await userEvent.clear(amount)
    await userEvent.type(amount, '15')
    await expect(canvas.getByText(error)).toBeVisible()
    const policy = within(
      canvasElement.querySelector<HTMLElement>('#scheduling-policy') ?? canvasElement,
    )
    await userEvent.click(policy.getByRole('button', { name: 'Save' }))
    await expect(schedulingCalls()).not.toContain('PUT /scheduling/settings')

    await userEvent.clear(amount)
    await userEvent.type(amount, '14')
    await expect(canvas.queryByText(error)).not.toBeInTheDocument()
  },
}

/** The API's own refusal of the window (422 with fields."cancel_deadline.rule.notice_minutes") shows under the field. */
export const NoticeRefusedByServer: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put('/api/v1/scheduling/settings', () =>
          HttpResponse.json(
            {
              error: {
                code: 'validation_failed',
                message: 'Check the fields.',
                details: {
                  fields: {
                    'cancel_deadline.rule.notice_minutes': 'Enter between 0 minutes and 14 days.',
                  },
                },
              },
            },
            { status: 422 },
          ),
        ),
        ...page('owner').msw.handlers,
      ],
    },
  },
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const amount = await canvas.findByRole('textbox', { name: 'Free cancellation until' })
    await userEvent.clear(amount)
    await userEvent.type(amount, '12')
    const policy = within(
      canvasElement.querySelector<HTMLElement>('#scheduling-policy') ?? canvasElement,
    )
    await userEvent.click(policy.getByRole('button', { name: 'Save' }))
    await expect(await canvas.findByText('Enter between 0 minutes and 14 days.')).toBeVisible()
  },
}

/**
 * Advanced stays closed for a plain notice. Opened, it offers the kind of deadline (the week before here, which
 * replaces the notice field), a deadline of its own for weekend sessions and skipping holidays; the summary words
 * it as the portal will, and it is saved as one policy.
 */
export const AdvancedDeadline: Story = {
  parameters: page('owner'),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const callout = await summary(canvasElement)
    const advanced = canvas.getByRole('button', { name: 'Advanced' })
    await expect(advanced).toHaveAttribute('aria-expanded', 'false')
    await expect(canvas.queryByRole('combobox', { name: 'Deadline' })).not.toBeInTheDocument()

    await userEvent.click(advanced)
    await expect(advanced).toHaveAttribute('aria-expanded', 'true')
    const kind = canvas.getByRole('combobox', { name: 'Deadline' })
    await expect(kind).toHaveValue('notice')
    // Holidays only matter once a deadline falls on a day.
    await expect(
      canvas.queryByRole('switch', { name: 'Skip holidays and days off' }),
    ).not.toBeInTheDocument()

    await userEvent.selectOptions(kind, 'By the end of the week before')
    await expect(
      canvas.queryByRole('textbox', { name: 'Free cancellation until' }),
    ).not.toBeInTheDocument()
    await expect(canvas.getByRole('combobox', { name: 'Day of the week before' })).toHaveValue('5')
    await expect(canvas.getByRole('combobox', { name: 'Time' })).toHaveValue('18:00')
    await expect(callout).toHaveTextContent(
      'Free cancellation until Friday 18:00 of the week before. Holidays and days off don’t count for the deadline.',
    )
    await expect(callout).toHaveAttribute('data-tone', 'warning')
    await expect(canvas.getByRole('switch', { name: 'Skip holidays and days off' })).toBeChecked()

    await userEvent.click(
      canvas.getByRole('switch', { name: 'Different deadline for weekend sessions' }),
    )
    await userEvent.selectOptions(
      canvas.getByRole('combobox', { name: 'Weekend deadline' }),
      'By the end of the month before',
    )
    await expect(callout).toHaveTextContent(
      'Sessions on weekdays: free cancellation until Friday 18:00 of the week before. Sessions on weekends: free cancellation until the last day of the month before, 24:00.',
    )

    const policy = within(
      canvasElement.querySelector<HTMLElement>('#scheduling-policy') ?? canvasElement,
    )
    await userEvent.click(policy.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(savedSettings().cancel_deadline).toMatchObject({
        rule: { kind: 'week', notice_minutes: 0, time: '18:00', weekday: 5 },
        weekend: { kind: 'month', notice_minutes: 0, time: '24:00', day: 0 },
        skip_holidays: true,
      }),
    )
    // Loaded again from what was saved, Advanced opens by itself.
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Advanced' })).toHaveAttribute(
        'aria-expanded',
        'true',
      ),
    )
    await expect(canvas.getByRole('combobox', { name: 'Weekend deadline' })).toHaveValue('month')
  },
}

/** A saved policy that uses more than a notice opens Advanced, and a bad time from the server shows on its field. */
export const AdvancedDeadlineSaved: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put('/api/v1/scheduling/settings', () =>
          HttpResponse.json(
            {
              error: {
                code: 'validation_failed',
                message: 'Check the fields.',
                details: {
                  fields: { 'cancel_deadline.rule.time': 'Enter a time from 00:00 to 24:00.' },
                },
              },
            },
            { status: 422 },
          ),
        ),
        ...page('owner').msw.handlers,
      ],
    },
  },
  beforeEach: () =>
    resetSchedulingSettings({
      settings: {
        cancel_deadline: {
          rule: {
            kind: 'month',
            notice_minutes: 0,
            notice_unit: '',
            time: '12:00',
            days: null,
            weekday: 0,
            day: 20,
          },
          weekend: null,
          skip_holidays: false,
        },
      },
    }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const callout = await summary(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Advanced' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(canvas.getByRole('combobox', { name: 'Deadline' })).toHaveValue('month')
    await expect(canvas.getByRole('combobox', { name: 'Day of the month before' })).toHaveValue(
      '20',
    )
    await expect(callout).toHaveTextContent(
      'Free cancellation until the 20th of the month before, 12:00.',
    )
    await expect(callout).not.toHaveTextContent('Holidays')
    await userEvent.selectOptions(
      canvas.getByRole('combobox', { name: 'Day of the month before' }),
      'Last day',
    )
    await expect(callout).toHaveTextContent(
      'Free cancellation until the last day of the month before, 12:00.',
    )
    const policy = within(
      canvasElement.querySelector<HTMLElement>('#scheduling-policy') ?? canvasElement,
    )
    await userEvent.click(policy.getByRole('button', { name: 'Save' }))
    await expect(await canvas.findByText('Enter a time from 00:00 to 24:00.')).toBeVisible()
    await expect(canvas.getByRole('combobox', { name: 'Time' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  },
}

/** Everyone else reads the workspace's settings but cannot change them; their own calendars, feed and hours come first and stay theirs to edit. */
export const ReadOnlyForMembers: Story = {
  parameters: page('member'),
  beforeEach: () => resetSchedulingSettings({ providers: ['google'] }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/only owners and admins change them/)).toBeVisible()
    await expect(
      canvas.getByRole('switch', { name: 'Late cancellations count as used' }),
    ).toBeDisabled()
    const regions = canvas.getAllByRole('region')
    await expect(regions[0]).toHaveAccessibleName('Your calendars')
    await expect(await canvas.findByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      '/api/v1/scheduling/calendars/google/connect',
    )
    await userEvent.click(await canvas.findByRole('button', { name: 'Create feed' }))
    await expect(await canvas.findByRole('textbox', { name: 'Feed address' })).toBeVisible()
  },
}

/** The provider's redirect lands here (`?calendar=connected`): a toast says so and the address is cleaned. */
export const CalendarConnectedToast: Story = {
  parameters: page('owner'),
  beforeEach: () => {
    resetSchedulingSettings({ providers: ['google'], connections: [googleConnection] })
    const url = new URL(window.location.href)
    url.searchParams.set('calendar', 'connected')
    window.history.replaceState(null, '', url)
  },
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
      <Toaster />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    await expect(await body(canvasElement).findByText('Calendar connected.')).toBeInTheDocument()
    await expect(new URLSearchParams(window.location.search).get('calendar')).toBeNull()
  },
}

/** Zoom offered, not connected: Connect opens Zoom in a window of its own. */
export const ZoomNotConnected: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: ['google'] }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = (await canvas.findByText('Zoom')).closest('li')
    if (!row) throw new Error('No Zoom row')
    await expect(within(row).getByText('Not connected')).toBeVisible()
    const original = window.open
    const open = fn(() => window)
    window.open = open
    try {
      await userEvent.click(within(row).getByRole('button', { name: 'Connect' }))
      await expect(open).toHaveBeenCalledWith(
        '/api/v1/scheduling/zoom/connect?popup=1',
        'helvetly-zoom',
        expect.stringContaining('popup'),
      )
    } finally {
      window.open = original
    }
  },
}

/** Zoom connected: the account is shown, and Disconnect forgets it at once. */
export const ZoomConnected: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({
      providers: ['google'],
      zoom: { connection: { account_email: 'anna@zoom.example', status: 'active' } },
    }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
      <Toaster />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = (await canvas.findByText('anna@zoom.example')).closest('li')
    if (!row) throw new Error('No Zoom row')
    // Asked first; keeping it changes nothing
    await userEvent.click(within(row).getByRole('button', { name: 'Disconnect' }))
    let dialog = await body(canvasElement).findByRole('dialog', { name: 'Disconnect Zoom?' })
    await expect(
      within(dialog).getByText(
        'Meetings already made keep working; new Zoom sessions need it connected again.',
      ),
    ).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await expect(schedulingCalls()).not.toContain('DELETE /scheduling/zoom')
    await userEvent.click(within(row).getByRole('button', { name: 'Disconnect' }))
    dialog = await body(canvasElement).findByRole('dialog', { name: 'Disconnect Zoom?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
    await expect(
      await body(canvasElement).findByText(
        'Zoom disconnected. Meetings already made keep working.',
      ),
    ).toBeInTheDocument()
    await expect(schedulingCalls()).toContain('DELETE /scheduling/zoom')
    await expect(await within(row).findByRole('button', { name: 'Connect' })).toBeVisible()
  },
}

export const ZoomConnectedDark: Story = {
  ...ZoomConnected,
  parameters: { ...page('owner'), dark: true },
}

/** Zoom withdrew access: the row says so and offers to reconnect. */
export const ZoomRevoked: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({
      providers: ['google'],
      zoom: { connection: { account_email: 'anna@zoom.example', status: 'revoked' } },
    }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('Access was withdrawn. Reconnect to make Zoom meetings.'),
    ).toBeVisible()
    await expect(canvas.getAllByRole('button', { name: 'Reconnect' }).length).toBeGreaterThan(0)
  },
}

/** Zoom's redirect lands here (`?zoom_error=already_connected`): the reason shows as a toast. */
export const ZoomOtherAccountToast: Story = {
  parameters: page('owner'),
  beforeEach: () => {
    resetSchedulingSettings({ providers: ['google'] })
    const url = new URL(window.location.href)
    url.searchParams.set('zoom_error', 'already_connected')
    window.history.replaceState(null, '', url)
  },
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
      <Toaster />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    await expect(
      await body(canvasElement).findByText(
        'Another Zoom account is connected. Disconnect it first.',
      ),
    ).toBeInTheDocument()
    await expect(new URLSearchParams(window.location.search).get('zoom_error')).toBeNull()
  },
}

/** An installation without Zoom keys: no Zoom row. */
export const ZoomHiddenWhenNotConfigured: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: ['google'], zoom: null }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Google Calendar')).toBeVisible()
    await expect(canvas.queryByText('Zoom')).not.toBeInTheDocument()
  },
}

/** The holiday suggestion adds the canton's days to the list. */
export const HolidaySuggestion: Story = {
  beforeEach: () => resetSchedulingSettings({ defaultCanton: 'ZH' }),
  parameters: page('owner'),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const holidays = await holidaysOf(canvasElement)
    await expect(holidays.getByRole('button', { name: 'Public holidays ZH' })).toBeVisible()
    await userEvent.click(holidays.getByRole('button', { name: /^Suggest \d{4} holidays/ }))
    await expect(await holidays.findByText('Swiss National Day')).toBeVisible()
    await expect(schedulingCalls()).toContainEqual(expect.stringMatching(/&canton=ZH$/))
  },
}

export const HolidayRegionOverride: Story = {
  beforeEach: () => resetSchedulingSettings({ defaultCanton: 'ZH' }),
  render: HolidaySuggestion.render,
  play: async ({ canvasElement }) => {
    // The section re-renders as the settings load and the choice changes: each step finds it again, as a region
    // found earlier may be detached by then (its queries then fail in dom-accessibility-api).
    await userEvent.click(await holidaysButton(canvasElement, 'Public holidays ZH'))
    await userEvent.click(
      await body(canvasElement).findByRole('option', { name: 'Federal holidays only' }),
    )
    await userEvent.click(await holidaysButton(canvasElement, 'Save'))
    await waitFor(() => expect(schedulingCalls()).toContain('PUT /scheduling/holidays'))
    await waitFor(() =>
      expect(within(canvasElement).queryByRole('button', { name: /^Save$/ })).toBeNull(),
    )
    await expect(await holidaysButton(canvasElement, /Public holidays Federal/)).toBeVisible()
  },
}

const holidaysOf = async (canvasElement: HTMLElement) =>
  within(await within(canvasElement).findByRole('region', { name: 'Holidays and days off' }))

/** A button of the holidays section, found again on each try: a re-render may detach the one found before. */
const holidaysButton = (canvasElement: HTMLElement, name: string | RegExp) =>
  waitFor(async () => (await holidaysOf(canvasElement)).getByRole('button', { name }))

/** No days off: one quiet line inside the card, the canton select and suggestion above it. */
export const HolidaysEmpty: Story = {
  parameters: page('owner'),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const holidays = await holidaysOf(canvasElement)
    await expect(await holidays.findByText(/^No days off yet\./)).toBeVisible()
    await expect(holidays.getByRole('button', { name: /Public holidays/ })).toBeVisible()
    await expect(holidays.getByRole('button', { name: /^Suggest \d{4} holidays$/ })).toBeVisible()
  },
}

/** Saved days grouped by year; suggested ones carry a "Public holiday" badge. */
export const HolidaysWithDays: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({
      holidays: [
        { date: '2025-12-31', name: 'Year-end closing' },
        { date: '2026-12-24', name: 'Company outing' },
      ],
    }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const holidays = await holidaysOf(canvasElement)
    await expect(await holidays.findByText('Company outing')).toBeVisible()
    await expect(holidays.getByRole('region', { name: '2025' })).toBeVisible()
    await expect(holidays.queryByText('Public holiday')).toBeNull()
    await userEvent.click(holidays.getByRole('button', { name: /^Suggest \d{4} holidays$/ }))
    await expect(await holidays.findByText('Swiss National Day')).toBeVisible()
    await expect(holidays.getAllByText('Public holiday')).toHaveLength(3)
  },
}

/** "Add day off" opens an inline row: Escape cancels, Enter adds, Save stores the list. */
export const HolidayAdd: Story = {
  parameters: page('owner'),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const holidays = await holidaysOf(canvasElement)
    await userEvent.click(await holidays.findByRole('button', { name: 'Add day off' }))
    await userEvent.keyboard('{Escape}')
    await expect(holidays.queryByRole('textbox', { name: 'Name' })).toBeNull()
    await userEvent.click(holidays.getByRole('button', { name: 'Add day off' }))
    const name = holidays.getByRole('textbox', { name: 'Name' })
    await userEvent.type(name, 'Company outing{Enter}')
    await expect(await holidays.findByRole('alert')).toHaveTextContent('Pick a date.')
    await userEvent.type(holidays.getByLabelText('Date'), '2027-06-18')
    await userEvent.click(name)
    await userEvent.keyboard('{Enter}')
    await expect(await holidays.findByText('Company outing')).toBeVisible()
    await expect(holidays.queryByRole('textbox', { name: 'Name' })).toBeNull()
    await userEvent.click(holidays.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(schedulingCalls()).toContain('PUT /scheduling/holidays'))
  },
}

/** Each day's remove button takes it off the list until the section is saved. */
export const HolidayRemove: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({ holidays: [{ date: '2026-12-24', name: 'Company outing' }] }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const holidays = await holidaysOf(canvasElement)
    await userEvent.click(await holidays.findByRole('button', { name: 'Remove Company outing' }))
    await expect(await holidays.findByText(/^No days off yet\./)).toBeVisible()
    await userEvent.click(holidays.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(schedulingCalls()).toContain('PUT /scheduling/holidays'))
  },
}

/** An event type is made in a drawer and listed afterwards. */
export const EventTypeDrawer: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ eventTypes: [sampleEventType] }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Intro call')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'New event type' }))
    const drawer = body(canvasElement)
    await userEvent.click(await drawer.findByRole('button', { name: 'Save event type' }))
    await expect(await drawer.findByText('Enter a name.')).toBeVisible()
    await userEvent.type(drawer.getByRole('textbox', { name: 'Name' }), 'Follow-up')
    await userEvent.click(drawer.getByRole('button', { name: 'Save event type' }))
    await waitFor(() => expect(canvas.getByText('Follow-up')).toBeVisible())
  },
}

/** Editing an event type: a live summary under the title, duration chips, location cards, booking rules. */
export const EventTypeDrawerEdit: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ eventTypes: [sampleEventType] }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit Intro call' }))
    const drawer = within(
      await body(canvasElement).findByRole('dialog', { name: 'Edit event type' }),
    )
    await expect(
      drawer.getByText('30 minutes · Online · bookable 12 hours–60 days ahead'),
    ).toBeVisible()
    await expect(drawer.getByRole('radio', { name: '30 min' })).toBeChecked()
    await userEvent.click(drawer.getByRole('radio', { name: 'In person' }))
    await expect(drawer.getByRole('textbox', { name: 'Location' })).toBeVisible()
    await userEvent.click(drawer.getByRole('radio', { name: 'Online' }))
    await userEvent.click(drawer.getByRole('radio', { name: 'Custom…' }))
    const minutes = drawer.getByRole('textbox', { name: 'Duration in minutes' })
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '50')
    await expect(
      drawer.getByText('50 minutes · Online · bookable 12 hours–60 days ahead'),
    ).toBeVisible()
    await userEvent.click(drawer.getByRole('switch', { name: /Clients can book it/ }))
    await expect(drawer.getByText('50 minutes · Online · not bookable by clients')).toBeVisible()
    await userEvent.click(drawer.getByRole('switch', { name: /Clients can book it/ }))
    await userEvent.clear(minutes)
    await userEvent.type(minutes, '30')
    await userEvent.click(drawer.getByRole('radio', { name: '30 min' }))
  },
}

/**
 * An event type follows the workspace's cancellation deadline, worded under the choice, until it gets its own: the
 * same fields as the workspace's, starting from them. Back on the default it saves null.
 */
export const EventTypeDeadlineOverride: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ eventTypes: [sampleEventType] }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit Intro call' }))
    const drawer = within(
      await body(canvasElement).findByRole('dialog', { name: 'Edit event type' }),
    )
    const workspace = drawer.getByRole('radio', { name: 'Workspace default' })
    await expect(workspace).toBeChecked()
    await expect(
      drawer.getByText('Free cancellation up to 24 hours before the session.'),
    ).toBeVisible()
    await expect(
      drawer.queryByRole('textbox', { name: 'Free cancellation until' }),
    ).not.toBeInTheDocument()

    await userEvent.click(drawer.getByRole('radio', { name: 'Custom' }))
    const amount = drawer.getByRole('textbox', { name: 'Free cancellation until' })
    await expect(amount).toHaveValue('24')
    await userEvent.click(drawer.getByRole('button', { name: 'Advanced' }))
    await userEvent.selectOptions(
      drawer.getByRole('combobox', { name: 'Deadline' }),
      'By the end of the week before',
    )
    await userEvent.selectOptions(
      drawer.getByRole('combobox', { name: 'Day of the week before' }),
      'Thursday',
    )
    await userEvent.click(drawer.getByRole('button', { name: 'Save event type' }))
    await waitFor(() =>
      expect(savedEventTypes()[0]?.cancel_deadline).toMatchObject({
        rule: { kind: 'week', weekday: 4, time: '18:00' },
        weekend: null,
      }),
    )

    await userEvent.click(await canvas.findByRole('button', { name: 'Edit Intro call' }))
    const again = within(
      await body(canvasElement).findByRole('dialog', { name: 'Edit event type' }),
    )
    await expect(again.getByRole('radio', { name: 'Custom' })).toBeChecked()
    await expect(again.getByRole('combobox', { name: 'Deadline' })).toHaveValue('week')
    await userEvent.click(again.getByRole('radio', { name: 'Workspace default' }))
    await userEvent.click(again.getByRole('button', { name: 'Save event type' }))
    await waitFor(() => expect(savedEventTypes()[0]?.cancel_deadline).toBeNull())
  },
}

export const EventTypeDrawerEditPhone: Story = {
  ...EventTypeDrawerEdit,
  parameters: {
    ...page('owner'),
    viewport: {
      options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } },
    },
  },
  globals: { viewport: { value: 'phone' } },
}

/** Your calendars: the connected one as a card (status, Sync now, ⋯ with Disconnect); the rest as rows to connect. */
export const YourCalendars: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({
      providers: ['google', 'microsoft'],
      connections: [colouredGoogle],
    }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect((await canvas.findAllByText('anna@muster.ch'))[0]).toBeVisible()
    await expect(canvas.getByText('Synced 2 minutes ago')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      '/api/v1/scheduling/calendars/microsoft/connect',
    )
    await userEvent.click(canvas.getByRole('button', { name: 'Sync now' }))
    await waitFor(() =>
      expect(schedulingCalls()).toContain('POST /scheduling/calendars/cal_google/sync'),
    )
    // the import is done when it answers: the card says so at once
    await expect(await canvas.findByText('Synced now')).toBeVisible()
    // Long calendar names are cut, each calendar shows its own colour.
    await expect(
      canvasElement.querySelectorAll('[data-slot="calendar-dot"]').length,
    ).toBeGreaterThan(3)
    await expect(canvas.getByText('Primary')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'More for Google Calendar' }))
    await userEvent.click(await body(canvasElement).findByRole('menuitem', { name: 'Disconnect' }))
    await userEvent.click(
      await body(canvasElement).findByRole('button', { name: 'Disconnect, keep the events' }),
    )
    await waitFor(() =>
      expect(schedulingCalls()).toContain(
        'DELETE /scheduling/calendars/cal_google?keep_events=true',
      ),
    )
  },
}

/** Per imported calendar, the owner lets other members see the events' details; the tip says what they see. */
export const ShareEventDetails: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({ providers: ['google'], connections: [colouredGoogle] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Let other members see event details')).toBeVisible()
    // Only the imported calendar is offered, off by default.
    const share = canvas.getByRole('switch', {
      name: 'Let other members see event details of anna@muster.ch',
    })
    const group = within(canvas.getByRole('group', { name: /Let other members see event details/ }))
    await expect(group.getAllByRole('switch')).toHaveLength(1)
    await expect(share).not.toBeChecked()
    await userEvent.hover(
      canvas.getByRole('button', { name: /Let other members see event details$/ }),
    )
    await expect(
      (await body(canvasElement).findAllByText(/Other members see only “Busy”/))[0],
    ).toBeInTheDocument()
    await userEvent.unhover(
      canvas.getByRole('button', { name: /Let other members see event details$/ }),
    )
    await userEvent.click(share)
    await waitFor(() =>
      expect(schedulingCalls()).toContain('PATCH /scheduling/calendars/cal_google'),
    )
    await waitFor(() => expect(share).toBeChecked())
  },
}

/** Only Google is configured here, so Outlook has no button. */
export const ConnectOffersConfiguredProviders: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: ['microsoft'] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      '/api/v1/scheduling/calendars/microsoft/connect',
    )
    await expect(canvas.queryByText('Google Calendar')).toBeNull()
    // The provider's own logo, not a generic calendar icon.
    await expect(
      canvasElement.querySelector('[data-slot="row-icon"] svg[data-mark="microsoft"]'),
    ).not.toBeNull()
  },
}

/** On Free, sessions work; Google and Microsoft calendars and the iCal feed come with a paid plan, under one callout. */
export const CalendarSyncNotOnFree: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/billing', () => HttpResponse.json({ data: billingFixture() })),
        ...page('owner').msw.handlers,
      ],
    },
  },
  beforeEach: () => resetSchedulingSettings({ providers: ['google'] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText(/Calendar sync and your iCal feed come with the/),
    ).toBeVisible()
    await expect(canvas.getByText('Basic', { selector: 'strong' })).toBeVisible()
    await expect(canvas.getAllByText(/come with the/)).toHaveLength(1)
    await expect(await canvas.findByRole('button', { name: 'Create feed' })).toBeDisabled()
    await expect(canvas.getByRole('link', { name: 'Compare plans' })).toHaveAttribute(
      'href',
      '/settings/billing/plans/',
    )
    // Google Calendar and Zoom: both come with the plan.
    const connects = canvas.getAllByRole('button', { name: 'Connect' })
    await expect(connects.map((connect) => connect.hasAttribute('disabled'))).toEqual([true, true])
    await expect(canvas.queryByRole('link', { name: 'Connect' })).toBeNull()
  },
}

/** The iCal feed: create, then rotate behind a confirmation. */
export const CalendarFeed: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: [] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Create feed' }))
    await expect(await canvas.findByRole('textbox', { name: 'Feed address' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Rotate address' }))
    await userEvent.click(
      await body(canvasElement).findByRole('button', { name: 'Rotate address' }),
    )
    await waitFor(() =>
      expect(schedulingCalls().filter((c) => c === 'POST /scheduling/feed')).toHaveLength(2),
    )
  },
}

/** A member who never chose a zone follows the workspace's; the page must not break on it. */
export const HoursFollowWorkspaceZone: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: [], hours: { time_zone: null } }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const zone = await canvas.findByRole('button', { name: 'Time zone' })
    await waitFor(() => expect(zone).toHaveTextContent('Zurich'))
  },
}

/** A connection that needs attention says so in red; a revoked one offers Reconnect instead of Sync now. */
export const CalendarNeedsAttention: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({
      providers: ['google', 'microsoft'],
      connections: [
        { ...googleConnection, status: 'revoked' },
        {
          ...googleConnection,
          id: 'cal_microsoft',
          provider: 'microsoft',
          account_email: 'anna@muster.onmicrosoft.com',
          status: 'error',
          error: 'Microsoft did not answer.',
        },
      ],
    }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('link', { name: 'Reconnect' })).toHaveAttribute(
      'href',
      '/api/v1/scheduling/calendars/google/connect',
    )
    await expect(
      canvas
        .getAllByRole('alert')
        .some((one) => /Microsoft did not answer/.test(one.textContent ?? '')),
    ).toBe(true)
    // Settings are hidden until the connection works again.
    await expect(canvas.queryByText('Check these calendars for conflicts')).toBeNull()
  },
}

/** Someone who never saved hours gets Monday to Friday, 09:00–17:00 to save or change. */
export const WeeklyHoursSuggested: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({
      providers: [],
      hours: { saved: false, bookable: true, time_zone: null, weekly: [], overrides: [] },
    }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByLabelText('From, Monday')).toHaveValue('09:00')
    await expect(canvas.getByLabelText('To, Friday')).toHaveValue('17:00')
    await expect(canvas.getByRole('switch', { name: 'Saturday' })).not.toBeChecked()
    const workspace = canvas.getByRole('button', { name: 'Workspace' })
    getRouter().push.mockClear()
    await userEvent.click(workspace)
    await expect(getRouter().push).toHaveBeenCalledWith('/settings/workspace')
    await expect(body(canvasElement).queryByRole('dialog')).not.toBeInTheDocument()
    await expect(canvas.queryByText('Unsaved changes')).not.toBeInTheDocument()

    getRouter().push.mockClear()
    await userEvent.click(canvas.getByRole('switch', { name: 'I can be booked' }))
    await userEvent.click(workspace)
    const dialog = await body(canvasElement).findByRole('dialog', { name: 'Leave without saving?' })
    await expect(getRouter().push).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay' }))

    const hours = within(canvas.getByRole('region', { name: 'Weekly hours' }))
    await userEvent.click(hours.getByRole('button', { name: 'Discard' }))
    await expect(hours.getByLabelText('From, Monday')).toHaveValue('09:00')
    await expect(hours.getByRole('switch', { name: 'I can be booked' })).toBeChecked()
    await userEvent.click(hours.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(schedulingCalls()).toContain('PUT /scheduling/hosts/usr_story'))
  },
}

export const LeaveWithSavedHours: Story = {
  parameters: page('owner'),
  beforeEach: () =>
    resetSchedulingSettings({ providers: ['google'], connections: [colouredGoogle] }),
  render: () => (
    <Shell>
      <SchedulingSettingsPage />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('region', { name: 'Google Calendar' })).toBeVisible()
    await expect(await canvas.findByLabelText('To, Tuesday')).toHaveValue('17:00')
    getRouter().push.mockClear()
    await userEvent.click(canvas.getByRole('button', { name: 'Workspace' }))
    await expect(getRouter().push).toHaveBeenCalledWith('/settings/workspace')
    await expect(body(canvasElement).queryByRole('dialog')).not.toBeInTheDocument()
  },
}

/** One list for the week: switch a day on, add a range, copy a day to the others, save. */
export const WeeklyHoursEditing: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: [] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('switch', { name: 'Wednesday' }))
    await expect(canvas.getByLabelText('From, Wednesday')).toHaveValue('09:00')
    await userEvent.click(canvas.getByRole('button', { name: 'Add a time range on Wednesday' }))
    await expect(canvas.getAllByLabelText('From, Wednesday')[1]).toHaveValue('18:00')
    await userEvent.click(
      canvas.getByRole('button', { name: /^Copy Monday.s hours to other days$/ }),
    )
    await userEvent.click(await body(canvasElement).findByRole('menuitem', { name: 'Every day' }))
    const starts = (day: string) =>
      canvas.getAllByLabelText(`From, ${day}`).map((one) => (one as HTMLSelectElement).value)
    await expect(['Tuesday', 'Wednesday', 'Sunday'].map(starts)).toEqual([
      ['09:00', '13:00'],
      ['09:00', '13:00'],
      ['09:00', '13:00'],
    ])
    await userEvent.click(canvas.getByRole('switch', { name: 'Sunday' }))
    await expect(canvas.queryByLabelText('From, Sunday')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(schedulingCalls()).toContain('PUT /scheduling/hosts/usr_story'))
    await waitFor(() => expect(canvas.queryByText('Unsaved changes')).not.toBeInTheDocument())
    await expect(canvas.getAllByLabelText('To, Saturday')[1]).toHaveValue('17:00')
  },
}

/** An end before its start or overlapping ranges are marked at once, worded under the list, and refused on save. */
export const WeeklyHoursValidation: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: [] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const end = await canvas.findByLabelText('To, Tuesday')
    const listBox = canvas.getByRole('list', { name: 'Weekly hours' })
    const height = listBox.getBoundingClientRect().height
    await userEvent.selectOptions(end, '08:00')
    await expect(end).toHaveAttribute('aria-invalid', 'true')
    await expect(canvas.getByText('Tuesday: The end must be after the start.')).toBeVisible()
    // The message has its room already: nothing moves.
    await expect(listBox.getBoundingClientRect().height).toBe(height)
    await userEvent.selectOptions(end, '17:00')
    const [, afternoon] = canvas.getAllByLabelText('From, Monday')
    if (!afternoon) throw new Error('Monday has two ranges in the sample')
    await userEvent.selectOptions(afternoon, '11:00')
    await expect(canvas.getByText('Monday: Time ranges on one day can’t overlap.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }))
    await expect(schedulingCalls()).not.toContain('PUT /scheduling/hosts/usr_story')
  },
}

/** Every clock in 12-hour form ("11:45 PM"), the widest a field shows in any interface language. */
const twelveHourClocks = Array.from({ length: 96 }, (_, i) =>
  new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2024, 0, 1, Math.floor(i / 4), (i % 4) * 15))),
)

/** The widest of `texts` in the field's own font, tabular figures included. */
function widestText(field: HTMLElement, texts: string[]) {
  const style = getComputedStyle(field)
  const probe = document.createElement('span')
  Object.assign(probe.style, {
    position: 'absolute',
    visibility: 'hidden',
    whiteSpace: 'pre',
    font: style.font,
    fontVariantNumeric: style.fontVariantNumeric,
    letterSpacing: style.letterSpacing,
  })
  document.body.append(probe)
  const widths = texts.map((text) => {
    probe.textContent = text
    return probe.getBoundingClientRect().width
  })
  probe.remove()
  return Math.max(...widths)
}

/** The width a field's text has inside its padding. */
function textRoom(field: HTMLElement) {
  const style = getComputedStyle(field)
  return field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
}

const right = (element: Element) => Math.round(element.getBoundingClientRect().right)

/**
 * The time fields hold a 12-hour clock whole ("09:00 AM", never "09:00 AN"), and a row's icons (remove, add, copy)
 * keep to its right edge, at desktop and phone width.
 */
export const WeeklyHoursFitTheClock: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: [] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByLabelText('From, Tuesday')
    const cut = canvas
      .getAllByLabelText(/^(From|To), \w+day$/)
      .filter((field) => textRoom(field) < widestText(field, twelveHourClocks))
    await expect(cut).toEqual([])
    const tuesday = canvas.getByRole('switch', { name: 'Tuesday' }).closest('li')
    if (!tuesday) throw new Error('No row for Tuesday')
    const copy = canvas.getByRole('button', { name: /^Copy Tuesday.s hours to other days$/ })
    await expect(right(tuesday) - right(copy)).toBe(
      Math.round(parseFloat(getComputedStyle(tuesday).paddingRight)),
    )
    const removes = canvas.getAllByRole('button', { name: /^Remove a time range on / })
    await expect(new Set(removes.map(right)).size).toBe(1)
  },
}
export const WeeklyHoursFitTheClockPhone: Story = {
  ...WeeklyHoursFitTheClock,
  globals: { viewport: { value: 'phone' } },
}

/**
 * Exceptions cover a day or a range: a range next to the saved 24 Dec off joins it in one row, an overlapping pick
 * is refused, a single date gets two time ranges of its own, another is removed, and the save sends a row per day.
 */
export const ExceptionRanges: Story = {
  parameters: page('owner'),
  beforeEach: () => resetSchedulingSettings({ providers: [] }),
  render: () => (
    <Shell>
      <Calendars userId="usr_story" />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const popover = body(canvasElement)
    const day = (label: string) =>
      popover.findByRole('button', { name: new RegExp(`December ${label}, 2026`) })
    const pick = async (first: string, last?: string) => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Add exception' }))
      await userEvent.click(await day(first))
      if (last) await userEvent.click(await day(last))
    }
    const list = await canvas.findByRole('list', { name: 'Exceptions' })
    await expect(within(list).getByText('24 Dec 2026')).toBeVisible()

    await pick('14th', '23rd')
    await expect(await popover.findByText('14 Dec – 23 Dec 2026')).toBeVisible()
    await userEvent.click(popover.getByRole('button', { name: 'Add' }))
    await expect(await within(list).findByText('14 Dec – 24 Dec 2026')).toBeVisible()
    // An optional note for the whole range; the calendar shows it instead of "Not available".
    await userEvent.type(canvas.getByLabelText('Note for 14 Dec – 24 Dec 2026'), 'Vacation')
    await expect(canvas.getByLabelText('Note for 14 Dec – 24 Dec 2026')).toHaveValue('Vacation')

    await pick('20th')
    await expect(
      await popover.findByText('These dates overlap an exception you already have.'),
    ).toBeVisible()
    await expect(popover.getByRole('button', { name: 'Add' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')

    await pick('30th')
    await userEvent.click(popover.getByRole('button', { name: 'Add' }))
    const hours = within(await canvas.findByRole('group', { name: 'Availability on 30 Dec 2026' }))
    await userEvent.click(hours.getByRole('radio', { name: 'Other hours' }))
    await expect(canvas.getByLabelText('From, 30 Dec 2026')).toHaveValue('09:00')
    await userEvent.selectOptions(canvas.getByLabelText('To, 30 Dec 2026'), '12:00')
    await userEvent.click(canvas.getByRole('button', { name: 'Add a time range on 30 Dec 2026' }))
    await expect(canvas.getAllByLabelText('From, 30 Dec 2026')[1]).toHaveValue('13:00')

    await pick('31st')
    await userEvent.click(popover.getByRole('button', { name: 'Add' }))
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Remove exception on 31 Dec 2026' }),
    )
    await expect(within(list).queryByText('31 Dec 2026')).toBeNull()

    await userEvent.click(canvas.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(schedulingCalls()).toContain('PUT /scheduling/hosts/usr_story'))
    const off = Array.from({ length: 11 }, (_, i) => ({
      date: `2026-12-${String(14 + i)}`,
      start: null,
      end: null,
      note: 'Vacation',
    }))
    await expect(savedHours().overrides).toEqual([
      ...off,
      { date: '2026-12-30', start: '09:00', end: '12:00' },
      { date: '2026-12-30', start: '13:00', end: '14:00' },
    ])
  },
}

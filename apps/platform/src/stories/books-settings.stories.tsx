import { SidebarInset, SidebarProvider } from '@helvetly/ui/components/sidebar'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { billingFixture } from '@/components/billing/billing-fixture'
import { AuditLogSettings } from '@/components/settings/audit-log'
import { endedMonths, monthLabel, PeriodsSettings } from '@/components/settings/periods-settings'
import type { FinancialEvent, Period } from '@/lib/books'
import { today } from '@/lib/invoices'
import { auditEvents, sampleActivity } from '@/mocks/data'
import { filterAudit } from '@/mocks/handlers'

const session = (role: string) => ({
  user: { id: 'usr_story', email: 'anna@example.com', name: 'Anna Muster', avatar_url: null },
  workspace: { id: 'wrk_story', name: 'Muster AG', timezone: 'Europe/Zurich' },
  role,
  // a member here views the books but has no edit right on them
  scopes: role === 'member' ? ['read:*'] : ['*:*'],
  onboarded: true,
  csrf_token: 'storybook-only',
})

const anna = { id: 'usr_story', name: 'Anna Muster' }
// Relative to today, so the stories never age: last month and the one before are closed.
const [lastMonth = '', twoMonthsAgo = '', threeMonthsAgo = ''] = endedMonths(today(), 3)
let periods: Period[] = []
// null: the books show the last twelve ended months; else every month since this one's January.
let firstMonth: string | null = null
const resetPeriods = () => {
  firstMonth = null
  periods = [
    { month: lastMonth, closed_at: '2026-11-03T09:15:00Z', closed_by: anna },
    { month: twoMonthsAgo, closed_at: '2026-10-02T08:40:00Z', closed_by: null },
  ]
}

const periodHandlers = [
  http.get('/api/v1/periods', () =>
    HttpResponse.json({ data: periods, ...(firstMonth && { first_month: firstMonth }) }),
  ),
  http.post<never, { month: string }>('/api/v1/periods', async ({ request }) => {
    const { month } = await request.json()
    const period = { month, closed_at: new Date().toISOString(), closed_by: anna }
    periods = [...periods, period]
    return HttpResponse.json({ data: period }, { status: 201 })
  }),
  http.get('/api/v1/periods/activity', ({ request }) => {
    const query = new URL(request.url).searchParams
    return HttpResponse.json({
      data: sampleActivity(query.get('from') ?? '', query.get('to') ?? ''),
    })
  }),
  http.post<{ month: string }>('/api/v1/periods/:month/reopen', ({ params }) => {
    periods = periods.filter((period) => period.month !== params.month)
    return HttpResponse.json({ data: { month: params.month } })
  }),
]

const auditHandlers = (
  events: FinancialEvent[],
  ok = true,
  plan: 'free' | 'business' = 'business',
) => [
  // Its CSV export is a paid feature (data_export), locked on Free.
  http.get('/api/v1/billing', () =>
    HttpResponse.json({ data: billingFixture({ plan, status: plan === 'free' ? '' : 'active' }) }),
  ),
  http.get('/api/v1/audit-log', ({ request }) => {
    const query = new URL(request.url).searchParams
    const data = filterAudit(events, query)
    return HttpResponse.json({
      data: query.get('order') === 'newest' ? data.toReversed() : data,
      meta: { next_cursor: null },
    })
  }),
  http.get('/api/v1/audit-log/people', () =>
    HttpResponse.json({
      data: [
        ...new Map(
          events.flatMap((event) => (event.actor ? [[event.actor.id, event.actor]] : [])),
        ).values(),
      ].toSorted((a, b) => a.name.localeCompare(b.name)),
    }),
  ),
  http.get('/api/v1/audit-log/verify', () =>
    HttpResponse.json({
      data: ok
        ? { ok, broken_at: null, entries: events.length }
        : { ok, broken_at: 7, entries: events.length },
    }),
  ),
]

const page = (role: string, extra: ReturnType<typeof http.get>[] = []) => ({
  msw: {
    handlers: [
      http.get('/api/v1/session', () => HttpResponse.json(session(role))),
      ...periodHandlers,
      ...extra,
    ],
  },
})

const Shell = ({ children }: { children: ReactNode }) => (
  <SidebarProvider>
    <SidebarInset>{children}</SidebarInset>
  </SidebarProvider>
)
// The page at phone width: its own layout must not scroll sideways.
const Phone = ({ children }: { children: ReactNode }) => (
  <div data-testid="phone" className="w-[390px] overflow-x-auto border border-dashed">
    <Shell>{children}</Shell>
  </div>
)
const fitsPhone = async (canvas: HTMLElement) => {
  const phone = within(canvas).getByTestId('phone').getBoundingClientRect()
  // The page content, not the header's actions (those move into one menu elsewhere).
  const parts = [...canvas.querySelectorAll('section, h1')]
  await expect(
    Math.max(...parts.map((part) => part.getBoundingClientRect().right)),
  ).toBeLessThanOrEqual(phone.right)
}

const meta = {
  title: 'Books/Settings',
  parameters: { layout: 'fullscreen', ownMain: true },
  beforeEach: () => {
    resetPeriods()
  },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)

/**
 * Waits until a close or reopen has settled: the buttons it disabled are enabled again and have faded back in. The
 * months show before the mutation settles, and the accessibility check after the play would measure a half-faded button.
 */
const settled = async (canvasElement: HTMLElement) => {
  await waitFor(() =>
    expect(
      within(canvasElement).getAllByRole('button', { name: /^Actions for / })[0],
    ).toBeEnabled(),
  )
  await Promise.all(
    canvasElement
      .getAnimations({ subtree: true })
      .filter((animation) => animation instanceof CSSTransition)
      .map((animation) => animation.finished),
  )
}

/**
 * Where the books stand and the one primary action on top; each year as a strip of its months and a
 * row per month with what was issued and booked in it, and a warning when drafts are dated in it.
 */
export const Periods: Story = {
  parameters: page('owner'),
  render: () => (
    <Shell>
      <PeriodsSettings />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const last = monthLabel(lastMonth)
    const open = monthLabel(threeMonthsAgo)
    await expect(await canvas.findByText(/latest closed month is/)).toHaveTextContent(last)
    await expect(canvas.getByText('Current month')).toBeVisible()
    const closedRow = canvas.getByRole('listitem', { name: last })
    await expect(within(closedRow).getByText('Closed')).toBeVisible()
    await expect(within(closedRow).getByText('Anna Muster')).toBeVisible()
    await expect(closedRow).toHaveTextContent(/Closed 3 Nov·AMAnna Muster/)
    const row = canvas.getByRole('listitem', { name: open })
    await expect(within(row).getByText('Open')).toBeVisible()
    await expect(await within(row).findByText(/\d+ issued/)).toBeVisible()
    await userEvent.click(within(row).getByRole('button', { name: `Actions for ${open}` }))
    await userEvent.click(
      await body(canvasElement).findByRole('menuitem', { name: `Close ${open}` }),
    )
    await userEvent.click(await body(canvasElement).findByRole('button', { name: 'Close month' }))
    await waitFor(() => expect(body(canvasElement).queryByRole('dialog')).toBeNull())
    await expect(
      await within(await canvas.findByRole('listitem', { name: open })).findByText('Closed'),
    ).toBeVisible()
    await settled(canvasElement)
  },
}

/** The owner's view at rest: the status band with its one primary action, and the months by year. */
export const PeriodsOverview: Story = {
  parameters: page('owner'),
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('button', { name: /^Close through [A-Z][a-z]+ \d{4}$/ }),
    ).toBeEnabled()
    await expect(canvas.getAllByRole('button', { name: /^Actions for / }).length).toBeGreaterThan(1)
  },
}

export const PeriodsDark: Story = { ...Periods, parameters: { ...Periods.parameters, dark: true } }

/** A member sees each month's state and activity but no actions. */
export const PeriodsMember: Story = {
  parameters: page('member'),
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText('View only: ask an owner or admin for edit access.'),
    ).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^(Close|Actions for) / })).toBeNull()
  },
}

export const PeriodsPhone: Story = {
  parameters: page('owner'),
  render: () => (
    <Phone>
      <PeriodsSettings />
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(/months to close/)
    await fitsPhone(canvasElement)
  },
}

export const PeriodsPhoneDark: Story = {
  ...PeriodsPhone,
  parameters: { ...PeriodsPhone.parameters, dark: true },
}

/** Reopening asks why; the reason is required and goes into the audit log. */
export const PeriodsReopen: Story = {
  parameters: page('owner'),
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const last = monthLabel(lastMonth)
    const row = await canvas.findByRole('listitem', { name: last })
    await userEvent.click(within(row).getByRole('button', { name: `Actions for ${last}` }))
    await userEvent.click(
      await body(canvasElement).findByRole('menuitem', { name: `Reopen ${last}…` }),
    )
    const dialog = within(
      await body(canvasElement).findByRole('dialog', { name: `Reopen ${last}?` }),
    )
    await expect(dialog.getByRole('button', { name: /Reopen month/ })).toBeDisabled()
    await userEvent.type(dialog.getByRole('textbox', { name: 'Reason' }), 'Late supplier invoice')
    await userEvent.click(dialog.getByRole('button', { name: /Reopen month/ }))
    await waitFor(() => expect(body(canvasElement).queryByRole('dialog')).toBeNull())
    await expect(
      await within(await canvas.findByRole('listitem', { name: last })).findByText('Open'),
    ).toBeVisible()
    await settled(canvasElement)
  },
}

/** "Close through …" closes every open month that has ended, oldest first, after a confirmation. */
export const PeriodsCloseUpTo: Story = {
  parameters: page('owner'),
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/have ended and are still open/)).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: /^Close through [A-Z][a-z]+ \d{4}$/ }))
    const dialog = within(
      await body(canvasElement).findByRole('dialog', { name: /^Close \d+ months\?$/ }),
    )
    await userEvent.click(dialog.getByRole('button', { name: 'Close months' }))
    await waitFor(() => expect(body(canvasElement).queryByRole('dialog')).toBeNull())
    await expect(await canvas.findByText('Every month that has ended is closed.')).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Close through/ })).toBeNull()
    await settled(canvasElement)
  },
}

// Nothing closed since last January: the picker opens on last year (?year=), its twelve months all open.
const lastYear = String(Number(today().slice(0, 4)) - 1)
const lastYearMonths = endedMonths(`${Number(lastYear) + 1}-01-15`, 12)
const visibleHeadings = (picker: HTMLElement) =>
  [...picker.querySelectorAll('[cmdk-group]:not([hidden]) [cmdk-group-heading]')].map(
    (heading) => heading.textContent,
  )
const openPicker = async (canvasElement: HTMLElement) => {
  await userEvent.click(
    await within(canvasElement).findByRole('button', { name: 'Close through an earlier month' }),
  )
  return body(canvasElement).findByRole('dialog')
}

/** The split button's menu: every open month, grouped by year, newest first, with how many it closes. */
export const PeriodsPicker: Story = {
  parameters: {
    ...page('owner'),
    nextjs: { navigation: { pathname: '/books', query: { year: lastYear } } },
  },
  beforeEach: () => {
    periods = []
    firstMonth = `${lastYear}-01`
  },
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement)
    await expect(within(picker).getByPlaceholderText('Search months…')).toHaveFocus()
    await expect(visibleHeadings(picker)).toEqual([lastYear])
    const options = within(picker).getAllByRole('option')
    await expect(options).toHaveLength(12)
    await expect(options[0]).toHaveTextContent(/12 months$/)
    await expect(options.at(-1)).toHaveTextContent(/1 month$/)
  },
}

export const PeriodsPickerDark: Story = {
  ...PeriodsPicker,
  parameters: { ...PeriodsPicker.parameters, dark: true },
}

export const PeriodsPickerPhone: Story = {
  ...PeriodsPicker,
  render: PeriodsPhone.render,
  play: async (context) => {
    await PeriodsPicker.play?.(context)
    const picker = await body(context.canvasElement).findByRole('dialog')
    const box = picker.getBoundingClientRect()
    await expect(box.left).toBeGreaterThanOrEqual(0)
    await expect(box.width).toBeLessThanOrEqual(390)
  },
}

/** Search narrows by name, year or number; nothing found says so; picking a month asks to confirm. */
export const PeriodsPickerSearch: Story = {
  ...PeriodsPicker,
  play: async ({ canvasElement }) => {
    const picker = await openPicker(canvasElement)
    const search = within(picker).getByPlaceholderText('Search months…')
    const oldest = lastYearMonths.at(-1) ?? ''
    await userEvent.type(search, 'mar')
    await expect(within(picker).getAllByRole('option')).toHaveLength(1)
    await userEvent.clear(search)
    await userEvent.type(search, 'zzz')
    await expect(within(picker).getByText('No open month matches.')).toBeVisible()
    await userEvent.clear(search)
    await userEvent.type(search, String(Number(oldest.slice(5))))
    await userEvent.click(
      within(picker).getByRole('option', { name: new RegExp(`^${monthLabel(oldest)}`) }),
    )
    const dialog = within(
      await body(canvasElement).findByRole('dialog', { name: `Close ${monthLabel(oldest)}?` }),
    )
    await userEvent.click(dialog.getByRole('button', { name: 'Close month' }))
    await expect(
      await within(canvasElement).findByText(`11 months to close in ${lastYear}`),
    ).toBeVisible()
    await settled(canvasElement)
  },
}

/** One year with open months and nothing open before it: no word about other years. */
export const PeriodsSingleYear: Story = {
  parameters: page('owner'),
  beforeEach: () => {
    // Every month before this year is closed, so only this year's ended months are open.
    periods = endedMonths(today(), 12)
      .filter((month) => !month.startsWith(today().slice(0, 4)))
      .map((month) => ({ month, closed_at: '2026-01-05T09:00:00Z', closed_by: anna }))
  },
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: /^Year / })
    await expect(canvas.queryByText(/Other years still have/)).toBeNull()
    await expect(canvas.getAllByRole('list', { name: /^\d{4}$/ })).toHaveLength(1)
  },
}

/**
 * Open months in more than one year: the page shows the latest, says how many are open elsewhere with a link to
 * each year, and that closing this year closes the earlier ones first.
 */
export const PeriodsYears: Story = {
  parameters: page('owner'),
  beforeEach: () => {
    periods = []
    firstMonth = `${lastYear}-01`
  },
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/Other years still have 12 open months/)).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: `Show ${lastYear}: 12 open months` }))
    await expect(await canvas.findByText(`12 months to close in ${lastYear}`)).toBeVisible()
    await expect(canvas.getByRole('list', { name: lastYear })).toBeVisible()
  },
}

export const PeriodsYearsPhone: Story = {
  ...PeriodsYears,
  render: PeriodsPhone.render,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText(/Other years still have/)
    await fitsPhone(canvasElement)
  },
}

/** Every ended month of every year closed: the books are closed through last month. */
export const PeriodsAllClosed: Story = {
  parameters: page('owner'),
  beforeEach: () => {
    periods = endedMonths(today(), 12).map((month) => ({
      month,
      closed_at: '2026-01-05T09:00:00Z',
      closed_by: anna,
    }))
  },
  render: Periods.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByText(`Books closed through ${monthLabel(lastMonth)}`),
    ).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Close through/ })).toBeNull()
    await expect(canvas.queryByText(/Other years still have/)).toBeNull()
  },
}

/** Newest first by day, one sentence per event; the portal switched off and on folds into one row. */
export const AuditLog: Story = {
  parameters: page('owner', auditHandlers(auditEvents)),
  render: () => (
    <Shell>
      <AuditLogSettings />
    </Shell>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Chain verified · 19 entries intact')).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Export CSV' })).toHaveAttribute(
      'href',
      expect.stringContaining('/api/v1/audit-log/export'),
    )
    const todays = await canvas.findByRole('region', { name: 'Today' })
    await expect(within(todays).getByText('3 entries')).toBeVisible()
    await expect(canvas.getByRole('region', { name: 'Yesterday' })).toBeVisible()
    await expect(
      within(todays).getByRole('button', { name: 'Details of: Invoice 2026-036 voided' }),
    ).toBeVisible()
    // The record's number links to its drawer; no internal id or chain number is shown.
    await expect(within(todays).getAllByRole('link', { name: '2026-031' })[0]).toHaveAttribute(
      'href',
      expect.stringMatching(/\/invoices\/?\?id=inv_mock_1$/),
    )
    await expect(canvas.queryByText(/wsp_|#\d/)).toBeNull()
    const folded = canvas.getByRole('button', {
      name: 'Details of: Client portal turned off and on 6 times',
    })
    const row = folded.closest('li')
    if (!row) throw new Error('The folded row is not a list item.')
    await expect(row).toHaveTextContent(/08:47.09:14/)
    await expect(row).toHaveTextContent('Marco Bernasconi')
  },
}

/** A member with a photo shows it in the rows and the person filter; one without keeps their initials. */
export const AuditLogPhotos: Story = {
  parameters: AuditLog.parameters,
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const screen = body(canvasElement)
    await canvas.findByRole('region', { name: 'Today' })
    const marco = canvas.getAllByText('Marco Bernasconi')[0]!.parentElement!
    await waitFor(() =>
      expect(marco.querySelector('[data-slot="avatar-image"]')).toBeInTheDocument(),
    )
    await expect(marco).not.toHaveTextContent('MB')
    const withoutPhoto = canvas.getAllByText('Anna Muster')[0]!.parentElement!
    await expect(withoutPhoto.querySelector('[data-slot="avatar-image"]')).toBeNull()
    await expect(withoutPhoto).toHaveTextContent('AM')

    await userEvent.click(canvas.getByRole('button', { name: 'Person' }))
    const item = await screen.findByRole('menuitemradio', { name: /Marco Bernasconi/ })
    await waitFor(() =>
      expect(item.querySelector('[data-slot="avatar-image"]')).toBeInTheDocument(),
    )
    await expect(screen.getByRole('menuitemradio', { name: /Anna Muster/ })).toHaveTextContent('AM')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  },
}

/** A folded row opens to each of its entries. */
export const AuditLogFoldOpen: Story = {
  parameters: AuditLog.parameters,
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Show each' }))
    await expect(
      canvas.getAllByRole('button', { name: 'Details of: Client portal turned off' }),
    ).toHaveLength(3)
    await expect(
      canvas.getAllByRole('button', { name: 'Details of: Client portal turned on' }),
    ).toHaveLength(3)
    await expect(canvas.getByRole('button', { name: 'Hide each' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  },
}

/** Type, person and search narrow the list; nothing matching says so and offers to clear. */
export const AuditLogFilters: Story = {
  parameters: AuditLog.parameters,
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const screen = body(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Type' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Payments' }))
    await expect(await canvas.findByText('2 entries shown')).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: /Details of: Refund of CHF 50.00/ }),
    ).toBeVisible()

    await userEvent.click(canvas.getByRole('button', { name: 'Payments' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'All types' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Person' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Marco Bernasconi/ }))
    await expect(await canvas.findByText('8 entries shown')).toBeVisible()

    await userEvent.type(canvas.getByRole('searchbox', { name: 'Search the audit log' }), 'zzz')
    await expect(await canvas.findByText('No entries match')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Clear search and filters' }))
    await expect(await canvas.findByText('19 entries')).toBeVisible()
  },
}

/** A row opens its details: who, when, the record, what was recorded and the chain's hashes. */
export const AuditLogDetails: Story = {
  parameters: AuditLog.parameters,
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(
      await canvas.findByRole('button', {
        name: 'Details of: Client portal address changed to muster-ag',
      }),
    )
    const drawer = within(await body(canvasElement).findByRole('dialog'))
    await expect(drawer.getByText('Anna Muster')).toBeVisible()
    await expect(drawer.getByText('muster')).toBeVisible()
    await expect(drawer.getByText('Before')).toBeVisible()
    await userEvent.click(drawer.getByText('Technical details'))
    await expect(drawer.getByText('#9')).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'Copy Hash' })).toBeVisible()
    await expect(drawer.getByRole('button', { name: 'Copy Previous hash' })).toBeVisible()
  },
}

const imported = { number: '2026/IN/020', party: 'Muster AG', currency: 'CHF' }
const sourceEvent = (
  seq: number,
  clock: string,
  over: Partial<FinancialEvent> & Pick<FinancialEvent, 'kind' | 'category'>,
): FinancialEvent => {
  const at = new Date()
  const [hours = 0, minutes = 0] = clock.split(':').map(Number)
  at.setHours(hours, minutes, 0, 0)
  return {
    seq,
    subject_type: 'invoice',
    subject_id: 'inv_mock_9',
    subject: imported,
    actor: { id: 'usr_mock_1', name: 'Anna Muster' },
    origin: null,
    at: at.toISOString(),
    payload: {},
    prev_hash: seq === 1 ? '' : `${seq - 1}`.padStart(64, '0'),
    hash: `${seq}`.padStart(64, '0'),
    ...over,
  }
}

/** Where entries came from: an import is marked, and one without a person names its source. */
export const AuditLogSources: Story = {
  parameters: page(
    'owner',
    auditHandlers([
      sourceEvent(1, '08:02', {
        kind: 'plan.cancelled',
        category: 'invoices',
        subject_type: 'plan',
        subject: null,
        actor: null,
      }),
      sourceEvent(2, '09:20', {
        kind: 'invoice.issued',
        category: 'invoices',
        origin: 'imported',
        payload: { number: '2026/IN/020', payable_total: '268.60', origin: 'imported' },
      }),
      sourceEvent(3, '09:20', {
        kind: 'payment.added',
        category: 'payments',
        origin: 'imported',
        payload: { amount: '268.60', origin: 'imported' },
      }),
      sourceEvent(4, '09:35', {
        kind: 'scheduling.cancelled',
        category: 'settings',
        subject_type: 'scheduling',
        subject: null,
        actor: null,
        payload: { as: 'late', by: 'client' },
      }),
      sourceEvent(5, '10:05', {
        kind: 'payment.added',
        category: 'payments',
        payload: { amount: '50.00' },
      }),
    ]),
  ),
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = async (name: string) => {
      const item = (await canvas.findByRole('button', { name: `Details of: ${name}` })).closest(
        'li',
      )
      if (!item) throw new Error(`No row for ${name}.`)
      return item
    }
    const importedPayment = await row('Payment of CHF 268.60 recorded on 2026/IN/020')
    await expect(importedPayment).toHaveTextContent('· import')
    const byHand = await row('Payment of CHF 50.00 recorded on 2026/IN/020')
    await expect(byHand).not.toHaveTextContent('· import')
    await expect(byHand).toHaveTextContent('Anna Muster')
    await expect(await row('Session cancelled late by the client')).toHaveTextContent(
      'Client (portal)',
    )
    await expect(await row('Instalment plan cancelled')).toHaveTextContent('System')
    await expect(canvas.queryByText('Entry recorded')).toBeNull()

    await userEvent.click(canvas.getByRole('button', { name: 'Type' }))
    await userEvent.click(
      await body(canvasElement).findByRole('menuitemradio', { name: 'Imported' }),
    )
    await expect(await canvas.findByText('2 entries shown')).toBeVisible()
  },
}

/** While the first page loads: a quiet skeleton of rows. */
export const AuditLogLoading: Story = {
  parameters: page('owner', [
    http.get('/api/v1/audit-log', async () => {
      await delay('infinite')
      return HttpResponse.json({})
    }),
    ...auditHandlers(auditEvents).slice(1),
  ]),
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole('status', { name: 'Loading' }),
    ).toBeInTheDocument()
  },
}

export const AuditLogDark: Story = {
  ...AuditLog,
  parameters: { ...AuditLog.parameters, dark: true },
}

/** A broken chain is a clear red status line. */
export const AuditLogBroken: Story = {
  parameters: page('owner', auditHandlers(auditEvents.slice(0, 8), false)),
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/Chain broken at entry #7/)).toBeVisible()
  },
}

/** On Free the CSV export names the plan that has it and offers the upgrade instead of a download the API refuses. */
export const AuditLogExportLocked: Story = {
  parameters: page('owner', auditHandlers(auditEvents, true, 'free')),
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Chain verified · 19 entries intact')
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Export CSV' })).toBeVisible())
    await expect(canvas.queryByRole('link', { name: 'Export CSV' })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Export CSV' }))
    await expect(await body(canvasElement).findByRole('dialog')).toBeVisible()
  },
}

/** Before anything is recorded: an explained empty state. */
export const AuditLogEmpty: Story = {
  parameters: page('owner', auditHandlers([])),
  render: AuditLog.render,
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Nothing recorded yet')).toBeVisible()
    // No toolbar or filters while there is nothing to list.
    await expect(within(canvasElement).queryByRole('searchbox')).toBeNull()
  },
}

export const AuditLogPhone: Story = {
  parameters: page('owner', auditHandlers(auditEvents)),
  render: () => (
    <Phone>
      <AuditLogSettings />
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('Chain verified · 19 entries intact')
    await fitsPhone(canvasElement)
  },
}

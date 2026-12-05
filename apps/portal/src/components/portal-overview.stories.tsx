import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import {
  portalEngagements,
  portalHandlers,
  portalInvoices,
  portalProfile,
  portalSession,
} from '@/mocks/portal'
import { oneOffSessions, schedulingHandlers, tomorrowSession } from '@/mocks/scheduling'

import { PortalOverview } from './portal-overview'

const P = '/api/v1/public/portal'
const meta = {
  title: 'Portal/Overview',
  component: PortalOverview,
  parameters: { msw: { handlers: portalHandlers } },
} satisfies Meta<typeof PortalOverview>
export default meta
type Story = StoryObj<typeof meta>

const year = new Date().getFullYear()
/** Waits for the element `selector` names inside `root` (a stat card, an item) and returns it. */
const found = (root: Element, selector: string) =>
  waitFor(() => {
    const element = root.querySelector<HTMLElement>(selector)
    if (!element) throw new Error(`${selector} not shown yet`)
    return element
  })
const phone = {
  viewport: { options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } } },
}

/** The greeting, the figures as stat cards, what is important now in plain words, and new files; no link list. */
export const Filled: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The preferred name, never the company's full legal name.
    await expect(
      await canvas.findByRole('heading', {
        level: 1,
        name: /^Good (morning|afternoon|evening), Anna Keller$/,
      }),
    ).toBeVisible()
    await expect(
      canvas.getByText('Muster GmbH shares your invoices, work and documents here.'),
    ).toBeVisible()

    const stats = await canvas.findByRole('region', { name: 'Summary' })
    const due = within(await found(stats, '[data-stat="due"]'))
    await expect(due.getByText('CHF 4’800.00')).toBeVisible()
    await expect(due.getByText('CHF 860.00 overdue')).toBeVisible()
    await expect(stats.querySelector('[data-stat="due"]')).toHaveAttribute('href', '/invoices/')
    // An overdue balance takes the orange accent; the figure itself stays in ink.
    await expect(stats.querySelector('[data-stat="due"]')).toHaveAttribute('data-tone', 'peach')
    const documents = await found(stats, '[data-stat="documents"]')
    await expect(within(documents).getByText('5')).toBeVisible()
    await expect(within(documents).getByText('1 to sign')).toBeVisible()
    // No Scheduling: no session figure.
    await expect(stats.querySelector('[data-stat="session"]')).toBeNull()
    const engagements = await found(stats, '[data-stat="engagements"]')
    await expect(within(engagements).getByText('Website maintenance · 125% used')).toBeVisible()

    const important = canvas.getByRole('region', { name: 'Important now' })
    const items = within(important).getAllByRole('listitem')
    // The most urgent first: the overdue invoice, in plain words, with Pay and its PDF.
    await expect(items[0]).toHaveTextContent(`Invoice ${year}-009 of CHF 860.00 is 12 days overdue`)
    await expect(
      within(items[0]!).getByRole('button', { name: `Pay invoice ${year}-009` }),
    ).toBeVisible()
    await expect(
      within(items[0]!).getByRole('link', { name: `Download PDF of invoice ${year}-009` }),
    ).toHaveAttribute('href', `${P}/invoices/inv_3/pdf`)
    await expect(
      within(important).getByText(`Invoice ${year}-012 of CHF 700.00 is due in 5 days`),
    ).toBeVisible()
    await expect(
      await within(important).findByText('1 document waits for your signature'),
    ).toBeVisible()
    await expect(within(important).queryByText(/All set/)).toBeNull()

    // The header already navigates: no list of links to the other pages.
    await expect(canvas.queryByRole('region', { name: 'Your portal' })).toBeNull()

    const recent = canvas.getByRole('region', { name: 'Recently shared' })
    await expect(await within(recent).findByText('Contract.pdf')).toBeVisible()
    await expect(within(recent).getByText(`Quote Q-${year}-002 · Rev. 2`)).toBeVisible()
    await expect(within(recent).getAllByRole('listitem')).toHaveLength(3)
  },
}

export const FilledDark: Story = { ...Filled, parameters: { ...Filled.parameters, dark: true } }

/** Pay opens how to pay in place: the amount, the due date and the PDF with its QR bill. */
export const PayInPlace: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: `Pay invoice ${year}-009` }))
    const dialog = await within(document.body).findByRole('dialog', {
      name: `Pay invoice ${year}-009`,
    })
    await expect(await within(dialog).findByText(/scan the QR code/)).toBeVisible()
    await expect(within(dialog).getByText('CHF 860.00')).toBeVisible()
    await expect(within(dialog).getByText(/12 days overdue/)).toBeVisible()
    await expect(within(dialog).getByRole('link', { name: 'Download PDF' })).toHaveAttribute(
      'href',
      `${P}/invoices/inv_3/pdf`,
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
  },
}

export const PayPartialBalance: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: `Pay invoice ${year}-012` }))
    const dialog = await within(document.body).findByRole('dialog', {
      name: `Pay invoice ${year}-012`,
    })
    await expect(
      await within(dialog).findByText(/Use the current amount due shown here/),
    ).toBeVisible()
    await expect(within(dialog).getByText('CHF 700.00')).toBeVisible()
    await expect(within(dialog).queryByText(/scan the QR code/)).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
  },
}

export const PayBalanceUnavailable: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () => HttpResponse.json({ data: portalInvoices }), {
          once: true,
        }),
        http.get(`${P}/invoices`, () => new HttpResponse(null, { status: 503 })),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: `Pay invoice ${year}-009` }))
    const dialog = within(
      await within(document.body).findByRole('dialog', { name: `Pay invoice ${year}-009` }),
    )
    await expect(await dialog.findByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(dialog.queryByText('CHF 860.00')).toBeNull()
    await expect(dialog.queryByRole('link', { name: 'Download PDF' })).toBeNull()
  },
}

/** Each currency is its own exact total. */
export const SeveralCurrencies: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () =>
          HttpResponse.json({
            data: [
              ...portalInvoices,
              { ...portalInvoices[0], id: 'inv_9', currency: 'EUR', amount_due: '50.50' },
            ],
          }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const stats = await within(canvasElement).findByRole('region', { name: 'Summary' })
    await expect(
      within(await found(stats, '[data-stat="due"]')).getByText('CHF 4’800.00 + EUR 50.50'),
    ).toBeVisible()
  },
}

const later = oneOffSessions[2]!
const S = `${P}/scheduling`

/** Nothing pending: "Nothing due" in its stat card, one friendly line instead of a list, with the next session. */
export const NothingDue: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () =>
          HttpResponse.json({ data: portalInvoices.filter((i) => i.status === 'paid') }),
        ),
        http.get(`${P}/engagements`, () => HttpResponse.json({ data: [] })),
        http.get(`${P}/documents`, () => HttpResponse.json({ data: [] })),
        http.get(`${P}/signatures`, () => HttpResponse.json({ data: [] })),
        http.get(`${S}/occurrences`, ({ request }) =>
          HttpResponse.json({
            data: new URL(request.url).searchParams.get('when') === 'past' ? [] : [later],
          }),
        ),
        ...schedulingHandlers,
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const stats = await canvas.findByRole('region', { name: 'Summary' })
    const due = await found(stats, '[data-stat="due"]')
    await expect(within(due).getByText('Nothing due')).toBeVisible()
    await expect(within(due).getByText('All invoices paid')).toBeVisible()
    await expect(due).toHaveAttribute('data-tone', 'mint')
    const important = canvas.getByRole('region', { name: 'Important now' })
    const line = await found(important, '[data-all-set]')
    await expect(within(line).getByText('All set — nothing needs your attention')).toBeVisible()
    await expect(await within(line).findByText(/^Next: /)).toBeVisible()
    await expect(within(important).queryByRole('listitem')).toBeNull()
    // A compact card, never a big empty one.
    await expect(important.getBoundingClientRect().height).toBeLessThan(140)
    await waitFor(() =>
      expect(canvas.queryByRole('region', { name: 'Recently shared' })).toBeNull(),
    )
  },
}

export const NothingDueDark: Story = {
  ...NothingDue,
  parameters: { ...NothingDue.parameters, dark: true },
}

/** No invoices at all: the stat says nothing is due and no invoice yet. */
export const NoInvoices: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () => HttpResponse.json({ data: [] })),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const stats = await within(canvasElement).findByRole('region', { name: 'Summary' })
    const due = within(await found(stats, '[data-stat="due"]'))
    await expect(due.getByText('Nothing due')).toBeVisible()
    await expect(due.getByText('No invoices yet')).toBeVisible()
  },
}

/** A session tomorrow with its Zoom meeting already made: the sentence, Join meeting and the link itself. */
export const SessionTomorrow: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () =>
          HttpResponse.json({ data: portalInvoices.filter((i) => i.status === 'paid') }),
        ),
        http.get(`${P}/signatures`, () => HttpResponse.json({ data: [] })),
        http.get(`${S}/occurrences`, ({ request }) =>
          HttpResponse.json({
            data: new URL(request.url).searchParams.get('when') === 'past' ? [] : [tomorrowSession],
          }),
        ),
        ...schedulingHandlers,
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const important = await canvas.findByRole('region', { name: 'Important now' })
    const item = within(await found(important, '[data-item="session"]'))
    await expect(
      item.getByText(/^You have a session tomorrow at \d\d:00 with Renata Giannini$/),
    ).toBeVisible()
    await expect(
      item.getByRole('link', { name: /^Join meeting: Coaching session/ }),
    ).toHaveAttribute('href', 'https://zoom.us/j/81234567890')
    await expect(item.getByRole('link', { name: 'zoom.us/j/81234567890' })).toBeVisible()
    await expect(item.getByRole('link', { name: /^Add to calendar: / })).toBeVisible()
    const stats = canvas.getByRole('region', { name: 'Summary' })
    await expect(
      within(await found(stats, '[data-stat="session"]')).getByText('Tomorrow'),
    ).toBeVisible()
  },
}

export const SessionTomorrowDark: Story = {
  ...SessionTomorrow,
  parameters: { ...SessionTomorrow.parameters, dark: true },
}

/** No engagements: the stat shows none active. */
export const NoEngagements: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/engagements`, () => HttpResponse.json({ data: [] })),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const stats = await canvas.findByRole('region', { name: 'Summary' })
    const card = await found(stats, '[data-stat="engagements"]')
    await expect(within(card).getByText('0')).toBeVisible()
    await expect(await canvas.findByRole('region', { name: 'Recently shared' })).toBeVisible()
  },
}

/** One active engagement: its name and how much is used; a past one never counts. */
export const OneEngagement: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/engagements`, () =>
          HttpResponse.json({
            data: portalEngagements.filter((e) => e.id !== 'eng_2'),
          }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const stats = await within(canvasElement).findByRole('region', { name: 'Summary' })
    const card = within(await found(stats, '[data-stat="engagements"]'))
    await expect(card.getByText('1')).toBeVisible()
    await expect(card.getByText('Support retainer · 40% used')).toBeVisible()
  },
}

/** Only past engagements: none active, as with none. */
export const OnlyPastEngagements: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/engagements`, () =>
          HttpResponse.json({ data: portalEngagements.filter((e) => e.status !== 'active') }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const stats = await within(canvasElement).findByRole('region', { name: 'Summary' })
    const card = await found(stats, '[data-stat="engagements"]')
    await expect(within(card).getByText('0')).toBeVisible()
  },
}

const longSupplier =
  'John Doe John Doe John Doe John Doe Consulting und Treuhand GmbH with a very long registered name'

/** A 100-character legal name is cut in the greeting's subtitle; the full one is its tooltip. */
export const LongCompanyName: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/session`, () =>
          HttpResponse.json({
            ...portalSession,
            client: { id: 'cli_1', name: 'Keller Beratung und Treuhand AG mit einem langen Namen' },
            workspace: { ...portalSession.workspace, name: longSupplier },
          }),
        ),
        http.get(`${P}/profile`, () =>
          HttpResponse.json({
            ...portalProfile,
            profile: {
              ...portalProfile.profile,
              name: 'Keller Beratung und Treuhand AG mit einem langen Namen',
              preferred_name: null,
            },
          }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const subtitle = await canvas.findByTitle(longSupplier)
    await expect(subtitle).toHaveTextContent(
      'John Doe John Doe John Doe John Doe Cons… shares your invoices, work and documents here.',
    )
    await expect(
      await canvas.findByRole('heading', {
        level: 1,
        name: /^Good (morning|afternoon|evening), Keller Beratung und Treuhand AG mit eine…$/,
      }),
    ).toBeVisible()
  },
}

/** A phone: two stat columns, then what is important, then new files; nothing wider than the screen. */
export const Phone: Story = {
  parameters: phone,
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const stats = await canvas.findByRole('region', { name: 'Summary' })
    const important = await canvas.findByRole('region', { name: 'Important now' })
    const documents = await canvas.findByRole('region', { name: 'Recently shared' })
    await expect(stats.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      important.getBoundingClientRect().top,
    )
    await expect(important.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      documents.getBoundingClientRect().top,
    )
    await waitFor(() =>
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
    )
  },
}

export const PhoneDark: Story = { ...Phone, parameters: { ...Phone.parameters, dark: true } }

const withSessions = { msw: { handlers: [...schedulingHandlers, ...portalHandlers] } }

/**
 * With Scheduling: the next session is a stat and, within the week, an item in words with its meeting link, Join and
 * Add to calendar; a free cancellation ending within 24 h asks to be managed.
 */
export const WithSessions: Story = {
  parameters: withSessions,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const stats = await canvas.findByRole('region', { name: 'Summary' })
    const next = await found(stats, '[data-stat="session"]')
    await expect(within(next).getByText(/^(Today|Tomorrow)$/)).toBeVisible()
    await expect(within(next).getByText(/^\d\d:\d\d · with Lea Meier$/)).toBeVisible()
    await expect(next).toHaveAttribute('href', '/sessions/')

    const important = canvas.getByRole('region', { name: 'Important now' })
    const session = within(await found(important, '[data-item="session"]'))
    await expect(
      session.getByText(/^You have a session (today|tomorrow) at \d\d:\d\d with Lea Meier$/),
    ).toBeVisible()
    await expect(session.getByText('Strategy call')).toBeVisible()
    await expect(session.getByRole('link', { name: /^Join meeting: Strategy call/ })).toBeVisible()
    await expect(session.getByRole('link', { name: 'meet.example.com/abc-defg-hij' })).toBeVisible()
    await expect(session.getByRole('link', { name: /^Add to calendar: / })).toBeVisible()

    const closing = await found(important, '[data-item="deadline-soc_german_5"]')
    await expect(
      within(closing).getByText(/^Free cancellation ends (Today|Tomorrow), /),
    ).toBeVisible()
    await expect(within(closing).getByRole('link', { name: 'Manage' })).toHaveAttribute(
      'href',
      '/sessions/',
    )
  },
}

export const WithSessionsDark: Story = {
  ...WithSessions,
  parameters: { ...WithSessions.parameters, dark: true },
}

/** A phone with sessions: the stats, then the items, nothing wider than the screen. */
export const PhoneWithSessions: Story = {
  parameters: { ...phone, ...withSessions },
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const stats = await canvas.findByRole('region', { name: 'Summary' })
    const important = await canvas.findByRole('region', { name: 'Important now' })
    await waitFor(() => expect(important.querySelector('[data-item="session"]')).not.toBeNull())
    await expect(stats.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      important.getBoundingClientRect().top,
    )
    await waitFor(() =>
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
    )
  },
}

export const Loading: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () => new Promise(() => {})),
        http.get(`${P}/documents`, () => new Promise(() => {})),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(within(canvasElement).getAllByRole('status', { name: 'Loading' })[0]).toBeVisible(),
    )
  },
}

/** A failed section says so in place and retries on its own; the rest still shows. */
export const SectionError: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/documents`, () => HttpResponse.json({}, { status: 500 })),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const documents = await canvas.findByRole('region', { name: 'Recently shared' })
    await expect(await within(documents).findByRole('alert')).toHaveTextContent(
      'Documents couldn’t be loaded',
    )
    await userEvent.hover(within(documents).getByRole('button', { name: 'Try again' }))
    await expect((await canvas.findAllByText('CHF 4’800.00'))[0]).toBeVisible()
  },
}

export const InvoicesError: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () => HttpResponse.json({}, { status: 500 })),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const important = await within(canvasElement).findByRole('region', { name: 'Important now' })
    await expect(await within(important).findByRole('alert')).toHaveTextContent(
      'Your invoices couldn’t be loaded',
    )
  },
}

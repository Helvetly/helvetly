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
import { schedulingHandlers } from '@/mocks/scheduling'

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
const phone = {
  viewport: { options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } } },
}

/** The greeting with key figures; money due as a card with each open invoice, usage, new files and links. */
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

    const figures = within(await canvas.findByLabelText('Summary'))
    await expect(figures.getByText('CHF 4’800.00')).toBeVisible()
    // Five shared files make the documents figure; no session, so no session figure.
    await expect(await figures.findByText('5')).toBeVisible()
    await expect(figures.queryByText('Next session')).toBeNull()

    const money = canvas.getByRole('region', { name: 'Amount due' })
    await expect(within(money).getByText('CHF 860.00 overdue')).toBeVisible()
    const rows = within(within(money).getByRole('list', { name: 'Open invoices' })).getAllByRole(
      'listitem',
    )
    // The most urgent first: the overdue one.
    await expect(rows[0]).toHaveTextContent(`Invoice ${year}-009`)
    await expect(within(rows[0]!).getByText(/12 days overdue/)).toBeVisible()
    await expect(
      within(money).getByRole('link', { name: `Download PDF of invoice ${year}-009` }),
    ).toHaveAttribute('href', `${P}/invoices/inv_3/pdf`)
    await expect(within(money).getByRole('link', { name: 'All invoices' })).toHaveAttribute(
      'href',
      '/invoices/',
    )
    // Invoices are in the money card only: no to-do list repeating them.
    await expect(canvas.queryByRole('region', { name: 'Needs your attention' })).toBeNull()

    // Usage: the engagement closest to its limit, named and linked to its row, with how many more are active.
    const usage = await canvas.findByRole('region', { name: 'Engagement usage' })
    await expect(within(usage).getByText('125% used')).toBeVisible()
    await expect(within(usage).getByRole('link', { name: 'Website maintenance' })).toHaveAttribute(
      'href',
      '/engagements/#eng_2',
    )
    await expect(within(usage).getByText('7.5 of 6 hours used', { exact: false })).toBeVisible()
    await expect(within(usage).getByRole('progressbar')).toHaveAccessibleName('7.5 of 6 hours used')
    await expect(within(usage).getByRole('link', { name: '+1 more' })).toHaveAttribute(
      'href',
      '/engagements/',
    )

    const documents = canvas.getByRole('region', { name: 'Recently shared' })
    await expect(await within(documents).findByText('Contract.pdf')).toBeVisible()
    await expect(within(documents).getByText(`Quote Q-${year}-002 · Rev. 2`)).toBeVisible()
    await expect(within(documents).getAllByRole('listitem')).toHaveLength(3)

    const links = canvas.getByRole('region', { name: 'Your portal' })
    await expect(within(links).getByRole('link', { name: /^Invoices\s*3 open/ })).toHaveAttribute(
      'href',
      '/invoices/',
    )
    await expect(within(links).getByRole('link', { name: /^Documents\s*5 files/ })).toBeVisible()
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
    const tiles = within(await within(canvasElement).findByLabelText('Summary'))
    await expect(tiles.getByText('CHF 4’800.00')).toBeVisible()
    await expect(tiles.getByText('EUR 50.50')).toBeVisible()
  },
}

/** Nothing due, no engagements, no files: one calm line instead of empty money cards, and no empty sections. */
export const NothingDue: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/invoices`, () =>
          HttpResponse.json({ data: portalInvoices.filter((i) => i.status === 'paid') }),
        ),
        http.get(`${P}/engagements`, () => HttpResponse.json({ data: [] })),
        http.get(`${P}/documents`, () => HttpResponse.json({ data: [] })),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const line = await canvas.findByRole('region', { name: 'All invoices paid' })
    await expect(within(line).getByRole('link', { name: 'All invoices' })).toBeVisible()
    // A compact line, never a big empty card.
    await expect(line.getBoundingClientRect().height).toBeLessThan(100)
    // No figures to show: the header has none.
    await expect(canvas.queryByLabelText('Summary')).toBeNull()
    await waitFor(() =>
      expect(canvas.queryByRole('region', { name: 'Recently shared' })).toBeNull(),
    )
    await expect(canvas.queryByRole('region', { name: 'Engagement usage' })).toBeNull()
    await expect(canvas.queryByRole('region', { name: 'Needs your attention' })).toBeNull()
  },
}

export const NothingDueDark: Story = {
  ...NothingDue,
  parameters: { ...NothingDue.parameters, dark: true },
}

/** No invoices at all: the line says nothing is due. */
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
    await expect(
      await within(canvasElement).findByRole('region', { name: 'Nothing due' }),
    ).toBeVisible()
  },
}

/** No engagements: no usage card. */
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
    await expect(await canvas.findByRole('region', { name: 'Amount due' })).toBeVisible()
    await expect(await canvas.findByRole('region', { name: 'Recently shared' })).toBeVisible()
    await expect(canvas.queryByRole('region', { name: 'Engagement usage' })).toBeNull()
  },
}

/** One active engagement: no "+N more"; a past one never fills the usage card. */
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
    const usage = within(
      await within(canvasElement).findByRole('region', { name: 'Engagement usage' }),
    )
    await expect(await usage.findByText('40% used')).toBeVisible()
    await expect(usage.getByRole('link', { name: 'Support retainer' })).toHaveAttribute(
      'href',
      '/engagements/#eng_1',
    )
    await expect(usage.getByText(/4 of 10 hours used · \d+ days? left|Last day/)).toBeVisible()
    await expect(usage.queryByRole('link', { name: /more/ })).toBeNull()
  },
}

/** Only past engagements: no usage card, as with none. */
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
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('region', { name: 'Amount due' })).toBeVisible()
    await waitFor(() => expect(canvas.queryByText('Engagement usage')).toBeNull())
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
            workspace: { name: longSupplier },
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
    const heading = canvas.getByRole('heading', { level: 1 })
    await expect(heading).toHaveTextContent(/Keller Beratung und Treuhand AG mit eine…$/)
  },
}

/** A phone: one column in priority order (money, usage, files, links), nothing wider than the screen. */
export const Phone: Story = {
  parameters: phone,
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const money = await canvas.findByRole('region', { name: 'Amount due' })
    const documents = await canvas.findByRole('region', { name: 'Recently shared' })
    await expect(money.getBoundingClientRect().bottom).toBeLessThanOrEqual(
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
 * With Scheduling: the next session is the hero beside the money, with Join and Add to calendar; a free
 * cancellation ending within 24 h is the one thing that needs an answer, and the hero is never repeated there.
 */
export const WithSessions: Story = {
  parameters: withSessions,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = await canvas.findByRole('region', { name: 'Next session' })
    await expect(within(card).getByText('Strategy call')).toBeVisible()
    await expect(
      within(card).getByText(/^(Today|Tomorrow), \d\d:\d\d–\d\d:\d\d · Zurich$/),
    ).toBeVisible()
    await expect(within(card).getByRole('link', { name: /^Join Strategy call/ })).toBeVisible()
    await expect(within(card).getByRole('link', { name: /^Add to calendar: / })).toBeVisible()
    await expect(within(card).getByRole('link', { name: 'All sessions' })).toHaveAttribute(
      'href',
      '/sessions/',
    )
    const figures = within(canvas.getByLabelText('Summary'))
    await expect(figures.getByText('Next session')).toBeVisible()

    const attention = await canvas.findByRole('region', { name: 'Needs your attention' })
    await expect(attention.querySelector('[data-attention="soc_soon"]')).toBeNull()
    const closing = attention.querySelector<HTMLElement>('[data-attention="soc_german_5"]')!
    await expect(
      within(closing).getByText(/^Free cancellation ends (Today|Tomorrow), /),
    ).toBeVisible()
    await expect(within(closing).getByRole('link', { name: 'Manage' })).toHaveAttribute(
      'href',
      '/sessions/',
    )
    // Wide screens: the hero on the left, the money on its right, the same height.
    const money = canvas.getByRole('region', { name: 'Amount due' })
    await expect(money.getBoundingClientRect().left).toBeGreaterThan(
      card.getBoundingClientRect().right,
    )
    await expect(money.getBoundingClientRect().top).toBe(card.getBoundingClientRect().top)
    const links = canvas.getByRole('region', { name: 'Your portal' })
    await expect(
      within(links).getByRole('link', { name: /^Sessions\s*\d+ upcoming/ }),
    ).toHaveAttribute('href', '/sessions/')
  },
}

export const WithSessionsDark: Story = {
  ...WithSessions,
  parameters: { ...WithSessions.parameters, dark: true },
}

/** A phone with sessions: the hero first, then the money, nothing wider than the screen. */
export const PhoneWithSessions: Story = {
  parameters: { ...phone, ...withSessions },
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const card = await canvas.findByRole('region', { name: 'Next session' })
    const money = await canvas.findByRole('region', { name: 'Amount due' })
    await expect(card.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      money.getBoundingClientRect().top,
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
    const due = await within(canvasElement).findByRole('region', { name: 'Amount due' })
    await expect(await within(due).findByRole('alert')).toHaveTextContent(
      'Your invoices couldn’t be loaded',
    )
  },
}

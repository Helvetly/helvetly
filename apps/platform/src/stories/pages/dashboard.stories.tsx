import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { billingFixture, entitlementsFixture } from '@/components/billing/billing-fixture'
import { Dashboard } from '@/components/dashboard/dashboard'
import { dashboard } from '@/mocks/data'

import { emptyExpenseSummary, storySession, unavailable } from '../screen-fixtures'
import { attentionHandlers } from './api'
import { closeHeidi, dark, desktop, Frame, pageParameters, phone, shows } from './frame'

const meta = {
  title: 'Pages/Dashboard',
  beforeEach: () => closeHeidi(),
  parameters: pageParameters('/', {}, attentionHandlers()),
  render: () => (
    <Frame>
      <Dashboard />
    </Frame>
  ),
  globals: desktop,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)
const region = (name: string) => body().findByRole('region', { name })
/** A dashboard card by its title. */
const cardNamed = async (title: string) => {
  const heading = await body().findByRole('heading', { name: title, level: 2 })
  const section = heading.closest('section')
  if (!section) throw new Error(`${title} is not a card`)
  return within(section)
}
/** The cards' titles in page order. */
const order = () =>
  [...document.querySelectorAll('[data-dashboard-card] h2')].map((heading) => heading.textContent)
const LAYOUT_KEY = `helvetly.dashboard.layout:${JSON.stringify([storySession.workspace.id, storySession.user.id])}`

/** The greeting by name, the key figures as cards that open their lists, and every card. */
export const WithData: Story = {
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await body().findByText(/^Good (morning|afternoon|evening), Anna$/)
    await expect(body().getByText('Here’s what’s happening with your business')).toBeVisible()
    const figures = within(await region('Key figures'))
    await waitFor(() =>
      expect(figures.getByRole('link', { name: /^Outstanding/ })).toHaveAttribute(
        'href',
        '/invoices/?status=open',
      ),
    )
    await expect(figures.getByRole('link', { name: /^Overdue/ })).toHaveAttribute(
      'href',
      '/invoices/?status=overdue',
    )
    await expect(await figures.findByRole('link', { name: /^Spent this month/ })).toHaveAttribute(
      'href',
      '/expenses/',
    )
    await expect(figures.getByRole('link', { name: /^Collection rate/ })).toBeVisible()
    await expect(body().getByRole('button', { name: 'About Cash flow' })).toBeVisible()
    await expect(await body().findByRole('link', { name: /All engagements/ })).toBeVisible()
    const spending = await body().findByRole('heading', { name: 'Spending by category' })
    const card = within(spending.closest('section') ?? document.body)
    await card.findByText('Travel')
    await expect(card.getByText('Uncategorised')).toBeVisible()
    await expect(card.getByRole('link', { name: /All expenses/ })).toHaveAttribute(
      'href',
      '/expenses/',
    )
  },
}
export const WithDataDark = dark(WithData)
export const WithDataPhone = phone(WithData)
/** On a phone the header's period button names only the period, without its dates. */
export const PeriodPhone: Story = {
  ...phone(WithData),
  beforeEach: () => localStorage.removeItem('helvetly.dashboard.period'),
  play: async () => {
    const trigger = await body().findByRole('button', { name: /^Period:/ }, { timeout: 8000 })
    await expect(trigger.closest('header')).not.toBeNull()
    await waitFor(() => expect(trigger.innerText).toMatch(/This month/))
    await expect(trigger.innerText).not.toMatch(/\d{4}/)
  },
}

/** While the figures load each card holds its place; nothing jumps in later. */
export const Loading: Story = {
  parameters: pageParameters('/', {}, [
    http.get('/api/v1/invoices/summary', async () => {
      await delay('infinite')
      return HttpResponse.json({})
    }),
    http.get('/api/v1/reports/key-figures', async () => {
      await delay('infinite')
      return HttpResponse.json({})
    }),
    ...attentionHandlers(),
  ]),
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    const figures = await region('Key figures')
    await waitFor(() => expect(figures.querySelector('[aria-busy="true"]')).not.toBeNull())
    await expect(body().getByLabelText('Net cash flow')).toHaveTextContent('—')
  },
}

/** The cash flow fails alone: it says so and retries, the other cards still show. */
export const CashFlowError: Story = {
  parameters: pageParameters('/', {}, [
    http.get('/api/v1/reports/key-figures', unavailable),
    ...attentionHandlers(),
  ]),
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    const cash = await cardNamed('Cash flow')
    await expect(await cash.findByText(/^Cash flow couldn’t be loaded/)).toBeVisible()
    await expect(cash.getByRole('button', { name: 'Retry cash flow' })).toBeVisible()
    const figures = within(await region('Key figures'))
    await figures.findByRole('link', { name: /^Outstanding/ })
  },
}

/** No spending this month: the category card says so calmly instead of an empty chart. */
export const NoSpending: Story = {
  parameters: pageParameters('/', {}, [
    http.get('/api/v1/expenses/summary', () => HttpResponse.json({ data: emptyExpenseSummary })),
    ...attentionHandlers(),
  ]),
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await expect(await body().findByText('No expenses this month yet.')).toBeVisible()
    const figures = within(await region('Key figures'))
    await expect(await figures.findByRole('link', { name: /^Spent this month/ })).toHaveTextContent(
      '0 expenses',
    )
  },
}

const auditUsage = http.get('/api/v1/heidi/usage', () =>
  HttpResponse.json({ provider_available: true, consent: { granted: true } }),
)
const auditBilling = (used: number) =>
  http.get('/api/v1/billing', () =>
    HttpResponse.json({
      data: billingFixture({
        plan: 'business',
        entitlements: entitlementsFixture('business', {
          used: { workspace_audits_per_month: used },
        }),
      }),
    }),
  )
let auditQueries: string[] = []

/** The scope modal first; the drawer opens on Start with a severity summary and one-line rows. */
export const WorkspaceAudit: Story = {
  beforeEach: () => {
    auditQueries = []
    return closeHeidi()
  },
  parameters: pageParameters('/', {}, [
    ...attentionHandlers(),
    auditUsage,
    auditBilling(3),
    http.post('/api/v1/reports/workspace-audit', ({ request }) => {
      auditQueries.push(new URL(request.url).search)
      return HttpResponse.json({
        counts: { clients: 1, invoices: 1, documents: 1, payments: 1 },
        read: 1,
        partial: 0,
        pending: [],
        findings: [
          {
            id: 'mismatch',
            code: 'original_total',
            class: 'error',
            severity: 'high',
            category: 'invoices',
            values: ['CHF 800.00', 'CHF 880.00'],
            evidence: [
              { kind: 'document', id: 'doc_example', label: 'Original.pdf' },
              { kind: 'invoice', id: 'inv_example', label: '2026/IN/010' },
            ],
          },
          {
            id: 'credits',
            code: 'unreferenced_transfer',
            class: 'review',
            severity: 'low',
            category: 'payments',
            values: ['3'],
            evidence: [{ kind: 'document', id: 'doc_bank', label: 'Statement March.pdf' }],
          },
        ],
      })
    }),
  ]),
  play: async () => {
    await userEvent.click(await body().findByRole('button', { name: 'AI Audit' }))
    const modal = within(await body().findByRole('dialog', { name: 'AI Audit' }))
    await expect(modal.getByText(/AI automation allowance/)).toBeVisible()
    await expect(await modal.findByText('7 of 10 audits left this month')).toBeVisible()
    await userEvent.click(modal.getByRole('radio', { name: 'Choose areas' }))
    const start = modal.getByRole('button', { name: 'Start audit' })
    await expect(start).toBeDisabled()
    await userEvent.click(modal.getByRole('checkbox', { name: /Invoices and amounts/ }))
    await userEvent.click(modal.getByRole('checkbox', { name: /Payments and bank/ }))
    await userEvent.click(start)
    const drawer = within(await body().findByRole('dialog', { name: 'AI Audit' }))
    await expect(
      await drawer.findByText('Scope: Invoices and amounts and Payments and bank'),
    ).toBeVisible()
    await waitFor(() => expect(auditQueries).toEqual(['?lang=en&areas=invoices,payments']))
    // The request is sent before its answer renders.
    await expect(await drawer.findByRole('button', { name: /^1\s*High$/ })).toBeVisible()
    await userEvent.click(await drawer.findByText('Original and record totals differ'))
    await expect(drawer.getByRole('link', { name: 'Original.pdf' })).toHaveAttribute(
      'href',
      '/documents/?file=doc_example',
    )
    await expect(drawer.getByText('CHF 880.00')).toBeVisible()
    await userEvent.click(drawer.getByText('Bank credits without invoice references'))
    await expect(drawer.getByText('3 bank credits without a reference')).toBeVisible()
    await userEvent.click(drawer.getByRole('button', { name: /^1\s*High$/ }))
    await expect(drawer.queryByText('Bank credits without invoice references')).toBeNull()
    await userEvent.click(drawer.getByRole('button', { name: /^1\s*High$/ }))
    await userEvent.click(drawer.getByRole('button', { name: /^Payments\s*1$/ }))
    await expect(drawer.queryByText('Original and record totals differ')).toBeNull()
  },
}

export const WorkspaceAuditLocked: Story = {
  parameters: pageParameters('/', {}, [...attentionHandlers(), auditUsage]),
  play: async () => {
    // No plan badge: the button opens the audit's offer in place, never the plans page.
    const button = await body().findByRole('button', { name: 'AI Audit' })
    await expect(button.querySelector('[data-slot=plan-badge]')).toBeNull()
    await userEvent.click(button)
    const drawer = await body().findByRole('dialog')
    const card = await within(drawer).findByRole('region', {
      name: 'An AI check of your whole workspace',
    })
    await expect(within(card).getByText('Included in Business')).toBeVisible()
    await expect(within(card).getByRole('link', { name: 'Upgrade to Business' })).toHaveAttribute(
      'href',
      '/settings/billing/plans/?plan=business',
    )
    await expect(within(card).getByRole('link', { name: 'Compare plans' })).toBeVisible()
  },
}

export const WorkspaceAuditLimitReached: Story = {
  parameters: pageParameters('/', {}, [...attentionHandlers(), auditUsage, auditBilling(10)]),
  play: async () => {
    await userEvent.click(await body().findByRole('button', { name: 'AI Audit' }))
    const modal = within(await body().findByRole('dialog', { name: 'AI Audit' }))
    await expect(await modal.findByText(/You’ve used all AI audits for this month/)).toBeVisible()
    await expect(modal.getByRole('button', { name: 'Start audit' })).toBeDisabled()
  },
}

export const WorkspaceAuditLockedPhone = phone(WorkspaceAuditLocked)
export const WorkspaceAuditLimitReachedDark = dark(WorkspaceAuditLimitReached)

/** While originals are read the button shows progress and reopens the running audit, never a new one. */
export const WorkspaceAuditRunning: Story = {
  parameters: pageParameters('/', {}, [
    ...attentionHandlers(),
    auditUsage,
    auditBilling(0),
    http.post('/api/v1/reports/workspace-audit', () =>
      HttpResponse.json({
        counts: { documents: 2 },
        read: 0,
        partial: 0,
        pending: ['doc_a', 'doc_b'],
        findings: [],
      }),
    ),
    http.post('/api/v1/reports/workspace-audit/documents/:id', async () => {
      await delay('infinite')
      return HttpResponse.json({ status: 'read' })
    }),
  ]),
  play: async () => {
    await userEvent.click(await body().findByRole('button', { name: 'AI Audit' }))
    const modal = within(await body().findByRole('dialog', { name: 'AI Audit' }))
    const start = modal.getByRole('button', { name: 'Start audit' })
    await waitFor(() => expect(start).toBeEnabled())
    await userEvent.click(start)
    const drawer = within(await body().findByRole('dialog', { name: 'AI Audit' }))
    await expect(await drawer.findByText('Checking original 1 of 2')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    const running = await body().findByRole('button', { name: 'Checking original 1 of 2' })
    await expect(running).toHaveTextContent(/Auditing 1\/2/)
    await userEvent.click(running)
    await expect(
      await within(await body().findByRole('dialog', { name: 'AI Audit' })).findByRole('button', {
        name: 'Pause audit',
      }),
    ).toBeVisible()
    await expect(body().queryByRole('button', { name: 'Start audit' })).toBeNull()
  },
}

/** The cash flow card covers 30 days to a year; years compare in their own card, by measure and year. */
export const YearOverYear: Story = {
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    const cash = await cardNamed('Cash flow')
    await expect(cash.getByRole('radio', { name: '12M' })).toBeChecked()
    await expect(cash.queryByRole('radio', { name: 'Years' })).toBeNull()
    const years = await cardNamed('Year over year')
    const headline = await years.findByLabelText(/^2026 year to date/)
    await expect(years.getByRole('button', { name: '2026' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(years.getByRole('button', { name: '2024' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    const income = headline.textContent
    await userEvent.click(years.getByRole('radio', { name: 'Net' }))
    await waitFor(() => expect(headline.textContent).not.toBe(income))
    await userEvent.click(years.getByRole('button', { name: '2024' }))
    await expect(years.getByRole('button', { name: '2024' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  },
}

/** One year of records: nothing to compare yet, and the card says so instead of a lone line. */
export const YearOverYearOneYear: Story = {
  parameters: pageParameters('/', {}, [
    http.get('/api/v1/reports/key-figures', () =>
      HttpResponse.json({
        ...dashboard,
        cash_flow: {
          ...dashboard.cash_flow,
          years: dashboard.cash_flow.years.filter((point) => point.date.startsWith('2026')),
        },
      }),
    ),
    ...attentionHandlers(),
  ]),
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    const years = await cardNamed('Year over year')
    await expect(await years.findByText('Not enough history yet')).toBeVisible()
    await expect(years.queryByRole('radio', { name: 'Net' })).toBeNull()
  },
}

/**
 * Customize hides and shows cards and moves them (the arrows here, a card's grip by keyboard); the
 * layout survives a reload for this workspace and person, and Reset brings the default back.
 */
export const Customize: Story = {
  beforeEach: () => localStorage.removeItem(LAYOUT_KEY),
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const panel = within(await body().findByRole('dialog', { name: 'Customize' }))
    await expect(panel.getByRole('button', { name: 'Reset layout' })).toBeDisabled()
    await userEvent.click(panel.getByRole('checkbox', { name: 'Spending by category' }))
    await waitFor(() => expect(order()).not.toContain('Spending by category'))
    await userEvent.click(panel.getByRole('button', { name: 'Move Year over year up' }))
    await waitFor(() =>
      expect(order().slice(0, 3)).toEqual(['Cash flow', 'Year over year', 'Needs attention']),
    )
    await expect(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null')).toMatchObject({
      hidden: expect.arrayContaining(['spending', 'active-clients']),
    })
    await userEvent.keyboard('{Escape}')
    // Closing gives focus back to Customize; wait for that before taking it.
    await waitFor(() => expect(body().queryByRole('dialog', { name: 'Customize' })).toBeNull())
    await waitFor(() =>
      expect(document.activeElement).toBe(body().getByRole('button', { name: 'Customize' })),
    )

    // The grip moves its card by keyboard, and keeps focus on it.
    const grip = body().getByRole('button', { name: 'Move Cash flow' })
    grip.focus()
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(order().slice(0, 2)).toEqual(['Year over year', 'Cash flow']))
    await waitFor(() =>
      expect(document.activeElement).toBe(body().getByRole('button', { name: 'Move Cash flow' })),
    )
    await expect(body().getByText(/Cash flow moved to position 2 of/)).toBeInTheDocument()

    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const again = within(await body().findByRole('dialog', { name: 'Customize' }))
    await userEvent.click(again.getByRole('button', { name: 'Reset layout' }))
    await waitFor(() =>
      expect(order().slice(0, 3)).toEqual(['Cash flow', 'Needs attention', 'Year over year']),
    )
    await expect(order()).toContain('Spending by category')
    await expect(localStorage.getItem(LAYOUT_KEY)).toBeNull()
    // Back at the top: the focus-ring check reads the page at rest, not a card cut by the screen's edge.
    body().getByRole('button', { name: 'Customize' }).scrollIntoView({ block: 'center' })
  },
}

/**
 * Active clients is hidden until shown under Customize; then it charts the year with this month's figure against the
 * same month a year before, and stays shown after a reload.
 */
export const ActiveClients: Story = {
  beforeEach: () => {
    localStorage.removeItem(LAYOUT_KEY)
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await expect(order()).not.toContain('Active clients')
    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const panel = within(await body().findByRole('dialog', { name: 'Customize' }))
    const toggle = panel.getByRole('checkbox', { name: 'Active clients' })
    await expect(toggle).not.toBeChecked()
    await expect(panel.getByRole('button', { name: 'Reset layout' })).toBeDisabled()
    await userEvent.click(toggle)
    await userEvent.keyboard('{Escape}')
    const card = await cardNamed('Active clients')
    await expect(await card.findByRole('status', { name: 'Active clients' })).toHaveTextContent(
      '20this month · +7 vs 2025',
    )
    await expect(card.getByText('New')).toBeVisible()
    await expect(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null').hidden).not.toContain(
      'active-clients',
    )
  },
}
export const ActiveClientsDark = dark(ActiveClients)

/** A saved layout is read back: a hidden card stays hidden after a reload. */
export const CustomizeSaved: Story = {
  beforeEach: () => {
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({ order: ['attention', 'cash-flow'], hidden: ['year-over-year'] }),
    )
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Cash flow')
    const titles = [...document.querySelectorAll('[data-dashboard-card] h2')].map(
      (heading) => heading.textContent,
    )
    await expect(titles.slice(0, 2)).toEqual(['Needs attention', 'Cash flow'])
    await expect(titles).not.toContain('Year over year')
  },
}
export const CustomizePhone = phone(Customize)

/** The cards' boxes by their registry id. */
const boxes = () =>
  Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>('[data-dashboard-card]')].map((card) => [
      card.dataset.dashboardCard ?? '',
      card.getBoundingClientRect(),
    ]),
  )
/** The cards' titles in the order they show, which a move previews before the page's order changes. */
const shownOrder = () =>
  [...document.querySelectorAll<HTMLElement>('[data-dashboard-card]')]
    .toSorted((a, b) => {
      const [first, second] = [a.getBoundingClientRect(), b.getBoundingClientRect()]
      return first.top - second.top || first.left - second.left
    })
    .map((card) => card.querySelector('h2')?.textContent)
const pointer = (type: string, x: number, y: number) =>
  new PointerEvent(type, {
    bubbles: true,
    isPrimary: true,
    button: 0,
    pointerId: 7,
    clientX: x,
    clientY: y,
  })

/**
 * Dragging a card by its grip: a ghost follows the pointer, a dashed placeholder of the card's size
 * shows where it lands, the other cards make room, and the drop is saved.
 */
export const DragToReorder: Story = {
  beforeEach: () => {
    localStorage.removeItem(LAYOUT_KEY)
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Spending by category')
    await expect(order().slice(0, 4)).toEqual([
      'Cash flow',
      'Needs attention',
      'Year over year',
      'Spending by category',
    ])
    // The pointer finds its target on screen: bring the card it drops past into view.
    document.querySelector('[data-dashboard-card="spending"]')?.scrollIntoView({ block: 'center' })
    const grip = body().getByRole('button', { name: 'Move Needs attention' })
    const from = grip.getBoundingClientRect()
    grip.dispatchEvent(pointer('pointerdown', from.x + 4, from.y + 4))
    // Past the middle of Spending by category, the card after it in the order.
    const spending = boxes().spending
    if (!spending) throw new Error('Spending by category is not drawn')
    const to = { x: spending.right - 20, y: Math.min(spending.bottom - 20, innerHeight - 10) }
    for (let step = 1; step <= 5; step++)
      window.dispatchEvent(
        pointer(
          'pointermove',
          from.x + ((to.x - from.x) * step) / 5,
          from.y + ((to.y - from.y) * step) / 5,
        ),
      )
    const placeholder = await waitFor(() => {
      const element = document.querySelector('[data-dashboard-card="attention"]')
      if (element?.getAttribute('data-placeholder') !== 'pointer') throw new Error('No placeholder')
      return element
    })
    await expect(getComputedStyle(placeholder).borderTopStyle).toBe('dashed')
    // The live preview: the cards already stand where the drop leaves them.
    await waitFor(() =>
      expect(shownOrder().slice(0, 4)).toEqual([
        'Cash flow',
        'Year over year',
        'Spending by category',
        'Needs attention',
      ]),
    )
    await expect(document.querySelector('[aria-hidden="true"][inert]')).toBeInstanceOf(HTMLElement)
    window.dispatchEvent(pointer('pointerup', to.x, to.y))
    await waitFor(() =>
      expect(order().slice(0, 4)).toEqual([
        'Cash flow',
        'Year over year',
        'Spending by category',
        'Needs attention',
      ]),
    )
    await expect(document.querySelector('[data-placeholder]')).toBeNull()
    await expect(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null')?.order.slice(0, 5)).toEqual(
      ['cash-flow', 'year-over-year', 'spending', 'attention', 'today'],
    )
    await expect(
      body().getByText('Needs attention dropped at position 4 of 5.'),
    ).toBeInTheDocument()
  },
}

/** By keyboard: Space picks the card up, the arrows move its placeholder, Escape puts it back, Space drops. */
export const KeyboardReorder: Story = {
  beforeEach: () => {
    localStorage.removeItem(LAYOUT_KEY)
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Spending by category')
    const grip = () => body().getByRole('button', { name: 'Move Year over year' })
    grip().focus()
    await userEvent.keyboard(' ')
    await expect(
      await body().findByText(/Year over year picked up, position 3 of/),
    ).toBeInTheDocument()
    await expect(document.querySelector('[data-dashboard-card="year-over-year"]')).toHaveAttribute(
      'data-placeholder',
      'keyboard',
    )
    await userEvent.keyboard('{ArrowLeft}')
    await waitFor(() => expect(shownOrder().slice(0, 2)).toEqual(['Cash flow', 'Year over year']))
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(shownOrder().slice(0, 3)).toEqual(['Cash flow', 'Needs attention', 'Year over year']),
    )
    await expect(body().getByText(/Move cancelled/)).toBeInTheDocument()
    await expect(localStorage.getItem(LAYOUT_KEY)).toBeNull()

    grip().focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowLeft}')
    await userEvent.keyboard(' ')
    await waitFor(() =>
      expect(shownOrder().slice(0, 3)).toEqual(['Cash flow', 'Year over year', 'Needs attention']),
    )
    await expect(body().getByText(/Year over year dropped at position 2 of/)).toBeInTheDocument()
    await expect(document.querySelector('[data-placeholder]')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(grip()))
  },
}

/** Needs attention moved to the bottom: the two charts fill their row half and half, every row is full. */
export const NeedsAttentionAtTheBottom: Story = {
  beforeEach: () => {
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({
        order: ['cash-flow', 'year-over-year', 'spending', 'today', 'engagements', 'attention'],
        hidden: [],
      }),
    )
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Needs attention')
    await waitFor(() => {
      const { 'cash-flow': cash, 'year-over-year': years } = boxes()
      expect(years?.top).toBe(cash?.top)
      expect(Math.abs((years?.width ?? 0) - (cash?.width ?? 0))).toBeLessThan(1)
    })
    // Rows are filled: each row's cards and their gaps span the grid's width.
    const grid = document
      .querySelector('[data-dashboard-card]')
      ?.parentElement?.getBoundingClientRect()
    const rows = new Map<number, { width: number; cards: number }>()
    for (const box of Object.values(boxes())) {
      const row = rows.get(Math.round(box.top)) ?? { width: 0, cards: 0 }
      rows.set(Math.round(box.top), { width: row.width + box.width, cards: row.cards + 1 })
    }
    await expect(
      [...rows.values()].map(({ width, cards }) => Math.round(width + 16 * (cards - 1))),
    ).toEqual([...rows.values()].map(() => Math.round(grid?.width ?? 0)))
    await expect(order().at(-1)).toBe('Needs attention')
  },
}

/** A chart card's height, its plot's height and its plot's left edge. */
const chartBox = (id: string) => {
  const card = document.querySelector(`[data-dashboard-card="${id}"]`)
  const plot = card?.querySelector('.recharts-cartesian-grid')?.getBoundingClientRect()
  return [card?.getBoundingClientRect().height, plot?.height, plot?.left]
}
/** Clicks each tab in turn and checks the card and its plot stay exactly where they were. */
const switchEvery = async (title: string, id: string, tabs: string[]) => {
  const card = await cardNamed(title)
  await waitFor(() => expect(chartBox(id)[1]).toBeGreaterThan(0))
  const before = chartBox(id)
  await tabs.reduce(
    (previous, tab) =>
      previous.then(async () => {
        await userEvent.click(card.getByRole('radio', { name: tab }))
        await waitFor(() => expect(chartBox(id)).toEqual(before))
      }),
    Promise.resolve(),
  )
}

/**
 * Charts keep one height: switching every period and measure changes neither a card's height nor
 * its plot's, and the plot does not move sideways; the cards of a row are equally tall.
 */
export const ChartHeightsStay: Story = {
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await switchEvery('Cash flow', 'cash-flow', ['30D', '90D', '12M'])
    await switchEvery('Year over year', 'year-over-year', ['Expenses', 'Net', 'Income'])
    const cards = boxes()
    await expect(cards.attention?.height).toBe(cards['cash-flow']?.height)
    await expect(cards.spending?.height).toBe(cards['year-over-year']?.height)
  },
}

/** What sticks out of a card: any part of its content drawn past the card's edges. */
const overflowing = (card: Element) => {
  const box = card.getBoundingClientRect()
  return [...card.querySelectorAll<HTMLElement | SVGElement>('*')]
    .map((element) => [element, element.getBoundingClientRect()] as const)
    .filter(
      ([, rect]) =>
        rect.width > 1 &&
        rect.height > 1 &&
        (rect.left < box.left - 0.5 ||
          rect.right > box.right + 0.5 ||
          rect.top < box.top - 0.5 ||
          rect.bottom > box.bottom + 0.5),
    )
    .map(([element]) => element.getAttribute('class') ?? element.tagName)
}

/**
 * Three charts narrowed under Customize share one row at a third each; their titles, controls, legends and plots fit
 * inside their cards, and the choice is saved.
 */
export const ThreeInARow: Story = {
  beforeEach: () => {
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({
        order: ['cash-flow', 'active-clients', 'year-over-year', 'attention', 'spending'],
        hidden: [],
      }),
    )
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Active clients')
    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const panel = within(await body().findByRole('dialog', { name: 'Customize' }))
    // Lists are a third already: only charts can be narrowed.
    await expect(
      panel.queryByRole('button', { name: 'Narrow Needs attention to a third of the row' }),
    ).toBeNull()
    await ['Cash flow', 'Active clients', 'Year over year'].reduce(
      (previous, name) =>
        previous.then(async () => {
          const toggle = panel.getByRole('button', { name: `Narrow ${name} to a third of the row` })
          await userEvent.click(toggle)
          await expect(toggle).toHaveAttribute('aria-pressed', 'true')
        }),
      Promise.resolve(),
    )
    await userEvent.keyboard('{Escape}')
    await expect(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null').narrow).toEqual([
      'cash-flow',
      'active-clients',
      'year-over-year',
    ])
    const ids = ['cash-flow', 'active-clients', 'year-over-year']
    await waitFor(() => {
      const cards = boxes()
      const [first, ...rest] = ids.map((id) => cards[id])
      for (const card of rest) {
        expect(card?.top).toBe(first?.top)
        expect(Math.abs((card?.width ?? 0) - (first?.width ?? 0))).toBeLessThan(1)
      }
      // Needs attention starts the next row.
      expect(cards.attention?.top).toBeGreaterThan(first?.bottom ?? 0)
    })
    await Promise.all(
      ids.map(async (id) => {
        const card = document.querySelector(`[data-dashboard-card="${id}"]`)
        if (!card) throw new Error(`${id} is not drawn`)
        await waitFor(() =>
          expect(
            card.querySelector('.recharts-cartesian-grid')?.getBoundingClientRect().height,
          ).toBeGreaterThan(100),
        )
        // Recharts animates bars from the card's former width to its new one: wait until they settle.
        // Real overflow never settles, so this still fails on it.
        await waitFor(() => expect(overflowing(card)).toEqual([]), { timeout: 5000 })
      }),
    )
  },
}
export const ThreeInARowDark = dark(ThreeInARow)

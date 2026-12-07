import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { getRouter } from '@storybook/nextjs-vite/navigation.mock'
import { delay, http, HttpResponse } from 'msw'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'

import { billingFixture, entitlementsFixture } from '@/components/billing/billing-fixture'
import { Dashboard } from '@/components/dashboard/dashboard'
import { KPI_MAX_FIT, kpiRows } from '@/components/dashboard/dashboard-layout'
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

/** Dashboard and Statistics are one header's two tabs; AI Audit sits directly before New invoice. */
export const Tabs: Story = {
  beforeEach: () => {
    getRouter().push.mockClear()
    return closeHeidi()
  },
  play: async () => {
    const header = within(await body().findByRole('navigation', { name: 'Views' }))
    await expect(header.getByRole('button', { name: 'Dashboard' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    const statistics = header.getByRole('button', { name: 'Statistics' })
    await expect(statistics).not.toHaveAttribute('aria-current')
    await expect(body().queryByRole('link', { name: /See all statistics/ })).toBeNull()
    const bar = body().getByRole('navigation', { name: 'Views' }).closest('header')
    if (!bar) throw new Error('No page header')
    const actions = within(bar)
    await actions.findByRole('button', { name: 'AI Audit' })
    const buttons = actions.getAllByRole('button')
    const positions = [/^Period:/, /^Customize$/, /^AI Audit$/, /^New invoice$/].map((name) =>
      buttons.indexOf(actions.getByRole('button', { name })),
    )
    // In this order, and New invoice right after AI Audit.
    await expect(positions).toEqual(positions.toSorted((a, b) => a - b))
    await expect(positions[3]).toBe((positions[2] ?? 0) + 1)
    statistics.focus()
    await userEvent.keyboard('{Enter}')
    await expect(getRouter().push).toHaveBeenCalledWith('/statistics')
  },
}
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

/** The key figures' cards, each a list of what one row holds, top to bottom. */
const figureRows = async () => {
  const figures = await region('Key figures')
  const tops = new Map<number, number>()
  for (const link of figures.querySelectorAll(':scope > a')) {
    const top = Math.round(link.getBoundingClientRect().top)
    tops.set(top, (tops.get(top) ?? 0) + 1)
  }
  return [...tops.entries()].toSorted(([a], [b]) => a - b).map(([, count]) => count)
}
/** Rows share the cards evenly, the fuller first: never a card left alone below fuller rows. */
const expectBalancedFigures = async (count: number) => {
  await waitFor(async () => {
    const rows = await figureRows()
    await expect(rows.reduce((sum, size) => sum + size, 0)).toBe(count)
    await expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(1)
    await expect(rows.toSorted((a, b) => b - a)).toEqual(rows)
  })
}

/**
 * Overdue names how late the oldest invoice is. Invoiced and Collected this year are off until turned on under
 * Customize; then they join the key figures, compare to the same date before, stay after a reload and leave no card
 * alone in a row. Turned off again, they go.
 */
export const KeyFigureExtras: Story = {
  beforeEach: () => {
    localStorage.removeItem(LAYOUT_KEY)
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    const figures = within(await region('Key figures'))
    await expect(await figures.findByRole('link', { name: /^Overdue/ })).toHaveTextContent(
      '1 invoice · oldest 33 days late',
    )
    await expect(await figures.findByRole('link', { name: /^Paid this month/ })).toHaveTextContent(
      /\+33\s?% ?vs the same date last month/,
    )
    await expect(figures.queryByRole('link', { name: /^Invoiced/ })).toBeNull()
    await expect(figures.queryByRole('link', { name: /^Collected this year/ })).toBeNull()
    await expectBalancedFigures(5)

    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const panel = within(await body().findByRole('dialog', { name: 'Customize' }))
    const invoiced = panel.getByRole('checkbox', { name: 'Invoiced' })
    const collected = panel.getByRole('checkbox', { name: 'Collected this year' })
    await expect(invoiced).not.toBeChecked()
    await expect(collected).not.toBeChecked()
    await userEvent.click(collected)
    await userEvent.click(invoiced)
    await expect(panel.getByRole('button', { name: 'Reset layout' })).toBeEnabled()
    await userEvent.keyboard('{Escape}')

    await expect(
      await figures.findByRole('link', { name: /^Invoiced this month/ }),
    ).toHaveTextContent(/\+107\s?% ?vs the same date last month/)
    await expect(figures.getByRole('link', { name: /^Collected this year/ })).toHaveTextContent(
      /\+107\s?% ?vs the same date last year/,
    )
    await expect(
      [...(await region('Key figures')).querySelectorAll(':scope > a')].map(
        (link) => link.querySelector('.truncate')?.textContent,
      ),
    ).toEqual([
      'Outstanding',
      'Overdue',
      'Invoiced this month',
      'Paid this month',
      'Collected this year',
      'Collection rate',
      'Spent this month',
    ])
    await expectBalancedFigures(7)
    await expect(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null').kpis).toEqual([
      'invoiced',
      'collected',
    ])

    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const again = within(await body().findByRole('dialog', { name: 'Customize' }))
    await userEvent.click(again.getByRole('checkbox', { name: 'Invoiced' }))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(figures.queryByRole('link', { name: /^Invoiced/ })).toBeNull())
    await expectBalancedFigures(6)
    body().getByRole('button', { name: 'Customize' }).scrollIntoView({ block: 'center' })
  },
}
export const KeyFigureExtrasPhone = phone(KeyFigureExtras)
export const KeyFigureExtrasDark = dark(KeyFigureExtras)

/** With both extra figures on, every width shares the seven cards evenly over its rows. */
const figuresAt = (width: number): Story => ({
  parameters: {
    viewport: {
      options: {
        [`w${width}`]: { name: `${width}px`, styles: { width: `${width}px`, height: '900px' } },
      },
    },
  },
  globals: { viewport: { value: `w${width}` } },
  beforeEach: () => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ kpis: ['invoiced', 'collected'] }))
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    const figures = await region('Key figures')
    await within(figures).findByRole('link', { name: /^Collected this year/ })
    await expectBalancedFigures(7)
    // Exactly the rows of the breakpoints, 220px cards with 1rem between, from the first paint.
    const fit = Math.min(
      Math.floor((figures.getBoundingClientRect().width + 16) / 236),
      KPI_MAX_FIT,
    )
    await expect(await figureRows()).toEqual(kpiRows(fit, 7))
    await expectNoOverflow()
  },
})
export const KeyFiguresTablet = figuresAt(768)
export const KeyFiguresLaptop = figuresAt(1280)
export const KeyFiguresPhone = figuresAt(390)
export const KeyFiguresFullHd = figuresAt(1920)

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
const pointer = (type: string, x: number, y: number, pointerType = 'mouse') =>
  new PointerEvent(type, {
    pointerType,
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
    // Every card has drawn: the drop's "position 4 of 5" counts the cards on screen when it lands.
    await waitFor(() => expect(order()).toHaveLength(5))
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

/**
 * Needs attention moved to the bottom: the two charts, two thirds wide each, take a row each and stretch to fill it;
 * the three lists share the last row. Every row is full.
 */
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
    await waitFor(() => expect(rowsFill()).toBe(true))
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
  return (
    [...card.querySelectorAll<HTMLElement | SVGElement>('*')]
      // The resize edges straddle the border on purpose.
      .filter((element) => !element.closest('[data-resize-edge]'))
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
  )
}

/** The cards' ids, row by row, as they show. */
const rows = () => {
  const lines = new Map<number, string[]>()
  for (const [id, box] of Object.entries(boxes()).toSorted(
    ([, a], [, b]) => a.top - b.top || a.left - b.left,
  ))
    lines.set(Math.round(box.top), [...(lines.get(Math.round(box.top)) ?? []), id])
  return [...lines.values()]
}
/** The cards' grid: the dashboard area its breakpoints follow. */
const gridBox = () =>
  document.querySelector('[data-dashboard-card]')?.parentElement?.getBoundingClientRect()
/** Every row's cards and their gaps span the grid's width: no row leaves a gap. */
const rowsFill = () => {
  const cards = boxes()
  const width = gridBox()?.width ?? 0
  return rows().every(
    (row) =>
      Math.abs(
        row.reduce((sum, id) => sum + (cards[id]?.width ?? 0), 16 * (row.length - 1)) - width,
      ) < 1,
  )
}
/** How many cards a row holds at most where the grid is this wide: three from 56rem, two from 36rem, else one. */
const columnsAt = (width: number) => (width >= 56 * 16 ? 3 : width >= 36 * 16 ? 2 : 1)
/** Waits for every drawn card's content to sit inside it (Recharts animates bars to a new width first). */
const expectNoOverflow = () =>
  Promise.all(
    [...document.querySelectorAll('[data-dashboard-card]')].map((card) =>
      waitFor(() => expect(overflowing(card)).toEqual([]), { timeout: 5000 }),
    ),
  )
/** Opens Customize and sets a card's width from its width menu. */
const setWidth = async (name: string, width: string) => {
  await userEvent.click(body().getByRole('button', { name: 'Customize' }))
  const panel = within(await body().findByRole('dialog', { name: 'Customize' }))
  await userEvent.click(panel.getByRole('button', { name: new RegExp(`^Width of ${name}:`) }))
  await userEvent.click(await body().findByRole('menuitemradio', { name: width }))
  await waitFor(() => expect(body().queryByRole('menu')).toBeNull())
  await waitFor(() =>
    expect(panel.getByRole('button', { name: `Width of ${name}: ${width}` })).toBeVisible(),
  )
  // The menu gives focus back to its button, whose tooltip takes the first Escape.
  await userEvent.click(body().getByRole('button', { name: 'Customize' }))
  await waitFor(() => expect(body().queryByRole('dialog', { name: 'Customize' })).toBeNull())
}
const savedLayout = () => JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null')

/**
 * A chart goes no narrower than five columns: Customize offers it no third. Three charts set to a half share two rows,
 * their titles, controls, legends and plots inside their cards, and the widths are saved.
 */
export const ChartsAtLeastAHalf: Story = {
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
    await userEvent.click(panel.getByRole('button', { name: /^Width of Cash flow:/ }))
    await expect(await body().findByRole('menuitemradio', { name: 'A third' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body().queryByRole('menu')).toBeNull())
    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    await waitFor(() => expect(body().queryByRole('dialog', { name: 'Customize' })).toBeNull())
    await ['Cash flow', 'Active clients', 'Year over year'].reduce(
      (previous, name) => previous.then(() => setWidth(name, 'Half')),
      Promise.resolve(),
    )
    await expect(savedLayout().widths).toEqual({
      'cash-flow': 6,
      'active-clients': 6,
      'year-over-year': 6,
    })
    await waitFor(() => expect(rows()[0]).toEqual(['cash-flow', 'active-clients']))
    await waitFor(() => expect(rowsFill()).toBe(true))
    await expectNoOverflow()
  },
}
export const ChartsAtLeastAHalfDark = dark(ChartsAtLeastAHalf)

/**
 * Three lists at a third, then the charts at seven and five columns (five their narrowest) and two thirds beside
 * Today: the layout every width story lays out.
 */
const narrowest = {
  order: [
    'attention',
    'spending',
    'engagements',
    'cash-flow',
    'active-clients',
    'year-over-year',
    'today',
  ],
  hidden: [],
  widths: { 'cash-flow': 7, 'active-clients': 5 },
}
/**
 * The same saved layout at one window width, sidebar open or collapsed: the grid holds as many cards a row as its
 * own width allows (three from 56rem, two from 36rem, one below), every row is full, nothing spills out of a card,
 * and the saved order is kept. `columns`: what this width shows; the check runs whenever the window is that wide.
 */
const atWidth = (
  width: number,
  columns: number,
  sidebar: 'expanded' | 'collapsed' = 'expanded',
): Story => ({
  parameters: {
    viewport: {
      options: {
        [`w${width}`]: { name: `${width}px`, styles: { width: `${width}px`, height: '900px' } },
      },
    },
  },
  globals: { viewport: { value: `w${width}` } },
  beforeEach: () => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(narrowest))
    localStorage.setItem('helvetly:sidebar', sidebar)
    return () => {
      localStorage.removeItem(LAYOUT_KEY)
      localStorage.removeItem('helvetly:sidebar')
    }
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Engagements')
    const expected = columnsAt(gridBox()?.width ?? 0)
    // Run at another width (the visual suites take every story at 1440 and 390), the grid follows that width.
    if (window.innerWidth === width) await expect(expected).toBe(columns)
    await waitFor(() => expect(Math.max(...rows().map((row) => row.length))).toBe(expected))
    await expect(rows().flat()).toEqual(narrowest.order.filter((id) => id in boxes()))
    await waitFor(() => expect(rowsFill()).toBe(true))
    // The grid fills the page at every width (no cap on ultrawide screens): only the page's padding is left.
    const grid = document.querySelector('[data-dashboard-card]')?.parentElement
    const page = grid?.parentElement?.closest<HTMLElement>('.flex-1')
    const style = page ? getComputedStyle(page) : null
    const inner =
      page && style
        ? page.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        : 0
    await expect(Math.abs(inner - (gridBox()?.width ?? 0))).toBeLessThanOrEqual(1)
    await expectNoOverflow()
  },
})
export const WidthPhone = atWidth(390, 1)
/** A tablet upright: the sidebar is a rail, two cards a row. */
export const WidthTablet = atWidth(768, 2)
export const WidthTabletLandscape = atWidth(1024, 2)
/** The sidebar collapsed gives three a row their room. */
export const WidthTabletLandscapeCollapsed = atWidth(1024, 3, 'collapsed')
export const WidthLaptop = atWidth(1280, 3)
export const WidthLaptopLarge = atWidth(1440, 3)
export const WidthDesktop = atWidth(1728, 3)
export const WidthFullHd = atWidth(1920, 3)
export const WidthUltrawide = atWidth(2560, 3)

/**
 * Two charts saved at a third before charts had a minimum load at five columns, their narrowest, and share their row; the
 * next chart, two thirds wide, and Needs attention fill the next.
 */
export const RowsFill: Story = {
  beforeEach: () => {
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({
        order: ['cash-flow', 'year-over-year', 'active-clients', 'attention', 'spending'],
        hidden: [],
        widths: { 'cash-flow': 4, 'year-over-year': 4 },
      }),
    )
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Active clients')
    await waitFor(() => {
      const [first, second] = rows()
      expect(first).toEqual(['cash-flow', 'year-over-year'])
      expect(second).toEqual(['active-clients', 'attention'])
      const cards = boxes()
      expect(
        Math.abs((cards['cash-flow']?.width ?? 0) - (cards['year-over-year']?.width ?? 0)),
      ).toBeLessThan(1)
    })
    await waitFor(() => expect(rowsFill()).toBe(true))
    await expectNoOverflow()
  },
}

/**
 * Any card has a width, lists too: Needs attention set to the full row takes a row of its own, and back at a third
 * sits beside Cash flow again; a width back at its default is no longer saved, so Reset has nothing left to undo.
 */
export const ListWidth: Story = {
  beforeEach: () => {
    localStorage.removeItem(LAYOUT_KEY)
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Spending by category')
    await setWidth('Needs attention', 'Full row')
    await expect(savedLayout().widths).toEqual({ attention: 12 })
    await waitFor(() => expect(rows().slice(0, 2)).toEqual([['cash-flow'], ['attention']]))
    await waitFor(() => expect(rowsFill()).toBe(true))
    await setWidth('Needs attention', 'A third')
    await expect(savedLayout().widths).toEqual({})
    await waitFor(() => expect(rows()[0]).toEqual(['cash-flow', 'attention']))
    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const panel = within(await body().findByRole('dialog', { name: 'Customize' }))
    await expect(panel.getByRole('button', { name: 'Reset layout' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
  },
}

/** Drags a card's grip to a point, step by step, and drops it there. */
const dragTo = async (
  name: string,
  to: () => { x: number; y: number },
  pointerType: 'mouse' | 'touch' = 'mouse',
) => {
  const grip = body().getByRole('button', { name: `Move ${name}` })
  const from = grip.getBoundingClientRect()
  grip.dispatchEvent(pointer('pointerdown', from.x + 4, from.y + 4, pointerType))
  const target = to()
  for (let step = 1; step <= 5; step++)
    window.dispatchEvent(
      pointer(
        'pointermove',
        from.x + ((target.x - from.x) * step) / 5,
        from.y + ((target.y - from.y) * step) / 5,
        pointerType,
      ),
    )
  return target
}

/**
 * Where three fit, a card dropped beside another joins its row: Spending dragged onto the left of Needs attention
 * makes Spending, Needs attention and Engagements a row of thirds, and Year over year, left alone in its row, fills
 * it. The preview shows this before the drop; the drop saves order and widths.
 */
export const DragIntoRow: Story = {
  beforeEach: () => {
    localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({
        order: ['spending', 'year-over-year', 'attention', 'engagements', 'cash-flow', 'today'],
        hidden: [],
      }),
    )
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Engagements')
    if (columnsAt(gridBox()?.width ?? 0) < 3) return
    await waitFor(() =>
      expect(rows().slice(0, 2)).toEqual([
        ['spending', 'year-over-year'],
        ['attention', 'engagements'],
      ]),
    )
    document.querySelector('[data-dashboard-card="spending"]')?.scrollIntoView({ block: 'start' })
    const target = await dragTo('Spending by category', () => {
      const attention = boxes().attention
      if (!attention) throw new Error('Needs attention is not drawn')
      // Left of its middle, and over the card in the row that the preview leaves there, whichever it shows.
      return { x: attention.left + attention.width * 0.4, y: attention.top + 60 }
    })
    await waitFor(() =>
      expect(rows().slice(0, 2)).toEqual([
        ['year-over-year'],
        ['spending', 'attention', 'engagements'],
      ]),
    )
    await expect(document.querySelector('[data-dashboard-card="spending"]')).toHaveAttribute(
      'data-placeholder',
      'pointer',
    )
    window.dispatchEvent(pointer('pointerup', target.x, target.y))
    await waitFor(() => expect(document.querySelector('[data-placeholder]')).toBeNull())
    await waitFor(() => expect(rowsFill()).toBe(true))
    await expect(rows().slice(0, 2)).toEqual([
      ['year-over-year'],
      ['spending', 'attention', 'engagements'],
    ])
    await expect(savedLayout()).toMatchObject({
      order: [
        'year-over-year',
        'spending',
        'attention',
        'engagements',
        'cash-flow',
        'today',
        'active-clients',
      ],
      widths: { 'year-over-year': 12 },
    })
    await expectNoOverflow()
  },
}

/** A card's resize handle on one edge. */
const edge = (name: string, side: 'left' | 'right') =>
  body().getByRole('slider', { name: `Resize ${name} from its ${side} edge` })
/** Presses an edge's handle and moves the pointer `columns` grid columns across, without letting go. */
const dragEdge = (handle: HTMLElement, columns: number) => {
  const grid = gridBox()
  if (!grid) throw new Error('No dashboard grid')
  const column = (grid.width + 16) / 12
  const from = handle.getBoundingClientRect()
  const x = from.left + from.width / 2
  const y = from.top + 20
  handle.dispatchEvent(pointer('pointerdown', x, y))
  for (let step = 1; step <= 4; step++)
    window.dispatchEvent(pointer('pointermove', x + (columns * column * step) / 4, y))
  return { x: x + columns * column, y }
}

/**
 * Where three fit, a card's edge resizes it a grid column at a time: Needs attention's left edge dragged one column
 * left previews five columns beside Cash flow at seven, which gives way one column at a time down to its own minimum,
 * and the release saves both. Past what the row can give, the card wraps; Escape puts it back. A chart's edge stops at
 * five columns. By keyboard the arrows step the width a column at a time, back to the default.
 */
export const EdgeResize: Story = {
  beforeEach: () => {
    localStorage.removeItem(LAYOUT_KEY)
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Spending by category')
    if (columnsAt(gridBox()?.width ?? 0) < 3) return
    document.querySelector('[data-dashboard-card="cash-flow"]')?.scrollIntoView({ block: 'start' })
    await waitFor(() => expect(rows()[0]).toEqual(['cash-flow', 'attention']))
    const left = edge('Needs attention', 'left')
    await expect(left).toHaveAttribute('aria-valuetext', 'A third')

    let end = dragEdge(left, -1.2)
    // The live preview: seven and five columns, nothing saved yet.
    await waitFor(() => {
      const cards = boxes()
      const ratio = (cards['cash-flow']?.width ?? 0) / (cards.attention?.width ?? 1)
      expect(ratio).toBeGreaterThan(1.3)
      expect(ratio).toBeLessThan(1.5)
    })
    await expect(left.parentElement).toHaveAttribute('data-active', 'true')
    await expect(localStorage.getItem(LAYOUT_KEY)).toBeNull()
    window.dispatchEvent(pointer('pointerup', end.x, end.y))
    await waitFor(() => expect(savedLayout().widths).toEqual({ 'cash-flow': 7, attention: 5 }))
    await expect(left.parentElement).not.toHaveAttribute('data-active')
    await expect(left).toHaveAttribute('aria-valuetext', '5 of 12 columns')
    await expect(body().getByText('Width of Needs attention: 5 of 12 columns')).toBeInTheDocument()
    // Customize names the width it has no preset for and marks it chosen among the presets.
    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    const panel = within(await body().findByRole('dialog', { name: 'Customize' }))
    await userEvent.click(
      panel.getByRole('button', { name: 'Width of Needs attention: 5 of 12 columns' }),
    )
    await expect(
      await body().findByRole('menuitemradio', { name: '5 of 12 columns' }),
    ).toHaveAttribute('aria-checked', 'true')
    await expect(body().getAllByRole('menuitemradio')).toHaveLength(5)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body().queryByRole('menu')).toBeNull())
    await userEvent.click(body().getByRole('button', { name: 'Customize' }))
    await waitFor(() => expect(body().queryByRole('dialog', { name: 'Customize' })).toBeNull())

    // Two more columns fit beside the chart at its minimum, one more does not: the preview wraps it; Escape cancels.
    end = dragEdge(left, -2.2)
    await waitFor(() => expect(left).toHaveAttribute('aria-valuetext', '7 of 12 columns'))
    await expect(rows()[0]).toEqual(['cash-flow', 'attention'])
    const column = ((gridBox()?.width ?? 0) + 16) / 12
    window.dispatchEvent(pointer('pointermove', end.x - column, end.y))
    await waitFor(() => expect(rows().slice(0, 2)).toEqual([['cash-flow'], ['attention']]))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(rows()[0]).toEqual(['cash-flow', 'attention']))
    window.dispatchEvent(pointer('pointerup', end.x, end.y))
    await expect(savedLayout().widths).toEqual({ 'cash-flow': 7, attention: 5 })

    // A chart's edge stops at five columns, however far it goes.
    end = dragEdge(edge('Cash flow', 'right'), -6)
    await waitFor(() =>
      expect(edge('Cash flow', 'right')).toHaveAttribute('aria-valuetext', '5 of 12 columns'),
    )
    await userEvent.keyboard('{Escape}')
    window.dispatchEvent(pointer('pointerup', end.x, end.y))
    await expect(savedLayout().widths).toEqual({ 'cash-flow': 7, attention: 5 })

    // By keyboard the edge is a range input over the columns, negative on the left edge so the left arrow widens:
    // the right arrow steps Needs attention back to a third, its minimum, and Cash flow takes the column back.
    const handle = edge('Needs attention', 'left')
    await expect(handle).toHaveAttribute('min', '-12')
    await expect(handle).toHaveAttribute('max', '-4')
    await expect(handle).toHaveValue('-5')
    // What the browser's own right arrow does to a range input; the test's keyboard does not step one.
    fireEvent.change(handle, { target: { value: '-4' } })
    await waitFor(() => expect(savedLayout().widths).toEqual({}))
    await expect(edge('Needs attention', 'left')).toHaveAttribute('aria-valuetext', 'A third')
    await expect(edge('Cash flow', 'right')).toHaveAttribute('min', '5')
  },
}

/** On a phone the edges have no handles: one card a row. */
export const EdgeResizePhone: Story = {
  ...phone(EdgeResize),
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Spending by category')
    await expect(body().queryByRole('slider', { name: /^Resize / })).toBeNull()
  },
}

/** On a tablet (two a row) a touch drag changes places: the card moves past the next one, widths untouched. */
export const DragOnTablet: Story = {
  ...atWidth(768, 2),
  beforeEach: () => {
    localStorage.removeItem(LAYOUT_KEY)
    return () => localStorage.removeItem(LAYOUT_KEY)
  },
  play: async (context) => {
    await shows(/Cash flow/i)?.(context)
    await cardNamed('Spending by category')
    if (columnsAt(gridBox()?.width ?? 0) !== 2) return
    document.querySelector('[data-dashboard-card="cash-flow"]')?.scrollIntoView({ block: 'start' })
    const target = await dragTo(
      'Cash flow',
      () => {
        const attention = boxes().attention
        if (!attention) throw new Error('Needs attention is not drawn')
        return { x: attention.left + attention.width / 2, y: attention.bottom - 20 }
      },
      'touch',
    )
    await waitFor(() => expect(shownOrder().slice(0, 2)).toEqual(['Needs attention', 'Cash flow']))
    window.dispatchEvent(pointer('pointerup', target.x, target.y, 'touch'))
    await waitFor(() =>
      expect(savedLayout()?.order.slice(0, 2)).toEqual(['attention', 'cash-flow']),
    )
    await expect(savedLayout().widths).toEqual({})
  },
}

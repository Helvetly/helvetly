import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { getRouter } from '@storybook/nextjs-vite/navigation.mock'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, within } from 'storybook/test'

import { StatisticsPage } from '@/components/statistics/statistics-page'
import type { Statistics, VATPeriod } from '@/lib/statistics'

import { storySession } from '../screen-fixtures'
import { closeHeidi, dark, desktop, Frame, pageParameters, phone } from './frame'

const year = new Date().getFullYear()
const today = new Date().toISOString().slice(0, 10)
const money = (n: number) => n.toFixed(2)
const REVENUE = [8, 9.5, 12, 7, 11, 14, 6, 9, 13, 15, 12, 0]
const EXPENSES = [3, 2.5, 4, 3.2, 2.8, 5, 2, 3, 3.5, 4, 3.1, 0]

const period = (
  name: string,
  from: string,
  to: string,
  output: number,
  input: number,
  current = false,
): VATPeriod => ({
  period: name,
  from,
  to,
  due: '',
  output: money(output),
  input: money(input),
  payable: money(output - input),
  current,
})
const quarter = Math.floor(new Date().getMonth() / 3)

const full: Statistics = {
  year,
  years: [year, year - 1, year - 2],
  currency: 'CHF',
  through: today,
  hidden: [],
  revenue: { amount: '124300.00', previous: '60050.00', count: 48 },
  expenses: { amount: '38420.00', previous: '41200.00', count: 132 },
  result: { amount: '85880.00', previous: '18850.00', count: 0 },
  expenses_to_check: 3,
  months: REVENUE.map((r, i) => ({
    month: `${year}-${String(i + 1).padStart(2, '0')}`,
    revenue: money(r * 1000),
    expenses: money((EXPENSES[i] ?? 0) * 1000),
    previous_revenue: money(r * 520),
    previous_expenses: money((EXPENSES[i] ?? 0) * 1100),
  })),
  sources: [
    { id: 'engagements', name: '', amount: '68000.00', previous: '30000.00' },
    { id: 'one_off', name: '', amount: '41300.00', previous: '25050.00' },
    { id: 'sessions', name: '', amount: '15000.00', previous: '5000.00' },
  ],
  clients: {
    top: [
      { id: 'cli_1', name: 'Bergbahnen Engelberg AG', amount: '38200.00', previous: '12000.00' },
      { id: 'cli_2', name: 'Studio Lumen GmbH', amount: '21400.00', previous: '24000.00' },
      { id: 'cli_3', name: 'Praxis Dr. Keller', amount: '16800.00', previous: '0.00' },
      { id: 'cli_4', name: 'Café Rosengarten', amount: '9400.00', previous: '7000.00' },
      { id: 'cli_5', name: 'Velo Zürich', amount: '7200.00', previous: '6500.00' },
    ],
    others: { count: 14, amount: '31300.00' },
  },
  categories: {
    top: [
      { id: '6500', name: 'Office and administration', amount: '12800.00', previous: '11000.00' },
      { id: '6200', name: 'Travel', amount: '9100.00', previous: '12500.00' },
      { id: '6600', name: 'Advertising', amount: '7200.00', previous: '6000.00' },
    ],
    others: { count: 4, amount: '9320.00' },
  },
  suppliers: {
    top: [
      { id: 'Swisscom', name: 'Swisscom', amount: '4800.00', previous: '4600.00' },
      { id: 'SBB', name: 'SBB', amount: '3900.00', previous: '5200.00' },
      { id: '', name: '', amount: '1200.00', previous: '0.00' },
    ],
    others: { count: 21, amount: '28520.00' },
  },
  vat: {
    kind: 'vat',
    default: 'quarters',
    quarters: [0, 1, 2, 3].map((q) => ({
      ...period(
        `${year}-Q${q + 1}`,
        `${year}-0${3 * q + 1}-01`,
        `${year}-${3 * q + 3}-30`,
        2400 + q * 300,
        700,
        q === quarter,
      ),
      due: `${year}-${String(Math.min(3 * q + 5, 12)).padStart(2, '0')}-29`,
    })),
    halves: [0, 1].map((h) =>
      period(
        `${year}-H${h + 1}`,
        `${year}-01-01`,
        `${year}-06-30`,
        5100 + h * 1200,
        1400,
        h === Math.floor(quarter / 2),
      ),
    ),
    total: period(String(year), `${year}-01-01`, `${year}-12-31`, 12000, 2800),
  },
  ageing: [
    { key: 'current', amount: '14200.00', count: 6 },
    { key: '1_30', amount: '3800.00', count: 2 },
    { key: '31_60', amount: '0.00', count: 0 },
    { key: '61_90', amount: '1250.00', count: 1 },
    { key: 'over_90', amount: '0.00', count: 0 },
  ],
  other_currencies: [{ currency: 'EUR', count: 2 }],
}

const zero = (m: Statistics['months'][number]) => ({
  ...m,
  revenue: '0.00',
  expenses: '0.00',
  previous_revenue: '0.00',
  previous_expenses: '0.00',
})
const empty: Statistics = {
  ...full,
  years: [year],
  revenue: { amount: '0.00', previous: '0.00', count: 0 },
  expenses: { amount: '0.00', previous: '0.00', count: 0 },
  result: { amount: '0.00', previous: '0.00', count: 0 },
  expenses_to_check: 0,
  months: full.months.map(zero),
  sources: [],
  clients: { top: [], others: { count: 0, amount: '0.00' } },
  categories: { top: [], others: { count: 0, amount: '0.00' } },
  suppliers: { top: [], others: { count: 0, amount: '0.00' } },
  vat: null,
  ageing: full.ageing.map((b) => ({ ...b, amount: '0.00', count: 0 })),
  other_currencies: [],
}
const invoicesOnly: Statistics = {
  ...full,
  hidden: ['expenses', 'vat'],
  expenses: null,
  result: null,
  expenses_to_check: 0,
  months: full.months.map((m) => ({ ...m, expenses: '0.00', previous_expenses: '0.00' })),
  categories: null,
  suppliers: null,
  vat: null,
}
const usSeller: Statistics = {
  ...full,
  currency: 'USD',
  vat: {
    kind: 'sales_tax',
    default: 'quarters',
    quarters:
      full.vat?.quarters.map((p) => ({ ...p, input: '0.00', payable: p.output, due: '' })) ?? [],
    halves:
      full.vat?.halves.map((p) => ({ ...p, input: '0.00', payable: p.output, due: '' })) ?? [],
    total: { ...period(String(year), `${year}-01-01`, `${year}-12-31`, 12000, 0) },
  },
}

const handlers = (data: Statistics, scopes = ['*:*']) => [
  http.get('/api/v1/session', () =>
    HttpResponse.json({
      ...storySession,
      role: scopes.includes('*:*') ? 'owner' : 'member',
      scopes,
    }),
  ),
  http.get('/api/v1/reports/statistics', () => HttpResponse.json({ data })),
]

const meta = {
  title: 'Pages/Statistics',
  beforeEach: () => closeHeidi(),
  parameters: pageParameters('/statistics', {}, handlers(full)),
  render: () => (
    <Frame>
      <StatisticsPage />
    </Frame>
  ),
  globals: desktop,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)
const section = async (name: string) => {
  const heading = await body().findByRole('heading', { name, level: 2 }, { timeout: 8000 })
  const card = heading.closest('section')
  if (!card) throw new Error(`${name} is not a section`)
  return within(card)
}
/** A key figure's card by its label. */
const figure = async (label: string) => {
  const row = await body().findByRole('region', { name: 'Key figures' }, { timeout: 8000 })
  const card = [...row.children].find((child) => child.textContent?.startsWith(label))
  if (!(card instanceof HTMLElement)) throw new Error(`No key figure ${label}`)
  return within(card)
}
/** The page scrolls up and down only: nothing sticks out sideways. */
const fitsSideways = async () => {
  const main = document.querySelector('main')
  if (!main) throw new Error('No main')
  await expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth)
  // A wide table scrolls sideways inside its own region, on purpose.
  const wide = [...main.querySelectorAll('section')].filter(
    (card) =>
      getComputedStyle(card).overflowX === 'visible' && card.scrollWidth > card.clientWidth + 1,
  )
  await expect(wide).toEqual([])
}

/** The year in figures against the year before, the VAT, the months, where money comes from and goes, and ageing. */
export const Full: Story = {
  play: async () => {
    await body().findByRole(
      'heading',
      { name: `Your year ${year} so far`, level: 1 },
      { timeout: 8000 },
    )
    // The year is chosen in the page's header, like the dashboard's period.
    await expect(body().getByRole('button', { name: `Year ${year}` })).toBeVisible()
    await fitsSideways()
    const revenue = await figure('Revenue')
    await expect(revenue.getByText('+107%')).toBeVisible()
    await expect(revenue.getByText(/^vs /)).toBeVisible()
    await expect(revenue.getByRole('link', { name: 'Revenue' })).toHaveAttribute(
      'href',
      '/invoices/',
    )
    await expect(revenue.getByRole('button', { name: 'About Revenue' })).toBeVisible()
    const expenses = await figure('Expenses')
    // less spending is good news
    await expect(expenses.getByText(/7%$/)).toHaveClass('text-success')
    await expect(expenses.getByRole('link', { name: '3 expenses to check' })).toHaveAttribute(
      'href',
      `/expenses/?view=review&from=${year}-01-01&to=${year}-12-31`,
    )
    await expect((await figure('Estimated result')).queryByRole('link')).toBeNull()
    await expect(body().getByRole('link', { name: /^VAT to pay for Q\d/ })).toHaveAttribute(
      'href',
      '#vat',
    )

    // The rest of the cards, as they first show.
    await expect(await section('VAT to pay')).toBeTruthy()
    await expect((await section('Month by month')).queryByRole('table')).toBeNull()
    await fitsSideways()
  },
}
export const FullDark = dark(Full)

/** The Dashboard's second tab: Statistics is current, Dashboard goes back, and the year is its only action. */
export const Tabs: Story = {
  beforeEach: () => {
    getRouter().push.mockClear()
    return closeHeidi()
  },
  play: async () => {
    const tabs = within(await body().findByRole('navigation', { name: 'Views' }))
    await expect(tabs.getByRole('button', { name: 'Statistics' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(body().getByRole('button', { name: `Year ${year}` })).toBeVisible()
    await expect(body().queryByRole('button', { name: /New invoice/ })).toBeNull()
    await userEvent.click(tabs.getByRole('button', { name: 'Dashboard' }))
    await expect(getRouter().push).toHaveBeenCalledWith('/')
  },
}
export const FullPhone = phone(Full)

/** The VAT periods, the month table, the links of the rankings and ages, and the fine print in the heading's (?). */
export const Interactions: Story = {
  play: async () => {
    await body().findByRole('heading', { level: 1 }, { timeout: 8000 })
    const vat = await section('VAT to pay')
    await expect(vat.getByRole('row', { current: 'date' })).toHaveTextContent('Current')
    await userEvent.click(vat.getByRole('radio', { name: 'Half-years' }))
    await expect(vat.getAllByRole('row')).toHaveLength(4) // head, two halves, the year

    const months = await section('Month by month')
    await expect(months.queryByRole('table')).toBeNull()
    await userEvent.click(months.getByRole('button', { name: 'Show the figures' }))
    await expect(months.getByRole('table', { name: 'Month by month' })).toBeVisible()

    const clients = await section('Main clients')
    await expect(clients.getByRole('link', { name: 'Bergbahnen Engelberg AG' })).toHaveAttribute(
      'href',
      '/clients/?id=cli_1',
    )
    await expect(clients.getByText('Others · 14 clients')).toBeVisible()
    await expect((await section('Main suppliers')).getByText('No supplier')).toBeVisible()
    await expect(
      (await section('Where the money comes from')).getByText('Engagements'),
    ).toBeVisible()
    await expect(
      (await section('Unpaid invoices by age')).getByText('61–90 days late'),
    ).toBeVisible()
    // What the amounts are and leave out: in the heading's (?).
    const about = body().getByRole('button', { name: `About Your year ${year} so far` })
    await userEvent.hover(about)
    await expect(
      (await body().findAllByText(/Not included: 2 documents in EUR/)).length,
    ).toBeGreaterThan(0)
    await fitsSideways()
  },
}
export const InteractionsPhone = phone(Interactions)

/** A new workspace's year: it says what will show up, nothing else. */
export const Empty: Story = {
  parameters: pageParameters('/statistics', {}, handlers(empty)),
  play: async () => {
    await expect(
      await body().findByText(`No figures for ${year} yet`, {}, { timeout: 8000 }),
    ).toBeVisible()
    await expect(body().queryByRole('heading', { name: 'Month by month' })).toBeNull()
    await expect(body().queryByRole('heading', { name: 'Unpaid invoices by age' })).toBeNull()
  },
}
export const EmptyDark = dark(Empty)
export const EmptyPhone = phone(Empty)

/** Another year from the header's menu. */
export const ChooseYear: Story = {
  play: async () => {
    await userEvent.click(
      await body().findByRole('button', { name: `Year ${year}` }, { timeout: 8000 }),
    )
    await userEvent.click(await body().findByRole('menuitemradio', { name: String(year - 1) }))
    await expect(
      await body().findByRole('button', { name: `Year ${year - 1}` }, { timeout: 8000 }),
    ).toBeVisible()
  },
}

/** A member who reads invoices only: no expense or VAT section, and the page says why. */
export const NoExpensePermission: Story = {
  parameters: pageParameters(
    '/statistics',
    {},
    handlers(invoicesOnly, ['read:invoices', 'read:clients']),
  ),
  play: async () => {
    await expect(
      await body().findByText('Some figures are hidden', {}, { timeout: 8000 }),
    ).toBeVisible()
    await expect(
      body().getByText(/Expenses, categories and suppliers need access to expenses/),
    ).toBeVisible()
    await expect(await figure('Revenue')).toBeTruthy()
    await expect(body().queryByText('Expenses', { selector: 'span' })).toBeNull()
    await expect(body().queryByText('Estimated result')).toBeNull()
    await expect(body().queryByRole('heading', { name: 'VAT to pay' })).toBeNull()
  },
}

/** A US seller: sales tax collected per quarter instead of VAT, no deadline column. */
export const USSeller: Story = {
  parameters: pageParameters('/statistics', {}, handlers(usSeller)),
  play: async () => {
    const tax = await section('Sales tax collected')
    await expect(tax.getByRole('columnheader', { name: 'Collected' })).toBeVisible()
    await expect(tax.queryByRole('columnheader', { name: 'VAT recovered' })).toBeNull()
    await expect(body().queryByRole('link', { name: /VAT to pay for/ })).toBeNull()
    await expect((await figure('Revenue')).getByText(/^USD/)).toBeVisible()
  },
}

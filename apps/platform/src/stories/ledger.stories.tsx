import { SidebarInset, SidebarProvider } from '@helvetly/ui/components/sidebar'
import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { LedgerPage } from '@/components/settings/ledger'
import type { LedgerAccounts, LedgerBalance, LedgerReport } from '@/lib/ledger'
import { sampleSettings } from '@/test/invoice-api'

const session = (role: string) => ({
  user: { id: 'usr_story', email: 'anna@example.com', name: 'Anna Muster', avatar_url: null },
  workspace: { id: 'wrk_story', name: 'Muster AG', timezone: 'Europe/Zurich' },
  role,
  // a member here views the books but has no edit right on them
  scopes: role === 'member' ? ['read:*'] : ['*:*'],
  onboarded: true,
  csrf_token: 'storybook-only',
})

const bal = (account: string, name: string, debit: string, credit: string, closing: string) =>
  ({ account, name, currency: 'CHF', opening: '0.00', debit, credit, closing }) as LedgerBalance

const balances = [
  bal('1000', 'Kasse', '1081.00', '0.00', '1081.00'),
  bal('1100', 'Forderungen aus Lieferungen und Leistungen', '1081.00', '1081.00', '0.00'),
  { ...bal('1020', 'Bank EUR', '200.00', '0.00', '200.00'), currency: 'EUR' },
  bal('2200', 'Geschuldete MWST', '0.00', '81.00', '-81.00'),
  bal('3200', 'Dienstleistungserlöse', '0.00', '1000.00', '-1000.00'),
]

const accounts: LedgerAccounts = {
  receivables: '1100',
  revenue: '3200',
  output_vat: '2200',
  rounding: '3800',
  payables: '2000',
  member_payable: '2210',
  input_vat_material: '1170',
  input_vat_other: '1171',
  bank: { bank_transfer: '1020', cash: '1000' },
}

const line = (
  date: string,
  ref: string,
  description: string,
  contra: string,
  debit: string,
  credit: string,
  balance: string,
) => ({ date, ref, description, contra, debit, credit, balance })

const handlers = (role: string, report: Partial<LedgerReport> = {}, fail = false) => [
  http.get('/api/v1/session', () => HttpResponse.json(session(role))),
  http.get('/api/v1/ledger', () =>
    fail
      ? HttpResponse.json(
          { error: { code: 'boom', message: 'The ledger is unavailable.' } },
          { status: 500 },
        )
      : HttpResponse.json({
          data: {
            from: '2026-01-01',
            to: '2026-12-31',
            currency: 'CHF',
            balances,
            unposted: [],
            ...report,
          },
        }),
  ),
  http.get('/api/v1/ledger/accounts/:code', ({ params }) =>
    HttpResponse.json({
      data: {
        account: params.code,
        name: 'Forderungen aus Lieferungen und Leistungen',
        currency: 'CHF',
        opening: '0.00',
        closing: '0.00',
        lines: [
          line(
            '2026-03-01',
            'RE-2026-0001',
            'Invoice RE-2026-0001 · Website relaunch',
            '3200',
            '1081.00',
            '0.00',
            '1081.00',
          ),
          line(
            '2026-03-28',
            'RE-2026-0001',
            'Payment RE-2026-0001',
            '1000',
            '0.00',
            '1081.00',
            '0.00',
          ),
          line(
            '2026-04-02',
            'RE-2026-0002',
            'Invoice RE-2026-0002 · Hosting and maintenance April to June',
            '3200',
            '2222.00',
            '0.00',
            '2222.00',
          ),
          line(
            '2026-04-30',
            'RE-2026-0002',
            'Payment RE-2026-0002',
            '1020',
            '0.00',
            '2222.00',
            '0.00',
          ),
        ],
      },
    }),
  ),
  http.get('/api/v1/ledger/settings', () => HttpResponse.json({ data: accounts })),
  http.put('/api/v1/ledger/settings', () =>
    HttpResponse.json(
      {
        error: {
          code: 'validation_failed',
          message: 'Check the fields.',
          details: { fields: { revenue: 'Use 3 to 10 digits.' } },
        },
      },
      { status: 422 },
    ),
  ),
]

/** A seller in the United States: its invoice settings say so. */
const usSeller = http.get('/api/v1/invoice-settings', () =>
  HttpResponse.json({
    data: sampleSettings({ seller: { ...sampleSettings().seller, country: 'US' } }),
  }),
)

const page = (
  <TooltipProvider>
    <SidebarProvider>
      <SidebarInset>
        <LedgerPage />
      </SidebarInset>
    </SidebarProvider>
  </TooltipProvider>
)

const meta = {
  title: 'Books/Ledger',
  parameters: { layout: 'fullscreen', ownMain: true },
  render: () => page,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = (el: HTMLElement) => within(el.ownerDocument.body)

export const Loaded: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Kasse')).toBeVisible()
    await expect(c.getByText('EUR')).toBeVisible()
    // Accounts sit under their class of the Swiss SME chart, and the totals agree.
    const classes = c.getAllByRole('rowheader').map((cell) => cell.textContent)
    await expect(classes).toEqual(
      expect.arrayContaining(['1Assets', '2Liabilities and equity', '3Operating revenue']),
    )
    await expect(c.getByText('Debits equal credits')).toBeVisible()
    // The period select groups its quarters and months.
    const period = c.getByRole('combobox', { name: 'Period' })
    await expect([...period.querySelectorAll('optgroup')].map((g) => g.label)).toEqual([
      'Quarters',
      'Months',
    ])
    await userEvent.click(c.getByRole('button', { name: /^1100 / }))
    const drawer = body(canvasElement)
    const dialog = await drawer.findByRole('dialog')
    // the drawer slides in
    await waitFor(() => expect(within(dialog).getAllByText('RE-2026-0002')[0]).toBeVisible())
    await expect(within(dialog).getAllByText('Closing balance')[0]).toBeVisible()
    await expect(within(dialog).getAllByText('Dienstleistungserlöse')[0]).toBeVisible()
    // Wide enough that the statement needs no sideways scroll.
    const table = dialog.querySelector('table')?.parentElement
    await waitFor(() => expect(table?.scrollWidth).toBeLessThanOrEqual(table?.clientWidth ?? 0))
  },
}

/** The Saldenliste alone: classes with subtotals, quiet dashes for zero, the balanced total. */
export const TrialBalance: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Debits equal credits')).toBeVisible()
    await expect(c.getByRole('rowheader', { name: /Total · CHF/ })).toBeVisible()
  },
}

/** A Swiss seller's export menu has only the Swiss formats: no QuickBooks, no 1099, no hint. */
export const ExportsSwiss: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Kasse')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /Export/ }))
    const menu = await body(canvasElement).findByRole('menu')
    await expect(within(menu).getByRole('menuitem', { name: 'Banana' })).toBeVisible()
    await expect(within(menu).queryByRole('menuitem', { name: /QuickBooks|1099/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
    await expect(c.queryByRole('button', { name: 'About QuickBooks and 1099' })).toBeNull()
  },
}

/** A US seller also gets QuickBooks files of the period, the year's 1099 summary and what they hold. */
export const ExportsUS: Story = {
  parameters: { msw: { handlers: [...handlers('owner'), usSeller] } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Kasse')).toBeVisible()
    await userEvent.click(await c.findByRole('button', { name: 'About QuickBooks and 1099' }))
    await expect(await body(canvasElement).findByText(/Every supplier is listed/i)).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: /Export/ }))
    const menu = within(await body(canvasElement).findByRole('menu'))
    const year = new Date().getFullYear()
    await expect(menu.getByRole('menuitem', { name: 'QuickBooks: invoices' })).toHaveAttribute(
      'href',
      expect.stringContaining(
        `/api/v1/ledger/quickbooks?from=${year}-01-01&to=${year}-12-31&kind=invoices`,
      ),
    )
    await expect(
      menu.getByRole('menuitem', { name: 'QuickBooks: expenses as bills' }),
    ).toHaveAttribute('href', expect.stringContaining('kind=expenses'))
    await expect(menu.getByRole('menuitem', { name: `1099 summary ${year}` })).toHaveAttribute(
      'href',
      expect.stringContaining(`/api/v1/ledger/1099?year=${year}`),
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body(canvasElement).queryByRole('menu')).toBeNull())
  },
}

/** A header orders the accounts inside each class; the classes keep their places. */
export const SortByHeader: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Debits equal credits')).toBeVisible()
    await expect(c.getByRole('columnheader', { name: /account/i })).toHaveAttribute(
      'aria-sort',
      'ascending',
    )
    const closing = c.getByRole('columnheader', { name: /closing/i })
    await userEvent.click(within(closing).getByRole('button'))
    await waitFor(() => expect(window.location.search).toContain('sort=-closing'))
    const classes = c.getAllByRole('rowheader').map((cell) => cell.textContent)
    await expect(classes.slice(0, 3)).toEqual([
      '1Assets',
      '2Liabilities and equity',
      '3Operating revenue',
    ])
  },
}

export const Empty: Story = {
  parameters: { msw: { handlers: handlers('owner', { balances: [] }) } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Nothing in the ledger for this period')).toBeVisible()
    await expect(c.getByRole('button', { name: /Export/ })).toBeDisabled()
  },
}

export const Unposted: Story = {
  parameters: {
    msw: {
      handlers: handlers('owner', {
        unposted: [
          { ref: 'SB-1', reason: 'self_billed' },
          { ref: 'EX-7', reason: 'no_category' },
        ],
      }),
    },
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('2 documents are not in the ledger')).toBeVisible()
    await expect(c.getByText('SB-1: self-billed invoice')).toBeVisible()
    await expect(c.getByText('EX-7: expense without a category')).toBeVisible()
  },
}

export const Member: Story = {
  parameters: { msw: { handlers: handlers('member') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Accounts' }))
    const drawer = body(canvasElement)
    await expect(await drawer.findByLabelText(/^Revenue/)).toBeDisabled()
    await waitFor(() =>
      expect(drawer.getByText('View only: ask an owner or admin for edit access.')).toBeVisible(),
    )
  },
}

/** The accounts form checks each code itself, names the field and focuses the first wrong one. */
export const SaveInvalid: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Accounts' }))
    const drawer = body(canvasElement)
    const revenue = await drawer.findByLabelText(/^Revenue/)
    await expect(drawer.getByText('Sales')).toBeVisible()
    await expect(drawer.getByText('Bank and cash')).toBeVisible()
    await expect(drawer.getByLabelText(/^TWINT|^Bank transfer/)).toBeVisible()
    await userEvent.clear(revenue)
    await userEvent.type(revenue, '32')
    await userEvent.click(drawer.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(drawer.getByText('Enter an account code of 3 to 10 digits.')).toBeVisible(),
    )
    await expect(revenue).toHaveAttribute('aria-invalid', 'true')
    await expect(revenue).toHaveFocus()
  },
}

/** A code the API refuses comes back under its field. */
export const SaveRefused: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Accounts' }))
    const drawer = body(canvasElement)
    const revenue = await drawer.findByLabelText(/^Revenue/)
    await userEvent.clear(revenue)
    await userEvent.type(revenue, '3400')
    await userEvent.click(drawer.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(drawer.getByText('Use 3 to 10 digits.')).toBeVisible())
  },
}

/** Leaving with unsaved codes asks first. */
export const DiscardChanges: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Accounts' }))
    const drawer = body(canvasElement)
    const revenue = await drawer.findByLabelText(/^Revenue/)
    await userEvent.type(revenue, '1')
    await userEvent.click(drawer.getByRole('button', { name: 'Cancel' }))
    await expect(await drawer.findByText('Discard your changes?')).toBeVisible()
  },
}

export const Error: Story = {
  parameters: { msw: { handlers: handlers('owner', {}, true) } },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('The ledger is unavailable.')).toBeVisible()
  },
}

/** At phone width the table scrolls inside its card, not the page. */
export const Mobile: Story = {
  parameters: { msw: { handlers: handlers('owner') } },
  render: () => (
    <div data-testid="phone" className="w-[390px] overflow-x-auto border border-dashed">
      {page}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const phone = c.getByTestId('phone').getBoundingClientRect()
    const buttons = await Promise.all(
      ['Export', 'Accounts'].map((name) => c.findByRole('button', { name })),
    )
    buttons.forEach((button) =>
      expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(phone.right),
    )
    const table = (await c.findByRole('region', { name: 'Saldenliste' })).getBoundingClientRect()
    await expect(table.right).toBeLessThanOrEqual(
      c.getByTestId('phone').getBoundingClientRect().right,
    )
  },
}

export const Dark: Story = {
  parameters: { msw: { handlers: handlers('owner') }, dark: true },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Kasse')).toBeVisible()
  },
}

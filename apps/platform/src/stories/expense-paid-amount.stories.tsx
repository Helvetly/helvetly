import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { ExpenseForm } from '@/components/expenses/expense-form'
import type { Expense, ExpenseInput } from '@/lib/expenses'
import { fromCents, toCents } from '@/lib/invoices'
import { sampleSettings } from '@/test/invoice-api'

import { expense } from './pages/api'
import { dark, phone } from './pages/frame'
import { storySession } from './screen-fixtures'

const office = {
  id: 'exc_office',
  name: 'Office',
  account_code: '6500',
  is_archived: false,
  expenses_count: 0,
}
const half = (n: bigint, d: bigint) => (2n * n + d) / (2n * d)

/**
 * The server's preview, cut down (expenses.compute): the total of the lines, then the base total either by the rate
 * or, with an amount paid, exactly that amount and the rate derived from it.
 */
function preview(input: Partial<ExpenseInput>): Expense {
  const net = input.amount_mode === 'net'
  const total = (input.lines ?? []).reduce((sum, line) => {
    const amount = toCents(line.amount)
    const vat = net ? half(amount * BigInt(Math.round(Number(line.vat_rate) * 100)), 10_000n) : 0n
    return sum + amount + vat
  }, 0n)
  const paid = input.paid_base_total ? toCents(input.paid_base_total) : null
  const rate =
    paid !== null && total > 0n
      ? half(paid * 1_000_000n, total)
      : BigInt(Math.round(Number(input.exchange_rate ?? '1') * 1_000_000))
  const base = paid !== null && total > 0n ? paid : half(total * rate, 1_000_000n)
  const rateText = (Number(rate) / 1_000_000).toString()
  return expense({
    status: 'draft',
    currency: input.currency ?? 'CHF',
    total: fromCents(total),
    net_total: fromCents(total),
    vat_breakdown: [],
    exchange_rate: rateText,
    paid_base_total: input.paid_base_total ?? null,
    base: {
      currency: 'CHF',
      total: fromCents(base),
      net_total: fromCents(base),
      vat_total: '0.00',
      deductible_vat: '0.00',
    },
  })
}

const saved = fn()
const handlers = [
  http.get('/api/v1/session', () => HttpResponse.json(storySession)),
  http.get('/api/v1/invoice-settings', () => HttpResponse.json({ data: sampleSettings() })),
  http.get('/api/v1/uid-register/search', () => HttpResponse.json({ data: [] })),
  http.get('/api/v1/expense-categories', () => HttpResponse.json({ data: [office] })),
  http.post<never, ExpenseInput>('/api/v1/expenses/preview', async ({ request }) =>
    HttpResponse.json({ data: preview(await request.json()) }),
  ),
  http.post<never, ExpenseInput>('/api/v1/expenses', async ({ request }) => {
    const input = await request.json()
    saved(input)
    return HttpResponse.json({ data: preview(input) }, { status: 201 })
  }),
  http.patch<never, ExpenseInput>('/api/v1/expenses/:id', async ({ request }) => {
    const input = await request.json()
    saved(input)
    return HttpResponse.json({ data: preview(input) })
  }),
]

const meta = {
  title: 'Expenses/Amount paid',
  parameters: { layout: 'fullscreen', msw: { handlers } },
  beforeEach: () => saved.mockClear(),
  render: () => <ExpenseForm onClose={fn()} onSaved={fn()} />,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = within(document.body)
const inUSD = async (amount = '152.00') => {
  await userEvent.type(await body.findByRole('textbox', { name: 'Line 1 amount' }), amount)
  await userEvent.clear(body.getByRole('combobox', { name: 'Line 1 VAT rate' }))
  await userEvent.type(body.getByRole('combobox', { name: 'Line 1 VAT rate' }), '0')
  await userEvent.click(body.getByRole('button', { name: /^Currency/ }))
  await userEvent.click(await body.findByRole('option', { name: /USD/ }))
}
const paidMode = () => userEvent.click(body.getByRole('radio', { name: 'Amount paid in CHF' }))
const paidField = () => body.findByRole('textbox', { name: /^Paid in CHF/ })
const totals = () => body.getByTestId('expense-totals')

/**
 * A card payment: USD 152.00 on the receipt, CHF 132.56 on the statement. The rate is worked out from it, and the
 * summary books exactly what was paid.
 */
export const AmountPaid: Story = {
  play: async () => {
    await inUSD()
    await expect(body.getByRole('radio', { name: 'Exchange rate' })).toBeChecked()
    await paidMode()
    await userEvent.type(await paidField(), '132.56')
    await expect(await body.findByText('= 0.872105 CHF per 1 USD')).toBeVisible()
    await waitFor(() => expect(totals()).toHaveTextContent(/In CHF.*132\.56/))
    await expect(body.queryByRole('textbox', { name: /^Exchange rate/ })).toBeNull()
    await userEvent.click(body.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
    const input = saved.mock.calls[0]?.[0]
    await expect(input).toMatchObject({
      currency: 'USD',
      paid_base_total: '132.56',
      exchange_rate_source: null,
    })
    await expect(input).not.toHaveProperty('exchange_rate')
  },
}
export const AmountPaidDark = dark(AmountPaid)
export const AmountPaidPhone = phone(AmountPaid)

/** Each way keeps what was typed for it; the rate typed comes back when switching back. */
export const SwitchingKeepsEntries: Story = {
  play: async () => {
    await inUSD()
    await userEvent.type(body.getByRole('textbox', { name: /^Exchange rate/ }), '0.87')
    await paidMode()
    const paid = await paidField()
    // The rate hint has its line before it shows: the field below does not move when it appears.
    const before = paid.getBoundingClientRect().bottom
    await userEvent.type(paid, '132.56')
    await body.findByText('= 0.872105 CHF per 1 USD')
    await expect(paid.getBoundingClientRect().bottom).toBe(before)
    await userEvent.click(body.getByRole('radio', { name: 'Exchange rate' }))
    await expect(body.getByRole('textbox', { name: /^Exchange rate/ })).toHaveValue('0.87')
    await waitFor(() => expect(totals()).toHaveTextContent(/In CHF.*132\.24/))
    await paidMode()
    await expect(await paidField()).toHaveValue('132.56')
  },
}

/** An amount paid of 0 is caught before saving, beside the field. */
export const AmountPaidValidation: Story = {
  play: async () => {
    await inUSD()
    await paidMode()
    await userEvent.type(await paidField(), '0')
    await userEvent.click(body.getByRole('button', { name: 'Save draft' }))
    await expect(
      await body.findByText('Enter the amount paid, above 0, e.g. 132.56.'),
    ).toBeVisible()
    await expect(await paidField()).toHaveAttribute('aria-invalid', 'true')
    await expect(saved).not.toHaveBeenCalled()
  },
}

/** Items entered excluding VAT: the amount paid still is the total in CHF to the rappen. */
export const ItemsExclVAT: Story = {
  play: async () => {
    await userEvent.click(await body.findByRole('radio', { name: 'Items' }))
    await userEvent.click(body.getByRole('radio', { name: 'Excl. VAT' }))
    await userEvent.type(body.getByRole('textbox', { name: 'Line 1 description' }), 'Licence')
    await userEvent.type(body.getByRole('textbox', { name: 'Line 1 amount' }), '100.00')
    await userEvent.click(body.getByRole('button', { name: 'Add an item' }))
    await userEvent.type(body.getByRole('textbox', { name: 'Line 2 description' }), 'Support')
    await userEvent.type(body.getByRole('textbox', { name: 'Line 2 amount' }), '33.33')
    await userEvent.click(body.getByRole('button', { name: /^Currency/ }))
    await userEvent.click(await body.findByRole('option', { name: /EUR/ }))
    await userEvent.click(body.getByRole('radio', { name: 'Amount paid in CHF' }))
    await userEvent.type(await body.findByRole('textbox', { name: /^Paid in CHF/ }), '135.01')
    await waitFor(() => expect(totals()).toHaveTextContent(/In CHF.*135\.01/))
    await expect(await body.findByText(/^= 0\.\d+ CHF per 1 EUR$/)).toBeVisible()
  },
}

const paidDraft = expense({
  id: 'exp_paid',
  status: 'draft',
  currency: 'USD',
  total: '152.00',
  net_total: '152.00',
  vat_breakdown: [],
  lines: [
    {
      id: 'exl_1',
      position: 1,
      description: null,
      amount: '152.00',
      vat_rate: '0',
      category: null,
      quantity: null,
      unit_price: null,
    },
  ],
  exchange_rate: '0.872105',
  exchange_rate_date: '2026-11-03',
  exchange_rate_source: 'paid_amount',
  paid_base_total: '132.56',
  base: {
    currency: 'CHF',
    total: '132.56',
    net_total: '132.56',
    vat_total: '0.00',
    deductible_vat: '0.00',
  },
})

/** An expense saved with the amount paid opens that way, and saving keeps it. */
export const EditAmountPaid: Story = {
  render: () => <ExpenseForm expense={paidDraft} onClose={fn()} onSaved={fn()} />,
  play: async () => {
    await expect(await body.findByRole('radio', { name: 'Amount paid in CHF' })).toBeChecked()
    await expect(await paidField()).toHaveValue('132.56')
    await expect(body.getByLabelText('Rate date')).toHaveValue('2026-11-03')
    await expect(await body.findByText('= 0.872105 CHF per 1 USD')).toBeVisible()
    await userEvent.clear(await paidField())
    await userEvent.type(await paidField(), '133.00')
    await userEvent.click(body.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
    await expect(saved.mock.calls[0]?.[0]).toMatchObject({
      paid_base_total: '133.00',
      exchange_rate_date: '2026-11-03',
    })
  },
}

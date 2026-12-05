import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { ExpenseDetail } from '@/components/expenses/expense-detail'
import type { Expense, ExpenseCategory, ExpenseKind } from '@/lib/expenses'

import { expense } from './pages/api'
import { storySession } from './screen-fixtures'

const ID = 'exp_kind'
const travel: ExpenseCategory = {
  id: 'cat_travel',
  name: 'Travel',
  account_code: '6640',
  preset: 'travel',
  vat_treatment: 'standard',
  is_archived: false,
  expenses_count: 1,
}

/** One expense whose kind the drawer's switch changes: each PATCH is recorded and answered as the API would. */
function kindApi(start: Partial<Expense>) {
  let current: Expense
  const saved = fn<(body: Record<string, unknown>) => void>()
  const reset = () => {
    current = expense({
      id: ID,
      number: 12,
      receipts_count: 0,
      supplier_name: 'Dr. Meier',
      ...start,
    })
    saved.mockClear()
  }
  reset()
  const handlers = [
    http.get('/api/v1/session', () => HttpResponse.json(storySession)),
    http.get(`/api/v1/expenses/${ID}`, () => HttpResponse.json({ data: current })),
    http.get(`/api/v1/expenses/${ID}/receipts`, () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/expense-categories', () => HttpResponse.json({ data: [travel] })),
    http.patch(`/api/v1/expenses/${ID}`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      saved(body)
      const kind = body.kind as ExpenseKind
      current = {
        ...current,
        kind,
        deduction_category:
          kind === 'private' ? (current.deduction_category ?? 'health-costs') : null,
        category: kind === 'private' ? null : travel,
      }
      return HttpResponse.json({ data: current })
    }),
  ]
  return { handlers, reset, saved }
}

const meta = {
  title: 'Expenses/Kind switch',
  parameters: { layout: 'fullscreen' },
  args: { onCommand: fn(), onClose: fn() },
  render: (args) => (
    <ExpenseDetail id={ID} canManage onClose={args.onClose} onCommand={args.onCommand} />
  ),
} satisfies Meta<{ onCommand: () => void; onClose: () => void }>
export default meta
type Story = StoryObj<typeof meta>

const body = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)
const drawer = async (canvasElement: HTMLElement) =>
  within(await body(canvasElement).findByRole('dialog'))

const story = (api: ReturnType<typeof kindApi>, play: Story['play']): Story => ({
  beforeEach: api.reset,
  parameters: { msw: { handlers: api.handlers } },
  play,
})

const toPrivate = kindApi({ status: 'draft', booked_at: null, booked_by: null })

/** A draft business expense: Private asks only for the deduction category, then saves the switch. */
export const DraftToPrivate = story(toPrivate, async ({ canvasElement }) => {
  const sheet = await drawer(canvasElement)
  await expect(await sheet.findByRole('radio', { name: 'Business' })).toBeChecked()
  await userEvent.click(sheet.getByRole('radio', { name: 'Private' }))
  const dialog = within(
    await body(canvasElement).findByRole('dialog', { name: 'Make this a private deduction?' }),
  )
  await expect(dialog.getByText(/Tax Documents › 2026 › Private Deductions/)).toBeVisible()
  await userEvent.click(dialog.getByRole('button', { name: 'Make private' }))
  await expect(await dialog.findByText('Choose a deduction category.')).toBeVisible()
  await expect(toPrivate.saved).not.toHaveBeenCalled()
  await userEvent.click(dialog.getByLabelText(/Deduction category/))
  await userEvent.click(await body(canvasElement).findByRole('option', { name: /Health costs/ }))
  await userEvent.click(dialog.getByRole('button', { name: 'Make private' }))
  await waitFor(() =>
    expect(toPrivate.saved).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'private', deduction_category: 'health-costs' }),
    ),
  )
  await waitFor(() =>
    expect(body(canvasElement).queryByRole('dialog', { name: /private deduction/ })).toBeNull(),
  )
  await expect(await sheet.findByRole('radio', { name: 'Private' })).toBeChecked()
})

const toBusiness = kindApi({
  status: 'draft',
  kind: 'private',
  deduction_category: 'health-costs',
  category: null,
  booked_at: null,
  booked_by: null,
})

/** A private deduction back to business: the switch asks for an expense category. */
export const PrivateToBusiness = story(toBusiness, async ({ canvasElement }) => {
  const sheet = await drawer(canvasElement)
  await userEvent.click(await sheet.findByRole('radio', { name: 'Business' }))
  const dialog = within(
    await body(canvasElement).findByRole('dialog', { name: 'Make this a business expense?' }),
  )
  await userEvent.click(dialog.getByLabelText(/^Category/))
  await userEvent.click(await body(canvasElement).findByRole('option', { name: /Travel/ }))
  await userEvent.click(dialog.getByRole('button', { name: 'Make business expense' }))
  await waitFor(() =>
    expect(toBusiness.saved).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'business',
        category_id: 'cat_travel',
        deduction_category: null,
      }),
    ),
  )
})

const booked = kindApi({ status: 'booked' })

/** A booked expense is in the books: the switch is shown but locked, and its tooltip says why. */
export const BookedIsLocked = story(booked, async ({ canvasElement }) => {
  const sheet = await drawer(canvasElement)
  const business = await sheet.findByRole('radio', { name: 'Business' })
  await expect(business).toBeChecked()
  await expect(business).toBeDisabled()
  await expect(sheet.getByRole('radio', { name: 'Private' })).toBeDisabled()
  await userEvent.hover(business.closest('span') as HTMLElement)
  await expect(
    (
      await body(canvasElement).findAllByText(
        /This expense is booked, so it stays a business expense/,
      )
    ).length,
  ).toBeGreaterThan(0)
})

export const DraftToPrivateDark: Story = {
  ...story(toPrivate, async ({ canvasElement }) => {
    const sheet = await drawer(canvasElement)
    await expect(await sheet.findByRole('radio', { name: 'Business' })).toBeChecked()
  }),
  parameters: { msw: { handlers: toPrivate.handlers }, dark: true },
}

export const BookedIsLockedPhone: Story = {
  ...story(booked, async ({ canvasElement }) => {
    const sheet = await drawer(canvasElement)
    await expect(await sheet.findByRole('radio', { name: 'Business' })).toBeDisabled()
  }),
  globals: { viewport: { value: 'phone' } },
}

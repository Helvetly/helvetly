import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { PrivateDeductionsSheet } from '@/components/expenses/private-deductions-sheet'

import { privateDeductions } from './pages/api'
import { dark, phone } from './pages/frame'

const asked = fn()
const report = (body: () => Response | Promise<Response>) => [
  http.get('/api/v1/expenses/private-deductions', ({ request }) => {
    asked(new URL(request.url).searchParams.get('year'))
    return body()
  }),
]
const withRows = () =>
  HttpResponse.json({
    data: {
      year: 2026,
      totals: [
        { deduction_category: 'pension', currency: 'CHF', amount: '7258.00', count: 1 },
        { deduction_category: 'commute', currency: 'CHF', amount: '1240.50', count: 3 },
      ],
      rows: privateDeductions,
    },
  })

const meta = {
  title: 'Expenses/Tax deductions',
  parameters: { layout: 'fullscreen', msw: { handlers: report(withRows) } },
  beforeEach: () => asked.mockClear(),
  render: () => <PrivateDeductionsSheet onClose={fn()} />,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const drawer = async () => within(await within(document.body).findByRole('dialog'))

/** The year's totals per category, its deductions with their receipts, and the download. */
export const Data: Story = {
  play: async () => {
    const view = await drawer()
    await expect(await view.findByText('Pillar 3a contribution 2026')).toBeVisible()
    await expect(view.getByText('VIAC · Pillar 3a / private pension')).toBeVisible()
    await expect(view.getByText('3 deductions')).toBeVisible()
    await expect(view.getByRole('button', { name: 'Download for tax return' })).toBeEnabled()
    await expect(view.getByText(/check with your tax adviser/)).toBeVisible()
    await expect(asked).toHaveBeenCalledWith(String(new Date().getFullYear()))
  },
}
export const DataDark = dark(Data)
export const DataPhone = phone(Data)

/** A year without deductions says so, and there is nothing to download. */
export const Empty: Story = {
  parameters: {
    msw: {
      handlers: report(() => HttpResponse.json({ data: { year: 2026, totals: [], rows: [] } })),
    },
  },
  play: async () => {
    const view = await drawer()
    await expect(await view.findByText(/^No private deductions in \d{4}$/)).toBeVisible()
    await expect(view.getByRole('button', { name: 'Download for tax return' })).toBeDisabled()
  },
}
export const EmptyDark = dark(Empty)

/** While the report loads, a loader stands in for it. */
export const Loading: Story = {
  parameters: {
    msw: {
      handlers: report(async () => {
        await delay('infinite')
        return HttpResponse.json({})
      }),
    },
  },
  play: async () => {
    const view = await drawer()
    await waitFor(() => expect(view.getByRole('status')).toBeVisible())
    await expect(view.getByRole('button', { name: 'Download for tax return' })).toBeDisabled()
  },
}

/** A failed load offers to try again. */
export const Failed: Story = {
  parameters: {
    msw: {
      handlers: report(() =>
        HttpResponse.json({ error: { code: 'internal', message: 'Boom' } }, { status: 500 }),
      ),
    },
  },
  play: async () => {
    const view = await drawer()
    await expect(await view.findByRole('alert', {}, { timeout: 8000 })).toHaveTextContent(
      'Couldn’t load this list',
    )
  },
}

/** Another tax year asks for that year's report. */
export const OtherYear: Story = {
  play: async () => {
    const view = await drawer()
    await view.findByText('Pillar 3a contribution 2026')
    const last = String(new Date().getFullYear() - 1)
    await userEvent.click(view.getByRole('button', { name: 'Tax year' }))
    await userEvent.click(await within(document.body).findByRole('option', { name: last }))
    await waitFor(() => expect(asked).toHaveBeenCalledWith(last))
  },
}

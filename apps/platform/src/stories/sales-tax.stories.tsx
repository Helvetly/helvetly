import { Toaster } from '@helvetly/ui/components/sonner'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { SalesTaxSection } from '@/components/settings/sales-tax'
import type { SalesTaxStatus } from '@/lib/sales-tax'

const session = (role: string) => ({
  user: { id: 'usr_story', email: 'anna@example.com', name: 'Anna Miller', avatar_url: null },
  workspace: {
    id: 'wrk_story',
    name: 'Sunset Studio Inc',
    timezone: 'America/Los_Angeles',
    country: 'US',
  },
  role,
  scopes: ['*:*'],
  onboarded: true,
  csrf_token: 'storybook-only',
})

const base: SalesTaxStatus = {
  available: true,
  status: 'not_connected',
  account_id: null,
  tax_active: false,
  tax_missing: [],
  publishable_key: null,
}

// The status the handlers answer; connect and disconnect move it like the API.
let current: SalesTaxStatus = base
const calls: string[] = []

const handlers = (role = 'owner') => [
  http.get('/api/v1/session', () => HttpResponse.json(session(role))),
  http.get('/api/v1/workspace/sales-tax', () => HttpResponse.json({ data: current })),
  http.post('/api/v1/workspace/sales-tax/connect', () => {
    calls.push('connect')
    current = {
      ...current,
      status: 'onboarding',
      account_id: current.account_id ?? 'acct_1UhGiB76rRVQs8L4',
    }
    return HttpResponse.json({ data: { url: '#stripe-onboarding' } })
  }),
  http.delete('/api/v1/workspace/sales-tax', () => {
    calls.push('disconnect')
    current = base
    return new HttpResponse(null, { status: 204 })
  }),
]

const meta = {
  title: 'Settings/Sales tax',
  component: SalesTaxSection,
  parameters: { msw: { handlers: handlers() } },
  beforeEach: () => {
    current = base
    calls.length = 0
    window.location.hash = ''
  },
  render: () => (
    <div className="@container/sections max-w-5xl p-6">
      <SalesTaxSection />
      <Toaster />
    </div>
  ),
} satisfies Meta<typeof SalesTaxSection>
export default meta
type Story = StoryObj<typeof meta>

const page = () => within(document.body)

/** Not connected: one button creates the account and opens Stripe's onboarding. */
export const NotConnected: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Not connected')).toBeVisible()
    await expect(canvas.getByText(/Connect your Stripe account to issue invoices/)).toBeVisible()
    const help = canvas.getByRole('button', { name: 'About sales tax' })
    await userEvent.hover(help)
    await expect(await page().findByRole('tooltip')).toHaveTextContent(/head office/)
    // The role comes with the session, which may answer after the status: wait until Connect is enabled.
    const connect = canvas.getByRole('button', { name: 'Connect Stripe' })
    await waitFor(() => expect(connect).toBeEnabled())
    await userEvent.click(connect)
    await waitFor(() => expect(window.location.hash).toBe('#stripe-onboarding'))
    await expect(calls).toEqual(['connect'])
  },
}

/** Onboarding incomplete: continue in Stripe, or disconnect after confirming. */
export const OnboardingIncomplete: Story = {
  beforeEach: () => {
    current = { ...base, status: 'onboarding', account_id: 'acct_1UhGiB76rRVQs8L4' }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Onboarding incomplete')).toBeVisible()
    await expect(canvas.getByText('acct_1UhGiB76rRVQs8L4')).toBeVisible()
    await expect(canvas.getByText(/Stripe still needs a few details/)).toBeVisible()
    // Managing buttons show once the session names the role, which may answer after the status.
    await expect(await canvas.findByRole('button', { name: 'Continue in Stripe' })).toBeEnabled()
    await userEvent.click(canvas.getByRole('button', { name: 'Disconnect' }))
    const dialog = await page().findByRole('dialog')
    await expect(dialog).toHaveTextContent(/Your Stripe account and its tax records stay/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
    await expect(await page().findByText('Stripe disconnected')).toBeInTheDocument()
    await expect(await canvas.findByText('Not connected')).toBeVisible()
    await expect(calls).toEqual(['disconnect'])
  },
}

/** Connected with Stripe Tax active: tax settings and registrations are managed in Stripe. */
export const Connected: Story = {
  beforeEach: () => {
    current = {
      ...base,
      status: 'connected',
      account_id: 'acct_1UhGiB76rRVQs8L4',
      tax_active: true,
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Connected')).toBeVisible()
    await expect(canvas.queryByRole('alert')).toBeNull()
    const link = canvas.getByRole('link', {
      name: /Manage tax settings and registrations in Stripe/,
    })
    await expect(link).toHaveAttribute('href', 'https://dashboard.stripe.com/settings/tax')
    await expect(canvas.queryByRole('button', { name: 'Continue in Stripe' })).toBeNull()
  },
}

/** Connected, but Stripe Tax has no head office yet: issuing waits for it. */
export const HeadOfficeMissing: Story = {
  beforeEach: () => {
    current = {
      ...base,
      status: 'connected',
      account_id: 'acct_1UhGiB76rRVQs8L4',
      tax_missing: ['head_office'],
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Add your head office in Stripe Tax')).toBeVisible()
  },
}

/** A member sees the state but cannot connect: that is for owners and admins. */
export const MemberReadOnly: Story = {
  parameters: { msw: { handlers: handlers('member') } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Not connected')).toBeVisible()
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Connect Stripe' })).toBeDisabled(),
    )
  },
}

/** A server without Stripe: a calm line instead of a button that would fail. */
export const Unavailable: Story = {
  beforeEach: () => {
    current = { ...base, available: false }
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(/not available on this server/)).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Connect Stripe' })).toBeNull()
  },
}

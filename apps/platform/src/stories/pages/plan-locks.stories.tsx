import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useMutation } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { billingFixture } from '@/components/billing/billing-fixture'
import { featureLock, LockedArea } from '@/components/billing/feature-lock'
import { toastError } from '@/components/billing/upgrade-prompt'
import { ExpensesPage } from '@/components/expenses/expenses-page'
import { Providers } from '@/components/providers'
import { LedgerPage } from '@/components/settings/ledger'
import { request } from '@/lib/api'
import type { Billing } from '@/lib/billing'

import { closeHeidi, dark, desktop, Frame, pageParameters, phone } from './frame'

// Basic as an earlier offer sold it, without expenses: a subscription keeps its offer's terms, so the lock still shows.
const withoutExpenses = (features: string[]) => features.filter((key) => key !== 'expenses')
const current = billingFixture({
  plan: 'basic',
  status: 'active',
  interval: 'month',
  pricing: 'per_seat',
  locked: false,
  has_customer: true,
})
const basic: Billing = {
  ...current,
  features: withoutExpenses(current.features),
  plans: current.plans.map((plan) =>
    plan.id === 'basic' ? { ...plan, features: withoutExpenses(plan.features) } : plan,
  ),
}
const billingIs = (billing: Billing) =>
  http.get('/api/v1/billing', () => HttpResponse.json({ data: billing }))

const meta = {
  title: 'Pages/Plan locks',
  beforeEach: closeHeidi,
  parameters: pageParameters('/expenses', {}, [billingIs(basic)]),
  render: () => (
    <Frame>
      <ExpensesPage />
    </Frame>
  ),
  globals: desktop,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)
/** The plan notice whose text starts so (its plan name is bold, so the text spans elements). */
const noticeOf = async (start: string) =>
  waitFor(
    () => {
      const notice = [
        ...document.body.querySelectorAll<HTMLElement>('[data-slot=feature-lock-notice]'),
      ].find((node) => node.textContent?.includes(start))
      if (!notice) throw new Error(`No notice: ${start}`)
      return notice
    },
    { timeout: 8000 },
  )
/** A toast slides in: found at once, visible a moment later. */
const toastShows = async (text: string) => {
  const found = await body().findByText(text)
  await waitFor(() => expect(found).toBeVisible())
}

/**
 * Basic (on an earlier offer) has no expenses, and no Heidi: the page says so with the way to Pro, adds nothing new and keeps what there is; the
 * sidebar carries no plan tags, and Heidi's entry opens her panel on her offer, over a blurred example.
 */
export const ExpensesOnBasic: Story = {
  play: async () => {
    const screen = body()
    const notice = await noticeOf('Upgrade to Pro to use expenses.')
    await expect(notice).toHaveTextContent('Expenses you already have stay available to read.')
    // the plan's name is bold
    await expect(within(notice).getByText('Pro', { selector: 'strong' })).toBeVisible()
    await expect(within(notice).getByRole('link', { name: 'Upgrade to Pro' })).toHaveAttribute(
      'href',
      '/settings/billing/plans/?plan=pro',
    )
    await expect(screen.queryByRole('button', { name: 'New expense' })).toBeNull()
    // the open page's item is no link, only marked current
    const nav = screen.getByText('Expenses', { selector: '[aria-current=page] > span' })
    await expect(nav.parentElement?.querySelector('[data-slot=plan-badge]')).toBeNull()
    const heidi = screen.getByRole('button', { name: /^Ask Heidi/ })
    await expect(heidi.querySelector('[data-slot=plan-badge]')).toBeNull()
    await userEvent.click(heidi)
    // her panel opens on her offer, and nothing is asked of her
    const panel = await screen.findByRole('complementary', { name: 'Heidi' })
    const offer = await within(panel).findByRole('region', {
      name: 'Ask Heidi about your business',
    })
    // the panel slides in: visible once the slide ends
    await waitFor(() => expect(offer).toBeVisible())
    await expect(within(panel).getByRole('link', { name: 'Upgrade to Pro' })).toBeVisible()
  },
}
export const ExpensesOnBasicDark = dark(ExpensesOnBasic)
export const ExpensesOnBasicPhone: Story = {
  ...phone(ExpensesOnBasic),
  // the phone's tab bar has no sidebar tags: the page's notice is the entry point there
  play: async () => {
    const screen = body()
    await expect(await noticeOf('Upgrade to Pro to use expenses.')).toBeVisible()
    await expect(screen.queryByRole('button', { name: 'New expense' })).toBeNull()
  },
}

/** The ledger on Basic: its upgrade card instead of the report, and the report is not even asked for. */
export const LedgerOnBasic: Story = {
  parameters: pageParameters('/books/ledger', {}, [
    billingIs(basic),
    http.get('/api/v1/ledger', () => {
      throw new Error('the ledger is asked for on a plan without it')
    }),
  ]),
  render: () => (
    <Frame>
      <LedgerPage />
    </Frame>
  ),
  play: async () => {
    const screen = body()
    const card = await screen.findByRole(
      'region',
      { name: 'Your books, built for you' },
      { timeout: 8000 },
    )
    await expect(within(card).getByText('Included in Pro')).toBeVisible()
    await expect(within(card).getByText('Trial balance (Saldenliste) for any period')).toBeVisible()
    await expect(within(card).getByRole('link', { name: 'Upgrade to Pro' })).toBeVisible()
    await expect(screen.queryByRole('button', { name: /Export/ })).toBeNull()
  },
}
export const LedgerOnBasicDark = dark(LedgerOnBasic)

/** A change as a screen makes it: its own onError after the app's one error path (Providers' MutationCache). */
const useChange = (path: string) =>
  useMutation({ mutationFn: () => request(path, { method: 'POST' }), onError: toastError })

function Refusals() {
  const feature = useChange('/test/feature')
  const noPlan = useChange('/test/no-plan')
  const limit = useChange('/test/limit')
  return (
    <div className="flex flex-wrap gap-2 p-6">
      <Button onClick={() => feature.mutate()}>Add an expense</Button>
      <Button onClick={() => noPlan.mutate()}>Add a client</Button>
      <Button onClick={() => limit.mutate()}>Issue an invoice</Button>
    </div>
  )
}

const refuse = (status: number, code: string, message: string, details: object) =>
  HttpResponse.json({ error: { code, message, details } }, { status })

export const PlanErrorToasts: Story = {
  parameters: {
    layout: 'fullscreen',
    msw: {
      handlers: [
        billingIs(basic),
        http.post('/api/v1/test/feature', () =>
          refuse(403, 'feature_not_in_plan', 'Expenses are not part of the Basic plan.', {
            feature: 'expenses',
            plan: 'basic',
            required_plan: 'pro',
          }),
        ),
        http.post('/api/v1/test/no-plan', () =>
          refuse(402, 'plan_required', 'This workspace has no active plan.', {}),
        ),
        http.post('/api/v1/test/limit', () =>
          refuse(402, 'limit_reached', 'Basic issues 15 invoices a month per team member.', {
            key: 'invoices_per_month',
            used: 15,
            reserved: 0,
            limit: 15,
            unit: 'count',
            reset_at: '2026-12-01T00:00:00Z',
            offer_id: 'helvetly-v1',
            upgrade_plan: 'pro',
          }),
        ),
      ],
    },
  },
  render: () => (
    <Providers>
      <Refusals />
    </Providers>
  ),
  play: async () => {
    const screen = body()
    // 403 feature_not_in_plan: the API's words, once, with the plan that has it
    await userEvent.click(screen.getByRole('button', { name: 'Add an expense' }))
    await toastShows('Expenses are not part of the Basic plan.')
    await expect(screen.getAllByText('Expenses are not part of the Basic plan.')).toHaveLength(1)
    const toast = screen.getByText('Expenses are not part of the Basic plan.').closest('li')
    await expect(
      within(toast ?? document.body).getByRole('button', { name: 'Upgrade to Pro' }),
    ).toBeVisible()
    // 402 plan_required: the same path, to the plans
    await userEvent.click(screen.getByRole('button', { name: 'Add a client' }))
    await toastShows('This workspace has no active plan.')
    await expect(screen.getByRole('button', { name: 'Compare plans' })).toBeVisible()
    // 402 limit_reached (the current body): the prompt with the meter, the reset and the kept draft
    await userEvent.click(screen.getByRole('button', { name: 'Issue an invoice' }))
    const dialog = within(await screen.findByRole('dialog'))
    await expect(dialog.getByText('Monthly invoice limit reached')).toBeVisible()
    await expect(
      dialog.getByText(
        /Your draft is saved and can be issued later\. The allowance resets on 1 Dec, 00:00 UTC\./,
      ),
    ).toBeVisible()
    await expect(screen.getByRole('dialog')).toHaveTextContent(/15\s*of\s*15/)
    await userEvent.click(dialog.getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  },
}
export const PlanErrorToastsDark = dark(PlanErrorToasts)

/** Content the plan lacks that must stay on screen: blurred and inert, the warning notice and the way to the plans on top. */
export const LockedAreaBlurred: Story = {
  render: () => {
    const lock = featureLock(basic, 'expenses')
    return (
      <div className="p-4">
        {lock && (
          <LockedArea lock={lock} kept="Expenses you already have stay available to read.">
            <div className="grid gap-3 pt-24">
              <Button>New expense</Button>
              <Input aria-label="Supplier" />
              <p className="text-body">Office rent, 1 200.00 CHF</p>
            </div>
          </LockedArea>
        )}
      </div>
    )
  },
  play: async () => {
    const screen = body()
    const notice = await noticeOf('Upgrade to Pro to use expenses.')
    await expect(notice).toHaveAttribute('data-tone', 'warning')
    await expect(screen.getByRole('link', { name: 'Upgrade to Pro' })).toBeVisible()
    // the content behind is inert: out of the tab order and the accessibility tree
    await expect(screen.getByText('Office rent, 1 200.00 CHF').closest('[inert]')).not.toBeNull()
    await expect(screen.queryByRole('button', { name: 'New expense' })).toBeNull()
  },
}
export const LockedAreaBlurredDark = dark(LockedAreaBlurred)
export const LockedAreaBlurredPhone = phone(LockedAreaBlurred)

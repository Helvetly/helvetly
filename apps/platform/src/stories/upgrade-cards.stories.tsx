import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { billingFixture } from '@/components/billing/billing-fixture'
import { PlanChip, UpgradeCard, UpgradeDrawer } from '@/components/billing/upgrade'
import { closeUpgrade } from '@/components/billing/upgrade-store'
import { UPGRADES } from '@/components/billing/upgrades'
import type { Billing, FeatureKey } from '@/lib/billing'

const billingIs = (billing: Billing) =>
  http.get('/api/v1/billing', () => HttpResponse.json({ data: billing }))

const free = billingFixture()
const basic = billingFixture({ plan: 'basic', locked: false, status: 'active', has_customer: true })

/** Every module a plan can lack, as its own upgrade card: the page a gated module shows. */
function AllCards() {
  return (
    <div className="grid gap-6 p-6 lg:grid-cols-2">
      {(Object.keys(UPGRADES) as FeatureKey[])
        .filter((feature) => feature !== 'engagement_automation')
        .map((feature) => (
          <UpgradeCard key={feature} feature={feature} heading="h3" />
        ))}
    </div>
  )
}

const meta = {
  title: 'Billing/Upgrade cards',
  render: () => <AllCards />,
  parameters: { msw: { handlers: [billingIs(free)] } },
  beforeEach: () => closeUpgrade(),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const page = () => within(document.body)

/** Free may start the trial: every card offers it for what Pro has, and Business-only modules offer Business. */
export const OnFree: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const ledger = await canvas.findByRole('region', { name: 'Your books, built for you' })
    await expect(within(ledger).getByText('Included in Pro')).toBeVisible()
    await expect(
      within(ledger).getByRole('button', { name: 'Start 14-day free trial' }),
    ).toBeVisible()
    await expect(within(ledger).getByRole('link', { name: 'Compare plans' })).toHaveAttribute(
      'href',
      '/settings/billing/plans/?plan=pro',
    )
    const employees = canvas.getByRole('region', { name: 'Staff records and payroll in one place' })
    await expect(within(employees).getByRole('link', { name: 'Upgrade to Business' })).toBeVisible()
  },
}

/** A paying Basic workspace: no trial, the plan that has the module instead. */
export const OnBasic: Story = {
  parameters: { msw: { handlers: [billingIs(basic)] } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const heidi = await canvas.findByRole('region', { name: 'Ask Heidi about your business' })
    await expect(within(heidi).getByRole('link', { name: 'Upgrade to Pro' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /free trial/ })).toBeNull()
  },
}

/** The chip beside a gated option opens the same card in a drawer; only its buttons lead to the plans. */
export const ChipOpensDrawer: Story = {
  render: () => (
    <div className="flex items-center gap-2 p-6 text-body-sm">
      Pay in instalments
      <PlanChip feature="automations" plan={free.plans.find((plan) => plan.id === 'pro') ?? null} />
      <UpgradeDrawer />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const chip = await within(canvasElement).findByRole('button', {
      name: 'Available on Pro – see upgrade options',
    })
    await userEvent.click(chip)
    const drawer = await page().findByRole('dialog')
    await expect(
      await within(drawer).findByRole('region', {
        name: 'Let reminders and instalments run themselves',
      }),
    ).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page().queryByRole('dialog')).toBeNull())
  },
}

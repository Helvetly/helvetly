import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { AIBudgetUsedUp } from '@/components/ai/ai-budget'
import { AITokenPacks } from '@/components/billing/ai-token-packs'
import { closeBuyAITokens } from '@/components/billing/ai-tokens-store'
import { aiPoolsFixture, billingFixture } from '@/components/billing/billing-fixture'
import { BuyAITokensDrawer } from '@/components/billing/buy-ai-tokens'
import type { Billing } from '@/lib/billing'

const pro = billingFixture({ plan: 'pro', status: 'active', ai_pools: aiPoolsFixture() })

/** The billing page reads the same data the drawer does. */
const billingHandler = (billing: Billing) =>
  http.get('/api/v1/billing', () => HttpResponse.json({ data: billing }))

const meta = {
  title: 'Settings/Billing/AI tokens',
  args: { billing: pro },
  parameters: { msw: { handlers: [billingHandler(pro)] } },
  // The drawer's state is the app's own: a story never starts with another story's drawer open.
  beforeEach: () => closeBuyAITokens(),
  render: ({ billing }) => (
    <div className="max-w-4xl">
      <AITokenPacks billing={billing} />
      <BuyAITokensDrawer />
    </div>
  ),
} satisfies Meta<{ billing: Billing }>
export default meta
type Story = StoryObj<typeof meta>

const phone = {
  viewport: {
    options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } },
  },
}

export const Pools: Story = {
  play: async ({ canvasElement }) => {
    const card = within(within(canvasElement).getByRole('region', { name: 'AI tokens' }))
    await expect(card.getByLabelText('AI tokens: 11M of 15M used')).toBeVisible()
    await expect(
      card.getByText(
        '10M from the plan · 1M from packs this month · 4M left in packs, the first expires on 20 Feb 2027',
      ),
    ).toBeVisible()
    await expect(card.getByRole('button', { name: 'Buy tokens for Heidi' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Buy tokens for AI automation' })).toBeVisible()

    // How packs work sits behind the (?) next to the subtitle.
    await userEvent.hover(card.getByRole('button', { name: 'About AI tokens' }))
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(/3 months/)
    await userEvent.unhover(card.getByRole('button', { name: 'About AI tokens' }))
  },
}

export const PoolsPhone: Story = {
  ...Pools,
  parameters: { ...phone, msw: { handlers: [billingHandler(pro)] } },
  globals: { viewport: { value: 'phone' } },
  play: async (context) => {
    await Pools.play?.(context)
    const card = within(context.canvasElement).getByRole('region', { name: 'AI tokens' })
    await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
  },
}

export const PoolsDark: Story = {
  ...Pools,
  parameters: { dark: true, msw: { handlers: [billingHandler(pro)] } },
}

/** "Buy tokens" opens the drawer for that pool; the middle pack is chosen first, and paying sends the one picked. */
export const BuyAPack: Story = {
  parameters: {
    msw: {
      handlers: [
        billingHandler(pro),
        http.post('/api/v1/billing/ai-tokens', async ({ request }) => {
          sent.push(await request.json())
          return HttpResponse.json({ url: '#checkout' })
        }),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    sent.length = 0
    const card = within(within(canvasElement).getByRole('region', { name: 'AI tokens' }))
    await userEvent.click(card.getByRole('button', { name: 'Buy tokens for AI automation' }))
    const drawer = within(await within(document.body).findByRole('dialog'))
    await expect(drawer.getByRole('heading', { name: 'AI tokens for AI automation' })).toBeVisible()
    await expect(await drawer.findAllByRole('radio')).toHaveLength(3)
    await expect(drawer.getByRole('radio', { name: /15M tokens/ })).toBeChecked()
    await expect(drawer.getByText('CHF 1.60 per million tokens')).toBeVisible()

    await userEvent.click(drawer.getByRole('radio', { name: /40M tokens/ }))
    await expect(drawer.getByRole('radio', { name: /40M tokens/ })).toBeChecked()
    await userEvent.click(drawer.getByRole('button', { name: 'Continue to payment' }))
    await waitFor(() =>
      expect(sent).toEqual([{ pool: 'automation', pack: 'large', language: 'en' }]),
    )
  },
}

const sent: unknown[] = []

export const BuyAPackPhone: Story = {
  ...BuyAPack,
  parameters: { ...BuyAPack.parameters, ...phone },
  globals: { viewport: { value: 'phone' } },
}

/** Basic has no AI tokens: nothing here (its upgrade offers stay where they are). */
export const NoAITokens: Story = {
  args: {
    billing: billingFixture({
      plan: 'basic',
      ai_pools: aiPoolsFixture({
        allowance: 0,
        used: 0,
        from_packs: 0,
        pack_balance: 0,
        can_buy: false,
      }),
    }),
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('region', { name: 'AI tokens' })).toBeNull()
  },
}

/** A used-up pool's "Buy more" opens the purchase for that pool in place on Pro. */
export const BuyMoreWhenUsedUp: Story = {
  render: () => (
    <>
      <AIBudgetUsedUp pool="heidi" />
      <BuyAITokensDrawer />
    </>
  ),
  play: async ({ canvasElement }) => {
    const more = await within(canvasElement).findByRole('button', { name: 'Buy more' })
    await userEvent.click(more)
    const drawer = within(await within(document.body).findByRole('dialog'))
    await expect(drawer.getByRole('heading', { name: 'AI tokens for Heidi' })).toBeVisible()
  },
}

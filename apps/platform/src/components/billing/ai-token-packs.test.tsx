import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { render as renderPlain, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'

import { AITokenPacks } from './ai-token-packs'
import { useOpenBuyAITokens } from './ai-tokens-store'
import { aiPoolsFixture, billingFixture } from './billing-fixture'

const pro = billingFixture({ plan: 'pro', status: 'active', ai_pools: aiPoolsFixture() })

const render = (ui: ReactElement) => renderPlain(<TooltipProvider>{ui}</TooltipProvider>)

function OpenPool() {
  return <output aria-label="open pool">{useOpenBuyAITokens() ?? 'none'}</output>
}

test('shows each pool’s tokens, where they come from, and opens the purchase for that pool', async () => {
  render(
    <>
      <AITokenPacks billing={pro} />
      <OpenPool />
    </>,
  )
  const heidi = within(screen.getByText('Heidi').closest('li') ?? document.body)
  expect(heidi.getByLabelText('AI tokens: 11M of 15M used')).toBeInTheDocument()
  expect(
    heidi.getByText(
      '10M from the plan · 1M from packs this month · 4M left in packs, the first expires on 20 Feb 2027',
    ),
  ).toBeVisible()
  const automation = within(screen.getByText('AI automation').closest('li') ?? document.body)
  expect(automation.getByText('10M from the plan')).toBeVisible()

  await userEvent.click(screen.getByRole('button', { name: 'Buy tokens for AI automation' }))
  expect(screen.getByLabelText('open pool')).toHaveTextContent('automation')
})

test('no Buy button for those who cannot buy, and nothing on a plan without AI tokens', () => {
  const member = billingFixture({ plan: 'pro', ai_pools: aiPoolsFixture({ can_buy: false }) })
  render(<AITokenPacks billing={member} />)
  expect(screen.queryByRole('button', { name: /Buy tokens/ })).toBeNull()

  const basic = billingFixture({
    plan: 'basic',
    ai_pools: aiPoolsFixture({ allowance: 0, from_packs: 0, pack_balance: 0, can_buy: false }),
  })
  const { container } = renderPlain(<AITokenPacks billing={basic} />)
  expect(container).toBeEmptyDOMElement()
})

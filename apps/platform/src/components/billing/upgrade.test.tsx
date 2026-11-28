import { act, render, screen } from '@testing-library/react'

import { billingFixture } from './billing-fixture'
import { trialPlanFor } from './upgrade'
import { closeUpgrade, openUpgrade } from './upgrade-store'

test('the trial is offered only to a Free workspace that may start it, for a feature its plan has', () => {
  const free = billingFixture()
  expect(trialPlanFor(free, 'heidi')?.id).toBe(free.trial_plan)
  // Employees are on Business only: the trial's plan does not unlock them.
  expect(trialPlanFor(free, 'employees')).toBeNull()
  expect(trialPlanFor({ ...free, trial_available: false }, 'heidi')).toBeNull()
  expect(trialPlanFor({ ...free, can_manage: false }, 'heidi')).toBeNull()
  expect(trialPlanFor({ ...free, has_customer: true }, 'heidi')).toBeNull()
  expect(trialPlanFor(billingFixture({ plan: 'basic', locked: false }), 'heidi')).toBeNull()
  expect(trialPlanFor(undefined, 'heidi')).toBeNull()
})

test('openUpgrade and closeUpgrade drive the one drawer', async () => {
  const { useOpenUpgrade } = await import('./upgrade-store')
  function Probe() {
    return <p>{useOpenUpgrade() ?? 'closed'}</p>
  }
  render(<Probe />)
  expect(screen.getByText('closed')).toBeInTheDocument()
  act(() => openUpgrade('ledger_exports'))
  expect(screen.getByText('ledger_exports')).toBeInTheDocument()
  act(() => closeUpgrade())
  expect(screen.getByText('closed')).toBeInTheDocument()
})

import { billingFixture } from './billing-fixture'
import { employeesHidden, featureLock } from './feature-lock'

test('a feature the plan lacks names the cheapest plan that has it', () => {
  const basic = billingFixture({ plan: 'basic', locked: false })
  expect(featureLock(basic, 'heidi')).toEqual({
    feature: 'heidi',
    plan: expect.objectContaining({ id: 'pro' }),
    name: 'Heidi',
    hint: 'Your plan doesn’t include Heidi; Pro does',
  })
  expect(featureLock(basic, 'einvoice_xml')?.hint).toBe(
    'Your plan doesn’t include e-invoice XML; Business does',
  )
  const pro = billingFixture({ plan: 'pro', locked: false })
  expect(featureLock(pro, 'ledger_exports')).toBeNull()
  expect(featureLock(pro, 'client_portal')?.plan?.id).toBe('business')
  expect(
    featureLock(billingFixture({ plan: 'business', locked: false }), 'client_portal'),
  ).toBeNull()
})

test('Free shows the tag like any plan without the feature', () => {
  expect(featureLock(billingFixture(), 'heidi')?.plan?.id).toBe('pro')
  expect(featureLock(billingFixture(), 'expenses')).toBeNull()
})

test('no tag while billing has not answered, without any plan or self-hosted', () => {
  expect(featureLock(undefined, 'heidi')).toBeNull()
  // a locked workspace (no plan at all) is read-only and says so elsewhere
  expect(featureLock(billingFixture({ plan: '', locked: true, features: [] }), 'heidi')).toBeNull()
  expect(featureLock(billingFixture({ enabled: false, features: ['heidi'] }), 'heidi')).toBeNull()
})

test('employees are hidden on a plan without them unless the owner has records to read', () => {
  const pro = billingFixture({ plan: 'pro', locked: false })
  expect(employeesHidden(pro)).toBe(true)
  expect(employeesHidden({ ...pro, has_employees: false })).toBe(true)
  expect(employeesHidden({ ...pro, has_employees: true })).toBe(false)
  const business = billingFixture({ plan: 'business', locked: false })
  expect(employeesHidden(business)).toBe(false)
  expect(employeesHidden({ ...business, has_employees: false })).toBe(false)
  // billing not answered yet: hidden while loading, so nothing flashes in and out; unreadable: nothing is hidden
  expect(employeesHidden(undefined, true)).toBe(true)
  expect(employeesHidden(undefined)).toBe(false)
  expect(employeesHidden(billingFixture())).toBe(true)
  expect(employeesHidden(billingFixture({ plan: '', locked: true, features: [] }))).toBe(false)
})

test('every gated feature has its own upgrade copy: a title, a pitch and three benefits', async () => {
  const { UPGRADES } = await import('./upgrades')
  const incomplete = Object.entries(UPGRADES).filter(
    ([, upgrade]) => !upgrade.title || !upgrade.pitch || upgrade.benefits.length !== 3,
  )
  expect(incomplete.map(([feature]) => feature)).toEqual([])
})

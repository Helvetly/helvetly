import {
  billingFixture,
  entitlementsFixture,
  flatBillingFixture,
} from '@/components/billing/billing-fixture'
import { ApiError } from '@/lib/api'

import {
  billingPeriod,
  limitNoun,
  limitFactLabel,
  comparisonLimitLabel,
  formatLimit,
  formatPrice,
  describeDiscount,
  discounted,
  emailAttachmentCap,
  MAX_EXTRA_ATTACHMENT_BYTES,
  isUpgrade,
  limitReached,
  lockedFeature,
  paymentFailed,
  planRequired,
  promoApplies,
  formatReset,
  meterState,
  planRefusal,
  usageHint,
  usageItems,
  emailsUsedUp,
  freeForever,
  nextCharge,
  nextPlan,
  people,
  planHighlights,
  planTotal,
  seatCostLabel,
  seatPrice,
  seatsCost,
  seatTotal,
  taxNote,
  taxNoteLong,
  withZone,
  trialDaysLeft,
  yearlySaving,
  type Billing,
  type Plan,
} from './billing'

const limitError = (details: Record<string, unknown>) =>
  new ApiError(402, 'limit_reached', 'The Basic plan includes 250 clients.', details)

test('limitReached reads a 402 limit_reached and nothing else', () => {
  expect(limitReached(limitError({ limit: 'clients', used: 10, max: 10, plan: 'basic' }))).toEqual({
    limit: 'clients',
    used: 10,
    max: 10,
    reset_at: null,
  })
  // the current offer's body: the key, the cap as `limit` and when it starts again
  expect(
    limitReached(
      limitError({
        key: 'invoices_per_month',
        used: 15,
        reserved: 0,
        limit: 15,
        unit: 'count',
        reset_at: '2026-12-01T00:00:00Z',
      }),
    ),
  ).toEqual({ limit: 'invoices_per_month', used: 15, max: 15, reset_at: '2026-12-01T00:00:00Z' })
  expect(limitReached(limitError({ key: 'clients', used: 1 }))).toBeNull()
  expect(
    limitReached(limitError({ limit: 'clients', used: '10', max: 10, plan: 'basic' })),
  ).toBeNull()
  expect(limitReached(new ApiError(409, 'conflict', 'x'))).toBeNull()
  expect(limitReached(new Error('x'))).toBeNull()
})

test.each([
  ['clients', 250, '250'],
  ['clients', null, 'Unlimited'],
  ['storage_bytes', 500_000_000, '500 MB'],
  ['storage_bytes', 10_000_000_000, '10 GB'],
  ['storage_bytes', 1e12, '1 TB'],
  ['invoices_per_month', 1500, "1'500"],
] as const)('formatLimit(%s, %s) = %s', (limit, value, text) => {
  expect(formatLimit(limit, value)).toBe(text)
})

test('formatPrice shows whole francs without decimals', () => {
  expect(formatPrice({ amount: 1900, currency: 'chf' })).toBe('CHF 19')
  expect(formatPrice({ amount: 1850, currency: 'chf' })).toBe('CHF 18.50')
})

test('meterState warns from 75 % and is full at the limit', () => {
  expect(meterState({ limit: 'clients', used: 7, max: 10 })).toBe('ok')
  expect(meterState({ limit: 'clients', used: 3, max: 4 })).toBe('near')
  expect(meterState({ limit: 'clients', used: 8, max: 10 })).toBe('near')
  expect(meterState({ limit: 'clients', used: 9, max: 10 })).toBe('near')
  expect(meterState({ limit: 'clients', used: 10, max: 10 })).toBe('full')
  expect(meterState({ limit: 'clients', used: 900, max: null })).toBe('ok')
})

const plan = (month: number, year: number): Plan => ({
  id: 'basic',
  name: 'Basic',
  limits: {
    members: 3,
    clients: 250,
    invoices_per_month: 100,
    quotes_per_month: 100,
    expenses_per_month: 250,
    products: 25,
    engagements: 3,
    signatures_per_month: 5,
    storage_bytes: 1,
    ai_tokens_per_month: 1_000_000,
    ai_automation_tokens_per_month: 1_000_000,
  },
  features: [],
  prices: {
    month: { amount: month, currency: 'chf', included_people: 1, extra_person: 0 },
    year: { amount: year, currency: 'chf', included_people: 1, extra_person: 0 },
  },
})

test('yearlySaving compares a year with twelve months', () => {
  expect(yearlySaving(plan(1900, 18300))).toBe(20)
  expect(yearlySaving({ ...plan(1900, 18300), prices: { month: null, year: null } })).toBe(0)
})

test('planRequired reads only a 402 plan_required', () => {
  expect(planRequired(new ApiError(402, 'plan_required', 'No plan.'))).toBe(true)
  expect(planRequired(new ApiError(402, 'limit_reached', 'Full.'))).toBe(false)
  expect(planRequired(new ApiError(403, 'plan_required', 'x'))).toBe(false)
})

const unpaid = (payUrl: unknown) =>
  new ApiError(402, 'payment_failed', 'The card was declined.', {
    reason: 'card_declined',
    pay_url: payUrl,
  })

test('paymentFailed reads a 402 payment_failed and keeps only a Stripe pay link', () => {
  expect(paymentFailed(unpaid('https://invoice.stripe.com/i/1'))).toEqual({
    message: 'The card was declined.',
    payUrl: 'https://invoice.stripe.com/i/1',
  })
  expect(paymentFailed(unpaid('https://stripe.com.evil.test/i/1'))?.payUrl).toBeNull()
  expect(paymentFailed(unpaid('http://invoice.stripe.com/i/1'))?.payUrl).toBeNull()
  expect(paymentFailed(unpaid(undefined))?.payUrl).toBeNull()
  expect(paymentFailed(new ApiError(402, 'plan_required', 'No plan.'))).toBeNull()
})

test('discounted prices, descriptions and which plans a code covers', () => {
  const price = { amount: 1900, currency: 'chf', included_people: 1, extra_person: 1000 }
  const percent = {
    percent_off: 20,
    amount_off: null,
    currency: null,
    duration: 'repeating',
    duration_in_months: 3,
  } as const
  expect(discounted(price, percent)).toEqual({ ...price, amount: 1520 })
  expect(
    discounted(price, { ...percent, percent_off: null, amount_off: 2500, currency: 'chf' }).amount,
  ).toBe(0)
  expect(
    discounted(price, { ...percent, percent_off: null, amount_off: 500, currency: 'eur' }),
  ).toEqual(price)
  expect(describeDiscount(percent)).toBe('−20% for 3 months')
  expect(describeDiscount({ ...percent, duration: 'forever' })).toBe('−20% forever')
  expect(promoApplies({ ...percent, code: 'X', plans: ['basic'], expires_at: null }, 'pro')).toBe(
    false,
  )
  expect(promoApplies({ ...percent, code: 'X', plans: null, expires_at: null }, 'pro')).toBe(true)
  expect(isUpgrade('', 'basic')).toBe(true)
  expect(isUpgrade('pro', 'basic')).toBe(false)
})

test('nextPlan is the plan one step up, none on the top plan or without a plan', () => {
  expect(nextPlan(billingFixture({ plan: 'basic' }))?.id).toBe('pro')
  expect(nextPlan(billingFixture({ plan: 'pro' }))?.id).toBe('business')
  expect(nextPlan(billingFixture({ plan: 'business' }))).toBeUndefined()
  expect(nextPlan(billingFixture({ plan: '' }))).toBeUndefined()
})

test('trialDaysLeft rounds up to whole days and stops at 0', () => {
  const now = Date.parse('2026-11-10T12:00:00Z')
  expect(trialDaysLeft('2026-11-14T10:00:00Z', now)).toBe(4)
  expect(trialDaysLeft('2026-11-10T13:00:00Z', now)).toBe(1)
  expect(trialDaysLeft('2026-11-09T13:00:00Z', now)).toBe(0)
})

test('planHighlights lists the main limits as short lines', () => {
  const [basic, , business] = flatBillingFixture().plans
  if (!basic || !business) throw new Error('fixture plans missing')
  expect(planHighlights(basic)).toEqual([
    '2 members',
    '30 clients',
    '15 invoices a month',
    '5 quotes sent a month',
  ])
  // Business has no cap on clients: "Unlimited", never a number, ∞ or -1.
  expect(planHighlights(business, 2)).toEqual(['Any number of people', 'Unlimited clients'])
  const [perSeat] = billingFixture().plans
  expect(perSeat && planHighlights(perSeat, 1)).toEqual(['4 members'])
})

const live = (over: Partial<Billing> = {}) =>
  billingFixture({ plan: 'pro', interval: 'month', pricing: 'per_seat', seats: 3, ...over })

test('seatPrice is what one more person adds past the included ones; seatTotal the tiered price for everyone', () => {
  // Pro includes 2 people: the third adds CHF 15, the second nothing.
  expect(seatPrice(live())).toEqual({ amount: 1500, currency: 'chf' })
  expect(seatPrice(live(), 3)).toEqual({ amount: 1500, currency: 'chf' })
  expect(seatPrice(live(), 2)).toBeNull()
  expect(seatPrice(live({ seats: 1 }))).toBeNull()
  expect(seatTotal(live())?.amount).toBe(6400)
  expect(seatTotal(live({ interval: 'year', seats: 2 }))?.amount).toBe(47100)
  const basic = { amount: 1900, currency: 'chf', included_people: 1, extra_person: 1000 }
  expect(seatsCost(basic, 0).amount).toBe(1900)
  expect(seatsCost(basic, 4).amount).toBe(4900)
})

test('there is no seat price without a per-seat live subscription', () => {
  expect(seatPrice(live({ pricing: 'flat' }))).toBeNull()
  expect(seatPrice(live({ pricing: '' }))).toBeNull()
  expect(seatPrice(live({ plan: '', interval: '' }))).toBeNull()
  expect(seatPrice(live({ plan: 'free', interval: '' }))).toBeNull()
  expect(seatTotal(flatBillingFixture({ plan: 'pro', interval: 'month' }))).toBeNull()
})

test('seatCostLabel names one more person with the interval, only when billing is on', () => {
  expect(seatCostLabel(live())).toBe('CHF 15 / month incl. VAT')
  expect(seatCostLabel(live({ interval: 'year' }))).toBe('CHF 144 / year incl. VAT')
  expect(seatCostLabel(live(), 2)).toBeNull()
  expect(seatCostLabel(live({ enabled: false }))).toBeNull()
  expect(seatCostLabel(live({ pricing: 'flat' }))).toBeNull()
})

test('the tax note follows the currency: Swiss VAT in francs, VAT in euros, tax in dollars', () => {
  expect([taxNote('chf'), taxNote('eur'), taxNote('usd')]).toEqual([
    'incl. VAT',
    'incl. VAT',
    'incl. tax',
  ])
  expect([taxNoteLong('chf'), taxNoteLong('eur'), taxNoteLong('usd')]).toEqual([
    'incl. Swiss VAT',
    'incl. VAT',
    'incl. tax',
  ])
  expect(seatCostLabel(live({ currency: 'usd' }))).toBe('USD 15 / month incl. tax')
})

test('people counts in words', () => {
  expect(people(1)).toBe('1 person')
  expect(people(3)).toBe('3 people')
})

test('billingPeriod measures the period back from its end by one interval', () => {
  const end = '2026-12-01T00:00:00Z'
  const monthly = billingPeriod(
    { current_period_end: end, interval: 'month' },
    Date.parse('2026-11-21T00:00:00Z'),
  )
  expect(monthly).toEqual({
    start: Date.parse('2026-11-01T00:00:00Z'),
    end: Date.parse(end),
    days: 30,
    left: 10,
  })
  const yearly = billingPeriod(
    { current_period_end: end, interval: 'year' },
    Date.parse('2026-11-30T12:00:00Z'),
  )
  expect(yearly?.days).toBe(365)
  expect(yearly?.left).toBe(1)
  // Past the end it is used up; before the start it is whole.
  expect(
    billingPeriod({ current_period_end: end, interval: 'month' }, Date.parse('2027-01-01'))?.left,
  ).toBe(0)
  expect(
    billingPeriod({ current_period_end: end, interval: 'month' }, Date.parse('2026-01-01'))?.left,
  ).toBe(30)
  expect(billingPeriod({ current_period_end: null, interval: 'month' })).toBeNull()
  expect(billingPeriod({ current_period_end: end, interval: '' })).toBeNull()
})

test('planTotal: the tiered price for the people, the legacy flat price, or nothing on Free', () => {
  const perSeat = billingFixture({ plan: 'pro', interval: 'month', pricing: 'per_seat', seats: 3 })
  expect(planTotal(perSeat)?.amount).toBe(6400)
  expect(planTotal(flatBillingFixture({ plan: 'pro', interval: 'month' }))?.amount).toBe(4900)
  expect(planTotal(billingFixture())).toBeNull()
})

test('nextCharge: the total on the trial or period end, discounted, none once cancelled', () => {
  const basic = { plan: 'basic', interval: 'month', pricing: 'per_seat', seats: 3 } as const
  expect(
    nextCharge(billingFixture({ ...basic, status: 'trialing', trial_end: '2026-11-14' })),
  ).toMatchObject({ kind: 'trial', amount: { amount: 3900, currency: 'chf' }, date: '2026-11-14' })
  const active = billingFixture({ ...basic, status: 'active', current_period_end: '2026-12-01' })
  expect(nextCharge(active)).toMatchObject({
    kind: 'renewal',
    amount: { amount: 3900, currency: 'chf' },
    date: '2026-12-01',
  })
  const discount = {
    code: 'HALF',
    percent_off: 50,
    amount_off: null,
    currency: null,
    duration: 'forever',
    duration_in_months: null,
    ends_at: null,
  } as const
  expect(nextCharge({ ...active, discount })).toMatchObject({ amount: { amount: 1950 } })
  expect(nextCharge({ ...active, cancel_at_period_end: true })).toEqual({
    kind: 'ends',
    date: '2026-12-01',
  })
  expect(nextCharge({ ...active, current_period_end: null })).toBeNull()
  expect(nextCharge(billingFixture())).toBeNull()
})

test('freeForever: only a code that leaves nothing to pay, for good', () => {
  const basic = { plan: 'basic', interval: 'month', pricing: 'per_seat', seats: 1 } as const
  const billing = billingFixture({ ...basic, status: 'trialing', trial_end: '2026-11-22' })
  const code = {
    code: 'X',
    percent_off: 100,
    amount_off: null,
    currency: null,
    duration: 'forever',
    duration_in_months: null,
    ends_at: null,
  } as const
  expect(freeForever({ ...billing, discount: code })).toBe(true)
  expect(freeForever({ ...billing, discount: { ...code, duration: 'once' } })).toBe(false)
  expect(freeForever({ ...billing, discount: { ...code, percent_off: 50 } })).toBe(false)
  const fixed = { ...code, percent_off: null, amount_off: 99_900, currency: 'chf' }
  expect(freeForever({ ...billing, discount: fixed })).toBe(true)
  expect(freeForever(billing)).toBe(false)
})

test('billing requests carry the browser time zone', () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  expect(withZone('/billing')).toBe(`/billing?tz=${encodeURIComponent(zone)}`)
})

describe('lockedFeature', () => {
  it('names the cheapest plan with the feature when the workspace lacks it', () => {
    expect(lockedFeature(billingFixture({ plan: 'free' }), 'api_access')?.plan?.id).toBe('basic')
  })
  it('is null when the plan includes it, without billing, or before billing answers', () => {
    expect(lockedFeature(billingFixture({ plan: 'basic' }), 'api_access')).toBeNull()
    expect(
      lockedFeature(billingFixture({ enabled: false, features: ['api_access'] }), 'api_access'),
    ).toBeNull()
    expect(lockedFeature(undefined, 'api_access')).toBeNull()
  })
  it('stays locked without an upgrade path when no plan has it', () => {
    const billing = billingFixture({ plan: 'free' })
    const plans = billing.plans.map((each) => ({ ...each, features: [] }))
    expect(lockedFeature({ ...billing, plans }, 'api_access')).toEqual({ plan: null })
  })
})

test('billing descriptions use count messages and explicit period labels', () => {
  expect(limitNoun('invoices_per_month', 1)).toBe('invoice')
  expect(limitNoun('invoices_per_month', 2)).toBe('invoices')
  expect(limitFactLabel('invoices_per_month')).toBe('invoices / month')
  expect(comparisonLimitLabel('invoices_per_month')).toBe('Invoices a month')
  expect(comparisonLimitLabel('clients')).toBe('Clients')
})

test('planRefusal reads 402 plan_required and 403 feature_not_in_plan, and nothing else', () => {
  expect(planRefusal(new ApiError(402, 'plan_required', 'No plan.'))).toEqual({
    message: 'No plan.',
    feature: null,
    requiredPlan: null,
  })
  expect(
    planRefusal(
      new ApiError(403, 'feature_not_in_plan', 'Ledger needs Pro.', {
        feature: 'ledger_exports',
        plan: 'basic',
        required_plan: 'pro',
      }),
    ),
  ).toEqual({ message: 'Ledger needs Pro.', feature: 'ledger_exports', requiredPlan: 'pro' })
  expect(
    planRefusal(new ApiError(403, 'feature_not_in_plan', 'x', { required_plan: 'gold' }))
      ?.requiredPlan,
  ).toBeNull()
  expect(planRefusal(new ApiError(403, 'forbidden', 'x', { scope: 'write:invoices' }))).toBeNull()
  expect(planRefusal(new ApiError(402, 'limit_reached', 'x'))).toBeNull()
  expect(planRefusal(new Error('x'))).toBeNull()
})

test('usageItems shows the allowances of the entitlements, pooled ones grown by the seats', () => {
  const [base] = entitlementsFixture('basic')
  if (!base) throw new Error('fixture has no entitlements')
  const entitlements = [
    ...entitlementsFixture('basic', {
      seats: 2,
      used: { invoices_per_month: 12, signatures_per_month: null },
      over: {
        clients: { source: 'workspace', value: 50, expires_at: '2027-01-31T00:00:00Z' },
        emails_per_month: { state: 'unlimited', value: null },
      },
    }),
    { ...base, key: 'heidi', kind: 'access' as const, state: 'disabled' as const },
    { ...base, key: 'seats' },
    { ...base, key: 'max_upload_bytes', kind: 'technical_guard' as const },
  ]
  const items = usageItems(billingFixture({ plan: 'basic', entitlements }))
  expect(items.map((item) => item.limit)).not.toContain('heidi')
  expect(items.map((item) => item.limit)).not.toContain('seats')
  expect(items.map((item) => item.limit)).not.toContain('max_upload_bytes')
  expect(items.find((item) => item.limit === 'invoices_per_month')).toEqual({
    limit: 'invoices_per_month',
    used: 12,
    max: 30,
    per_seat: true,
    custom: undefined,
    reset_at: '2026-12-01T00:00:00Z',
  })
  expect(items.find((item) => item.limit === 'clients')).toMatchObject({
    max: 50,
    per_seat: false,
    custom: { expires_at: '2027-01-31T00:00:00Z' },
    reset_at: null,
  })
  expect(items.find((item) => item.limit === 'automation_actions_per_month')).toMatchObject({
    max: 0,
  })
  expect(items.find((item) => item.limit === 'emails_per_month')).toMatchObject({ max: null })
  expect(items.find((item) => item.limit === 'signatures_per_month')?.used).toBeNull()
  expect(items.find((item) => item.limit === 'quotes_per_month')).toMatchObject({
    max: 10,
    per_seat: true,
  })
  // Business has no cap on its records and quotes: unlimited, with the count kept.
  const business = usageItems(
    billingFixture({
      plan: 'business',
      entitlements: entitlementsFixture('business', { seats: 3, used: { quotes_per_month: 42 } }),
    }),
  )
  for (const key of [
    'clients',
    'products',
    'engagements',
    'invoices_per_month',
    'quotes_per_month',
    'expenses_per_month',
    'signatures_per_month',
  ])
    expect(business.find((item) => item.limit === key)).toMatchObject({
      max: null,
      per_seat: false,
    })
  expect(business.find((item) => item.limit === 'quotes_per_month')?.used).toBe(42)
  expect(business.find((item) => item.limit === 'emails_per_month')).toMatchObject({ max: 6_000 })
  expect(usageHint('automation_actions_per_month')).toMatch(/^Each automatic step counts once/)
  expect(usageHint('clients')).toBeUndefined()
  // no plan, or self-hosted: the earlier usage list
  const usage = [{ limit: 'clients' as const, used: 3, max: null }]
  expect(usageItems(billingFixture({ usage, entitlements: null }))).toEqual(usage)
})

test('meterState: not included at 0, fine while uncounted, near at 12 of 15, full at 15', () => {
  expect(meterState({ limit: 'expenses_per_month', used: 0, max: 0 })).toBe('off')
  expect(meterState({ limit: 'emails_per_month', used: null, max: 100 })).toBe('ok')
  expect(meterState({ limit: 'invoices_per_month', used: 11, max: 15 })).toBe('ok')
  expect(meterState({ limit: 'invoices_per_month', used: 12, max: 15 })).toBe('near')
  expect(meterState({ limit: 'invoices_per_month', used: 14, max: 15 })).toBe('near')
  expect(meterState({ limit: 'invoices_per_month', used: 15, max: 15 })).toBe('full')
  expect(meterState({ limit: 'invoices_per_month', used: 16, max: 15 })).toBe('full')
})

test('formatReset names the moment in UTC, whatever the browser zone', () => {
  expect(formatReset('2026-12-01T00:00:00Z')).toBe('1 Dec, 00:00 UTC')
  expect(formatReset('2026-11-30T23:00:00Z')).toBe('30 Nov, 23:00 UTC')
})

test('emailAttachmentCap is the plan cap, never above the API ceiling, which also applies without a plan', () => {
  const [base] = entitlementsFixture('basic')
  if (!base) throw new Error('fixture has no entitlements')
  const cap = (value: number | null, state: 'limited' | 'unlimited' = 'limited') => ({
    entitlements: [{ ...base, key: 'max_email_attachment_bytes', state, value }],
  })
  expect(emailAttachmentCap(cap(10 * 1024 * 1024))).toBe(10 * 1024 * 1024)
  expect(emailAttachmentCap(cap(100 * 1024 * 1024))).toBe(MAX_EXTRA_ATTACHMENT_BYTES)
  expect(emailAttachmentCap(cap(null, 'unlimited'))).toBe(MAX_EXTRA_ATTACHMENT_BYTES)
  expect(emailAttachmentCap({ entitlements: null })).toBe(MAX_EXTRA_ATTACHMENT_BYTES)
  expect(emailAttachmentCap(undefined)).toBe(MAX_EXTRA_ATTACHMENT_BYTES)
})

test('usageItems shows the trial’s daily email cap only during the trial', () => {
  const [base] = entitlementsFixture('pro')
  if (!base) throw new Error('fixture has no entitlements')
  const entitlements = [{ ...base, key: 'trial_emails_per_day', kind: 'period_counter' as const }]
  const shown = (trial: boolean) =>
    usageItems(billingFixture({ plan: 'pro', trial, entitlements })).map((item) => item.limit)
  expect(shown(true)).toContain('trial_emails_per_day')
  expect(shown(false)).not.toContain('trial_emails_per_day')
})

/** Basic with `used` email recipients this month. */
const basicWithEmails = (used: number) =>
  billingFixture({
    plan: 'basic',
    entitlements: entitlementsFixture('basic', { used: { emails_per_month: used } }),
  })

test('emailsUsedUp: the month’s recipients used up, or a trial’s day; null while email may go out', () => {
  expect(emailsUsedUp(basicWithEmails(99))).toBeNull()
  expect(emailsUsedUp(basicWithEmails(100))).toMatchObject({
    limit: 'emails_per_month',
    used: 100,
    max: 100,
  })
  const [base] = entitlementsFixture('pro')
  if (!base) throw new Error('fixture has no entitlements')
  const daily = {
    ...base,
    key: 'trial_emails_per_day',
    kind: 'period_counter' as const,
    value: 25,
    used: 25,
  }
  const pro = (trial: boolean) => billingFixture({ plan: 'pro', trial, entitlements: [daily] })
  expect(emailsUsedUp(pro(true))).toMatchObject({ limit: 'trial_emails_per_day', max: 25 })
  expect(emailsUsedUp(pro(false))).toBeNull()
})

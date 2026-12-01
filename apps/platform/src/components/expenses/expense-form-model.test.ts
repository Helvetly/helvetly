import { expense as storyExpense } from '@/stories/pages/api'

import {
  emptyValues,
  firstError,
  itemAmount,
  mergedByRate,
  mergeLoses,
  newLine,
  serverFieldErrors,
  toInput,
  validate,
  withCategoryRate,
  valuesFromExpense,
  withEntryMode,
  withKind,
  withRateMode,
  withSupplierCountry,
  type FormValues,
} from './expense-form-model'

const TODAY = '2026-11-05'
const filled = (change: Partial<FormValues> = {}): FormValues => ({
  ...emptyValues('CHF', '8.1', true),
  supplier_name: ' SBB ',
  document_date: '2026-11-03',
  category_id: 'exc_travel',
  description: 'Train to Bern',
  lines: [{ ...newLine('8.1'), amount: "1'080,50" }],
  ...change,
})
const options = { userId: 'usr_1', baseCurrency: 'CHF', booked: false }

test('a draft saves with nothing filled in; booking needs supplier, date, category, amount and what for', () => {
  const empty = emptyValues('CHF', '8.1', true)
  expect(validate(empty, TODAY, false)).toEqual({})
  expect(Object.keys(validate(empty, TODAY, true)).toSorted()).toEqual(
    ['category_id', 'description', 'document_date', 'lines.0.amount', 'supplier_name'].toSorted(),
  )
  expect(validate(filled(), TODAY, true)).toEqual({})
})

test('dates, amounts, rates and shares are checked before sending', () => {
  const errors = validate(
    filled({
      document_date: '2026-11-04',
      due_date: '2026-11-01',
      paid: true,
      paid_on: '2026-12-01',
      input_tax: 'partial',
      deductible_percent: '100',
      lines: [{ ...newLine('120'), amount: '12.345' }],
    }),
    TODAY,
    true,
  )
  expect(Object.keys(errors).toSorted()).toEqual(
    ['deductible_percent', 'due_date', 'lines.0.amount', 'lines.0.vat_rate', 'paid_on'].toSorted(),
  )
  expect(validate(filled({ document_date: '2026-11-06' }), TODAY, true).document_date).toMatch(
    /future/,
  )
})

test('the input sends exact decimals, blanks as null and drops the empty last line', () => {
  const input = toInput(
    filled({ lines: [{ ...newLine('8.1'), amount: "1'080,50" }, newLine('8.1')] }),
    options,
  )
  expect(input).toMatchObject({
    supplier_name: 'SBB',
    reference: null,
    category_id: 'exc_travel',
    lines: [{ description: null, amount: '1080.50', vat_rate: '8.1' }],
    input_tax: 'full',
    payment_status: 'unpaid',
    exchange_rate_date: null,
  })
  expect(input).not.toHaveProperty('deductible_percent')
  expect(input).not.toHaveProperty('exchange_rate')
})

test('foreign currency, partial input tax and out-of-pocket payment', () => {
  const input = toInput(
    filled({
      currency: 'EUR',
      exchange_rate: '0,9412',
      exchange_rate_date: '2026-11-01',
      exchange_rate_source: 'estv_monthly',
      input_tax: 'partial',
      deductible_percent: '50',
      paid: true,
      out_of_pocket: true,
      reimbursed_on: '',
    }),
    options,
  )
  expect(input).toMatchObject({
    currency: 'EUR',
    exchange_rate: '0.9412',
    exchange_rate_source: 'estv_monthly',
    deductible_percent: '50',
    payment_status: 'paid',
    paid_on: null,
    paid_by_member_id: 'usr_1',
    reimbursed_on: null,
  })
})

test('editing an out-of-pocket expense keeps the original payer', () => {
  const values = {
    ...filled({ paid: true, out_of_pocket: true, note: 'Corrected note' }),
    paid_by_member_id: 'usr_original_payer',
  }
  expect(toInput(values, { ...options, userId: 'usr_editor', booked: true })).toMatchObject({
    paid_by_member_id: 'usr_original_payer',
    note: 'Corrected note',
  })
})

test('a booked expense sends only its payment and note', () => {
  expect(
    toInput(filled({ paid: true, paid_on: '2026-11-04', payment_method: 'twint', note: ' ok ' }), {
      ...options,
      booked: true,
    }),
  ).toEqual({
    payment_status: 'paid',
    paid_on: '2026-11-04',
    payment_method: 'twint',
    paid_by_member_id: null,
    reimbursed_on: null,
    note: 'ok',
  })
})

test('server errors map onto the form and focus follows the form order', () => {
  const errors = serverFieldErrors({
    fields: {
      'lines.1.amount': 'Too much.',
      category: 'Choose one.',
      supplier_vat_number: 'Bad UID.',
    },
  })
  expect(errors).toEqual({
    'lines.1.amount': 'Too much.',
    category_id: 'Choose one.',
    supplier_vat_number: 'Bad UID.',
  })
  expect(firstError(errors)).toBe('supplier_vat_number')
  expect(serverFieldErrors({})).toEqual({})
})

test('a foreign supplier defaults to no Swiss input tax; Swiss VAT is reclaimable again', () => {
  const german = withSupplierCountry(filled(), 'DE', true)
  expect(german).toMatchObject({
    supplier_country: 'DE',
    input_tax: 'none',
    deductible_percent: '0',
  })
  expect(toInput(german, options)).toMatchObject({ supplier_country: 'DE', input_tax: 'none' })
  expect(withSupplierCountry(german, 'LI', true)).toMatchObject({
    input_tax: 'full',
    deductible_percent: '100',
  })
  expect(withSupplierCountry(german, 'CH', false)).toMatchObject({ input_tax: 'none' })
  // The person may still choose otherwise afterwards: the default is only applied on a country change.
  expect(
    toInput({ ...german, input_tax: 'full', deductible_percent: '100' }, options),
  ).toMatchObject({
    input_tax: 'full',
  })
})

const linesAt = (...rates: string[]) => rates.map((rate) => ({ ...newLine(rate), amount: '10' }))

describe('withCategoryRate', () => {
  test.each([
    ['lines at the old suggestion take the new one', ['8.1', '8.1'], '8.1', '3.8', ['3.8', '3.8']],
    ['a rate someone chose stays', ['8.1', '2.6'], '8.1', '0', ['0', '2.6']],
    ['no suggestion leaves the lines', ['8.1'], '8.1', null, ['8.1']],
    ['a workspace outside VAT gets none', ['0'], null, '8.1', ['0']],
    ['back from an exempt category', ['0'], '0', '8.1', ['8.1']],
  ])('%s', (_, rates, from, to, want) => {
    const values = filled({ lines: linesAt(...rates) })
    expect(withCategoryRate(values, from, to).lines.map((line) => line.vat_rate)).toEqual(want)
  })
})
const item = (
  amount: string,
  vat_rate: string,
  change: Partial<FormValues['lines'][number]> = {},
) => ({
  ...newLine(vat_rate),
  amount,
  ...change,
})

test('items send their category, quantity and unit price; one amount sends none of them', () => {
  const values = filled({
    entry_mode: 'itemised',
    lines: [
      item('108.10', '8.1', { category_id: 'exc_it', quantity: '2', unit_price: '54.05' }),
      item('20', '0'),
    ],
  })
  expect(toInput(values, options)).toMatchObject({
    entry_mode: 'itemised',
    lines: [
      {
        amount: '108.10',
        vat_rate: '8.1',
        category_id: 'exc_it',
        quantity: '2',
        unit_price: '54.05',
      },
      { amount: '20.00', vat_rate: '0', category_id: null, quantity: null, unit_price: null },
    ],
  })
  const single = toInput(filled(), options)
  expect(single.entry_mode).toBe('single')
  expect(single.lines?.[0]).toEqual({ description: null, amount: '1080.50', vat_rate: '8.1' })
})

test('an item checks its quantity and unit price', () => {
  const errors = validate(
    filled({
      entry_mode: 'itemised',
      lines: [item('10', '8.1', { quantity: '0', unit_price: 'x' })],
    }),
    TODAY,
    false,
  )
  expect(errors).toMatchObject({
    'lines.0.quantity': expect.any(String),
    'lines.0.unit_price': expect.any(String),
  })
})

test('quantity × unit price is exact to the cent, rounded half up', () => {
  expect(itemAmount('3', '0.335')).toBeNull() // three decimals is no price
  expect(itemAmount('1.5', '2.35')).toBe('3.53')
  expect(itemAmount("1'000", '0.10')).toBe('100.00')
  expect(itemAmount('', '5')).toBeNull()
  expect(itemAmount('-1', '5')).toBeNull()
})

test("items become one amount per VAT rate, exactly, keeping a lone line's description", () => {
  const lines = [
    item('0.10', '8.1'),
    item('', '8.1'),
    item('5.00', '2.6', { description: 'Book' }),
    item('0.20', '8.1'),
  ]
  expect(
    mergedByRate(lines).map(({ amount, vat_rate, description }) => [amount, vat_rate, description]),
  ).toEqual([
    ['0.30', '8.1', ''],
    ['5.00', '2.6', 'Book'],
  ])
})

test('merging asks first only when it drops something entered', () => {
  expect(mergeLoses([item('10', '8.1', { description: 'Lunch' }), item('5', '2.6')])).toBe(false)
  expect(mergeLoses([item('10', '8.1', { description: 'Lunch' }), item('5', '8.1')])).toBe(true)
  expect(mergeLoses([item('10', '8.1', { category_id: 'exc_it' })])).toBe(true)
  expect(mergeLoses([item('10', '8.1', { quantity: '2' })])).toBe(true)
})

test('switching to items keeps the lines; back to one amount merges them', () => {
  const values = filled({ lines: [item('10', '8.1'), item('5', '8.1')] })
  const itemised = withEntryMode(values, 'itemised')
  expect(itemised.entry_mode).toBe('itemised')
  expect(itemised.lines).toBe(values.lines)
  const single = withEntryMode(itemised, 'single')
  expect(single.lines.map((line) => line.amount)).toEqual(['15.00'])
  expect(withEntryMode(single, 'single')).toBe(single)
})

const named = (description: string, amount: string) => ({ ...newLine('8.1'), description, amount })

test('booking needs a name on every item and on each of several lines; one line is named by what for', () => {
  const items = filled({
    description: '',
    entry_mode: 'itemised',
    lines: [named('Cable', '10'), named(' ', '5'), newLine('8.1')],
  })
  expect(validate(items, TODAY, false)).toEqual({})
  expect(validate(items, TODAY, true)).toEqual({ 'lines.1.description': 'Name the item to book.' })
  const rates = filled({ description: '', lines: [named('', '100'), named('Breakfast', '20')] })
  expect(Object.keys(validate(rates, TODAY, true))).toEqual(['lines.0.description'])
  expect(validate(filled({ description: ' ' }), TODAY, true)).toEqual({
    description: 'Say what it was for to book.',
  })
})

const usd = (change: Partial<FormValues> = {}) =>
  filled({ currency: 'USD', lines: [{ ...newLine('0'), amount: '152.00' }], ...change })

describe('converting by the amount paid', () => {
  test('sends the amount paid instead of a rate; the API sets the source', () => {
    const input = toInput(
      usd({
        rate_mode: 'paid',
        paid_base_total: '132,56',
        exchange_rate: '0.9',
        exchange_rate_source: 'bank',
      }),
      options,
    )
    expect(input).toMatchObject({ paid_base_total: '132.56', exchange_rate_source: null })
    expect(input).not.toHaveProperty('exchange_rate')
  })

  test('rate mode sends the rate and clears an earlier amount paid', () => {
    const input = toInput(
      usd({ exchange_rate: '0.8721', exchange_rate_source: 'bank', paid_base_total: '132.56' }),
      options,
    )
    expect(input).toMatchObject({
      exchange_rate: '0.8721',
      exchange_rate_source: 'bank',
      paid_base_total: null,
    })
  })

  test('the home currency sends neither', () => {
    expect(toInput(filled({ rate_mode: 'paid', paid_base_total: '10' }), options)).toMatchObject({
      paid_base_total: null,
    })
  })

  test.each([
    ['0', 'paid_base_total'],
    ['-5', 'paid_base_total'],
    ['abc', 'paid_base_total'],
    ['132.56', undefined],
  ])('amount paid %s', (paid, error) => {
    expect(
      Object.keys(validate(usd({ rate_mode: 'paid', paid_base_total: paid }), TODAY, false))[0],
    ).toBe(error)
  })

  test('a rate is not checked while converting by the amount paid', () => {
    expect(validate(usd({ rate_mode: 'paid', exchange_rate: 'x' }), TODAY, false)).toEqual({})
  })

  test('switching keeps both entries; the amount paid is dated by the payment, else the document', () => {
    const paid = withRateMode(
      usd({ exchange_rate: '0.87', paid: true, paid_on: '2026-11-04' }),
      'paid',
    )
    expect(paid).toMatchObject({
      rate_mode: 'paid',
      exchange_rate: '0.87',
      exchange_rate_date: '2026-11-04',
    })
    expect(withRateMode(usd(), 'paid').exchange_rate_date).toBe('2026-11-03')
    expect(withRateMode(usd({ exchange_rate_date: '2026-10-31' }), 'paid').exchange_rate_date).toBe(
      '2026-10-31',
    )
    const back = withRateMode(
      { ...paid, paid_base_total: '132.56', exchange_rate_source: 'paid_amount' },
      'rate',
    )
    expect(back).toMatchObject({
      rate_mode: 'rate',
      paid_base_total: '132.56',
      exchange_rate_source: '',
    })
  })

  test('an expense opens in the mode it was saved with', () => {
    const paid = storyExpense({
      currency: 'USD',
      paid_base_total: '132.56',
      exchange_rate_source: 'paid_amount',
    })
    expect(valuesFromExpense(paid)).toMatchObject({ rate_mode: 'paid', paid_base_total: '132.56' })
    expect(
      valuesFromExpense(storyExpense({ currency: 'USD', exchange_rate: '0.87' })).rate_mode,
    ).toBe('rate')
  })
})

test('a private deduction needs only its category to be saved and sends no business fields', () => {
  const values: FormValues = {
    ...withKind(
      filled({
        paid: true,
        paid_on: '2026-11-03',
        input_tax: 'partial',
        out_of_pocket: true,
        paid_by_member_id: 'usr_1',
        due_date: '2026-12-01',
      }),
      'private',
      '8.1',
    ),
    deduction_category: '',
  }
  expect(validate(values, TODAY, true)).toEqual({
    deduction_category: 'Choose a deduction category.',
  })
  expect(
    firstError(validate({ ...values, lines: [{ ...newLine('0'), amount: 'x' }] }, TODAY, false)),
  ).toBe('deduction_category')
  const input = toInput({ ...values, deduction_category: 'pension' }, options)
  expect(input).toEqual({
    kind: 'private',
    deduction_category: 'pension',
    supplier_name: 'SBB',
    description: 'Train to Bern',
    document_date: '2026-11-03',
    currency: 'CHF',
    amount_mode: 'gross',
    entry_mode: 'single',
    lines: [{ description: null, amount: '1080.50', vat_rate: '0' }],
    exchange_rate_date: null,
    exchange_rate_source: null,
    paid_base_total: null,
    payment_status: 'paid',
    paid_on: '2026-11-03',
    payment_method: null,
    note: null,
    receipt_missing_reason: null,
  })
  expect(toInput({ ...values, lines: [newLine('0')] }, options).lines).toEqual([])
})

test('a private deduction in another currency is converted as a business expense is', () => {
  const values: FormValues = {
    ...withKind(filled({ currency: 'EUR' }), 'private', '8.1'),
    deduction_category: 'training',
    exchange_rate: '0,95',
    exchange_rate_date: '2026-11-03',
    exchange_rate_source: 'estv_monthly',
    receipt_missing_reason: 'Paid online',
  }
  expect(toInput(values, options)).toMatchObject({
    currency: 'EUR',
    exchange_rate: '0.95',
    exchange_rate_date: '2026-11-03',
    exchange_rate_source: 'estv_monthly',
    paid_base_total: null,
    payment_status: 'unpaid',
    receipt_missing_reason: 'Paid online',
  })
  const byPayment = { ...values, rate_mode: 'paid' as const, paid_base_total: '94' }
  expect(toInput(byPayment, options)).toMatchObject({
    exchange_rate_source: null,
    paid_base_total: '94.00',
  })
  expect(validate({ ...values, exchange_rate: '-1' }, TODAY, false)).toEqual({
    exchange_rate: 'Enter a rate above 0, e.g. 0.9412.',
  })
})

test('switching kind keeps the amount as one line: no VAT when private, the default rate back in business', () => {
  const several = filled({
    entry_mode: 'itemised',
    lines: [
      { ...newLine('8.1'), amount: '10.00', description: 'A' },
      { ...newLine('2.6'), amount: '5.50' },
      newLine('8.1'),
    ],
  })
  const privateValues = withKind(several, 'private', '8.1')
  expect(privateValues).toMatchObject({
    kind: 'private',
    entry_mode: 'single',
    amount_mode: 'gross',
  })
  expect(privateValues.lines.map(({ amount, vat_rate }) => [amount, vat_rate])).toEqual([
    ['15.50', '0'],
  ])
  const back = withKind({ ...privateValues, deduction_category: 'commute' }, 'business', '8.1')
  expect(back).toMatchObject({ kind: 'business', deduction_category: '' })
  expect(back.lines.map(({ amount, vat_rate }) => [amount, vat_rate])).toEqual([['15.50', '8.1']])
  expect(toInput(back, options)).toMatchObject({ kind: 'business', deduction_category: null })
  expect(withKind(back, 'business', '8.1')).toBe(back)
})

test('a saved private deduction opens as one', () => {
  const values = valuesFromExpense(
    storyExpense({ status: 'draft', kind: 'private', deduction_category: 'commute' }),
  )
  expect(values).toMatchObject({ kind: 'private', deduction_category: 'commute' })
})

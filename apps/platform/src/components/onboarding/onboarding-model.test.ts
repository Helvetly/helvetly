import { sampleSettings } from '@/test/invoice-api'

import {
  callName,
  personNameError,
  suggestedWorkspaceName,
  STEPS,
  toSettingsInput,
  validate,
  valuesFrom,
  workspaceNameError,
} from './onboarding-model'

test.each([
  ['registering moves the VAT mode off none', 'none', true, 'exclusive'],
  ['registering keeps a chosen mode', 'inclusive', true, 'inclusive'],
  ['unregistering sets none', 'exclusive', false, 'none'],
] as const)('%s', (_, mode, registered, want) => {
  const settings = sampleSettings({ default_vat_mode: mode, vat_registered: mode !== 'none' })
  const input = toSettingsInput(settings, { ...valuesFrom(settings), vat_registered: registered })
  expect(input.default_vat_mode).toBe(want)
  expect(input.seller.vat_number).toBe(registered ? 'CHE-109.322.551 MWST' : null)
})

test('defaults to Switzerland and sends the IBAN without spaces', () => {
  const settings = sampleSettings({ iban: null })
  settings.seller.country = ''
  const values = { ...valuesFrom(settings), iban: 'ch93 0076 2011 6238 5295 7' }
  expect(values.country).toBe('CH')
  expect(toSettingsInput(settings, values)).toMatchObject({
    iban: 'CH9300762011623852957',
    number_format: '{YYYY}-{NNN}',
  })
  expect(validate(values)).toEqual({})
  expect(validate({ ...values, iban: 'CH93 0076 2011 6238 5295 8' })).toHaveProperty('iban')
})

test('a seller in a market Helvetly cannot serve yet is refused before saving', () => {
  const values = valuesFrom(sampleSettings())
  for (const country of ['HU', 'PT', 'RO'])
    expect(validate({ ...values, country }).country).toMatch(`seller in ${country}`)
  expect(validate({ ...values, country: 'DE' })).not.toHaveProperty('country')
})

test('the company name and address are required, the apartment and the IBAN are not', () => {
  const settings = sampleSettings({ iban: null })
  const values = valuesFrom(settings)
  expect(validate(values)).toEqual({})
  expect(values.apt).toBe('')
  const blank = {
    ...values,
    name: ' ',
    street: '',
    street_number: '',
    zip: '  ',
    city: '',
    country: '',
  }
  expect(Object.keys(validate(blank)).toSorted()).toEqual(
    ['city', 'country', 'name', 'street', 'street_number', 'zip'].toSorted(),
  )
})

test('a VAT number is required exactly when the company is VAT-registered', () => {
  const values = { ...valuesFrom(sampleSettings()), vat_number: ' ' }
  expect(validate({ ...values, vat_registered: true })).toHaveProperty('vat_number')
  expect(validate({ ...values, vat_registered: false })).toEqual({})
  expect(
    validate({ ...values, vat_registered: true, vat_number: 'CHE-109.322.552' }),
  ).toHaveProperty('vat_number')
})

test('the apartment is trimmed, and sent as null when blank', () => {
  const settings = sampleSettings()
  settings.seller.apt = '3rd floor'
  const values = valuesFrom(settings)
  expect(values.apt).toBe('3rd floor')
  expect(toSettingsInput(settings, { ...values, apt: '  Suite 2 ' }).seller.apt).toBe('Suite 2')
  expect(toSettingsInput(settings, { ...values, apt: '   ' }).seller.apt).toBeNull()
})

test.each([
  [0, true],
  [7, true],
  [10, true], // a saved legacy value stays valid
  [60, true],
  [365, true],
  [-1, false],
  [366, false],
  [1.5, false],
  [Number.NaN, false],
])('payment terms of %s days are %s', (days, ok) => {
  const errors = validate({ ...valuesFrom(sampleSettings()), default_terms_days: days })
  expect('default_terms_days' in errors).toBe(!ok)
})

test('a company not set up yet starts in the interface language; a set-up one keeps its own', () => {
  const fresh = { ...sampleSettings(), is_complete: false, language: 'de' as const }
  expect(valuesFrom(fresh, 'en').language).toBe('en')
  expect(valuesFrom({ ...fresh, is_complete: true }, 'en').language).toBe('de')
})

test('the welcome has five steps, without an import step', () => {
  expect(STEPS).toEqual(['welcome', 'company', 'logo', 'preferences', 'done'])
})

test.each([
  ['an empty Swiss ZIP', { zip: ' ' }, 'zip', 'Enter the ZIP.'],
  ['a short Swiss ZIP', { zip: '80' }, 'zip', 'Enter a Swiss ZIP code like 8001.'],
  [
    'a UID missing digits',
    { vat_registered: true, vat_number: 'CHE-123' },
    'vat_number',
    'A UID has 9 digits, like 123.456.789.',
  ],
  [
    'an empty UID',
    { vat_registered: true, vat_number: '' },
    'vat_number',
    'Enter your UID number, or turn VAT registration off.',
  ],
  [
    'an empty foreign VAT number',
    { country: 'DE', vat_registered: true, vat_number: '' },
    'vat_number',
    'Enter your VAT number, or turn VAT registration off.',
  ],
] as const)('%s says what to enter', (_, patch, field, message) => {
  const values = { ...valuesFrom(sampleSettings()), ...patch }
  expect(validate(values)[field]).toBe(message)
})

test('only Swiss and Liechtenstein ZIP codes are held to four digits', () => {
  const values = valuesFrom(sampleSettings())
  expect(validate({ ...values, zip: '8001' })).not.toHaveProperty('zip')
  expect(validate({ ...values, country: 'LI', zip: '94900' })).toHaveProperty('zip')
  expect(validate({ ...values, country: 'DE', zip: '10115' })).not.toHaveProperty('zip')
})

test('an empty name and a too long one get different messages', () => {
  expect(personNameError('Anna')).toBeUndefined()
  expect(personNameError('  ')).toBe('Enter the name you’d like us to use.')
  expect(personNameError('x'.repeat(61))).toBe('Use 60 characters or fewer for your name.')
  expect(workspaceNameError('')).toBe('Enter your workspace name. You can change it later.')
  expect(workspaceNameError('x'.repeat(51))).toBe(
    'Use 50 characters or fewer for the workspace name.',
  )
})

test('a company not set up yet starts with its country’s usual numbering; a chosen format stays', () => {
  const fresh = sampleSettings({ is_complete: false, number_format: '{YYYY}-{NNN}' })
  fresh.seller.country = 'DE'
  expect(valuesFrom(fresh).number_format).toBe('RE-{YYYY}-{NNN}')
  const chosen = sampleSettings({ is_complete: false, number_format: '{YY}{NNNN}' })
  chosen.seller.country = 'DE'
  expect(valuesFrom(chosen).number_format).toBe('{YY}{NNNN}')
  const done = sampleSettings({ is_complete: true, number_format: '{YYYY}-{NNN}' })
  done.seller.country = 'DE'
  expect(valuesFrom(done).number_format).toBe('{YYYY}-{NNN}')
})

test('the name to call a person is the first word of the account name', () => {
  expect(callName('  Piotr Krajewski ')).toBe('Piotr')
  expect(callName('Jean-Luc')).toBe('Jean-Luc')
  expect(callName('')).toBe('')
  expect(callName('x'.repeat(70))).toHaveLength(60)
})

test('the suggested workspace name is built from the name, and empty without one', () => {
  expect(suggestedWorkspaceName(' Piotr ')).toBe('Piotr’s workspace')
  expect(suggestedWorkspaceName('  ')).toBe('')
  expect(Array.from(suggestedWorkspaceName('x'.repeat(60)))).toHaveLength(50)
})

test.each([
  ['de', 'Arbeitsbereich von Piotr'],
  ['fr', 'Espace de travail de Piotr'],
  ['it', 'Spazio di lavoro di Piotr'],
  ['nl', 'Werkruimte van Piotr'],
  ['sv', 'Arbetsyta för Piotr'],
  ['cs', 'Pracovní prostor Piotr'],
])('the suggested workspace name in %s', async (language, expected) => {
  vi.stubEnv('NEXT_PUBLIC_I18N_MODE', 'browser')
  window.history.replaceState(null, '', `/welcome?lang=${language}`)
  vi.resetModules()
  try {
    const model = await import('./onboarding-model')
    expect(model.suggestedWorkspaceName('Piotr')).toBe(expected)
  } finally {
    vi.unstubAllEnvs()
    window.history.replaceState(null, '', '/')
    localStorage.clear()
    vi.resetModules()
  }
})

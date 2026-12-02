import { isValidUid } from '@/components/clients/client-form-model'
import { translate } from '@/lib/i18n'
import {
  bankErrors,
  defaultNumberFormat,
  formatIban,
  type DocLanguage,
  type InvoiceSettings,
  type NumberFormat,
  type SettingsInput,
  unsupportedSellerCountry,
} from '@/lib/invoices'
import type { LegalForms } from '@/lib/legal-forms'

/** What the welcome asks for: the seller settings that make invoices issuable, and the defaults. */
export type Values = {
  name: string
  street: string
  street_number: string
  apt: string
  zip: string
  city: string
  country: string
  /** A code of the country's legal forms; '' until chosen, and for a country without a list. */
  legal_form: string
  vat_registered: boolean
  vat_number: string
  iban: string
  bank_name: string
  bic: string
  language: DocLanguage
  currency: string
  default_terms_days: number
  number_format: NumberFormat
}

/**
 * `interfaceLanguage`: until the company is set up, its documents start in the language the person uses
 * Helvetly in (they pick another on the language step), so the preview speaks it too.
 */
export function valuesFrom(settings: InvoiceSettings, interfaceLanguage?: DocLanguage): Values {
  const { seller } = settings
  return {
    name: seller.name,
    street: seller.street,
    street_number: seller.street_number,
    apt: seller.apt ?? '',
    zip: seller.zip,
    city: seller.city,
    // Helvetly is for Swiss companies first.
    country: seller.country || 'CH',
    legal_form: seller.legal_form ?? '',
    vat_registered: settings.vat_registered,
    vat_number: seller.vat_number ?? '',
    iban: settings.iban ? formatIban(settings.iban) : '',
    bank_name: settings.bank_name ?? '',
    bic: settings.bic ?? '',
    language: settings.is_complete ? settings.language : (interfaceLanguage ?? settings.language),
    currency: settings.currency || 'CHF',
    default_terms_days: settings.default_terms_days,
    // Until the company is set up, the API's neutral default gives way to the usual numbering of its country.
    number_format:
      !settings.is_complete && settings.number_format === API_DEFAULT_NUMBER_FORMAT
        ? defaultNumberFormat(seller.country || 'CH')
        : settings.number_format,
  }
}

/** The format the API gives a workspace before anyone chose one (apps/api/internal/invoices/settings.go). */
const API_DEFAULT_NUMBER_FORMAT = '{YYYY}-{NNN}'

/** The UID's suffix in the invoice's language (MWST, TVA, IVA). */
export const vatSuffix = (language: DocLanguage) =>
  language === 'fr' ? 'TVA' : language === 'it' ? 'IVA' : 'MWST'

/** The nine digits of a Swiss UID as typed or stored ("CHE-123.456.789 MWST" → "123456789"). */
export const uidDigits = (vat: string) =>
  vat
    .replace(/\s*(MWST|TVA|IVA)\s*$/i, '')
    .replace(/^\s*CHE/i, '')
    .replace(/\D/g, '')
    .slice(0, 9)

/** A Swiss company's VAT number ends with the suffix of the language its invoices are in. */
export function vatNumber(values: Values) {
  const vat = values.vat_number.trim()
  if (!/^CHE/i.test(vat) || uidDigits(vat).length < 9) return vat || null
  const digits = uidDigits(vat)
  return `CHE-${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)} ${vatSuffix(values.language)}`
}

/** PUT preserves omitted fields, including settings introduced by a different API version. */
export function toSettingsInput(
  settings: Pick<InvoiceSettings, 'default_vat_mode'>,
  values: Values,
) {
  const vatMode = settings.default_vat_mode === 'none' ? 'exclusive' : settings.default_vat_mode
  return {
    seller: {
      name: values.name.trim(),
      street: values.street.trim(),
      street_number: values.street_number.trim(),
      apt: values.apt.trim() || null,
      zip: values.zip.trim(),
      city: values.city.trim(),
      country: values.country,
      legal_form: values.legal_form || null,
      vat_number: values.vat_registered ? vatNumber(values) : null,
    },
    vat_registered: values.vat_registered,
    // The two must agree (docs/invoices-contract.md).
    default_vat_mode: values.vat_registered ? vatMode : 'none',
    iban: values.iban.replace(/\s/g, '').toUpperCase() || null,
    bank_name: values.bank_name.trim() || null,
    bic: values.bic.replace(/\s/g, '').toUpperCase() || null,
    language: values.language,
    currency: values.currency,
    default_terms_days: values.default_terms_days,
    number_format: values.number_format,
  } satisfies SettingsInput
}

/** The company's name and address (not the apartment) are required, and the server refuses to finish without them. */
const required = (): [
  'name' | 'street' | 'street_number' | 'zip' | 'city' | 'country',
  string,
][] => [
  ['name', translate('onboardingCompanyRequired')],
  ['street', translate('onboardingStreetRequired')],
  ['street_number', translate('onboardingNumberRequired')],
  ['zip', translate('onboardingZipRequired')],
  ['city', translate('onboardingCityRequired')],
  ['country', translate('onboardingCountryRequired')],
]

/** Swiss and Liechtenstein postcodes are four digits; other countries' formats are left to the server. */
const FOUR_DIGIT_ZIP = new Set(['CH', 'LI'])

/**
 * What can be checked here: the required company details and the formats; the server checks them again. The legal
 * form is required where the country has a list (`forms`, unknown until loaded). Each problem has its own sentence,
 * saying what to enter.
 */
export function validate(
  values: Values,
  forms?: LegalForms,
): Partial<Record<keyof Values, string>> {
  const errors: Partial<Record<keyof Values, string>> = {}
  for (const [field, message] of required()) if (!values[field].trim()) errors[field] = message
  if (forms?.[values.country]?.length && !values.legal_form)
    errors.legal_form = translate('onboardingLegalFormRequired')
  const zip = values.zip.trim()
  if (zip && FOUR_DIGIT_ZIP.has(values.country) && !/^\d{4}$/.test(zip))
    errors.zip = translate('onboardingZipInvalid', {
      example: translate('onboardingZipPlaceholder'),
    })
  const vat = values.vat_number.trim()
  const swiss = values.country === 'CH' || values.country === 'LI'
  if (values.vat_registered && !vat)
    errors.vat_number = translate(swiss ? 'onboardingUidRequired' : 'onboardingVatRequired')
  // The server checks every number starting with CH as a Swiss UID.
  else if (values.vat_registered && /^CH/i.test(vat) && uidDigits(vat).length < 9)
    errors.vat_number = translate('onboardingUidIncomplete')
  else if (values.vat_registered && /^CH/i.test(vat) && !isValidUid(vat))
    errors.vat_number = translate('thisUIDNumberIsnTValidCheckTheDigits')
  Object.assign(errors, bankErrors(values))
  // The server takes whole days from 0 (the invoice date itself) to 365; a saved 10, 60 or other value in range stays valid.
  if (
    !Number.isInteger(values.default_terms_days) ||
    values.default_terms_days < 0 ||
    values.default_terms_days > 365
  )
    errors.default_terms_days = translate('enter0To365Days')
  const market = unsupportedSellerCountry(values.country)
  if (market && !errors.country) errors.country = market
  return errors
}

/** The server's 422 field names ("seller.city", "iban") on the welcome's fields. */
export function fieldErrors(details: Record<string, unknown>): Partial<Record<string, string>> {
  const fields = details.fields
  if (typeof fields !== 'object' || fields === null) return {}
  const errors: Partial<Record<string, string>> = {}
  for (const [name, message] of Object.entries(fields))
    if (typeof message === 'string') errors[name.replace('seller.', '')] = message
  return errors
}

/** The longest name a person or a workspace can be given; the API checks the same limits (older, longer names stay readable). */
export const MAX_PERSON_NAME = 60
export const MAX_WORKSPACE_NAME = 50

const withinLength = (name: string, max: number) => {
  const length = Array.from(name.trim()).length
  return length >= 1 && length <= max
}

/** A person's name as the account takes it: 1 to MAX_PERSON_NAME characters once trimmed (PATCH /account). */
export const validPersonName = (name: string) => withinLength(name, MAX_PERSON_NAME)

/** A workspace's name as the workspace takes it: 1 to MAX_WORKSPACE_NAME characters once trimmed. */
export const validWorkspaceName = (name: string) => withinLength(name, MAX_WORKSPACE_NAME)

/** Why a name can't be taken, or undefined when it can: empty and too long each say what to do. */
export function personNameError(name: string) {
  if (validPersonName(name)) return undefined
  return name.trim()
    ? translate('onboardingNameTooLong', { max: MAX_PERSON_NAME })
    : translate('onboardingNameRequired')
}

export function workspaceNameError(name: string) {
  if (validWorkspaceName(name)) return undefined
  return name.trim()
    ? translate('onboardingWorkspaceTooLong', { max: MAX_WORKSPACE_NAME })
    : translate('onboardingWorkspaceRequired')
}

const clip = (text: string, max: number) => Array.from(text).slice(0, max).join('')

/** What to call a person whose account already has a name (only Google gives one at sign-up): its first word. */
export const callName = (accountName: string) =>
  clip(accountName.trim().split(/\s+/)[0] ?? '', MAX_PERSON_NAME)

/** The workspace name suggested for a person's name, e.g. "Piotr’s workspace"; '' while there is no name. */
export function suggestedWorkspaceName(name: string) {
  const trimmed = name.trim()
  return trimmed
    ? clip(translate('onboardingWorkspaceDefault', { name: trimmed }), MAX_WORKSPACE_NAME).trim()
    : ''
}

export type StepId = 'welcome' | 'company' | 'logo' | 'preferences' | 'done'

/** The welcome's steps in order. Importing documents is no step of it: Documents and each list offer it. */
export const STEPS: readonly StepId[] = ['welcome', 'company', 'logo', 'preferences', 'done']

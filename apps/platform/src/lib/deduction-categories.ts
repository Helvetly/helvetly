import { countryName } from '@helvetly/ui/lib/countries'

import { translate } from '@/lib/i18n'

// The API's catalogue of private deductions, in its order and with its countries (a Go test reads this list).
// No countries: common almost everywhere.
const CATALOGUE = [
  { id: 'commute' },
  { id: 'insurance' },
  { id: 'pension' },
  { id: 'health-costs' },
  { id: 'disability-costs' },
  { id: 'training' },
  { id: 'work-equipment' },
  { id: 'professional-fees' },
  { id: 'home-office' },
  { id: 'mortgage-interest' },
  { id: 'home-renovation' },
  { id: 'donations' },
  { id: 'childcare' },
  { id: 'pension-fund-buy-in', countries: ['CH'] },
  { id: 'radio-tv-licence', countries: ['CH'] },
  { id: 'asset-management-fees', countries: ['CH'] },
  { id: 'meals-away', countries: ['CH', 'DE', 'AT'] },
  { id: 'second-home', countries: ['CH', 'DE', 'AT'] },
  { id: 'alimony', countries: ['CH', 'DE', 'FR', 'IT', 'ES', 'PT', 'BE', 'NL', 'LU'] },
  { id: 'church-tax', countries: ['DE', 'AT'] },
  { id: 'moving-for-work', countries: ['DE', 'AT'] },
  { id: 'tax-adviser-fees', countries: ['AT'] },
  { id: 'household-services', countries: ['DE', 'FR', 'BE', 'SE', 'FI', 'DK'] },
  { id: 'school-fees', countries: ['DE', 'FR', 'IT'] },
  { id: 'vet-costs', countries: ['IT'] },
  { id: 'children-sport', countries: ['IT'] },
  { id: 'internet', countries: ['PL'] },
  { id: 'state-local-taxes', countries: ['US'] },
  { id: 'student-loan-interest', countries: ['US'] },
  { id: 'hsa', countries: ['US'] },
  { id: 'educator-expenses', countries: ['US'] },
  { id: 'other' },
] as const satisfies readonly { id: string; countries?: readonly string[] }[]

export type DeductionCategory = (typeof CATALOGUE)[number]['id']
export const DEDUCTION_CATEGORIES: readonly DeductionCategory[] = CATALOGUE.map(({ id }) => id)

const LABELS: Record<DeductionCategory, () => string> = {
  commute: () => translate('deductionCategoryCommute'),
  insurance: () => translate('deductionCategoryInsurance'),
  pension: () => translate('deductionCategoryPension'),
  'health-costs': () => translate('deductionCategoryHealthCosts'),
  'disability-costs': () => translate('deductionCategoryDisabilityCosts'),
  training: () => translate('deductionCategoryTraining'),
  'work-equipment': () => translate('deductionCategoryWorkEquipment'),
  'professional-fees': () => translate('deductionCategoryProfessionalFees'),
  'home-office': () => translate('deductionCategoryHomeOffice'),
  'mortgage-interest': () => translate('deductionCategoryMortgageInterest'),
  'home-renovation': () => translate('deductionCategoryHomeRenovation'),
  donations: () => translate('deductionCategoryDonations'),
  childcare: () => translate('deductionCategoryChildcare'),
  'pension-fund-buy-in': () => translate('deductionCategoryPensionFundBuyIn'),
  'radio-tv-licence': () => translate('deductionCategoryRadioTvLicence'),
  'asset-management-fees': () => translate('deductionCategoryAssetManagementFees'),
  'meals-away': () => translate('deductionCategoryMealsAway'),
  'second-home': () => translate('deductionCategorySecondHome'),
  alimony: () => translate('deductionCategoryAlimony'),
  'church-tax': () => translate('deductionCategoryChurchTax'),
  'moving-for-work': () => translate('deductionCategoryMovingForWork'),
  'tax-adviser-fees': () => translate('deductionCategoryTaxAdviserFees'),
  'household-services': () => translate('deductionCategoryHouseholdServices'),
  'school-fees': () => translate('deductionCategorySchoolFees'),
  'vet-costs': () => translate('deductionCategoryVetCosts'),
  'children-sport': () => translate('deductionCategoryChildrenSport'),
  internet: () => translate('deductionCategoryInternet'),
  'state-local-taxes': () => translate('deductionCategoryStateLocalTaxes'),
  'student-loan-interest': () => translate('deductionCategoryStudentLoanInterest'),
  hsa: () => translate('deductionCategoryHsa'),
  'educator-expenses': () => translate('deductionCategoryEducatorExpenses'),
  other: () => translate('deductionCategoryOther'),
}

export const deductionCategoryLabel = (category: DeductionCategory) => LABELS[category]()

export const isDeductionCategory = (value: string): value is DeductionCategory =>
  (DEDUCTION_CATEGORIES as readonly string[]).includes(value)

/**
 * The list under two headings: what applies in the seller's country (the common ones and its own), then the other
 * countries' categories, each hinted with its countries so a search by code finds them. "Other" stays last.
 */
export function deductionCategoryOptions(sellerCountry: string | undefined) {
  const local = sellerCountry ? countryName(sellerCountry) : translate('common')
  const applies = (countries: readonly string[] | undefined) =>
    !countries || (sellerCountry !== undefined && countries.includes(sellerCountry))
  const options = CATALOGUE.map((entry) => {
    const countries: readonly string[] | undefined =
      'countries' in entry ? entry.countries : undefined
    const here = applies(countries)
    return {
      value: entry.id,
      label: deductionCategoryLabel(entry.id),
      group: here ? local : translate('otherCountries'),
      hint: here || !countries ? undefined : countries.join(', '),
    }
  })
  const other = options.filter((option) => option.value === 'other')
  const rest = options.filter((option) => option.value !== 'other')
  return [
    ...rest.filter((option) => option.group === local),
    ...other,
    ...rest.filter((option) => option.group !== local),
  ]
}

import { translate } from '@/lib/i18n'

// The API's catalogue of private deductions, in its order (a Go test reads this list).
export const DEDUCTION_CATEGORIES = [
  'commute',
  'radio-tv-licence',
  'insurance',
  'pension',
  'health-costs',
  'training',
  'donations',
  'childcare',
  'home-office',
  'other',
] as const
export type DeductionCategory = (typeof DEDUCTION_CATEGORIES)[number]

const LABELS: Record<DeductionCategory, () => string> = {
  commute: () => translate('deductionCategoryCommute'),
  'radio-tv-licence': () => translate('deductionCategoryRadioTvLicence'),
  insurance: () => translate('deductionCategoryInsurance'),
  pension: () => translate('deductionCategoryPension'),
  'health-costs': () => translate('deductionCategoryHealthCosts'),
  training: () => translate('deductionCategoryTraining'),
  donations: () => translate('deductionCategoryDonations'),
  childcare: () => translate('deductionCategoryChildcare'),
  'home-office': () => translate('deductionCategoryHomeOffice'),
  other: () => translate('deductionCategoryOther'),
}

export const deductionCategoryLabel = (category: DeductionCategory) => LABELS[category]()

export const isDeductionCategory = (value: string): value is DeductionCategory =>
  (DEDUCTION_CATEGORIES as readonly string[]).includes(value)

export const DEDUCTION_CATEGORY_OPTIONS = DEDUCTION_CATEGORIES.map((value) => ({
  value,
  label: deductionCategoryLabel(value),
}))

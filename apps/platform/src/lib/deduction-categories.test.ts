import cs from '../messages/cs.json'
import de from '../messages/de.json'
import en from '../messages/en.json'
import fr from '../messages/fr.json'
import it from '../messages/it.json'
import nl from '../messages/nl.json'
import sv from '../messages/sv.json'
import {
  DEDUCTION_CATEGORIES,
  deductionCategoryLabel,
  deductionCategoryOptions,
  isDeductionCategory,
} from './deduction-categories'

const named = (messages: Record<string, string>) =>
  Object.keys(messages).filter((key) => /^deductionCategory[A-Z]/.test(key))

test('every deduction category is named in every language', () => {
  for (const messages of [en, de, fr, it, nl, sv, cs])
    expect(named(messages)).toHaveLength(DEDUCTION_CATEGORIES.length)
  expect(DEDUCTION_CATEGORIES.map(deductionCategoryLabel)).toContain(
    'Private pension (Pillar 3a, IRA, PER)',
  )
  expect(new Set(DEDUCTION_CATEGORIES.map(deductionCategoryLabel)).size).toBe(
    DEDUCTION_CATEGORIES.length,
  )
})

test('only catalogue ids are deduction categories', () => {
  expect(isDeductionCategory('radio-tv-licence')).toBe(true)
  expect(isDeductionCategory('travel')).toBe(false)
})

test("the seller's country comes first with the common categories, then the other countries' hinted", () => {
  const swiss = deductionCategoryOptions('CH')
  expect(swiss.map((option) => option.value)).toHaveLength(DEDUCTION_CATEGORIES.length)
  const local = swiss.filter((option) => option.group === 'Switzerland')
  expect(local.map((option) => option.value)).toEqual(
    expect.arrayContaining(['commute', 'pension-fund-buy-in', 'meals-away', 'alimony']),
  )
  // "Other" closes the seller's group; nothing local follows another country's category.
  expect(local.at(-1)?.value).toBe('other')
  expect(swiss.findIndex((option) => option.group !== 'Switzerland')).toBe(local.length)
  expect(swiss.find((option) => option.value === 'hsa')).toMatchObject({
    group: 'Other countries',
    hint: 'US',
  })
  expect(swiss.find((option) => option.value === 'commute')?.hint).toBeUndefined()

  const american = deductionCategoryOptions('US')
  expect(american.find((option) => option.value === 'hsa')?.group).toBe('United States')
  expect(american.find((option) => option.value === 'pension-fund-buy-in')?.hint).toBe('CH')

  const unknown = deductionCategoryOptions(undefined)
  expect(unknown.find((option) => option.value === 'commute')?.group).toBe('Common')
  expect(unknown.find((option) => option.value === 'church-tax')?.group).toBe('Other countries')
})

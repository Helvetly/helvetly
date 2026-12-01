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
  isDeductionCategory,
} from './deduction-categories'

const named = (messages: Record<string, string>) =>
  Object.keys(messages).filter((key) => /^deductionCategory[A-Z]/.test(key))

test('every deduction category is named in every language', () => {
  for (const messages of [en, de, fr, it, nl, sv, cs])
    expect(named(messages)).toHaveLength(DEDUCTION_CATEGORIES.length)
  expect(DEDUCTION_CATEGORIES.map(deductionCategoryLabel)).toEqual([
    'Commute',
    'Radio & TV licence',
    'Insurance premiums',
    'Pillar 3a / private pension',
    'Health costs',
    'Training & education',
    'Donations',
    'Childcare',
    'Home office',
    'Other',
  ])
})

test('only catalogue ids are deduction categories', () => {
  expect(isDeductionCategory('radio-tv-licence')).toBe(true)
  expect(isDeductionCategory('travel')).toBe(false)
})

import { expect, test } from 'vitest'

import {
  aiTypeLabel,
  aiWarningText,
  detailsProblem,
  groupTypes,
  type AIDocumentType,
} from './ai-documents'

const type = (id: string, group: AIDocumentType['group']): AIDocumentType => ({
  id,
  group,
  legal: false,
  signable: false,
})

test('types come in their groups, in the groups’ order, empty groups left out', () => {
  const grouped = groupTypes([
    type('report', 'records'),
    type('nda', 'agreements'),
    type('contract', 'agreements'),
  ])
  expect(grouped.map((group) => [group.group, group.types.map((one) => one.id)])).toEqual([
    ['agreements', ['nda', 'contract']],
    ['records', ['report']],
  ])
  expect(grouped[0]?.label).toBe('Agreements')
})

test('a type the app does not know yet shows its id', () => {
  expect(aiTypeLabel('nda')).toBe('Non-disclosure agreement (NDA)')
  expect(aiTypeLabel('will')).toBe('will')
})

test('the details need a description', () => {
  expect(detailsProblem('  ')).toBe('Describe the document first.')
  expect(detailsProblem('A letter')).toBeNull()
})

test('warnings say what the inputs did not give', () => {
  expect(aiWarningText({ clause: 0, kind: 'amount', text: 'CHF 9.00' })).toBe(
    'CHF 9.00 is not an amount you gave.',
  )
  expect(aiWarningText({ clause: 0, kind: 'date', text: '01.01.2031' })).toBe(
    '01.01.2031 is not a date you gave.',
  )
  expect(aiWarningText({ clause: 1, kind: 'personal_data', text: 'a@b.ch' })).toMatch(/a@b\.ch/)
})

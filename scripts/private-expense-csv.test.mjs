import assert from 'node:assert/strict'
import test from 'node:test'

import { readExpenseCSV } from '../packages/ui/src/lib/private-expense-csv.mjs'

test('reads quoted fields, two VAT rates and European separators', () => {
  const csv =
    '\ufeffsupplier_name;amount;vat_rate;amount_2;vat_rate_2;description;document_date;supplier_vat_number\r\n' +
    '"Muster; ""AG""";108,10;8,1;51,30;2,6;"First\r\nsecond";2026-02-28;CHE-123.456.789 MWST\r\n' +
    'Another;50;;;;;2026-02-29;\r\n'
  const [valid, invalid] = readExpenseCSV(csv)
  assert.equal(valid.values.supplier_name, 'Muster; "AG"')
  assert.equal(valid.values.description, 'First\r\nsecond')
  assert.equal(valid.values.supplier_vat_number, 'CHE-123.456.789 MWST')
  assert.equal(valid.values.amount, '108.10')
  assert.equal(valid.values.vat_rate_2, '2.6')
  assert.deepEqual(valid.errors, [])
  assert.deepEqual(invalid.errors, ['document_date'])
})

test('reports incomplete or unsupported records without treating them as imports', () => {
  const records = readExpenseCSV(
    'supplier_name,amount,amount_2,vat_rate_2,currency,charged_amount,charged_currency,private_deduction,deduction_category\n' +
      'Acme,,20,,CHF,18,,yes,\n' +
      'Beta,12,,,,,,,\n',
  )
  assert.deepEqual(records[0].errors, ['amount', 'charged_currency', 'deduction_category'])
  assert.deepEqual(records[1].errors, [])
})

test('rejects malformed CSV and unknown or duplicate column names', () => {
  for (const value of [
    'amount,amount\n2,3',
    'amount,total\n2,3',
    'amount,note\n2,"unterminated',
    'amount,note\n2,"a"x',
    'amount\n',
  ]) {
    assert.throws(() => readExpenseCSV(value))
  }
})

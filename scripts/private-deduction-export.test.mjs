import assert from 'node:assert/strict'
import test from 'node:test'
import { exportDeductionYear } from '../packages/ui/src/lib/private-deduction-export.mjs'

test('annual export scans through empty pages and refuses ambiguous copies of a deduction', async () => {
  const context = { workspace: 'w' }
  let pages = 0
  const records = []
  const cursor = { record: 'a', revision: '1' }
  await assert.rejects(exportDeductionYear({ year: '2024', context }, async data => {
    if (data.operation === 'listExpenseSnapshotPage') {
      pages++
      if (!data.after) return { items: [{ record: 'a', revision: '1', deductionYear: '2023' }], after: cursor }
      assert.deepEqual(data.after, cursor)
      return { items: ['b', 'c'].map(record => ({ record, revision: '1', deductionYear: '2024' })), after: null }
    }
    records.push(data.context.record)
    return { expense: { id: 'source-1', base: {} }, files: [] }
  }), /Ambiguous deduction revisions/)
  assert.equal(pages, 2)
  assert.deepEqual(records, ['b', 'c'])
})

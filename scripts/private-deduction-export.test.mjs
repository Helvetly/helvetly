import assert from 'node:assert/strict'
import test from 'node:test'

import { exportDeductionYear } from '../packages/ui/src/lib/private-deduction-export.mjs'

test('annual export scans through empty pages and refuses ambiguous copies of a deduction', async () => {
  const context = { workspace: 'w' }
  let pages = 0
  const records = []
  const cursor = { record: 'a', revision: '1' }
  await assert.rejects(
    exportDeductionYear({ year: '2024', context }, async (data) => {
      if (data.operation === 'listExpenseSnapshotPage') {
        pages++
        if (!data.after)
          return { items: [{ record: 'a', revision: '1', deductionYear: '2023' }], after: cursor }
        assert.deepEqual(data.after, cursor)
        return {
          items: ['b', 'c'].map((record) => ({ record, revision: '1', deductionYear: '2024' })),
          after: null,
        }
      }
      records.push(data.context.record)
      return { expense: { id: 'source-1', base: {} }, files: [] }
    }),
    /Ambiguous deduction revisions/,
  )
  assert.equal(pages, 2)
  assert.deepEqual(records, ['b', 'c'])
})

test('export consumes a large receipt in chunks', async () => {
  const chunk = new Uint8Array(64 * 1024).fill(7)
  const size = 32 * 1024 * 1024
  let supplied = 0
  const receipt = {
    name: 'receipt.pdf',
    size,
    stream: () =>
      new ReadableStream({
        pull(controller) {
          controller.enqueue(chunk)
          supplied += chunk.length
          if (supplied === size) controller.close()
        },
      }),
  }
  const file = await exportDeductionYear(
    { year: '2024', context: { workspace: 'w' } },
    async (data) =>
      data.operation === 'listExpenseSnapshotPage'
        ? { items: [{ record: 'r', revision: 'v', deductionYear: '2024' }], after: null }
        : { expense: { id: 'r', document_date: '2024-01-01', base: {} }, files: [receipt] },
  )
  assert.equal(supplied, size)
  assert.ok(file.size > size)
  assert.deepEqual([...new Uint8Array(await file.slice(0, 4).arrayBuffer())], [80, 75, 3, 4])
})

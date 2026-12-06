import { expect, test } from 'vitest'

import { runPrivateFileBatch } from './private-file'

test('private batch waits for each file and stops when the current file is refused', async () => {
  const first = Promise.withResolvers<void>()
  const seen: number[] = []
  const batch = runPrivateFileBatch([1, 2, 3], async (file) => {
    seen.push(file)
    if (file === 1) await first.promise
    if (file === 2) return false
  })

  await Promise.resolve()
  expect(seen).toEqual([1])
  first.resolve()

  await batch
  expect(seen).toEqual([1, 2])
})

test('private batch makes no more requests after a failed write', async () => {
  const seen: number[] = []
  const error = new Error('write rejected')

  await expect(
    runPrivateFileBatch([1, 2, 3], async (file) => {
      seen.push(file)
      if (file === 2) throw error
    }),
  ).rejects.toBe(error)
  expect(seen).toEqual([1, 2])
})

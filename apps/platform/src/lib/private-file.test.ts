import { expect, test } from 'vitest'

import { createPrivateRecoveryFile, runPrivateFileBatch } from './private-file'

test('creates independent 32-byte recovery files compatible with existing unlock inputs', async () => {
  const first = createPrivateRecoveryFile()
  const second = createPrivateRecoveryFile()
  expect(first.name).toBe('helvetly-recovery.key')
  expect(first.size).toBe(32)
  expect([...new Uint8Array(await first.arrayBuffer())]).not.toEqual([
    ...new Uint8Array(await second.arrayBuffer()),
  ])
})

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

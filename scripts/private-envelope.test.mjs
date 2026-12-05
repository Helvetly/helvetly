import assert from 'node:assert/strict'
import test from 'node:test'

import { openRecord, sealRecord } from '../apps/platform/src/lib/private-envelope.mjs'

test('private record round trip binds recipient, workspace, record and revision', async () => {
  const generate = () =>
    crypto.subtle.generateKey('ML-KEM-768', false, ['encapsulateKey', 'decapsulateKey'])
  const recipient = await generate()
  const other = await generate()
  const context = { workspace: 'a', record: 'b', revision: 'c' }
  const original = new Uint8Array([0, 42, 255])
  const envelope = await sealRecord(recipient.publicKey, context, original)
  assert.deepEqual(
    new Uint8Array(await openRecord(recipient.privateKey, context, envelope)),
    original,
  )
  await assert.rejects(openRecord(other.privateKey, context, envelope))
  for (const field of Object.keys(context)) {
    await assert.rejects(
      openRecord(recipient.privateKey, { ...context, [field]: 'changed' }, envelope),
    )
  }
  new Uint8Array(envelope.ciphertext)[0] ^= 1
  await assert.rejects(openRecord(recipient.privateKey, context, envelope))
})

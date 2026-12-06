import { afterEach, expect, test, vi } from 'vitest'

import { setupPrivateDevice, unlockPrivateDevice } from './private-device'

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

test('wraps the unlock file with a PIN and the device secret, scoped to one account', async () => {
  const prf = new Uint8Array(32).fill(17)
  const result = () => ({
    rawId: new Uint8Array([42]).buffer,
    getClientExtensionResults: () => ({ prf: { results: { first: prf.slice().buffer } } }),
  })
  vi.stubGlobal('navigator', {
    credentials: { create: async () => result(), get: async () => result() },
    locks: { request: async (_name: string, job: () => unknown) => job() },
  })
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const file = new File([secret], 'unlock.key')
  await setupPrivateDevice('owner', '4702219673', file)
  await expect(unlockPrivateDevice('member', '4702219673')).rejects.toThrow(
    'Private device is unavailable',
  )
  await expect(unlockPrivateDevice('owner', '1002219673')).rejects.toMatchObject({
    name: 'OperationError',
  })
  expect(
    new Uint8Array(await (await unlockPrivateDevice('owner', '4702219673')).arrayBuffer()),
  ).toEqual(secret)
  prf[0] = 16
  await expect(unlockPrivateDevice('owner', '4702219673')).rejects.toMatchObject({
    name: 'OperationError',
  })
  expect(JSON.stringify(localStorage)).not.toContain('4702219673')
})

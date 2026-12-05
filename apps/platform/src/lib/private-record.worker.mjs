import { openRecord, sealRecord } from './private-envelope.mjs'

// This experiment keeps the device key for the lifetime of this dedicated worker.
const device = crypto.subtle.generateKey('ML-KEM-768', false, ['encapsulateKey', 'decapsulateKey'])

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

let storage
async function openStorage() {
  const request = indexedDB.open('helvetly-private-record-experiment', 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore('keys')
    request.result.createObjectStore('records')
  }
  return requestResult(request)
}

async function storeOnce(db, store, id, value) {
  const tx = db.transaction(store, 'readwrite')
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
  tx.objectStore(store).add(value, id)
  await done
}

async function localOperation(data) {
  const db = await (storage ??= openStorage())
  const { workspace, record, revision } = data.context
  const id = [workspace, record, revision]
  const remote = data.operation === 'push' || data.operation === 'pull'
  let url
  if (remote) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    if (!/^[A-Za-z0-9_-]+$/.test(workspace) || !uuid.test(record) || !uuid.test(revision)) {
      throw new Error('Invalid remote record address')
    }
    url = `/api/v1/private-records/${workspace}/${record}/${revision}`
  }
  const read = (store, key) => requestResult(db.transaction(store).objectStore(store).get(key))
  // Serialize enrollment across tabs so concurrent first writes keep the same device key.
  const keys = await navigator.locks.request(
    'helvetly-private-record-key:' + workspace,
    async () => {
      const existing = await read('keys', workspace)
      if (existing) return existing
      if (data.operation === 'load' || data.operation === 'openShared' || data.operation === 'pull')
        throw new Error('Missing device key')
      const pair = await crypto.subtle.generateKey('ML-KEM-768', false, [
        'encapsulateKey',
        'decapsulateKey',
      ])
      await storeOnce(db, 'keys', workspace, pair)
      return pair
    },
  )
  if (data.operation === 'pull') {
    const response = await fetch(url, { redirect: 'error', cache: 'no-store' })
    if (!response.ok) throw new Error('Private record read failed')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length < 1117 || bytes.length > 1048576 || bytes[0] !== 1)
      throw new Error('Invalid envelope')
    return openRecord(keys.privateKey, data.context, {
      encapsulation: bytes.subarray(1, 1089),
      iv: bytes.subarray(1089, 1101),
      ciphertext: bytes.subarray(1101),
    })
  }
  if (data.operation === 'recipient') {
    const publicKey = await crypto.subtle.exportKey('spki', keys.publicKey)
    const fingerprint = await crypto.subtle.digest('SHA-256', publicKey)
    return { publicKey, fingerprint }
  }
  if (data.operation === 'openShared') {
    return openRecord(keys.privateKey, data.context, data.envelope)
  }
  if (data.operation === 'load') {
    return openRecord(keys.privateKey, data.context, await read('records', id))
  }
  const envelope = await sealRecord(keys.publicKey, data.context, data.plaintext)
  if (data.operation === 'push') {
    const response = await fetch(url, {
      method: 'PUT',
      redirect: 'error',
      headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': data.csrfToken },
      body: new Blob([Uint8Array.of(1), envelope.encapsulation, envelope.iv, envelope.ciphertext]),
    })
    if (!response.ok) throw new Error('Private record write failed')
    return
  }
  await storeOnce(db, 'records', id, envelope)
}

self.onmessage = async ({ data, ports }) => {
  const [reply] = ports
  if (!reply) return
  try {
    const keys = await device
    let result
    switch (data.operation) {
      case 'push':
      case 'pull':
      case 'recipient':
      case 'openShared':
      case 'save':
      case 'load':
        result = await localOperation(data)
        break
      case 'share': {
        // The sender obtains this fingerprint directly from the recipient through a trusted channel.
        const publicKey = new Uint8Array(data.publicKey)
        const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey))
        const expected = new Uint8Array(data.expectedFingerprint)
        if (expected.length !== actual.length || !actual.every((byte, i) => byte === expected[i])) {
          throw new Error('Recipient key mismatch')
        }
        const recipient = await crypto.subtle.importKey('spki', publicKey, 'ML-KEM-768', false, [
          'encapsulateKey',
        ])
        result = await sealRecord(recipient, data.context, data.plaintext)
        break
      }
      case 'seal':
        result = await sealRecord(keys.publicKey, data.context, data.plaintext)
        break
      case 'open':
        result = await openRecord(keys.privateKey, data.context, data.envelope)
        break
      default:
        throw new Error('Unknown private record operation')
    }
    reply.postMessage({ result })
  } catch {
    reply.postMessage({ error: 'Private record operation failed' })
  } finally {
    reply.close()
  }
}

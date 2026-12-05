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
  // The secret must come from user-controlled unlock material outside this origin's persistent storage.
  if (!(data.unlockSecret instanceof Uint8Array) || data.unlockSecret.length !== 32)
    throw new Error('Unlock required')
  const identity = new Uint8Array(await crypto.subtle.digest('SHA-256', data.unlockSecret)).toHex()
  const wrappingKey = await crypto.subtle.importKey('raw', data.unlockSecret, 'AES-GCM', false, [
    'wrapKey',
    'unwrapKey',
  ])
  data.unlockSecret.fill(0)
  const id = [identity, workspace, record, revision]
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
  async function devicePair(algorithm, publicUsage, privateUsage, allowCreate) {
    const address = [identity, workspace, algorithm]
    return navigator.locks.request(JSON.stringify(address), async () => {
      let stored = await read('keys', address)
      let generated
      if (!stored) {
        if (!allowCreate) throw new Error('Unknown device identity')
        generated = await crypto.subtle.generateKey(algorithm, true, [publicUsage, privateUsage])
        stored = {
          spki: await crypto.subtle.exportKey('spki', generated.publicKey),
          iv: crypto.getRandomValues(new Uint8Array(12)),
        }
      }
      const fingerprint = new Uint8Array(await crypto.subtle.digest('SHA-256', stored.spki)).toHex()
      const additionalData = new TextEncoder().encode(
        JSON.stringify(['helvetly/device-key/v1', ...address, fingerprint]),
      )
      const params = { name: 'AES-GCM', iv: stored.iv, additionalData }
      if (generated) {
        stored.wrapped = await crypto.subtle.wrapKey(
          'pkcs8',
          generated.privateKey,
          wrappingKey,
          params,
        )
        await storeOnce(db, 'keys', address, stored)
      }
      return {
        privateKey: await crypto.subtle.unwrapKey(
          'pkcs8',
          stored.wrapped,
          wrappingKey,
          params,
          algorithm,
          false,
          [privateUsage],
        ),
        publicKey: await crypto.subtle.importKey('spki', stored.spki, algorithm, true, [
          publicUsage,
        ]),
      }
    })
  }
  const keys = await devicePair(
    'ML-KEM-768',
    'encapsulateKey',
    'decapsulateKey',
    ['push', 'save', 'recipient'].includes(data.operation),
  )
  const signingKeys = remote
    ? await devicePair('ML-DSA-65', 'verify', 'sign', data.operation === 'push')
    : undefined
  if (data.operation === 'pull') {
    const response = await fetch(url, { redirect: 'error', cache: 'no-store' })
    if (!response.ok) throw new Error('Private record read failed')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length < 4426 || bytes.length > 1048576 || bytes[0] !== 2)
      throw new Error('Invalid envelope')
    const payload = bytes.subarray(3310)
    if (
      !(await crypto.subtle.verify(
        'ML-DSA-65',
        signingKeys.publicKey,
        bytes.subarray(1, 3310),
        payload,
      ))
    )
      throw new Error('Invalid record signature')
    return openRecord(keys.privateKey, data.context, {
      encapsulation: payload.subarray(0, 1088),
      iv: payload.subarray(1088, 1100),
      ciphertext: payload.subarray(1100),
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
    const payload = await new Blob([
      envelope.encapsulation,
      envelope.iv,
      envelope.ciphertext,
    ]).arrayBuffer()
    const signature = await crypto.subtle.sign('ML-DSA-65', signingKeys.privateKey, payload)
    const response = await fetch(url, {
      method: 'PUT',
      redirect: 'error',
      headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': data.csrfToken },
      body: new Blob([Uint8Array.of(2), signature, payload]),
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

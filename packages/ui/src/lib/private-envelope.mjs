// Callers must authenticate the device keys and supply the expected record context independently.
function contextBytes({ workspace, record, revision }) {
  if (![workspace, record, revision].every((value) => typeof value === 'string' && value.length)) {
    throw new TypeError('Missing private record context')
  }
  return new TextEncoder().encode(
    JSON.stringify(['helvetly/private-record/v1', workspace, record, revision]),
  )
}

export async function sealRecord(publicKey, context, plaintext) {
  if (publicKey.algorithm.name !== 'ML-KEM-768') throw new TypeError('Expected ML-KEM-768')
  const additionalData = contextBytes(context)
  const { sharedKey, ciphertext: encapsulation } = await crypto.subtle.encapsulateKey(
    'ML-KEM-768',
    publicKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  )
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    sharedKey,
    plaintext,
  )
  return { encapsulation, iv, ciphertext }
}

export async function openRecord(privateKey, context, { encapsulation, iv, ciphertext }) {
  if (privateKey.algorithm.name !== 'ML-KEM-768') throw new TypeError('Expected ML-KEM-768')
  const additionalData = contextBytes(context)
  const sharedKey = await crypto.subtle.decapsulateKey(
    'ML-KEM-768',
    privateKey,
    encapsulation,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  )
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, sharedKey, ciphertext)
}

// The owner supplies an authenticated recipient key. Only this revision's AES key is wrapped.
export async function grantFileRevision(
  ownerPrivateKey,
  recipientPublicKey,
  signer,
  audience,
  context,
  envelope,
) {
  const dataKey = await crypto.subtle.decapsulateKey(
    'ML-KEM-768',
    ownerPrivateKey,
    envelope.encapsulation,
    { name: 'AES-GCM', length: 256 },
    true,
    ['decrypt'],
  )
  const { sharedKey, ciphertext: encapsulation } = await crypto.subtle.encapsulateKey(
    'ML-KEM-768',
    recipientPublicKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey'],
  )
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const additionalData = contextBytes(context)
  const wrapped = await crypto.subtle.wrapKey('raw', dataKey, sharedKey, {
    name: 'AES-GCM',
    iv,
    additionalData,
  })
  const payload = await new Blob([encapsulation, iv, wrapped]).arrayBuffer()
  const signed = await grantMessage(audience, additionalData, payload)
  return new Blob([await crypto.subtle.sign('ML-DSA-65', signer, signed), payload]).arrayBuffer()
}

async function grantMessage(audience, context, payload) {
  const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value)
  let scope
  if (validId(audience)) {
    scope = ['helvetly/file-grant/v2', audience]
  } else if (validId(audience?.author) && validId(audience?.member)) {
    scope = ['helvetly/member-revision-grant/v1', audience.author, audience.member]
  } else throw new Error('Invalid grant audience')
  return new Blob([
    JSON.stringify(scope),
    await crypto.subtle.digest('SHA-256', context),
    payload,
  ]).arrayBuffer()
}

// signer must be pinned independently of the API serving the grant and encrypted file.
export async function openGrantedFileRevision(
  recipientPrivateKey,
  signer,
  audience,
  context,
  grant,
  envelope,
) {
  const bytes = new Uint8Array(grant)
  if (bytes.length !== 3309 + 1088 + 12 + 48) throw new Error('Invalid file grant')
  const additionalData = contextBytes(context)
  const payload = bytes.subarray(3309)
  if (
    !(await crypto.subtle.verify(
      'ML-DSA-65',
      signer,
      bytes.subarray(0, 3309),
      await grantMessage(audience, additionalData, payload),
    ))
  )
    throw new Error('Invalid file grant signature')
  const wrappingKey = await crypto.subtle.decapsulateKey(
    'ML-KEM-768',
    recipientPrivateKey,
    payload.subarray(0, 1088),
    { name: 'AES-GCM', length: 256 },
    false,
    ['unwrapKey'],
  )
  const dataKey = await crypto.subtle.unwrapKey(
    'raw',
    payload.subarray(1100),
    wrappingKey,
    { name: 'AES-GCM', iv: payload.subarray(1088, 1100), additionalData },
    'AES-GCM',
    false,
    ['decrypt'],
  )
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: envelope.iv, additionalData },
    dataKey,
    envelope.ciphertext,
  )
}

// Count decoded bytes because Content-Length may be absent or describe compressed data.
export async function readPrivateBytes(response, limit) {
  if (!response.body) throw new Error('Missing private response')
  let remaining = limit
  const bounded = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      remaining -= chunk.byteLength
      if (remaining < 0) throw new Error('Private response exceeds its size limit')
      controller.enqueue(chunk)
    },
  }))
  return new Uint8Array(await new Response(bounded).arrayBuffer())
}

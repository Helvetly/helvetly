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
  return wrapGrant(dataKey, recipientPublicKey, signer, audience, context)
}

async function wrapGrant(dataKey, recipientPublicKey, signer, audience, context) {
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
    if (audience.purpose !== undefined) {
      if (audience.purpose !== 'invoice-numbering' || audience.document !== undefined) throw new Error('Invalid grant purpose')
      scope = ['helvetly/invoice-numbering-grant/v1', audience.author, audience.member]
    } else if (audience.document !== undefined) {
      if (!validId(audience.document)) throw new Error('Invalid grant document')
      scope = ['helvetly/member-document-grant/v1', audience.author, audience.member, audience.document]
    } else scope = ['helvetly/member-revision-grant/v1', audience.author, audience.member]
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
  const dataKey = await unwrapGrant(recipientPrivateKey, signer, audience, context, grant, false)
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: envelope.iv, additionalData: contextBytes(context) },
    dataKey,
    envelope.ciphertext,
  )
}

export async function forwardNumberingGrant(successorKey, previousSigner, previousAudience, context, grant,
  recipientKey, successorSigner, member) {
  if (previousAudience?.purpose !== 'invoice-numbering') throw new Error('Expected numbering grant')
  const dataKey = await unwrapGrant(successorKey, previousSigner, previousAudience, context, grant, true)
  return wrapGrant(dataKey, recipientKey, successorSigner,
    { purpose: 'invoice-numbering', author: previousAudience.member, member }, context)
}

async function unwrapGrant(recipientPrivateKey, signer, audience, context, grant, extractable) {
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
  return crypto.subtle.unwrapKey(
    'raw',
    payload.subarray(1100),
    wrappingKey,
    { name: 'AES-GCM', iv: payload.subarray(1088, 1100), additionalData },
    'AES-GCM',
    extractable,
    ['decrypt'],
  )
}

// Devices unlocked with the same file must contend for the same initial settings revision.
export async function initialSettingsAddress(file, workspace, user) {
  return privateCopyAddress(file, 'helvetly/settings-root/v1', workspace, user)
}

export async function privateCopyAddress(file, domain, workspace, user, ...parts) {
  if (!(file instanceof File) || file.size !== 32 || !workspace || !user) throw new Error('Invalid copy identity')
  const key = await crypto.subtle.importKey('raw', await file.arrayBuffer(), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const scope = new TextEncoder().encode(JSON.stringify([domain, workspace, user, ...parts]))
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, scope))
  function uuid(bytes) {
    bytes[6] = (bytes[6] & 15) | 64
    bytes[8] = (bytes[8] & 63) | 128
    const hex = bytes.toHex()
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
  }
  return { workspace, record: uuid(digest.subarray(0, 16)), revision: uuid(digest.subarray(16)) }
}

// The secret is shared by authorized issuers. All devices tag the exact final document number.
export async function privateInvoiceNumberTag(secret, workspace, number) {
  if (!(secret instanceof Uint8Array) || secret.length !== 32 ||
      typeof workspace !== 'string' || !workspace || typeof number !== 'string' || !number) {
    throw new TypeError('Invalid private invoice numbering context')
  }
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const message = new TextEncoder().encode(JSON.stringify(['helvetly/invoice-number/v1', workspace, number]))
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
}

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

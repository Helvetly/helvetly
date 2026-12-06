const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value)

function uuidFromBytes(bytes) {
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = bytes.toHex()
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}

const encodeCounter = (value) => new TextEncoder().encode(JSON.stringify(value))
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

function publicFileLinkAAD(document, context) {
  return new TextEncoder().encode(
    JSON.stringify([
      'helvetly/public-file-link/v1',
      document,
      context.workspace,
      context.record,
      context.revision,
    ]),
  )
}

export async function wrapPublicFileKey(privateKey, document, context, envelope, secret) {
  const dataKey = await crypto.subtle.decapsulateKey(
    'ML-KEM-768',
    privateKey,
    envelope.encapsulation,
    { name: 'AES-GCM', length: 256 },
    true,
    ['decrypt'],
  )
  const linkKey = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['wrapKey'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const wrapped = await crypto.subtle.wrapKey('raw', dataKey, linkKey, {
    name: 'AES-GCM',
    iv,
    additionalData: publicFileLinkAAD(document, context),
  })
  const grant = new Uint8Array(60)
  grant.set(iv)
  grant.set(new Uint8Array(wrapped), iv.length)
  return grant
}

export async function openPublicFileLink(secret, document, context, grant, envelope) {
  if (secret.byteLength !== 32 || grant.byteLength !== 60) throw new Error('Invalid private link')
  const linkKey = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['unwrapKey'])
  const dataKey = await crypto.subtle.unwrapKey(
    'raw',
    grant.subarray(12),
    linkKey,
    {
      name: 'AES-GCM',
      iv: grant.subarray(0, 12),
      additionalData: publicFileLinkAAD(document, context),
    },
    'AES-GCM',
    false,
    ['decrypt'],
  )
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: envelope.iv, additionalData: contextBytes(context) },
    dataKey,
    envelope.ciphertext,
  )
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
  let scope
  if (validId(audience)) {
    scope = ['helvetly/file-grant/v2', audience]
  } else if (validId(audience?.author) && validId(audience?.member)) {
    if (audience.purpose !== undefined) {
      if (audience.purpose !== 'invoice-numbering' || audience.document !== undefined)
        throw new Error('Invalid grant purpose')
      scope = ['helvetly/invoice-numbering-grant/v1', audience.author, audience.member]
    } else if (audience.document !== undefined) {
      if (!validId(audience.document)) throw new Error('Invalid grant document')
      scope = [
        'helvetly/member-document-grant/v1',
        audience.author,
        audience.member,
        audience.document,
      ]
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

export async function forwardNumberingGrant(
  successorKey,
  previousSigner,
  previousAudience,
  context,
  grant,
  recipientKey,
  successorSigner,
  member,
) {
  if (previousAudience?.purpose !== 'invoice-numbering') throw new Error('Expected numbering grant')
  const dataKey = await unwrapGrant(
    successorKey,
    previousSigner,
    previousAudience,
    context,
    grant,
    true,
  )
  return wrapGrant(
    dataKey,
    recipientKey,
    successorSigner,
    { purpose: 'invoice-numbering', author: previousAudience.member, member },
    context,
  )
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
  if (!(file instanceof File) || file.size !== 32 || !workspace || !user)
    throw new Error('Invalid copy identity')
  const key = await crypto.subtle.importKey(
    'raw',
    await file.arrayBuffer(),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const scope = new TextEncoder().encode(JSON.stringify([domain, workspace, user, ...parts]))
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, scope))
  return {
    workspace,
    record: uuidFromBytes(digest.subarray(0, 16)),
    revision: uuidFromBytes(digest.subarray(16)),
  }
}

// The secret is shared by authorized issuers. All devices tag the exact final document number.
export async function privateInvoiceNumberTag(secret, workspace, number) {
  if (
    !(secret instanceof Uint8Array) ||
    secret.length !== 32 ||
    typeof workspace !== 'string' ||
    !workspace ||
    typeof number !== 'string' ||
    !number
  ) {
    throw new TypeError('Invalid private invoice numbering context')
  }
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const message = new TextEncoder().encode(
    JSON.stringify(['helvetly/invoice-number/v1', workspace, number]),
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
}

function* invoiceSequenceAvailability(after, isUsed) {
  for (let value = after + 1n; value <= 9223372036854775807n; value++) {
    const sequence = String(value)
    yield Promise.resolve(isUsed?.(sequence)).then((used) => ({ sequence, used }))
  }
}

export async function prepareInvoiceCounter(
  secret,
  workspace,
  revision,
  rows,
  previous,
  series,
  year,
  isUsed,
) {
  if (
    typeof revision !== 'string' ||
    !/^(0|[1-9][0-9]{0,18})$/.test(revision) ||
    BigInt(revision) >= 9223372036854775807n ||
    secret.byteLength !== 32
  )
    throw new Error('Invalid counter revision')
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encodeCounter(workspace),
      info: encodeCounter('helvetly/invoice-counter-key/v1'),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  const aad = (version) => encodeCounter(['helvetly/invoice-counter/v1', workspace, version])
  const kinds = new Set(['invoice', 'credit_note', 'proforma', 'self_billed'])
  const validSeries = (kind, y) => kinds.has(kind) && Number.isInteger(y) && y >= 0 && y <= 9999
  if (revision !== '0') {
    const bytes = new Uint8Array(previous)
    if (bytes.length < 29 || bytes.length > 1048576 || bytes[0] !== 1 || !validSeries(series, year))
      throw new Error('Invalid counter envelope')
    rows = JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: bytes.subarray(1, 13),
            additionalData: aad(revision),
          },
          key,
          bytes.subarray(13),
        ),
      ),
    )
  }
  const seen = new Set()
  if (!Array.isArray(rows)) throw new Error('Invalid counters')
  for (const row of rows) {
    const id = row.series + '/' + row.year
    if (
      !validSeries(row.series, row.year) ||
      seen.has(id) ||
      typeof row.sequence !== 'string' ||
      !/^(0|[1-9][0-9]{0,18})$/.test(row.sequence) ||
      BigInt(row.sequence) > 9223372036854775807n
    )
      throw new Error('Invalid stored counter')
    seen.add(id)
  }
  let sequence
  if (revision !== '0') {
    let row = rows.find((value) => value.series === series && value.year === year)
    if (!row) {
      row = { series, year, sequence: '0' }
      rows.push(row)
    }
    for await (const candidate of invoiceSequenceAvailability(BigInt(row.sequence), isUsed)) {
      if (!candidate.used) {
        sequence = candidate.sequence
        break
      }
    }
    if (sequence === undefined) throw new Error('Invoice sequence exhausted')
    row.sequence = sequence
  }
  const next = String(BigInt(revision) + 1n)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(next) },
    key,
    encodeCounter(rows),
  )
  const envelope = new Blob([Uint8Array.of(1), iv, ciphertext])
  if (envelope.size > 1048576) throw new Error('Counter state too large')
  return { revision: next, sequence, envelope: await envelope.arrayBuffer() }
}

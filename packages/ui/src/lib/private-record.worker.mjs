import {
  initialSettingsAddress,
  privateCopyAddress,
  privateInvoiceNumberTag,
  prepareInvoiceCounter,
  openRecord,
  sealRecord,
  grantFileRevision,
  forwardNumberingGrant,
  openGrantedFileRevision,
  wrapPublicFileKey,
  openPublicFileLink,
} from './private-envelope.mjs'
import { readExpenseCSV } from './private-expense-csv.mjs'
import { privateFileLimit, readPrivateBytes, readPrivateFile } from './private-response.mjs'

function* chunkOffsets(length, size) {
  for (let offset = 0; offset < length; offset += size) yield offset
}

function* repeatAsync(operation) {
  for (;;) yield operation()
}

function matchingKeyBackup(saved, incoming) {
  return ['spki', 'iv', 'wrapped'].every((field) => {
    const a = new Uint8Array(saved[field])
    const b = new Uint8Array(incoming[field])
    return a.length === b.length && a.every((byte, index) => byte === b[index])
  })
}

const approvalAmountCents = (value) => {
  if (typeof value !== 'string' || !/^-?\d+\.\d{2}$/.test(value))
    throw new Error('Invalid approval amount')
  return BigInt(value.replace('.', ''))
}

const receiptRecipients = ({ clients, participants, folder_recipients: folderRecipients }) => [
  ...clients.map(({ client_id, client_name }) => ({ client: client_id, label: client_name })),
  ...participants.map(({ client_id, participant_id, client_name, participant_name }) => ({
    client: client_id,
    participant: participant_id,
    label: participant_name + ' · ' + client_name,
  })),
  ...folderRecipients.map(({ client_id, participant_id, label }) => ({
    client: client_id,
    participant: participant_id,
    label,
  })),
]

function reviewReplyKeyMessage(
  { workspace, record, revision },
  digest,
  requestId,
  author,
  publicKey,
) {
  return new TextEncoder().encode(
    JSON.stringify([
      'helvetly/invoice-review-reply-key/v1',
      workspace,
      record,
      revision,
      digest,
      requestId,
      author,
      publicKey,
    ]),
  )
}

function reviewReplyContext(context, requestId, reviewer) {
  return {
    ...context,
    record: 'invoice-review-reply:' + context.record,
    revision: [context.revision, requestId, reviewer].join(':'),
  }
}

// This experiment keeps the device key for the lifetime of this dedicated worker.
let device

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result), { once: true })
    request.addEventListener('error', () => reject(request.error), { once: true })
  })
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.addEventListener('complete', resolve, { once: true })
    tx.addEventListener('abort', () => reject(tx.error), { once: true })
  })
}

class RevisionConflict extends Error {
  constructor(address) {
    super('Revision conflict')
    this.address = address
  }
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
  const done = transactionDone(tx)
  tx.objectStore(store).add(value, id)
  await done
}

async function pinnedKey(spki, expectedFingerprint, algorithm, usage) {
  const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', spki))
  const expected = new Uint8Array(expectedFingerprint)
  if (actual.length !== expected.length || !actual.every((byte, i) => byte === expected[i]))
    throw new Error('Unverified public key')
  return crypto.subtle.importKey('spki', spki, algorithm, false, [usage])
}

function packPrivateGrant(sender, grant) {
  if (sender.byteLength !== 1974 || grant.byteLength !== 4457)
    throw new Error('Invalid private grant')
  const packed = new Uint8Array(6432)
  packed[0] = 2
  packed.set(new Uint8Array(sender), 1)
  packed.set(new Uint8Array(grant), 1975)
  return packed
}

function decodePrivateFile(plaintext) {
  const view = new DataView(plaintext)
  const offset = 4 + view.getUint32(0)
  if (offset > plaintext.byteLength) throw new Error('Invalid private file')
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(plaintext, 4, offset - 4)))
  return new File([new Uint8Array(plaintext, offset)], meta.name, {
    type: meta.type,
    lastModified: meta.lastModified,
  })
}

async function rotatedReceiptLink(data, document, id) {
  if (
    !/^doc_[A-Za-z0-9_-]+$/.test(document) ||
    !/^dsl_[A-Za-z0-9_-]+$/.test(id) ||
    !/^[A-Za-z0-9_-]+$/.test(data.context.workspace) ||
    !/^[A-Za-z0-9_-]+$/.test(data.user) ||
    !(data.keyFile instanceof File) ||
    data.keyFile.size !== 32
  )
    throw new Error('Invalid receipt link scope')
  const unlock = new Uint8Array(await data.keyFile.arrayBuffer())
  try {
    const key = await crypto.subtle.importKey('raw', unlock, 'HKDF', false, ['deriveBits'])
    const bytes = new Uint8Array(
      await crypto.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: new TextEncoder().encode('helvetly/receipt-link/v1'),
          info: new TextEncoder().encode(
            JSON.stringify([data.context.workspace, data.user, document, id]),
          ),
        },
        key,
        512,
      ),
    )
    const token = bytes.subarray(0, 32)
    const secret = bytes.subarray(32)
    const base64 = { alphabet: 'base64url', omitPadding: true }
    return { token, secret, fragment: token.toBase64(base64) + '.' + secret.toBase64(base64) }
  } finally {
    unlock.fill(0)
  }
}

async function localOperation(data, verifiedReceipt, expenseParent, folderSecret) {
  const db = await (storage ??= openStorage())
  const { workspace, record, revision } = data.context
  // The secret must come from user-controlled unlock material outside this origin's persistent storage.
  if (!(data.keyFile instanceof File) || data.keyFile.size !== 32)
    throw new Error('Unlock required')
  const unlockSecret = new Uint8Array(await data.keyFile.arrayBuffer())
  let identity, wrappingKey
  try {
    identity = new Uint8Array(await crypto.subtle.digest('SHA-256', unlockSecret)).toHex()
    wrappingKey = await crypto.subtle.importKey('raw', unlockSecret, 'AES-GCM', false, [
      'wrapKey',
      'unwrapKey',
      'encrypt',
      'decrypt',
    ])
  } finally {
    unlockSecret.fill(0)
  }
  // A single browser profile can hold several portal logins in the same workspace.
  if (data.portalAccount !== undefined) {
    if (typeof data.portalAccount !== 'string' || !data.portalAccount.length)
      throw new Error('Missing portal account')
    identity = JSON.stringify(['portal', identity, data.portalAccount])
  }
  let keyIdentity = identity
  if (data.user && data.portalAccount === undefined) {
    const memberIdentity = JSON.stringify(['member', identity, data.user])
    const keys = db.transaction('keys').objectStore('keys')
    const [member, legacy] = await Promise.all(
      [memberIdentity, identity].map((id) =>
        requestResult(keys.getKey([id, workspace, 'ML-KEM-768'])),
      ),
    )
    // Existing profiles need their original keys to decrypt pre-membership records.
    if (member || !legacy) keyIdentity = memberIdentity
  }
  const legacyAddress = [identity, workspace, record, revision]
  const memberRecord = data.user && data.portalAccount === undefined
  const id = memberRecord ? ['member-record', data.user, ...legacyAddress] : legacyAddress
  const client = data.clientId
  if (client !== undefined && (typeof client !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(client)))
    throw new Error('Invalid client ID')
  const receiptExpense = data.receiptExpense
  if (
    receiptExpense !== undefined &&
    (client !== undefined ||
      typeof receiptExpense !== 'string' ||
      !/^[a-zA-Z0-9_-]+$/.test(receiptExpense))
  )
    throw new Error('Invalid receipt expense')
  const employee = data.employeeId
  if (
    employee !== undefined &&
    (typeof employee !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(employee) || client || receiptExpense)
  )
    throw new Error('Invalid employee ID')
  const employeeFiles = employee ? '/api/v1/employees/' + employee + '/documents' : undefined
  const fileContextRecord = (fileId) => (employee ? 'hr-file:' + employee + ':' : 'file:') + fileId
  const portalUpload = data.operation === 'uploadPortalFile'
  const upload = data.operation === 'uploadFile' || portalUpload
  const grantDocument = data.operation === 'grantDocumentMember'
  const openDocument = data.operation === 'openGrantedMemberDocument'
  const grantFile = data.operation === 'grantFile' || grantDocument
  const portalGrant = data.operation === 'openGrantedFile'
  const openGrant = portalGrant || openDocument
  const recoverConflict = data.operation === 'recoverInvoiceEdit'
  const forwarding = data.operation === 'forwardInvoiceNumbering'
  const grantResource = {
    openGrantedCounterAdvance: 'invoice-numbering',
    forwardInvoiceNumbering: 'invoice-numbering',
    grantNumberingRevision: 'invoice-numbering',
    openGrantedNumberTag: 'invoice-numbering',
    grantInvoiceRevision: 'invoice',
    openGrantedInvoiceRevision: 'invoice',
    grantExpenseRevision: 'expense',
    openGrantedExpenseRevision: 'expense',
    grantSettingsRevision: 'invoice-settings',
    openGrantedSettingsRevision: 'invoice-settings',
  }[data.operation]
  const grantMember = Boolean(grantResource) && data.operation.startsWith('grant')
  const openMember =
    forwarding || (Boolean(grantResource) && data.operation.startsWith('openGranted'))
  const audience = grantMember
    ? { author: data.user, member: data.member }
    : openMember
      ? { author: data.author, member: data.user }
      : data.documentId
  if (grantResource === 'invoice-numbering') audience.purpose = 'invoice-numbering'
  const fileAudience =
    grantDocument || openDocument
      ? {
          document: data.documentId,
          // The pinned signer authenticates HR files after the uploader's account is removed.
          author: employee ? 'hr' : grantDocument ? data.user : data.author,
          member: grantDocument ? data.member : data.user,
        }
      : audience
  const reviewFolderFile = data.operation === 'reviewPublicFolderFile'
  const publicShare = data.operation === 'createPublicFileLink' || reviewFolderFile
  const download = data.operation === 'downloadFile' || publicShare || grantFile || openGrant
  let encryptionContext =
    upload || download ? { ...data.context, record: fileContextRecord(record) } : data.context
  const ownerNumberTag =
    ['initializeCounterState', 'advanceCounterState'].includes(data.operation) ||
    data.operation === 'ownerInvoiceNumberTag' ||
    data.operation === 'legacyNumberTags'
  if (
    ownerNumberTag ||
    grantResource === 'invoice-numbering' ||
    (data.operation === 'push' && data.copyScope === 'invoice-numbering')
  ) {
    encryptionContext = { ...data.context, record: 'invoice-numbering:' + record }
  }
  const discoverDraft = data.operation === 'classifyDiscoveredDraft'
  const classifyDraft = discoverDraft || data.operation === 'classifyInvoiceDraft'
  const remote =
    ownerNumberTag ||
    classifyDraft ||
    ['push', 'pull', 'resumePush', 'resumeSnapshotCopy'].includes(data.operation)
  let url
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  if (remote || upload || download || grantMember || openMember) {
    if (
      !/^[A-Za-z0-9_-]+$/.test(workspace) ||
      ((!download || record !== undefined || revision !== undefined) &&
        (!uuid.test(record) || !uuid.test(revision)))
    ) {
      throw new Error('Invalid remote record address')
    }
    url = `/api/v1/private-records/${workspace}/${record}/${revision}`
  }
  const read = (store, key) => requestResult(db.transaction(store).objectStore(store).get(key))
  if (
    [
      'initializeDraftDirectory',
      'listInvoiceSnapshots',
      'draftSnapshotAddress',
      'rememberDraftSnapshot',
      'rememberIssuedSnapshot',
    ].includes(data.operation)
  ) {
    if (!data.user || (!data.invoiceId && data.operation !== 'listInvoiceSnapshots'))
      throw new Error('Missing draft identity')
    const scope = JSON.stringify(['draft snapshots', workspace, data.user])
    const additionalData = new TextEncoder().encode(scope)
    const directory = await read('records', scope)
    const entries = directory
      ? JSON.parse(
          new TextDecoder().decode(
            await crypto.subtle.decrypt(
              { name: 'AES-GCM', iv: directory.iv, additionalData },
              wrappingKey,
              directory.bytes,
            ),
          ),
        )
      : []
    if (data.operation === 'listInvoiceSnapshots')
      return entries.map(([invoiceId, address, number]) =>
        number === undefined
          ? { value: invoiceId, label: invoiceId }
          : {
              value: new URLSearchParams({ issued: invoiceId, ...address }).toString(),
              label: number + ' · ' + address.revision,
            },
      )
    const issued = data.operation === 'rememberIssuedSnapshot'
    const existing = entries.find(
      ([invoiceId, address, number]) =>
        invoiceId === data.invoiceId &&
        (issued
          ? number !== undefined && address.record === record && address.revision === revision
          : number === undefined),
    )
    if (data.operation === 'draftSnapshotAddress') return existing?.[1] ?? null
    if (!uuid.test(record) || !uuid.test(revision)) throw new Error('Invalid draft address')
    if (existing) {
      const saved = existing[1]
      if (saved.workspace === workspace && saved.record === record && saved.revision === revision)
        return true
      throw new Error('Draft address already saved')
    }
    if (data.operation === 'initializeDraftDirectory') {
      if (directory) return true
    } else {
      const entry = [data.invoiceId, { workspace, record, revision }]
      if (issued) entry.push(data.number)
      entries.push(entry)
    }
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const bytes = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData },
      wrappingKey,
      new TextEncoder().encode(JSON.stringify(entries)),
    )
    const tx = db.transaction('records', 'readwrite')
    const store = tx.objectStore('records')
    const current = await requestResult(store.get(scope))
    if (current?.iv.toString() !== directory?.iv.toString())
      throw new Error('Draft directory changed')
    store.put({ iv, bytes }, scope)
    await transactionDone(tx)
    return true
  }
  if (
    ['push', 'resumePush', 'pendingPushes', 'invoiceEditConflicts'].includes(data.operation) &&
    (typeof data.user !== 'string' || !data.user.length)
  )
    throw new Error('Missing revision author')
  const pendingScope = [identity, workspace, data.user]
  const pendingId = [pendingScope, record, revision]
  if (data.operation === 'invoiceEditConflicts') {
    if (!uuid.test(record) || (data.afterRevision !== undefined && !uuid.test(data.afterRevision)))
      throw new Error('Invalid conflict address')
    const prefix = [pendingScope, record]
    const lower = data.afterRevision
      ? ['conflicts', [...prefix, data.afterRevision], []]
      : ['conflicts', prefix]
    const range = IDBKeyRange.bound(lower, ['conflicts', [...prefix, []]])
    const store = db.transaction('records').objectStore('records')
    const keys = await requestResult(store.getAllKeys(range, 100))
    return keys.map(([, [, , conflictRevision]]) => ({
      workspace,
      record,
      revision: conflictRevision,
    }))
  }
  if (data.operation === 'pendingPushes') {
    const range = IDBKeyRange.bound([pendingScope], [pendingScope, []])
    const keys = await requestResult(
      db.transaction('records').objectStore('records').getAllKeys(range, 100),
    )
    return keys.map(([, pendingRecord, pendingRevision]) => ({
      record: pendingRecord,
      revision: pendingRevision,
    }))
  }
  async function sendPending(entry) {
    // Older queue entries are personal writes stored as a bare Blob.
    const personal = entry instanceof Blob
    if (
      !personal &&
      ((!['expenses', 'invoices', 'invoice-settings', 'invoice-numbering'].includes(entry?.scope) &&
        !uuid.test(entry?.parent)) ||
        !(entry.signed instanceof Blob))
    )
      throw new Error('Invalid pending revision')
    const signed = personal ? entry : entry.signed
    let destination = url
    if (entry.scope === 'invoice-numbering') destination += '/invoice-numbering'
    else if (entry.newInvoice) destination += '/invoice-draft'
    else if (entry.newExpense) destination += '/expense-draft'
    else if (entry.parent) destination += '/invoice-parent/' + entry.parent
    const put = () =>
      fetch(destination, {
        method: 'PUT',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/octet-stream',
          ...(!personal && entry.scope && { 'X-Helvetly-Revision-Scope': entry.scope }),
          'X-CSRF-Token': data.csrfToken,
          'X-Helvetly-User': data.user,
        },
        body: signed,
      })
    // A lost response can follow a committed revision. Replay the exact signed bytes once.
    const response = await put().catch(put)
    if (!response.ok && response.status !== 409) throw new Error('Private record write failed')
    if (response.ok && entry.newInvoice) {
      // A crash before dequeue replays the same ciphertext and directory entry.
      await localOperation({ ...data, operation: 'rememberDraftSnapshot', invoiceId: record })
    }
    if (response.ok && entry.copiedInvoice) {
      const bytes = await localOperation({ ...data, operation: 'pull' })
      const manifest = JSON.parse(new TextDecoder().decode(bytes))
      if (
        manifest.type !== 'invoice-draft' ||
        manifest.version !== 1 ||
        manifest.invoice?.status !== 'draft' ||
        typeof manifest.invoice.id !== 'string' ||
        !/^[a-zA-Z0-9_-]+$/.test(manifest.invoice.id)
      )
        throw new Error('Invalid copied draft')
      await localOperation({
        ...data,
        operation: 'rememberDraftSnapshot',
        invoiceId: manifest.invoice.id,
      })
    }
    const tx = db.transaction('records', 'readwrite')
    const done = transactionDone(tx)
    // Keep the losing edit locally without blocking unrelated queued writes on the next unlock.
    if (response.status === 409 && !entry.snapshotCopy && !entry.expenseCopy)
      tx.objectStore('records').add(entry, ['conflicts', pendingId, crypto.randomUUID()])
    if (response.ok && !personal && uuid.test(entry.resolves)) {
      const conflict = ['conflicts', [pendingScope, record, entry.resolves]]
      tx.objectStore('records').delete(IDBKeyRange.bound(conflict, [...conflict, []]))
    }
    tx.objectStore('records').delete(pendingId)
    await done
    if (response.status === 409) throw new RevisionConflict({ workspace, record, revision })
  }
  if (data.operation === 'pendingExpenseDraft') {
    return (await read('records', pendingId))?.newExpense === true
  }
  if (data.operation === 'resumePush' || data.operation === 'resumeSnapshotCopy') {
    const signed = await read('records', pendingId)
    if (data.operation === 'resumeSnapshotCopy' && !signed) return
    if (data.operation === 'resumeSnapshotCopy' && !signed.snapshotCopy && !signed.expenseCopy)
      throw new Error('Unexpected pending revision')
    await sendPending(signed)
    return
  }
  if (['backup', 'restore', 'verifyKeyBackup'].includes(data.operation)) {
    const addresses = ['ML-KEM-768', 'ML-DSA-65'].map((algorithm) => [
      keyIdentity,
      workspace,
      algorithm,
    ])
    if (typeof data.user !== 'string' || !data.user.length) throw new Error('Missing backup owner')
    const backupContext = (version) =>
      new TextEncoder().encode(
        JSON.stringify(
          version === 1
            ? ['helvetly/key-backup/v1', identity, workspace]
            : [`helvetly/key-backup/v${version}`, identity, workspace, data.user],
        ),
      )
    if (data.operation === 'backup') {
      // A local-only workspace already has an encryption key; include the signer it will use on first sync.
      await devicePair('ML-KEM-768', 'encapsulateKey', 'decapsulateKey', false)
      await devicePair('ML-DSA-65', 'verify', 'sign', true)
      const rows = await Promise.all(addresses.map((address) => read('keys', address)))
      if (rows.some((row) => !row)) throw new Error('Incomplete device identity')
      const encoded = rows.map((row) =>
        [row.spki, row.iv, row.wrapped].map((bytes) => new Uint8Array(bytes).toBase64()),
      )
      const checkpoint = data.settingsCheckpoint
      if (
        checkpoint &&
        (data.portalAccount !== undefined ||
          checkpoint.workspace !== workspace ||
          !uuid.test(checkpoint.record) ||
          !uuid.test(checkpoint.revision))
      )
        throw new Error('Invalid settings checkpoint')
      const version = checkpoint ? 3 : 2
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: backupContext(version) },
        wrappingKey,
        new TextEncoder().encode(
          JSON.stringify(checkpoint ? { keys: encoded, checkpoint } : encoded),
        ),
      )
      return new Blob([Uint8Array.of(version), iv, ciphertext]).arrayBuffer()
    }
    const bytes = new Uint8Array(data.backup)
    if (bytes.length < 29 || bytes.length > 65536 || ![1, 2, 3].includes(bytes[0]))
      throw new Error('Invalid backup')
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.subarray(1, 13), additionalData: backupContext(bytes[0]) },
      wrappingKey,
      bytes.subarray(13),
    )
    const payload = JSON.parse(new TextDecoder().decode(plaintext))
    const checkpoint = bytes[0] === 3 ? payload.checkpoint : null
    if (
      bytes[0] === 3 &&
      (!checkpoint ||
        data.portalAccount !== undefined ||
        checkpoint.workspace !== workspace ||
        !uuid.test(checkpoint.record) ||
        !uuid.test(checkpoint.revision))
    )
      throw new Error('Invalid settings checkpoint')
    const rows = (bytes[0] === 3 ? payload.keys : payload).map((fields) => {
      const [spki, iv, wrapped] = fields.map((field) => Uint8Array.fromBase64(field))
      return { spki: spki.buffer, iv, wrapped: wrapped.buffer }
    })
    if (rows.length !== addresses.length) throw new Error('Incomplete backup')
    const bindLegacy = bytes[0] >= 2 && keyIdentity === identity && data.portalAccount === undefined
    const targetIdentity = bindLegacy
      ? JSON.stringify(['member', identity, data.user])
      : keyIdentity
    await Array.fromAsync(rows.entries(), async ([i, row]) => {
      const fingerprint = new Uint8Array(await crypto.subtle.digest('SHA-256', row.spki)).toHex()
      const validate = async (wrappingIdentity) => {
        const additionalData = new TextEncoder().encode(
          JSON.stringify([
            'helvetly/device-key/v1',
            wrappingIdentity,
            workspace,
            addresses[i][2],
            fingerprint,
          ]),
        )
        const algorithm = addresses[i][2]
        const privateKey = await crypto.subtle.unwrapKey(
          'pkcs8',
          row.wrapped,
          wrappingKey,
          { name: 'AES-GCM', iv: row.iv, additionalData },
          algorithm,
          false,
          [algorithm === 'ML-KEM-768' ? 'decapsulateKey' : 'sign'],
        )
        const publicKey = await crypto.subtle.getPublicKey(privateKey, [
          algorithm === 'ML-KEM-768' ? 'encapsulateKey' : 'verify',
        ])
        const spki = new Uint8Array(await crypto.subtle.exportKey('spki', publicKey))
        const expected = new Uint8Array(row.spki)
        if (
          spki.length !== expected.length ||
          !spki.every((byte, index) => byte === expected[index])
        ) {
          throw new Error('Backup key pair mismatch')
        }
      }
      try {
        await validate(targetIdentity)
      } catch (error) {
        if (targetIdentity === identity) throw error
        await validate(identity)
        row.legacyWrap = true
      }
    })
    if (data.operation === 'verifyKeyBackup') {
      const saved = await Promise.all(addresses.map((address) => read('keys', address)))
      if (saved.some((row, index) => !row || !matchingKeyBackup(row, rows[index])))
        throw new Error('Backup is for another device identity')
      return true
    }
    // Both rows are inserted in one transaction. A conflict preserves the existing identity.
    const tx = db.transaction('keys', 'readwrite')
    const done = transactionDone(tx)
    const store = tx.objectStore('keys')
    addresses.forEach((address, i) => {
      if (bindLegacy) {
        const legacy = store.get(address)
        legacy.onsuccess = () => {
          if (legacy.result && !matchingKeyBackup(legacy.result, rows[i])) tx.abort()
        }
      }
      const target = [targetIdentity, workspace, address[2]]
      const request = store.get(target)
      request.onsuccess = () => {
        if (!request.result) store.add(rows[i], target)
        else if (!matchingKeyBackup(request.result, rows[i])) tx.abort()
      }
    })
    await done
    return checkpoint
  }
  async function devicePair(algorithm, publicUsage, privateUsage, allowCreate) {
    const address = [keyIdentity, workspace, algorithm]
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
        JSON.stringify([
          'helvetly/device-key/v1',
          stored.legacyWrap ? identity : keyIdentity,
          workspace,
          algorithm,
          fingerprint,
        ]),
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
  if (data.operation === 'expectedInvoiceReviewRequest') {
    return read('records', ['invoice-review-request', id])
  }
  if (data.operation === 'createInvoiceReviewReplyKey') {
    const keys = await devicePair('ML-KEM-768', 'encapsulateKey', 'decapsulateKey', false)
    const signer = await devicePair('ML-DSA-65', 'verify', 'sign', false)
    const publicKey = new Uint8Array(
      await crypto.subtle.exportKey('spki', keys.publicKey),
    ).toBase64()
    const proof = await crypto.subtle.sign(
      'ML-DSA-65',
      signer.privateKey,
      reviewReplyKeyMessage(
        data.context,
        data.reviewedDigest,
        data.requestId,
        data.user,
        publicKey,
      ),
    )
    const tx = db.transaction('records', 'readwrite')
    const committed = transactionDone(tx)
    tx.objectStore('records').put(data.requestId, ['invoice-review-request', id])
    await committed
    return { publicKey, proof: new Uint8Array(proof).toBase64() }
  }
  if (data.operation === 'decryptInvoiceReviewOpening') {
    const bytes = data.openingEnvelope
    if (bytes.length !== 1150 || ![1, 2].includes(bytes[0]))
      throw new Error('Invalid private review envelope')
    const keys = await devicePair('ML-KEM-768', 'encapsulateKey', 'decapsulateKey', false)
    const opened = new Uint8Array(
      await openRecord(
        keys.privateKey,
        reviewReplyContext(data.context, data.requestId, data.reviewer),
        {
          encapsulation: bytes.subarray(1, 1089),
          iv: bytes.subarray(1089, 1101),
          ciphertext: bytes.subarray(1101),
        },
      ),
    )
    try {
      if (opened.length !== 33 || (opened[0] !== 1 && opened[0] !== 2))
        throw new Error('Invalid private review opening')
      return {
        decision: opened[0] === 1 ? 'approve' : 'reject',
        opening: opened.subarray(1).toHex(),
      }
    } finally {
      opened.fill(0)
    }
  }
  if (data.operation === 'signInvoiceReview' || data.operation === 'verifyInvoiceReview') {
    const verifying = data.operation === 'verifyInvoiceReview'
    const reviewer = verifying ? data.reviewer : data.user
    const { user, requestId, decision, reviewedDigest, invoiceId } = data
    if (
      typeof reviewer !== 'string' ||
      !reviewer ||
      typeof user !== 'string' ||
      !user ||
      typeof requestId !== 'string' ||
      !(uuid.test(requestId) || /^apr_[a-z2-7]{26}$/.test(requestId)) ||
      !['approve', 'reject'].includes(decision) ||
      !/^[a-f0-9]{64}$/.test(reviewedDigest)
    )
      throw new Error('Invalid invoice review')
    const { digest, reviewSigner } = await runOperation({
      operation: data.draftGrant ? 'readGrantedInvoiceDraft' : 'readInvoiceDraft',
      context: { workspace, record, revision },
      user,
      keyFile: data.keyFile,
      invoiceId,
      author: data.draftGrant?.author,
      expectedFingerprint: data.draftGrant?.expectedFingerprint,
      includeDraftDigest: true,
      includeReviewSigner: !!data.reviewReply,
    })
    if (digest !== reviewedDigest) throw new Error('Reviewed invoice changed')
    let opening = data.opening
    if (!verifying) {
      // A lost response can be retried from the unlock file, even in a restored profile.
      const secret = new Uint8Array(await data.keyFile.arrayBuffer())
      try {
        const root = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
        const info = new TextEncoder().encode(
          JSON.stringify([workspace, record, revision, digest, requestId, reviewer, decision]),
        )
        opening = new Uint8Array(
          await crypto.subtle.deriveBits(
            {
              name: 'HKDF',
              hash: 'SHA-384',
              salt: new TextEncoder().encode('helvetly/review-opening-key/v1'),
              info,
            },
            root,
            256,
          ),
        ).toHex()
      } finally {
        secret.fill(0)
      }
    }
    if (typeof opening !== 'string' || !/^[0-9a-f]{64}$/.test(opening))
      throw new Error('Invalid review opening')
    const commitment = new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(
          JSON.stringify(['helvetly/invoice-review-opening/v1', opening, decision]),
        ),
      ),
    ).toHex()
    async function reviewMessage(envelope) {
      const fields = [
        'helvetly/invoice-review/v2',
        workspace,
        record,
        revision,
        digest,
        requestId,
        reviewer,
        commitment,
      ]
      if (envelope?.[0] === 2) {
        fields[0] = 'helvetly/invoice-review/v3'
        fields.push(new Uint8Array(await crypto.subtle.digest('SHA-256', envelope)).toHex())
      }
      return new TextEncoder().encode(JSON.stringify(fields))
    }
    if (verifying) {
      if (data.commitment !== undefined && data.commitment !== commitment)
        throw new Error('Review commitment differs')
      const key = await pinnedKey(data.publicKey, data.reviewerFingerprint, 'ML-DSA-65', 'verify')
      if (
        !(await crypto.subtle.verify(
          'ML-DSA-65',
          key,
          data.signature,
          await reviewMessage(data.openingEnvelope),
        ))
      )
        throw new Error('Invalid review signature')
      return true
    }
    let openingEnvelope
    if (data.reviewReply) {
      const { publicKey, proof } = data.reviewReply
      if (
        !reviewSigner ||
        publicKey?.length !== 1608 ||
        proof?.length !== 4412 ||
        !(await crypto.subtle.verify(
          'ML-DSA-65',
          reviewSigner,
          Uint8Array.fromBase64(proof),
          reviewReplyKeyMessage(data.context, digest, requestId, data.draftGrant.author, publicKey),
        ))
      )
        throw new Error('Invalid review reply key')
      const recipient = await crypto.subtle.importKey(
        'spki',
        Uint8Array.fromBase64(publicKey),
        'ML-KEM-768',
        false,
        ['encapsulateKey'],
      )
      // A fixed-size payload keeps the vote from being visible in its ciphertext length.
      const plaintext = new Uint8Array(33)
      plaintext[0] = decision === 'approve' ? 1 : 2
      plaintext.set(Uint8Array.fromHex(opening), 1)
      try {
        const sealed = await sealRecord(
          recipient,
          reviewReplyContext(data.context, requestId, reviewer),
          plaintext,
        )
        openingEnvelope = new Uint8Array(
          await new Blob([
            Uint8Array.of(2),
            sealed.encapsulation,
            sealed.iv,
            sealed.ciphertext,
          ]).arrayBuffer(),
        )
      } finally {
        plaintext.fill(0)
      }
    }
    const signer = await devicePair('ML-DSA-65', 'verify', 'sign', true)
    return {
      opening,
      commitment,
      openingEnvelope: openingEnvelope?.toBase64(),
      signature: await crypto.subtle.sign(
        'ML-DSA-65',
        signer.privateKey,
        await reviewMessage(openingEnvelope),
      ),
      publicKey: await crypto.subtle.exportKey('spki', signer.publicKey),
    }
  }
  const keys = await devicePair(
    'ML-KEM-768',
    'encapsulateKey',
    'decapsulateKey',
    upload || ['push', 'save', 'recipient'].includes(data.operation),
  )
  const signingKeys =
    remote || upload || grantMember || forwarding || recoverConflict || (download && !openGrant)
      ? await devicePair(
          'ML-DSA-65',
          'verify',
          'sign',
          data.operation === 'push' || upload || forwarding,
        )
      : undefined
  if (
    ownerNumberTag ||
    data.operation === 'pull' ||
    classifyDraft ||
    download ||
    grantMember ||
    openMember ||
    recoverConflict
  ) {
    if (download && !portalGrant) {
      if (typeof data.documentId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(data.documentId))
        throw new Error('Invalid document ID')
      url = employeeFiles
        ? employeeFiles + '/' + data.documentId + '/download'
        : receiptExpense
          ? '/api/v1/expenses/' + receiptExpense + '/receipts/' + data.documentId
          : client
            ? '/api/v1/clients/' + client + '/files/' + data.documentId
            : '/api/v1/documents/' + data.documentId + '/content'
    }
    let response
    if (!verifiedReceipt && !portalGrant && !recoverConflict) {
      let readURL = openMember ? url + '/' + grantResource + '-grant' : url
      if (openMember && expenseParent)
        readURL = `/api/v1/private-records/${workspace}/${expenseParent.record}/${expenseParent.revision}/expense-grant?part=${record}/${revision}`
      response = await fetch(readURL, {
        redirect: 'error',
        cache: 'no-store',
        headers:
          grantMember ||
          openMember ||
          ownerNumberTag ||
          classifyDraft ||
          (data.operation === 'pull' && data.user)
            ? { 'X-Helvetly-User': data.user }
            : download
              ? { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': data.user }
              : {},
      })
      if (!response.ok) throw new Error('Private record read failed')
    }
    let bytes, packedGrant, conflictParent
    let objectDigest
    if (download) {
      const checkedBytes =
        publicShare || grantFile ? await readPrivateBytes(response, privateFileLimit) : undefined
      if (checkedBytes) {
        objectDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', checkedBytes)).toHex()
        if (
          response.headers.get('ETag') !== '"' + objectDigest + '"' ||
          (folderSecret && objectDigest !== data.reviewedObjectDigest) ||
          response.headers.get('X-Helvetly-Workspace') !== workspace ||
          response.headers.get('X-Helvetly-User') !== data.user
        )
          throw new Error('Private file version unavailable')
      }
      const file = checkedBytes
        ? JSON.parse(new TextDecoder().decode(checkedBytes))
        : (verifiedReceipt ?? (portalGrant ? data.encryptedFile : await readPrivateFile(response)))
      // Old envelopes carry their address in the upload name. New ones survive document renames.
      const fileRecord = file.record ?? record
      const fileRevision = file.revision ?? revision
      if (
        !uuid.test(fileRecord) ||
        !uuid.test(fileRevision) ||
        (record !== undefined && record !== fileRecord) ||
        (revision !== undefined && revision !== fileRevision)
      )
        throw new Error('Invalid private file address')
      encryptionContext = {
        workspace,
        record: fileContextRecord(fileRecord),
        revision: fileRevision,
      }
      bytes = Uint8Array.fromBase64(file.envelope)
    } else if (recoverConflict) {
      const range = IDBKeyRange.bound(['conflicts', pendingId], ['conflicts', pendingId, []])
      const entries = await requestResult(
        db.transaction('records').objectStore('records').getAll(range, 2),
      )
      if (
        entries.length !== 1 ||
        !(entries[0].signed instanceof Blob) ||
        (data.parentRevision !== undefined && entries[0].parent !== data.parentRevision)
      )
        throw new Error('Missing invoice edit')
      conflictParent = entries[0].parent
      if (!uuid.test(conflictParent)) throw new Error('Invalid conflict parent')
      bytes = new Uint8Array(await entries[0].signed.arrayBuffer())
    } else {
      bytes = await readPrivateBytes(response, 1048576 + (openMember ? 6432 : 0))
      if (openMember) {
        packedGrant = bytes.subarray(0, 6432)
        bytes = bytes.subarray(6432)
        if (packedGrant[0] !== 2) throw new Error('Invalid member grant')
      }
    }
    if (
      bytes.length < 4426 ||
      bytes.length > (download ? 32 * 1024 * 1024 : 1048576) ||
      bytes[0] !== 2
    )
      throw new Error('Invalid envelope')
    const payload = bytes.subarray(3310)
    const documentGrantURL =
      (employeeFiles ?? '/api/v1/documents') + '/' + data.documentId + '/member-grant'
    const scopeHeaders = { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': data.user }
    if (openDocument) {
      const grant = await fetch(documentGrantURL, {
        headers: scopeHeaders,
        redirect: 'error',
        cache: 'no-store',
      })
      if (!grant.ok) throw new Error('Document grant unavailable')
      packedGrant = await readPrivateBytes(grant, 6432)
      if (packedGrant.length !== 6432 || packedGrant[0] !== 2)
        throw new Error('Invalid document grant')
    }
    if (portalGrant) {
      if (typeof data.privateGrant !== 'string' || data.privateGrant.length !== 8576)
        throw new Error('Invalid private grant')
      packedGrant = Uint8Array.fromBase64(data.privateGrant)
      if (packedGrant.length !== 6432 || packedGrant[0] !== 2)
        throw new Error('Invalid private grant')
    }
    const verifier =
      openGrant || openMember
        ? await pinnedKey(
            packedGrant.subarray(1, 1975),
            data.expectedFingerprint,
            'ML-DSA-65',
            'verify',
          )
        : signingKeys.publicKey
    const rootVerifier =
      grantResource === 'invoice-numbering' && data.rootPublicKey !== undefined
        ? await pinnedKey(data.rootPublicKey, data.rootFingerprint, 'ML-DSA-65', 'verify')
        : verifier
    if (!(await crypto.subtle.verify('ML-DSA-65', rootVerifier, bytes.subarray(1, 3310), payload)))
      throw new Error('Invalid record signature')
    const envelope = {
      encapsulation: payload.subarray(0, 1088),
      iv: payload.subarray(1088, 1100),
      ciphertext: payload.subarray(1100),
    }
    if (publicShare) {
      if (reviewFolderFile) {
        const plain = await openRecord(keys.privateKey, encryptionContext, envelope)
        try {
          const { name, size } = decodePrivateFile(plain)
          return { id: data.documentId, digest: objectDigest, name, size }
        } finally {
          new Uint8Array(plain).fill(0)
        }
      }
      const secret = folderSecret ?? crypto.getRandomValues(new Uint8Array(32))
      try {
        const grant = await wrapPublicFileKey(
          keys.privateKey,
          data.documentId,
          encryptionContext,
          envelope,
          secret,
        )
        const wrapped = { private_grant: grant.toBase64(), object_digest: objectDigest }
        if (folderSecret) return wrapped
        const created = await fetch('/api/v1/documents/' + data.documentId + '/share-links', {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          headers: {
            ...scopeHeaders,
            'Content-Type': 'application/json',
            'X-CSRF-Token': data.csrfToken,
          },
          body: JSON.stringify({
            ...wrapped,
            single_use: data.singleUse === true,
            expires_in_seconds: data.expiresInSeconds,
          }),
        })
        if (
          created.status !== 201 ||
          created.headers.get('X-Helvetly-Workspace') !== workspace ||
          created.headers.get('X-Helvetly-User') !== data.user
        )
          throw new Error('Private link creation failed')
        const { data: link } = await created.json()
        if (!/^[A-Za-z0-9_-]{43}$/.test(link?.token ?? '')) throw new Error('Invalid link token')
        return {
          id: link.id,
          fragment:
            link.token + '.' + secret.toBase64({ alphabet: 'base64url', omitPadding: true }),
        }
      } finally {
        if (!folderSecret) secret.fill(0)
      }
    }
    if (grantFile || grantMember || forwarding) {
      const recipient = await pinnedKey(
        data.publicKey,
        forwarding ? data.recipientFingerprint : data.expectedFingerprint,
        'ML-KEM-768',
        'encapsulateKey',
      )
      const sender = await crypto.subtle.exportKey('spki', signingKeys.publicKey)
      const grant = forwarding
        ? await forwardNumberingGrant(
            keys.privateKey,
            verifier,
            audience,
            encryptionContext,
            packedGrant.subarray(1975),
            recipient,
            signingKeys.privateKey,
            data.member,
          )
        : await grantFileRevision(
            keys.privateKey,
            recipient,
            signingKeys.privateKey,
            fileAudience,
            encryptionContext,
            envelope,
          )
      const packed = packPrivateGrant(sender, grant)
      if (grantDocument) {
        const grantResponse = await fetch(
          documentGrantURL + '?recipient=' + encodeURIComponent(data.member),
          {
            method: 'PUT',
            redirect: 'error',
            cache: 'no-store',
            headers: {
              ...scopeHeaders,
              'Content-Type': 'application/octet-stream',
              'If-Match': '"' + objectDigest + '"',
              'X-CSRF-Token': data.csrfToken,
            },
            body: packed,
          },
        )
        if (!grantResponse.ok) throw new Error('Document grant refused')
        return { senderFingerprint: await crypto.subtle.digest('SHA-256', sender) }
      }
      if (grantMember || forwarding) {
        if (expenseParent) return packed.toBase64()
        let body = packed
        let contentType = 'application/octet-stream'
        if (grantResource === 'expense') {
          const manifest = JSON.parse(
            new TextDecoder().decode(
              await openRecord(keys.privateKey, encryptionContext, envelope),
            ),
          )
          if (manifest.type !== 'expense' || ![1, 2, 3].includes(manifest.version))
            throw new Error('Invalid expense')
          const parts = {}
          await Array.fromAsync(
            manifest.version === 2 ? manifest.receipts : [],
            async (receipt) => {
              await Array.fromAsync(receipt.parts, async (part) => {
                const address = part.record + '/' + part.revision
                if (!Object.hasOwn(parts, address))
                  parts[address] = await localOperation(
                    {
                      ...data,
                      context: { workspace, record: part.record, revision: part.revision },
                    },
                    undefined,
                    data.context,
                  )
              })
            },
          )
          if (Object.keys(parts).length) {
            body = JSON.stringify({ grant: packed.toBase64(), parts })
            contentType = 'application/json'
          }
        }
        const put = () =>
          fetch(url + '/' + grantResource + '-grants/' + encodeURIComponent(data.member), {
            method: 'PUT',
            redirect: 'error',
            headers: {
              'Content-Type': contentType,
              'X-CSRF-Token': data.csrfToken,
              'X-Helvetly-User': data.user,
            },
            body,
          })
        const settingsResponse = await put().catch(put)
        if (!settingsResponse.ok) throw new Error('Member grant refused')
        if (grantResource === 'invoice-numbering') {
          return {
            rootPublicKey: forwarding
              ? (data.rootPublicKey ?? packedGrant.slice(1, 1975).buffer)
              : sender,
            senderFingerprint: await crypto.subtle.digest('SHA-256', sender),
          }
        }
        return { senderFingerprint: await crypto.subtle.digest('SHA-256', sender) }
      }
      return {
        privateGrant: packed.toBase64(),
        objectDigest,
        senderFingerprint: await crypto.subtle.digest('SHA-256', sender),
      }
    }
    const plaintext =
      openGrant || openMember
        ? await openGrantedFileRevision(
            keys.privateKey,
            verifier,
            fileAudience,
            encryptionContext,
            packedGrant.subarray(1975),
            envelope,
          )
        : await openRecord(keys.privateKey, encryptionContext, envelope)
    if (
      ['initializeCounterState', 'advanceCounterState', 'openGrantedCounterAdvance'].includes(
        data.operation,
      )
    ) {
      const secret = new Uint8Array(plaintext)
      try {
        if (data.operation === 'initializeCounterState') {
          const uploadResponse = await migrationSource(
            data,
            '/api/v1/private-migration/' + workspace + '/invoice-numbers?counters=1',
          )
          const { data: rows } = JSON.parse(
            new TextDecoder().decode(await readPrivateBytes(uploadResponse, 1048576)),
          )
          const initial = await prepareInvoiceCounter(secret, workspace, '0', rows)
          return { ...initial, counters: rows }
        }
        const counterResponse = await migrationSource(
          data,
          '/api/v1/private-numbering/' + workspace + '/counter?snapshot=1',
        )
        const {
          revision: counterRevision,
          envelope: encodedCounter,
          closedMonths,
          annual,
          formatDigest,
          approvalMinimums,
        } = JSON.parse(
          new TextDecoder().decode(await readPrivateBytes(counterResponse, 4 * 1024 * 1024)),
        )
        const counterEnvelope = Uint8Array.fromBase64(encodedCounter)
        const draft = data.draft
        if (
          !draft ||
          draft.workspace !== workspace ||
          !uuid.test(draft.record) ||
          !uuid.test(draft.revision)
        )
          throw new Error('Invalid invoice draft address')
        const reviewed = await runOperation({
          context: { workspace, record: draft.record, revision: draft.revision },
          includeDraftDigest: true,
          operation: data.draftGrant ? 'readGrantedInvoiceDraft' : 'readInvoiceDraft',
          invoiceId: data.invoiceId,
          author: data.draftGrant?.author,
          expectedFingerprint: data.draftGrant?.expectedFingerprint,
          user: data.user,
          keyFile: data.keyFile,
        })
        const invoice = reviewed.invoice
        const issueDate = invoice.issue_date
        if (
          typeof issueDate !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(issueDate) ||
          new Date(issueDate).toISOString().slice(0, 10) !== issueDate ||
          typeof annual !== 'boolean' ||
          !Array.isArray(closedMonths) ||
          closedMonths.some(
            (month) => typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month),
          ) ||
          closedMonths.includes(issueDate.slice(0, 7))
        )
          throw new Error('Invalid or closed issue period')
        if (counterRevision === '0') throw new Error('Counter not initialized')
        let series
        switch (invoice.kind) {
          case 'invoice':
          case 'partial':
          case 'prepayment':
          case 'debit_note':
          case 'corrected':
            series = 'invoice'
            break
          case 'proforma':
          case 'self_billed':
            series = invoice.kind
            break
          case 'credit_note': {
            const original = data.creditedSnapshot
            if (
              original?.workspace !== workspace ||
              !uuid.test(original.record) ||
              !uuid.test(original.revision) ||
              !invoice.credited_invoice?.id
            )
              throw new Error('Missing credited invoice')
            const credited = await runOperation({
              operation: 'readIssuedInvoice',
              context: original,
              user: data.user,
              keyFile: data.keyFile,
              invoiceId: invoice.credited_invoice.id,
            })
            if (
              !credited.number ||
              credited.number !== invoice.credited_invoice.number ||
              credited.status === 'draft' ||
              typeof credited.kind !== 'string'
            )
              throw new Error('Invalid credited invoice')
            series = credited.kind === 'self_billed' ? 'self_billed' : 'credit_note'
            break
          }
          default:
            throw new Error('Unknown invoice kind')
        }
        const year = annual ? Number(issueDate.slice(0, 4)) : 0
        if (!data.prepareNumber) {
          const next = await prepareInvoiceCounter(
            secret,
            workspace,
            counterRevision,
            undefined,
            counterEnvelope,
            series,
            year,
          )
          return { ...next, series, closedMonths, annual }
        }
        if (
          !approvalMinimums ||
          typeof approvalMinimums !== 'object' ||
          Array.isArray(approvalMinimums)
        )
          throw new Error('Missing approval policies')
        const policy = ['credit_note', 'debit_note', 'corrected'].includes(invoice.kind)
          ? invoice.kind
          : 'invoice'
        let approvalRequired = false
        if (Object.hasOwn(approvalMinimums, policy)) {
          const payable =
            approvalAmountCents(invoice.total) + approvalAmountCents(invoice.rounding_amount)
          approvalRequired =
            (payable < 0n ? -payable : payable) >= approvalAmountCents(approvalMinimums[policy])
        }
        const context = data.settingsRevision
        if (
          context?.workspace !== workspace ||
          !uuid.test(context.record) ||
          !uuid.test(context.revision)
        )
          throw new Error('Missing invoice settings revision')
        const settings = await runOperation({
          context,
          operation: 'readInvoiceNumberFormat',
          user: data.user,
          keyFile: data.keyFile,
          settingsGrant: data.settingsGrant,
        })
        const formatter = new Worker('/private-invoice-preview/worker.js')
        let number, tag
        try {
          const next = await prepareInvoiceCounter(
            secret,
            workspace,
            counterRevision,
            undefined,
            counterEnvelope,
            series,
            year,
            async (sequence) => {
              const channel = new MessageChannel()
              const listeners = new AbortController()
              const options = { once: true, signal: listeners.signal }
              try {
                const formatted = await new Promise((resolve, reject) => {
                  formatter.addEventListener(
                    'error',
                    () => reject(new Error('Invoice formatter unavailable')),
                    options,
                  )
                  channel.port1.addEventListener(
                    'messageerror',
                    () => reject(new Error('Invalid invoice format response')),
                    options,
                  )
                  channel.port1.addEventListener('message', (event) => resolve(event.data), options)
                  channel.port1.start()
                  formatter.postMessage(
                    {
                      operation: 'invoiceNumber',
                      format: settings.number_format,
                      codes: settings.type_codes,
                      kind: invoice.kind,
                      date: issueDate,
                      sequence,
                      creditedKind: series === 'self_billed' ? 'self_billed' : '',
                    },
                    [channel.port2],
                  )
                })
                if (
                  !formatted ||
                  !/^[0-9a-f]{64}$/.test(formatDigest) ||
                  formatted.formatDigest !== formatDigest ||
                  formatted.series !== series ||
                  formatted.year !== year ||
                  !formatted.number
                )
                  throw new Error('Invoice numbering settings changed')
                number = formatted.number
                tag = await privateInvoiceNumberTag(secret, workspace, number)
                return await privateNumberUsed(data, tag)
              } finally {
                listeners.abort()
                channel.port1.close()
              }
            },
          )
          return {
            ...next,
            series,
            closedMonths,
            annual,
            formatDigest,
            approvalRequired,
            reviewedDraft: {
              workspace,
              record: draft.record,
              revision: draft.revision,
              digest: reviewed.digest,
            },
            number,
            tag,
            counterParent: counterRevision,
          }
        } finally {
          formatter.terminate()
        }
      } finally {
        secret.fill(0)
      }
    }
    if (data.operation === 'legacyNumberTags') {
      const secret = new Uint8Array(plaintext)
      try {
        return await Promise.all(
          data.numbers.map((number) => privateInvoiceNumberTag(secret, workspace, number)),
        )
      } finally {
        secret.fill(0)
      }
    }
    if (ownerNumberTag || data.operation === 'openGrantedNumberTag') {
      return privateInvoiceNumberTag(new Uint8Array(plaintext), workspace, data.number)
    }
    if (recoverConflict) {
      const manifest = JSON.parse(new TextDecoder().decode(plaintext))
      if (
        manifest.type !== 'invoice-draft' ||
        manifest.version !== 1 ||
        manifest.invoice?.id !== data.invoiceId ||
        manifest.previous_revision !== conflictParent ||
        manifest.invoice.status !== 'draft'
      )
        throw new Error('Invalid stored edit')
      return { footer: manifest.invoice.footer }
    }
    if (classifyDraft) {
      let manifest
      try {
        manifest = JSON.parse(new TextDecoder().decode(plaintext))
      } catch (error) {
        if (discoverDraft) return false
        throw error
      }
      if (discoverDraft && manifest?.type === 'issued-invoice') {
        const invoice = manifest.invoice
        if (
          ![1, 2].includes(manifest.version) ||
          typeof invoice?.id !== 'string' ||
          !/^[a-zA-Z0-9_-]+$/.test(invoice.id) ||
          typeof invoice.number !== 'string' ||
          !invoice.number ||
          invoice.status === 'draft'
        )
          throw new Error('Invalid issued invoice')
        await localOperation({
          ...data,
          operation: 'rememberIssuedSnapshot',
          invoiceId: invoice.id,
          number: invoice.number,
        })
        return false
      }
      if (discoverDraft && manifest?.type !== 'invoice-draft') return false
      if (
        manifest.type !== 'invoice-draft' ||
        manifest.version !== 1 ||
        manifest.invoice?.status !== 'draft' ||
        typeof manifest.invoice.id !== 'string' ||
        !/^[A-Za-z0-9_-]+$/.test(manifest.invoice.id) ||
        (!discoverDraft && manifest.invoice.id !== data.invoiceId) ||
        !Array.isArray(manifest.invoice.lines)
      )
        throw new Error('Invalid draft invoice')
      const confirmed = await fetch(url, {
        method: 'PUT',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-CSRF-Token': data.csrfToken,
          'X-Helvetly-User': data.user,
          'X-Helvetly-Revision-Scope': 'invoices',
        },
        body: bytes,
      })
      if (confirmed.status !== 204) throw new Error('Invoice classification not confirmed')
      if (discoverDraft && manifest.previous_revision === undefined) {
        await localOperation({
          ...data,
          operation: 'rememberDraftSnapshot',
          invoiceId: manifest.invoice.id,
        })
      }
      return true
    }
    if (
      data.includeDraftDigest &&
      (data.operation === 'pull' || data.operation === 'openGrantedInvoiceRevision')
    ) {
      return {
        plaintext,
        digest: new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex(),
        reviewSigner: data.includeReviewSigner && openMember ? verifier : undefined,
      }
    }
    if (!download) return plaintext
    return decodePrivateFile(plaintext)
  }
  if (data.operation === 'recipient') {
    const publicKey = await crypto.subtle.exportKey('spki', keys.publicKey)
    const fingerprint = await crypto.subtle.digest('SHA-256', publicKey)
    if (data.includeReviewFingerprint === true) {
      if (!data.user || data.portalAccount !== undefined)
        throw new Error('Missing workspace member')
      const signer = await devicePair('ML-DSA-65', 'verify', 'sign', true)
      const signingKey = await crypto.subtle.exportKey('spki', signer.publicKey)
      return {
        publicKey,
        fingerprint,
        reviewFingerprint: new Uint8Array(
          await crypto.subtle.digest('SHA-256', signingKey),
        ).toHex(),
      }
    }
    return { publicKey, fingerprint }
  }
  if (data.operation === 'openShared') {
    return openRecord(keys.privateKey, data.context, data.envelope)
  }
  if (data.operation === 'load') {
    const stored =
      (await read('records', id)) ?? (memberRecord && (await read('records', legacyAddress)))
    return openRecord(keys.privateKey, data.context, stored)
  }
  let plaintext = data.plaintext
  if (upload) {
    const file = data.file
    if (!(file instanceof File)) throw new Error('Missing private file')
    if ((client || receiptExpense || portalUpload || employee) && file.size > 25 * 1024 * 1024)
      throw new Error('File exceeds 25 MiB')
    let type = file.type
    if (receiptExpense) {
      const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 16).arrayBuffer()))
      const ext = file.name.toLowerCase().split('.').pop()
      const valid =
        (ext === 'pdf' && head.startsWith('%PDF-')) ||
        (ext === 'png' && head.startsWith('\x89PNG\r\n\x1a\n')) ||
        (['jpg', 'jpeg'].includes(ext) && head.startsWith('\xff\xd8\xff')) ||
        (ext === 'webp' && head.startsWith('RIFF') && head.slice(8, 14) === 'WEBPVP') ||
        (['heic', 'heif'].includes(ext) &&
          head.slice(4, 8) === 'ftyp' &&
          ['heic', 'heix', 'heim', 'heis', 'hevc', 'mif1', 'msf1'].includes(head.slice(8, 12)))
      if (!valid) throw new Error('Invalid receipt file')
      type = {
        pdf: 'application/pdf',
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        heic: 'image/heic',
        heif: 'image/heic',
      }[ext]
    }
    const meta = new TextEncoder().encode(
      JSON.stringify({ name: file.name, type, lastModified: file.lastModified }),
    )
    if (4 + meta.length + file.size + 4426 > 32 * 1024 * 1024)
      throw new Error('Private file too large')
    const size = new DataView(new ArrayBuffer(4))
    size.setUint32(0, meta.length)
    plaintext = await new Blob([size, meta, file]).arrayBuffer()
  }
  const envelope = await sealRecord(keys.publicKey, encryptionContext, plaintext)
  if (data.operation === 'push' || upload) {
    const payload = await new Blob([
      envelope.encapsulation,
      envelope.iv,
      envelope.ciphertext,
    ]).arrayBuffer()
    const signature = await crypto.subtle.sign('ML-DSA-65', signingKeys.privateKey, payload)
    const signed = new Blob([Uint8Array.of(2), signature, payload])
    if (upload) {
      if (data.receiptDocumentVersion || data.employeeDocumentVersion) {
        const restored = new Uint8Array(
          await openRecord(keys.privateKey, encryptionContext, envelope),
        )
        const original = new Uint8Array(plaintext)
        if (
          restored.length !== original.length ||
          !restored.every((byte, i) => byte === original[i])
        )
          throw new Error('Encrypted document did not round trip')
      }
      const form = new FormData()
      const encodedFile = new Uint8Array(await signed.arrayBuffer()).toBase64()
      let senderFingerprint
      if (data.receiptDocumentVersion && data.receiptRecipients?.length) {
        const sender = await crypto.subtle.exportKey('spki', signingKeys.publicKey)
        const recipients = await Promise.all(
          data.receiptRecipients.map(
            async ({ client: clientId, participant, publicKey, fingerprint }) => {
              const recipient = await pinnedKey(
                Uint8Array.fromBase64(publicKey),
                Uint8Array.fromHex(fingerprint),
                'ML-KEM-768',
                'encapsulateKey',
              )
              const grant = await grantFileRevision(
                keys.privateKey,
                recipient,
                signingKeys.privateKey,
                data.documentId,
                encryptionContext,
                envelope,
              )
              return {
                client: clientId,
                participant,
                envelope: packPrivateGrant(sender, grant).toBase64(),
              }
            },
          ),
        )
        senderFingerprint = new Uint8Array(await crypto.subtle.digest('SHA-256', sender)).toHex()
        form.append('grants', JSON.stringify(recipients))
      }
      if (data.receiptDocumentVersion && data.receiptLinkIds?.length) {
        const links = await Promise.all(
          data.receiptLinkIds.map(async (linkId) => {
            const { token, secret } = await rotatedReceiptLink(data, data.documentId, linkId)
            try {
              const tokenHash = await crypto.subtle.digest('SHA-256', token)
              const grant = await wrapPublicFileKey(
                keys.privateKey,
                data.documentId,
                encryptionContext,
                envelope,
                secret,
              )
              return {
                id: linkId,
                token_hash: new Uint8Array(tokenHash).toBase64(),
                grant: grant.toBase64(),
              }
            } finally {
              token.fill(0)
              secret.fill(0)
            }
          }),
        )
        form.append('links', JSON.stringify(links))
      }
      form.append(
        !portalUpload && (client || receiptExpense) ? 'files[]' : 'file',
        new Blob([JSON.stringify({ record, revision, envelope: encodedFile })], {
          type: 'application/json',
        }),
        record + '.' + revision + '.json',
      )
      if (portalUpload) {
        const { endpoint, recipient, portalAccount, recipientFingerprint } = data
        if (
          !portalAccount ||
          !/^(?:\/w\/[a-z0-9-]+)?\/api\/v1\/public\/portal\/documents\/private-upload$/.test(
            endpoint,
          ) ||
          recipient.workspace !== workspace ||
          !/^[a-zA-Z0-9_-]+$/.test(recipient.member) ||
          !/^[a-zA-Z0-9_-]+$/.test(client) ||
          typeof data.participant !== 'string' ||
          !/^[a-zA-Z0-9_-]*$/.test(data.participant)
        )
          throw new Error('Invalid portal upload scope')
        const recipientKey = await pinnedKey(
          Uint8Array.fromBase64(recipient.publicKey),
          recipientFingerprint,
          'ML-KEM-768',
          'encapsulateKey',
        )
        const sender = await crypto.subtle.exportKey('spki', signingKeys.publicKey)
        const document = 'doc_' + record
        const grant = await grantFileRevision(
          keys.privateKey,
          recipientKey,
          signingKeys.privateKey,
          { document, author: 'portal', member: recipient.member },
          encryptionContext,
          envelope,
        )
        form.append('client', client)
        form.append('participant', data.participant)
        form.append('recipient', recipient.member)
        form.append('grant', packPrivateGrant(sender, grant).toBase64())
        const response = await fetch(endpoint, {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          headers: { 'X-CSRF-Token': data.csrfToken },
          body: form,
        })
        if (response.status !== 201) throw new Error('Private portal upload refused')
        const { data: stored } = JSON.parse(
          new TextDecoder().decode(await readPrivateBytes(response, 4096)),
        )
        if (
          stored.id !== document ||
          stored.workspace !== workspace ||
          stored.client !== client ||
          stored.participant !== data.participant
        )
          throw new Error('Private portal upload unconfirmed')
        return new Uint8Array(await crypto.subtle.digest('SHA-256', sender)).toHex()
      }
      if (data.folderId) form.append('folder_id', data.folderId)
      if (data.employeeDocumentVersion) {
        const sender = await crypto.subtle.exportKey('spki', signingKeys.publicKey)
        const grants = Object.fromEntries(
          await Promise.all(
            data.employeeRecipients.map(async (recipient) => {
              const publicKey = await pinnedKey(
                Uint8Array.fromBase64(recipient.publicKey),
                Uint8Array.fromHex(recipient.fingerprint),
                'ML-KEM-768',
                'encapsulateKey',
              )
              return [
                recipient.member,
                packPrivateGrant(
                  sender,
                  await grantFileRevision(
                    keys.privateKey,
                    publicKey,
                    signingKeys.privateKey,
                    { document: data.documentId, author: 'hr', member: recipient.member },
                    encryptionContext,
                    envelope,
                  ),
                ).toBase64(),
              ]
            }),
          ),
        )
        form.append('grants', JSON.stringify(grants))
        senderFingerprint = await crypto.subtle.digest('SHA-256', sender)
      } else if (employeeFiles) {
        form.append('type', data.employeeDocumentType)
        if (data.employeeDocumentDate) form.append('document_date', data.employeeDocumentDate)
      }
      const endpoint = data.employeeDocumentVersion
        ? employeeFiles + '/' + data.documentId + '/private-migration'
        : employeeFiles
          ? employeeFiles
          : receiptExpense
            ? '/api/v1/expenses/' + receiptExpense + '/receipts'
            : client
              ? '/api/v1/clients/' + client + '/files'
              : data.receiptDocumentVersion
                ? '/api/v1/documents/' + data.documentId + '/private-migration'
                : '/api/v1/documents'
      const version = data.employeeDocumentVersion ?? data.receiptDocumentVersion
      const request = {
        method: 'POST',
        redirect: 'error',
        headers: {
          'X-CSRF-Token': data.csrfToken,
          'X-Helvetly-Workspace': workspace,
          'X-Helvetly-User': data.user,
          ...(version && { 'If-Match': version }),
        },
        body: form,
      }
      const send = () => fetch(endpoint, request)
      const response = version ? await send().catch(send) : await send()
      if (version) {
        if (
          ![202, 204].includes(response.status) ||
          response.headers.get('X-Helvetly-Workspace') !== workspace ||
          response.headers.get('X-Helvetly-User') !== data.user
        )
          throw new Error('Receipt document migration not confirmed')
        return { record, revision, cleanupPending: response.status === 202, senderFingerprint }
      }
      if (!response.ok) throw new Error('Private upload failed')
      if (
        employeeFiles &&
        (response.status !== 201 ||
          response.headers.get('X-Helvetly-Workspace') !== workspace ||
          response.headers.get('X-Helvetly-User') !== data.user)
      )
        throw new Error('Private employee file upload unconfirmed')
      const { data: stored } = await response.json()
      return receiptExpense ? stored[0] : client ? stored[0].id : stored.id
    }
    const entry =
      data.parentRevision === undefined
        ? data.copyScope
          ? {
              signed,
              scope: data.copyScope,
              newInvoice: data.newInvoice === true,
              copiedInvoice: data.copiedInvoice === true,
              newExpense: data.newExpense === true,
              snapshotCopy: data.snapshotCopy === true,
            }
          : signed
        : { parent: data.parentRevision, signed, resolves: data.conflictRevision }
    try {
      await storeOnce(db, 'records', pendingId, entry)
    } catch (error) {
      if (error?.name === 'ConstraintError')
        throw new RevisionConflict({ workspace, record, revision })
      throw error
    }
    await sendPending(entry)
    return
  }
  // Preserve immutable records saved before local addresses included the member.
  if (memberRecord && (await read('records', legacyAddress)))
    throw new Error('Revision already exists')
  await storeOnce(db, 'records', id, envelope)
}

async function migrationSource(data, path) {
  const { workspace } = data.context
  const response = await fetch(path, {
    cache: 'no-store',
    redirect: 'error',
    headers: { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': data.user },
  })
  if (
    !response.ok ||
    response.headers.get('X-Helvetly-Workspace') !== workspace ||
    response.headers.get('X-Helvetly-User') !== data.user
  )
    throw new Error('Migration source unavailable')
  return response
}
async function submitDraftMigration(data, path, version, digest) {
  const { workspace, record, revision } = data.context
  const submit = () =>
    fetch(path + '/private-migration', {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'If-Match': version,
        'X-CSRF-Token': data.csrfToken,
        'X-Helvetly-Workspace': workspace,
        'X-Helvetly-User': data.user,
      },
      body: JSON.stringify({ record, revision, digest }),
    })
  const response = await submit().catch(submit)
  if (
    (response.status !== 204 &&
      !(data.operation === 'finalizeExpenseDraftMigration' && response.status === 202)) ||
    response.headers.get('X-Helvetly-Workspace') !== workspace ||
    response.headers.get('X-Helvetly-User') !== data.user
  )
    throw new Error('Draft migration not confirmed')
}
async function copySnapshotBytes(data, kind, bytes) {
  if (bytes.byteLength + 4426 > 1048576) throw new Error('Record exceeds revision limit')
  const { workspace } = data.context
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
  const [domain, scope, source] = {
    copyExpense: ['helvetly/expense-copy/v1', 'expenses', data.expenseId],
    copyIssuedInvoice: ['helvetly/issued-invoice-copy/v1', 'invoices', data.invoiceId],
    copyInvoiceSettings: ['helvetly/settings-logo-copy/v1', 'invoice-settings', data.logoFileId],
  }[data.operation]
  const context = await privateCopyAddress(
    data.keyFile,
    domain,
    workspace,
    data.user,
    source,
    kind,
    digest,
  )
  // An interrupted PUT may already be queued locally or committed on another restored device.
  try {
    await localOperation({
      ...data,
      context,
      operation: 'push',
      copyScope: scope,
      snapshotCopy: true,
      plaintext: bytes,
    })
  } catch (error) {
    if (!(error instanceof RevisionConflict)) throw error
    try {
      await localOperation({ ...data, context, operation: 'resumeSnapshotCopy' })
    } catch (replay) {
      if (!(replay instanceof RevisionConflict)) throw replay
    }
  }
  const restored = new Uint8Array(await localOperation({ ...data, context, operation: 'pull' }))
  if (restored.length !== bytes.length || !restored.every((byte, i) => byte === bytes[i]))
    throw new Error('Snapshot copy verification failed')
  return { record: context.record, revision: context.revision }
}

async function copyPrivateRevision(data, context, plaintext) {
  if (plaintext.byteLength + 4426 > 1048576) throw new Error('Record exceeds revision limit')
  await localOperation({
    ...data,
    context,
    operation: 'push',
    newInvoice: data.operation === 'createInvoiceDraft',
    copiedInvoice: data.operation === 'copyInvoiceDraft',
    newExpense: data.operation === 'createExpenseDraft',
    copyScope: {
      createInvoiceDraft: 'invoices',
      copyInvoiceDraft: 'invoices',
      createExpenseDraft: 'expenses',
      copyInvoiceSettings: 'invoice-settings',
    }[data.operation],
    plaintext,
  })
  const restored = new Uint8Array(await localOperation({ ...data, context, operation: 'pull' }))
  if (restored.length !== plaintext.length || !restored.every((byte, i) => byte === plaintext[i]))
    throw new Error('Record verification failed')
}

async function readExpenseReceiptSource(data, path, file) {
  if (typeof file.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(file.id))
    throw new Error('Invalid receipt')
  const encrypted = file.content_type === 'application/json'
  const limit = encrypted ? privateFileLimit : 25 * 1024 * 1024
  if (!Number.isSafeInteger(file.size) || file.size < 1 || file.size > limit)
    throw new Error('Invalid receipt size')
  const response = await migrationSource(data, path + '/receipts/' + file.id)
  let bytes = await readPrivateBytes(response, file.size)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
  const expected = response.headers.get('X-Helvetly-Receipt-SHA256')
  if (bytes.length !== file.size || (expected && expected !== digest))
    throw new Error('Receipt verification failed')
  let original = file
  if (encrypted) {
    const opened = await localOperation(
      {
        ...data,
        operation: 'downloadFile',
        documentId: file.id,
        receiptExpense: data.expenseId,
      },
      JSON.parse(new TextDecoder().decode(bytes)),
    )
    if (!opened.size || opened.size > 25 * 1024 * 1024) throw new Error('Invalid receipt size')
    original = { ...file, name: opened.name, content_type: opened.type, size: opened.size }
    bytes = new Uint8Array(await opened.arrayBuffer())
  }
  const sha256 = encrypted
    ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
    : digest
  return { file: original, bytes, sha256, sourceDigestVerified: Boolean(expected) }
}
async function readPrivateFileParts(data, selected) {
  const { file, parts, sha256 } = selected
  const chunkSize = 512 * 1024
  if (
    !Number.isSafeInteger(file.size) ||
    file.size < 1 ||
    file.size > 25 * 1024 * 1024 ||
    !Array.isArray(parts) ||
    parts.length !== Math.ceil(file.size / chunkSize)
  )
    throw new Error('Invalid receipt size')
  const bytes = new Uint8Array(file.size)
  await Array.fromAsync(parts.entries(), async ([i, { record, revision }]) => {
    const chunk = new Uint8Array(
      await localOperation(
        {
          ...data,
          operation:
            data.operation === 'readGrantedExpense' ? 'openGrantedExpenseRevision' : 'pull',
          context: { workspace: data.context.workspace, record, revision },
        },
        undefined,
        data.operation === 'readGrantedExpense' ? data.context : undefined,
      ),
    )
    const offset = i * chunkSize
    if (chunk.length !== Math.min(chunkSize, file.size - offset))
      throw new Error('Incomplete receipt')
    bytes.set(chunk, offset)
  })
  if (new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex() !== sha256)
    throw new Error('Receipt verification failed')
  return new File([bytes], file.name, {
    type: file.content_type,
    lastModified: Date.parse(file.created_at),
  })
}
async function copyPrivateFileParts(data, bytes) {
  const parts = []
  await Array.fromAsync(chunkOffsets(bytes.length, 512 * 1024), async (offset) => {
    const chunk = bytes.subarray(offset, offset + 512 * 1024)
    parts.push(
      await copySnapshotBytes(data, data.operation === 'copyExpense' ? 'receipt' : 'file', chunk),
    )
  })
  return parts
}
async function privateNumberUsed(data, tag) {
  const response = await fetch(
    '/api/v1/private-numbering/' + data.context.workspace + '/number-used',
    {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Helvetly-User': data.user,
        'X-Helvetly-Workspace': data.context.workspace,
        'X-CSRF-Token': data.csrfToken,
      },
      body: tag,
    },
  )
  if (
    response.status !== 200 ||
    response.headers.get('X-Helvetly-Workspace') !== data.context.workspace ||
    response.headers.get('X-Helvetly-User') !== data.user
  )
    throw new Error('Number check unavailable')
  const { used } = JSON.parse(new TextDecoder().decode(await readPrivateBytes(response, 128)))
  if (typeof used !== 'boolean') throw new Error('Invalid number check')
  return used
}
async function runOperation(data, reviewLocked = false) {
  if (data.operation === 'readExpenseCSV') {
    if (!(data.file instanceof File) || data.file.size < 1 || data.file.size > 1 << 20)
      throw new Error('Invalid expense CSV file')
    const bytes = new Uint8Array(await data.file.arrayBuffer())
    try {
      const source = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
      return {
        source,
        rows: readExpenseCSV(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      }
    } finally {
      bytes.fill(0)
    }
  }

  if (
    !reviewLocked &&
    ['openInvoiceReviewRequest', 'openInvoiceReviewDecision'].includes(data.operation)
  ) {
    const { workspace, record, revision } = data.context
    const lock = JSON.stringify(['invoice-review-request', workspace, record, revision, data.user])
    return navigator.locks.request(lock, () => runOperation(data, true))
  }
  if (data.operation === 'openPublicFileLink') {
    const address = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(data.fragment)
    if (!address) throw new Error('Invalid private link')
    const documentId = data.documentId
    if (
      documentId !== undefined &&
      (typeof documentId !== 'string' || !/^doc_[a-z2-7]{26}$/.test(documentId))
    )
      throw new Error('Invalid document')
    const secret = Uint8Array.fromBase64(address[2], { alphabet: 'base64url' })
    try {
      const response = await fetch(
        '/api/v1/public/' + (documentId ? 'folder-share' : 'document-share') + '/download',
        {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          credentials: 'omit',
          body: new URLSearchParams({
            token: address[1],
            private: '1',
            ...(documentId && { document_id: documentId }),
          }),
        },
      )
      if (!response.ok) throw new Error('Private link unavailable')
      const document = response.headers.get('X-Helvetly-Document')
      const workspace = response.headers.get('X-Helvetly-Workspace')
      const grant = Uint8Array.fromBase64(response.headers.get('X-Helvetly-Private-Grant') ?? '', {
        alphabet: 'base64url',
      })
      const file = await readPrivateFile(response)
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      if (
        !workspace ||
        !document ||
        (documentId && documentId !== document) ||
        !uuid.test(file.record) ||
        !uuid.test(file.revision)
      )
        throw new Error('Invalid private link scope')
      const bytes = Uint8Array.fromBase64(file.envelope)
      if (bytes.length < 4426 || bytes[0] !== 2) throw new Error('Invalid private link envelope')
      const envelope = { iv: bytes.subarray(4398, 4410), ciphertext: bytes.subarray(4410) }
      const plaintext = await openPublicFileLink(
        secret,
        document,
        {
          workspace,
          record: 'file:' + file.record,
          revision: file.revision,
        },
        grant,
        envelope,
      )
      return decodePrivateFile(plaintext)
    } finally {
      secret.fill(0)
    }
  }
  const keys = await (device ??= crypto.subtle.generateKey('ML-KEM-768', false, [
    'encapsulateKey',
    'decapsulateKey',
  ]))
  let result
  switch (data.operation) {
    case 'reviewPublicFolderLink':
    case 'createPublicFolderLink': {
      const { workspace } = data.context
      if (
        !/^[a-zA-Z0-9_-]+$/.test(workspace) ||
        !data.user ||
        !/^fld_[a-z2-7]{26}$/.test(data.folderId)
      )
        throw new Error('Invalid private folder link')
      const scope = { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': data.user }
      const folder = '/api/v1/documents/folders/' + data.folderId
      if (data.operation === 'reviewPublicFolderLink') {
        const inventory = await fetch(folder + '/private-link-files', {
          cache: 'no-store',
          redirect: 'error',
          headers: scope,
        })
        if (
          !inventory.ok ||
          inventory.headers.get('X-Helvetly-Workspace') !== workspace ||
          inventory.headers.get('X-Helvetly-User') !== data.user
        )
          throw new Error('Private folder inventory unavailable')
        const { data: documentIds } = JSON.parse(
          new TextDecoder().decode(await readPrivateBytes(inventory, 8192)),
        )
        if (
          !Array.isArray(documentIds) ||
          !documentIds.length ||
          documentIds.length > 100 ||
          new Set(documentIds).size !== documentIds.length ||
          documentIds.some((id) => typeof id !== 'string' || !/^doc_[a-z2-7]{26}$/.test(id))
        )
          throw new Error('Invalid private folder inventory')
        result = await Array.fromAsync(documentIds, (documentId) =>
          localOperation({ ...data, operation: 'reviewPublicFolderFile', documentId }),
        )
        break
      }
      const { reviewedFiles } = data
      if (
        !Array.isArray(reviewedFiles) ||
        !reviewedFiles.length ||
        reviewedFiles.length > 100 ||
        reviewedFiles.some(
          (file) =>
            typeof file?.id !== 'string' ||
            !/^doc_[a-z2-7]{26}$/.test(file.id) ||
            typeof file.digest !== 'string' ||
            !/^[a-f0-9]{64}$/.test(file.digest),
        ) ||
        new Set(reviewedFiles.map((file) => file.id)).size !== reviewedFiles.length
      )
        throw new Error('Review private folder files first')
      const secret = crypto.getRandomValues(new Uint8Array(32))
      try {
        const files = await Array.fromAsync(reviewedFiles, async ({ id: documentId, digest }) => {
          const wrapped = await localOperation(
            {
              ...data,
              operation: 'createPublicFileLink',
              documentId,
              reviewedObjectDigest: digest,
            },
            undefined,
            undefined,
            secret,
          )
          return [documentId, wrapped]
        })
        const created = await fetch(folder + '/share-links', {
          method: 'POST',
          cache: 'no-store',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': data.csrfToken,
            ...scope,
          },
          body: JSON.stringify({
            private_files: Object.fromEntries(files),
            expires_in_seconds: data.expiresInSeconds,
          }),
        })
        if (
          created.status !== 201 ||
          created.headers.get('X-Helvetly-Workspace') !== workspace ||
          created.headers.get('X-Helvetly-User') !== data.user
        )
          throw new Error('Private folder link creation failed')
        const { data: link } = await created.json()
        if (!/^[A-Za-z0-9_-]{43}$/.test(link?.token ?? '')) throw new Error('Invalid link token')
        result = {
          id: link.id,
          fragment:
            link.token + '.' + secret.toBase64({ alphabet: 'base64url', omitPadding: true }),
        }
      } finally {
        secret.fill(0)
      }
      break
    }
    case 'restoreReceiptLink': {
      await localOperation({ ...data, operation: 'downloadFile' })
      const link = await rotatedReceiptLink(data, data.documentId, data.linkId)
      link.token.fill(0)
      link.secret.fill(0)
      result = link.fragment
      break
    }
    case 'migrateEmployeeDocument': {
      const { workspace } = data.context
      const employeesId = /^[a-zA-Z0-9_-]+$/
      if (!employeesId.test(data.employeeId ?? '') || !employeesId.test(data.documentId ?? ''))
        throw new Error('Invalid employee document')
      await localOperation({ ...data, operation: 'verifyKeyBackup' })
      const path = '/api/v1/employees/' + data.employeeId + '/documents/' + data.documentId
      const metadata = await migrationSource(data, path + '/private-migration')
      const employeeDocumentVersion = metadata.headers.get('ETag')
      const source = JSON.parse(
        new TextDecoder().decode(await readPrivateBytes(metadata, 64 << 10)),
      )
      if (
        !/^"[a-f0-9]{64}"$/.test(employeeDocumentVersion ?? '') ||
        typeof source.name !== 'string' ||
        typeof source.content_type !== 'string' ||
        !Number.isSafeInteger(source.size) ||
        source.size < 1 ||
        source.size > 25 * 1024 * 1024 ||
        !/^[a-f0-9]{64}$/.test(source.sha256) ||
        !Array.isArray(source.recipients) ||
        source.recipients.length > 100 ||
        !Array.isArray(data.employeeRecipients) ||
        source.recipients.length !== data.employeeRecipients.length
      )
        throw new Error('Invalid employee document source')
      const checkedRecipients = new Set()
      for (const recipient of data.employeeRecipients) {
        if (
          recipient.workspace !== workspace ||
          !source.recipients.some(({ id }) => id === recipient.member) ||
          checkedRecipients.has(recipient.member) ||
          typeof recipient.publicKey !== 'string' ||
          recipient.publicKey.length !== 1608 ||
          !/^[a-f0-9]{64}$/i.test(recipient.fingerprint)
        )
          throw new Error('Invalid employee document recipients')
        checkedRecipients.add(recipient.member)
      }
      const response = await migrationSource(data, path + '/download')
      const bytes = await readPrivateBytes(response, source.size)
      try {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
        if (bytes.length !== source.size || digest !== source.sha256)
          throw new Error('Employee document changed during verification')
        return await localOperation({
          ...data,
          operation: 'uploadFile',
          context: { workspace, record: crypto.randomUUID(), revision: crypto.randomUUID() },
          file: new File([bytes], source.name, { type: source.content_type }),
          employeeDocumentVersion,
        })
      } finally {
        bytes.fill(0)
      }
    }
    case 'migrateReceiptDocument': {
      const { workspace } = data.context
      if (typeof data.documentId !== 'string' || !/^doc_[A-Za-z0-9_-]+$/.test(data.documentId))
        throw new Error('Invalid receipt document')
      const recipients = data.receiptRecipients ?? []
      const links = data.receiptLinkIds ?? []
      if (
        !Array.isArray(links) ||
        links.length > 100 ||
        new Set(links).size !== links.length ||
        links.some((id) => typeof id !== 'string' || !/^dsl_[A-Za-z0-9_-]+$/.test(id))
      )
        throw new Error('Invalid receipt document links')
      if (
        !Array.isArray(recipients) ||
        recipients.length > 100 ||
        recipients.some(
          (recipient) =>
            !recipient ||
            typeof recipient.client !== 'string' ||
            !/^cli_[A-Za-z0-9_-]+$/.test(recipient.client) ||
            (recipient.participant !== undefined &&
              (typeof recipient.participant !== 'string' ||
                !/^[A-Za-z0-9_-]+$/.test(recipient.participant))) ||
            typeof recipient.publicKey !== 'string' ||
            recipient.publicKey.length !== 1608 ||
            typeof recipient.fingerprint !== 'string' ||
            !/^[a-f0-9]{64}$/i.test(recipient.fingerprint),
        )
      )
        throw new Error('Invalid receipt document recipients')
      await localOperation({ ...data, operation: 'verifyKeyBackup' })
      const path = '/api/v1/documents/' + data.documentId
      const version = async () =>
        (await migrationSource(data, path + '/private-migration')).headers.get('ETag')
      const receiptDocumentVersion = await version()
      if (!/^"[a-f0-9]{64}"$/.test(receiptDocumentVersion ?? ''))
        throw new Error('Missing document version')
      const { data: source } = await (await migrationSource(data, path)).json()
      if (
        source?.id !== data.documentId ||
        typeof source.name !== 'string' ||
        !['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'].includes(
          source.content_type,
        ) ||
        !Number.isSafeInteger(source.size) ||
        source.size < 1 ||
        source.size > 25 * 1024 * 1024 ||
        !/^[a-f0-9]{64}$/.test(source.sha256 ?? '')
      )
        throw new Error('Invalid receipt document source')
      const response = await migrationSource(data, path + '/content')
      const bytes = await readPrivateBytes(response, source.size)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
      if (
        bytes.length !== source.size ||
        digest !== source.sha256 ||
        (data.expectedReceiptDigest !== undefined && digest !== data.expectedReceiptDigest) ||
        (await version()) !== receiptDocumentVersion
      )
        throw new Error('Receipt document changed during verification')
      result = await localOperation({
        ...data,
        operation: 'uploadFile',
        context: { workspace, record: crypto.randomUUID(), revision: crypto.randomUUID() },
        file: new File([bytes], source.name, { type: source.content_type }),
        receiptDocumentVersion,
      })
      break
    }
    case 'checkInvoiceCrypto': {
      const signing = await crypto.subtle.generateKey('ML-DSA-65', false, ['sign', 'verify'])
      await crypto.subtle.getPublicKey(keys.privateKey, ['encapsulateKey'])
      await crypto.subtle.getPublicKey(signing.privateKey, ['verify'])
      result = true
      break
    }
    case 'classifyInvoiceDraftPage': {
      const { workspace } = data.context
      if (
        typeof workspace !== 'string' ||
        !/^[A-Za-z0-9_-]+$/.test(workspace) ||
        typeof data.user !== 'string' ||
        !data.user.length
      )
        throw new Error('Missing scope')
      const query = new URLSearchParams()
      let digest = new Uint8Array(32)
      if (data.after) {
        if (typeof data.after.digest !== 'string' || !/^[a-f0-9]{64}$/.test(data.after.digest))
          throw new Error('Invalid migration digest')
        digest = Uint8Array.fromHex(data.after.digest)
      }
      if (data.after) {
        query.set('after_record', data.after.record)
        query.set('after_revision', data.after.revision)
      }
      const response = await fetch('/api/v1/private-records/' + workspace + '?' + query, {
        cache: 'no-store',
        redirect: 'error',
        headers: { 'X-Helvetly-User': data.user },
      })
      if (!response.ok) throw new Error('Private revision listing failed')
      const { data: addresses } = await response.json()
      if (!Array.isArray(addresses) || addresses.length > 100)
        throw new Error('Invalid revision listing')
      let classified = 0
      let previous = data.after
      await Array.fromAsync(addresses, async ({ record, revision }) => {
        if (
          previous &&
          (record < previous.record ||
            (record === previous.record && revision <= previous.revision))
        )
          throw new Error('Invalid revision order')
        if (
          await localOperation({
            ...data,
            context: { workspace, record, revision },
            operation: 'classifyDiscoveredDraft',
          })
        )
          classified++
        digest = new Uint8Array(
          await crypto.subtle.digest(
            'SHA-256',
            await new Blob([digest, record, revision]).arrayBuffer(),
          ),
        )
        previous = { record, revision }
      })
      if (addresses.length < 100) {
        const digestResponse = await fetch('/api/v1/private-records/' + workspace + '?digest=1', {
          cache: 'no-store',
          redirect: 'error',
          headers: { 'X-Helvetly-User': data.user },
        })
        if (!digestResponse.ok) throw new Error('Migration digest unavailable')
        const final = await digestResponse.json()
        if (typeof final.digest !== 'string' || !/^[a-f0-9]{64}$/.test(final.digest))
          throw new Error('Invalid migration digest')
        if (final.digest !== digest.toHex()) {
          result = { checked: addresses.length, classified, restart: true, after: null }
          break
        }
      }
      result = {
        checked: addresses.length,
        classified,
        after: addresses.length === 100 ? { ...previous, digest: digest.toHex() } : null,
      }
      break
    }
    case 'exportDeductionYear': {
      const { exportDeductionYear } = await import('./private-deduction-export.mjs')
      result = await exportDeductionYear(data, runOperation)
      break
    }
    case 'listExpenseSnapshotPage': {
      const { workspace } = data.context
      if (!/^[A-Za-z0-9_-]+$/.test(workspace) || !data.user) throw new Error('Missing scope')
      const query = new URLSearchParams({ resource: 'expenses' })
      if (data.after) {
        query.set('after_record', data.after.record)
        query.set('after_revision', data.after.revision)
      }
      const response = await fetch('/api/v1/private-records/' + workspace + '?' + query, {
        cache: 'no-store',
        redirect: 'error',
        headers: { 'X-Helvetly-User': data.user },
      })
      if (!response.ok) throw new Error('Expense listing failed')
      const { data: rows } = JSON.parse(
        new TextDecoder().decode(await readPrivateBytes(response, 32768)),
      )
      if (!Array.isArray(rows) || rows.length > 100) throw new Error('Invalid expense listing')
      const items = []
      let previous = data.after
      await Array.fromAsync(rows, async ({ record, revision }) => {
        if (
          previous &&
          (record < previous.record ||
            (record === previous.record && revision <= previous.revision))
        )
          throw new Error('Invalid revision order')
        const bytes = await localOperation({
          ...data,
          operation: 'pull',
          context: { workspace, record, revision },
        })
        previous = { record, revision }
        let manifest
        try {
          manifest = JSON.parse(new TextDecoder().decode(bytes))
        } catch {
          return
        }
        if (manifest?.type !== 'expense') return
        if (![1, 2, 3].includes(manifest.version) || typeof manifest.expense?.id !== 'string')
          throw new Error('Invalid expense')
        const expense = manifest.expense
        const deductionYear =
          expense.kind === 'private' && typeof expense.document_date === 'string'
            ? expense.document_date.slice(0, 4)
            : null
        items.push({ record, revision, label: expense.supplier_name || expense.id, deductionYear })
      })
      result = { items, after: rows.length === 100 ? previous : null }
      break
    }
    case 'findInvoiceSettings': {
      const { workspace } = data.context
      if (typeof workspace !== 'string' || !/^[A-Za-z0-9_-]+$/.test(workspace))
        throw new Error('Invalid workspace')
      const checkpoint = data.checkpoint
      if (
        checkpoint &&
        (checkpoint.workspace !== workspace || !checkpoint.record || !checkpoint.revision)
      )
        throw new Error('Invalid settings checkpoint')
      const history = new Map(),
        parents = new Set()
      let cursor = ''
      for await (const more of repeatAsync(async () => {
        const query = new URLSearchParams(cursor)
        query.set('resource', 'invoice-settings')
        const response = await fetch('/api/v1/private-records/' + workspace + '?' + query, {
          cache: 'no-store',
          redirect: 'error',
          headers: { 'X-Helvetly-User': data.user },
        })
        if (!response.ok) throw new Error('Private revision listing failed')
        const { data: addresses } = await response.json()
        if (!Array.isArray(addresses) || addresses.length > 100)
          throw new Error('Invalid revision listing')
        await Array.fromAsync(addresses, async ({ record, revision }) => {
          const context = { workspace, record, revision }
          const bytes = await localOperation({ ...data, context, operation: 'pull' })
          let manifest
          try {
            manifest = JSON.parse(new TextDecoder().decode(bytes))
          } catch {
            return
          }
          if (manifest?.type !== 'invoice-settings') return
          const address = record + '/' + revision
          if (history.has(address)) throw new Error('Duplicate settings revision')
          history.set(address, {
            context,
            parent: manifest.previous_revision && record + '/' + manifest.previous_revision,
          })
          if (manifest.previous_revision) parents.add(record + '/' + manifest.previous_revision)
        })
        const last = addresses.at(-1)
        const next =
          addresses.length === 100
            ? '?' +
              new URLSearchParams({ after_record: last.record, after_revision: last.revision })
            : ''
        if (next && next <= cursor) throw new Error('Invalid revision cursor')
        cursor = next
        return cursor
      })) {
        if (!more) break
      }
      if (
        [checkpoint, data.otherCheckpoint].some(
          (anchor) =>
            anchor &&
            (anchor.workspace !== workspace || !history.has(anchor.record + '/' + anchor.revision)),
        )
      )
        throw new Error('Missing previously verified settings revision')
      const tips = [...history.keys()].filter((address) => !parents.has(address))
      if (history.size && tips.length !== 1) throw new Error('Ambiguous private settings history')
      let address = tips[0]
      result = history.get(address)?.context ?? null
      while (address) {
        const node = history.get(address)
        if (!node) throw new Error('Incomplete settings history')
        history.delete(address)
        address = node.parent
      }
      if (history.size) throw new Error('Disconnected settings history')
      break
    }
    case 'readInvoiceNumberFormat':
    case 'readInvoiceText':
    case 'updateInvoiceText':
    case 'readInvoiceSettings': {
      const pull = (context) =>
        localOperation({
          ...data,
          context,
          operation:
            data.operation === 'readInvoiceNumberFormat' && data.settingsGrant
              ? 'openGrantedSettingsRevision'
              : 'pull',
          author: data.settingsGrant?.author,
          expectedFingerprint: data.settingsGrant?.expectedFingerprint,
        })
      const manifest = JSON.parse(new TextDecoder().decode(await pull(data.context)))
      const { settings } = manifest
      if (
        manifest.type !== 'invoice-settings' ||
        (data.expectedParent !== undefined && manifest.previous_revision !== data.expectedParent) ||
        ![1, 2].includes(manifest.version) ||
        !settings ||
        typeof settings !== 'object' ||
        Array.isArray(settings)
      )
        throw new Error('Invalid settings revision')
      if (data.operation === 'readInvoiceNumberFormat') {
        result = { number_format: settings.number_format, type_codes: settings.type_codes }
        break
      }
      if (
        ![settings.intro, settings.footer].every(
          (value) => value == null || typeof value === 'string',
        )
      )
        throw new Error('Invalid invoice text')
      if (data.operation === 'readInvoiceText') {
        result = { intro: settings.intro ?? '', footer: settings.footer ?? '' }
        break
      }
      // Version 1 kept the text and a source logo ID, but no encrypted image bytes.
      if (
        data.operation === 'readInvoiceSettings' &&
        manifest.version === 1 &&
        data.allowLegacyText
      ) {
        result = { settings: { ...settings, logo_url: null }, logo: null }
        break
      }
      const addresses = manifest.version === 1 ? [] : manifest.logo
      if (
        !Array.isArray(addresses) ||
        addresses.length > 4 ||
        Boolean(settings.logo_file_id) !== Boolean(addresses.length)
      )
        throw new Error('Incomplete settings logo')
      if (data.operation === 'updateInvoiceText') {
        const patch = data.patch
        if (
          !patch ||
          typeof patch !== 'object' ||
          Array.isArray(patch) ||
          !Object.keys(patch).length
        )
          throw new Error('Missing invoice text changes')
        for (const [key, value] of Object.entries(patch)) {
          if (key === 'intro' || key === 'footer') {
            if (value !== null && typeof value !== 'string') throw new Error('Invalid invoice text')
            const text =
              value
                ?.replaceAll('\r\n', '\n')
                .replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '') || null
            if (text && [...text].length > 800)
              throw new Error('Invoice text exceeds 800 characters')
            settings[key] = text
          } else if (
            (key === 'show_footer_phone' || key === 'show_footer_email') &&
            typeof value === 'boolean'
          ) {
            settings[key] = value
          } else throw new Error('Unsupported invoice text change')
        }
        // Every writer starting at this revision must contend for the same immutable successor.
        const seed = JSON.stringify([
          'helvetly/settings-successor/v1',
          data.context.workspace,
          data.context.record,
          data.context.revision,
        ])
        const digest = new Uint8Array(
          await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed)),
        )
        digest[6] = (digest[6] & 15) | 64
        digest[8] = (digest[8] & 63) | 128
        const hex = digest.subarray(0, 16).toHex()
        const revision = [
          hex.slice(0, 8),
          hex.slice(8, 12),
          hex.slice(12, 16),
          hex.slice(16, 20),
          hex.slice(20),
        ].join('-')
        const context = { ...data.context, revision }
        const plaintext = new TextEncoder().encode(
          JSON.stringify({ ...manifest, previous_revision: data.context.revision, settings }),
        )
        if (plaintext.byteLength + 4426 > 1048576) throw new Error('Settings exceed revision limit')
        await localOperation({
          ...data,
          operation: 'push',
          context,
          plaintext,
          copyScope: 'invoice-settings',
        })
        result = context
        break
      }
      const parts = []
      await Array.fromAsync(addresses, async ({ record, revision }) => {
        const bytes = new Uint8Array(
          await pull({ workspace: data.context.workspace, record, revision }),
        )
        if (!bytes.length || bytes.length > 512 * 1024)
          throw new Error('Invalid settings logo part')
        parts.push(bytes)
      })
      let logo = null
      if (parts.length) {
        const header = parts[0]
        const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte)
        if (!png && !(header[0] === 255 && header[1] === 216 && header[2] === 255))
          throw new Error('Invalid settings logo')
        logo = new Blob(parts, { type: png ? 'image/png' : 'image/jpeg' })
      }
      result = { settings: { ...settings, logo_url: null }, logo }
      break
    }
    case 'copyIssuedInvoice': {
      if (typeof data.invoiceId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(data.invoiceId))
        throw new Error('Invalid invoice ID')
      const base = '/api/v1/invoices/' + data.invoiceId
      const invoice = (await (await migrationSource(data, base)).json()).data
      if (invoice?.id !== data.invoiceId || !invoice.number || invoice.status === 'draft')
        throw new Error('Expected an issued invoice')
      const response = await migrationSource(data, base + '/pdf')
      const name = response.headers.get('X-Helvetly-Original-Name')
      const bytes = await readPrivateBytes(response, 25 * 1024 * 1024)
      if (!name || !bytes.length || bytes.length > 25 * 1024 * 1024)
        throw new Error('Invalid original invoice document')
      const file = {
        name: decodeURIComponent(name),
        content_type: response.headers.get('Content-Type'),
        size: bytes.length,
        created_at: invoice.updated_at,
      }
      const original = {
        file,
        sha256: new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex(),
        parts: await copyPrivateFileParts(data, bytes),
      }
      const attachments = new Map()
      await Array.fromAsync(
        [...(invoice.payments ?? []), ...(invoice.refunds ?? [])],
        async (payment) => {
          await Array.fromAsync(payment.documents ?? [], async (doc) => {
            if (attachments.has(doc.id)) return
            if (
              typeof doc.id !== 'string' ||
              !/^[a-zA-Z0-9_-]+$/.test(doc.id) ||
              !Number.isSafeInteger(doc.size) ||
              doc.size < 1 ||
              doc.size > 25 * 1024 * 1024
            )
              throw new Error('Invalid payment document')
            const attachmentResponse = await migrationSource(
              data,
              '/api/v1/documents/' + doc.id + '/content',
            )
            const attachmentBytes = await readPrivateBytes(attachmentResponse, doc.size)
            const sha256 = new Uint8Array(
              await crypto.subtle.digest('SHA-256', attachmentBytes),
            ).toHex()
            const etag = attachmentResponse.headers.get('ETag')
            if (attachmentBytes.length !== doc.size || (etag && etag !== '"' + sha256 + '"'))
              throw new Error('Payment document changed')
            attachments.set(doc.id, {
              file: { ...doc, created_at: payment.created_at },
              sha256,
              parts: await copyPrivateFileParts(data, attachmentBytes),
            })
          })
        },
      )
      if (
        JSON.stringify((await (await migrationSource(data, base)).json()).data) !==
        JSON.stringify(invoice)
      )
        throw new Error('Invoice changed during copy')
      const address = await copySnapshotBytes(
        data,
        'manifest',
        new TextEncoder().encode(
          JSON.stringify({
            type: 'issued-invoice',
            version: 2,
            invoice,
            original,
            attachments: [...attachments.values()],
          }),
        ),
      )
      const context = { workspace: data.context.workspace, ...address }
      await localOperation({
        ...data,
        context,
        operation: 'rememberIssuedSnapshot',
        number: invoice.number,
      })
      result = context
      break
    }
    case 'readInvoicePaymentDocument':
    case 'readIssuedInvoice':
    case 'readIssuedInvoiceOriginal': {
      const manifest = JSON.parse(
        new TextDecoder().decode(await localOperation({ ...data, operation: 'pull' })),
      )
      if (
        manifest.type !== 'issued-invoice' ||
        ![1, 2].includes(manifest.version) ||
        typeof data.invoiceId !== 'string' ||
        manifest.invoice?.id !== data.invoiceId
      )
        throw new Error('Invalid issued invoice')
      if (data.operation === 'readInvoicePaymentDocument') {
        const attached = manifest.attachments?.find((item) => item.file.id === data.documentId)
        if (!attached) throw new Error('Payment document unavailable')
        result = await readPrivateFileParts(data, attached)
        break
      }
      result =
        data.operation === 'readIssuedInvoice'
          ? manifest.invoice
          : await readPrivateFileParts(data, manifest.original)
      break
    }
    case 'createInvoiceDraft':
    case 'copyInvoiceDraft': {
      if (typeof data.invoiceId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(data.invoiceId))
        throw new Error('Invalid invoice ID')
      let invoice
      if (data.operation === 'createInvoiceDraft') {
        if (data.invoiceId !== data.context.record) throw new Error('Invalid new invoice address')
        // Verify or establish the local directory key before queuing a remote write.
        await localOperation({ ...data, operation: 'initializeDraftDirectory' })
        invoice = data.invoice
        if (data.applyPrivateText) {
          const context = await runOperation({ ...data, operation: 'findInvoiceSettings' })
          if (context) {
            const texts = await runOperation({ ...data, operation: 'readInvoiceText', context })
            invoice = { ...invoice, ...texts }
          }
        }
      } else {
        const response = await migrationSource(data, '/api/v1/invoices/' + data.invoiceId)
        invoice = (await response.json()).data
      }
      if (
        invoice?.id !== data.invoiceId ||
        invoice.status !== 'draft' ||
        !Array.isArray(invoice.lines)
      )
        throw new Error('Invalid draft invoice')
      const plaintext = new TextEncoder().encode(
        JSON.stringify({ type: 'invoice-draft', version: 1, invoice }),
      )
      await copyPrivateRevision(data, data.context, plaintext)
      result = true
      break
    }
    case 'editOwnInvoiceFooter':
    case 'editGrantedInvoiceFooter': {
      const bytes = await localOperation({
        ...data,
        operation:
          data.operation === 'editOwnInvoiceFooter' ? 'pull' : 'openGrantedInvoiceRevision',
      })
      const manifest = JSON.parse(new TextDecoder().decode(bytes))
      if (
        manifest.type !== 'invoice-draft' ||
        manifest.version !== 1 ||
        manifest.invoice?.status !== 'draft' ||
        typeof data.invoiceId !== 'string' ||
        manifest.invoice.id !== data.invoiceId ||
        typeof data.footer !== 'string' ||
        [...data.footer].length > 800
      )
        throw new Error('Invalid private invoice edit')
      if (data.conflictRevision !== undefined) {
        const recovered = await localOperation({
          ...data,
          operation: 'recoverInvoiceEdit',
          context: { ...data.context, revision: data.conflictRevision },
        })
        if ((recovered.footer ?? '') !== data.footer) throw new Error('Recovered footer mismatch')
      }
      manifest.invoice.footer = data.footer.trim() || null
      manifest.previous_revision = data.context.revision
      const context = { ...data.context, revision: crypto.randomUUID() }
      await localOperation({
        ...data,
        context,
        operation: 'push',
        parentRevision: data.context.revision,
        plaintext: new TextEncoder().encode(JSON.stringify(manifest)),
      })
      result = context
      break
    }
    case 'submitInvoiceReview': {
      const { workspace, record, revision } = data.context
      const { commitment, publicKey, signature, openingEnvelope } = await localOperation({
        ...data,
        operation: 'signInvoiceReview',
      })
      const response = await fetch(
        `/api/v1/private-records/${workspace}/${record}/${revision}/review-decision`,
        {
          method: 'PUT',
          cache: 'no-store',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': data.csrfToken,
            'X-Helvetly-Workspace': workspace,
            'X-Helvetly-User': data.user,
          },
          body: JSON.stringify({
            requestId: data.requestId,
            commitment: Uint8Array.fromHex(commitment).toBase64(),
            publicKey: new Uint8Array(publicKey).toBase64(),
            signature: new Uint8Array(signature).toBase64(),
            openingEnvelope,
          }),
        },
      )
      if (
        response.status !== 204 ||
        response.headers.get('X-Helvetly-Workspace') !== workspace ||
        response.headers.get('X-Helvetly-User') !== data.user
      )
        throw new Error('Review decision not confirmed')
      result = true
      break
    }
    case 'openInvoiceReviewRequest': {
      const { workspace, record, revision } = data.context
      const { digest } = await runOperation({
        operation: 'readInvoiceDraft',
        includeDraftDigest: true,
        context: { workspace, record, revision },
        invoiceId: data.invoiceId,
        user: data.user,
        keyFile: data.keyFile,
      })
      const response = await fetch(
        `/api/v1/private-records/${workspace}/${record}/${revision}/review-request`,
        {
          method: 'PUT',
          cache: 'no-store',
          redirect: 'error',
          body: Uint8Array.fromHex(digest),
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-CSRF-Token': data.csrfToken,
            'X-Helvetly-Workspace': workspace,
            'X-Helvetly-User': data.user,
          },
        },
      )
      if (
        response.status !== 200 ||
        response.headers.get('X-Helvetly-Workspace') !== workspace ||
        response.headers.get('X-Helvetly-User') !== data.user
      )
        throw new Error('Review request unavailable')
      const requestId = JSON.parse(new TextDecoder().decode(await readPrivateBytes(response, 128)))
      if (
        typeof requestId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)
      )
        throw new Error('Invalid review request')
      const reviewReply = await localOperation({
        ...data,
        operation: 'createInvoiceReviewReplyKey',
        requestId,
        reviewedDigest: digest,
      })
      result = { requestId, digest, reviewReply }
      break
    }
    case 'openInvoiceReviewDecision': {
      const { workspace, record, revision } = data.context
      const requestId = await localOperation({ ...data, operation: 'expectedInvoiceReviewRequest' })
      if (!requestId) throw new Error('Open the invoice review request in this browser first')
      const { digest } = await runOperation({
        ...data,
        operation: 'readInvoiceDraft',
        includeDraftDigest: true,
      })
      const path = `/api/v1/private-records/${workspace}/${record}/${revision}/review-decision/${encodeURIComponent(data.reviewer)}`
      const stored = JSON.parse(
        new TextDecoder().decode(await readPrivateBytes(await migrationSource(data, path), 16384)),
      )
      if (stored.requestId !== requestId) throw new Error('The invoice review request changed')
      const openingEnvelope = Uint8Array.fromBase64(stored.openingEnvelope)
      const { decision, opening } = await localOperation({
        ...data,
        operation: 'decryptInvoiceReviewOpening',
        requestId,
        openingEnvelope,
      })
      await localOperation({
        ...data,
        operation: 'verifyInvoiceReview',
        reviewedDigest: digest,
        requestId,
        decision,
        opening,
        openingEnvelope,
        commitment: Uint8Array.fromBase64(stored.commitment).toHex(),
        publicKey: Uint8Array.fromBase64(stored.publicKey),
        signature: Uint8Array.fromBase64(stored.signature),
      })
      result = decision
      break
    }
    case 'finalizeInvoiceDraftMigration':
    case 'verifyInvoiceDraftCopy':
    case 'readInvoiceDraft':
    case 'readGrantedInvoiceDraft': {
      const finalize = data.operation === 'finalizeInvoiceDraftMigration'
      const includeDraftDigest = finalize || data.includeDraftDigest
      const opened = await localOperation({
        ...data,
        includeDraftDigest,
        operation:
          data.operation === 'readGrantedInvoiceDraft' ? 'openGrantedInvoiceRevision' : 'pull',
      })
      const manifest = JSON.parse(
        new TextDecoder().decode(includeDraftDigest ? opened.plaintext : opened),
      )
      if (
        manifest.type !== 'invoice-draft' ||
        manifest.version !== 1 ||
        typeof data.invoiceId !== 'string' ||
        manifest.invoice?.id !== data.invoiceId ||
        manifest.invoice.status !== 'draft'
      )
        throw new Error('Invalid draft invoice')
      if (finalize || data.operation === 'verifyInvoiceDraftCopy') {
        const path = '/api/v1/invoices/' + encodeURIComponent(data.invoiceId)
        const source = await migrationSource(data, path)
        if (JSON.stringify((await source.json()).data) !== JSON.stringify(manifest.invoice))
          throw new Error('Draft changed since copy')
        const version = source.headers.get('ETag')
        if (finalize || data.backup !== undefined) {
          if (!data.backup || !/^"[a-f0-9]{64}"$/.test(version))
            throw new Error('Missing legacy draft version')
          await localOperation({ ...data, operation: 'verifyKeyBackup' })
        }
        if (finalize) {
          await submitDraftMigration(data, path, version, opened.digest)
        }
        result = true
        break
      }
      result = data.includeDraftDigest
        ? { invoice: manifest.invoice, digest: opened.digest, reviewSigner: opened.reviewSigner }
        : manifest.invoice
      break
    }
    case 'verifyExpenseDraftCopy':
    case 'finalizeExpenseDraftMigration': {
      const finalize = data.operation === 'finalizeExpenseDraftMigration'
      const opened = await localOperation({ ...data, operation: 'pull', includeDraftDigest: true })
      const manifest = JSON.parse(new TextDecoder().decode(opened.plaintext))
      if (
        manifest.type !== 'expense' ||
        manifest.version !== 2 ||
        typeof data.expenseId !== 'string' ||
        manifest.expense?.id !== data.expenseId ||
        manifest.expense.status !== 'draft' ||
        !Array.isArray(manifest.receipts) ||
        manifest.receipts.length !== manifest.expense.receipts_count ||
        !Array.isArray(manifest.approvalTrail) ||
        (finalize && manifest.approvalTrail.length !== 0)
      )
        throw new Error('Expense draft is not ready for private migration')
      const path = '/api/v1/expenses/' + encodeURIComponent(data.expenseId)
      const source = await migrationSource(data, path)
      let version = source.headers.get('ETag')
      if (
        !data.backup ||
        !/^"[a-f0-9]{64}"$/.test(version) ||
        JSON.stringify((await source.json()).data) !== JSON.stringify(manifest.expense)
      )
        throw new Error('Expense changed since copy')
      await localOperation({ ...data, operation: 'verifyKeyBackup' })
      if (manifest.expense.kind !== 'private') {
        const approvals = await migrationSource(data, path + '/approval')
        if (
          JSON.stringify((await approvals.json()).data?.trail) !==
          JSON.stringify(manifest.approvalTrail)
        )
          throw new Error('Expense approval history changed since copy')
      }
      const receiptDigests = new Map()
      if (manifest.receipts.length) {
        const sourceReceipts = async () =>
          (await (await migrationSource(data, path + '/receipts')).json()).data
        const files = await sourceReceipts()
        if (!Array.isArray(files) || files.length !== manifest.receipts.length)
          throw new Error('Expense receipts changed since copy')
        await Array.fromAsync(files.entries(), async ([index, file]) => {
          const restored = manifest.receipts[index]
          const original = await readExpenseReceiptSource(data, path, file)
          if (
            original.sha256 !== restored.sha256 ||
            JSON.stringify(original.file) !== JSON.stringify(restored.file)
          )
            throw new Error('Expense receipt changed since copy')
          await readPrivateFileParts(data, restored)
          receiptDigests.set(file.id, original.sha256)
        })
        const latest = await migrationSource(data, path)
        if (
          JSON.stringify(await sourceReceipts()) !== JSON.stringify(files) ||
          latest.headers.get('ETag') !== version ||
          JSON.stringify((await latest.json()).data) !== JSON.stringify(manifest.expense)
        )
          throw new Error('Expense changed during receipt verification')
      }
      const inventory = async () =>
        (await (await migrationSource(data, path + '/private-migration/documents')).json()).data
      if (data.includeReceiptRecipients && !finalize && !data.returnVersion) {
        const documents = manifest.receipts.length ? await inventory() : []
        result = {
          recipients: [
            ...new Map(
              documents
                .flatMap(receiptRecipients)
                .map((recipient) => [
                  JSON.stringify([recipient.client, recipient.participant]),
                  recipient,
                ]),
            ).values(),
          ],
          hasPublicLinks: documents.some((document) => document.public_links.length),
          hasPublicFolderLinks: documents.some(
            (document) => !document.migrated && document.public_folder_link,
          ),
        }
        break
      }
      let senderFingerprint
      const rotatedLinks = []
      if (finalize && manifest.receipts.length) {
        const documents = await inventory()
        if (documents.some((document) => !document.migrated && document.public_folder_link))
          throw new Error('A public folder link still covers a plaintext receipt')
        if (
          !data.allowReceiptLinkRotation &&
          documents.some((document) => !document.migrated && document.public_links.length)
        )
          throw new Error('Public receipt links require confirmation')
        if (
          !Array.isArray(documents) ||
          documents.some(({ receipt }) => !receiptDigests.has(receipt))
        )
          throw new Error('Expense has an unrelated document')
        const credentials = new Map(
          (data.receiptRecipients ?? []).map((recipient) => [
            JSON.stringify([recipient.client, recipient.participant]),
            recipient,
          ]),
        )
        const recipientsByDocument = documents.map((document) =>
          [
            ...new Set(
              receiptRecipients(document).map(({ client, participant }) =>
                JSON.stringify([client, participant]),
              ),
            ),
          ].map((key) => credentials.get(key)),
        )
        if (recipientsByDocument.some((recipients) => recipients.some((recipient) => !recipient)))
          throw new Error('Missing confirmed receipt document recipient')
        if (recipientsByDocument.some((recipients) => recipients.length)) {
          await Promise.all(
            [...credentials.values()].map(({ publicKey, fingerprint }) =>
              pinnedKey(
                Uint8Array.fromBase64(publicKey),
                Uint8Array.fromHex(fingerprint),
                'ML-KEM-768',
                'encapsulateKey',
              ),
            ),
          )
          const signer = await localOperation({
            ...data,
            operation: 'recipient',
            includeReviewFingerprint: true,
          })
          senderFingerprint = signer.reviewFingerprint
        }
        await Array.fromAsync(documents.entries(), async ([index, document]) => {
          const expectedReceiptDigest = receiptDigests.get(document.receipt)
          if (!document.migrated)
            await runOperation({
              ...data,
              operation: 'migrateReceiptDocument',
              documentId: document.id,
              expectedReceiptDigest,
              receiptRecipients: recipientsByDocument[index],
              receiptLinkIds: document.public_links.map(({ id }) => id),
            })
          const file = await localOperation({
            ...data,
            operation: 'downloadFile',
            documentId: document.id,
            context: { workspace: data.context.workspace },
          })
          const digest = new Uint8Array(
            await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
          ).toHex()
          if (digest !== expectedReceiptDigest)
            throw new Error('Encrypted document differs from its receipt')
          const links = document.public_links.filter(
            (link) => !document.migrated || link.recoverable,
          )
          const recovered = await Promise.all(
            links.map(async ({ id }) => {
              const link = await rotatedReceiptLink(data, document.id, id)
              link.token.fill(0)
              link.secret.fill(0)
              return { id, fragment: link.fragment }
            }),
          )
          rotatedLinks.push(...recovered)
        })
        version = await runOperation({
          ...data,
          operation: 'verifyExpenseDraftCopy',
          returnVersion: true,
        })
        if (
          JSON.stringify(await inventory()) !==
          JSON.stringify(
            documents.map((document) => ({
              ...document,
              migrated: true,
              public_links: document.migrated
                ? document.public_links
                : document.public_links.map((link) => ({ ...link, recoverable: true })),
            })),
          )
        )
          throw new Error('Linked documents changed during migration')
      }
      if (finalize) await submitDraftMigration(data, path, version, opened.digest)
      result = data.returnVersion ? version : finalize ? { senderFingerprint, rotatedLinks } : true
      break
    }
    case 'readExpenseSnapshot':
    case 'readGrantedExpense':
    case 'readExpense':
    case 'readExpenseReceipt': {
      const shared = data.operation === 'readGrantedExpense'
      const pull = (context) =>
        localOperation({
          ...data,
          operation: shared ? 'openGrantedExpenseRevision' : 'pull',
          context,
        })
      const manifest = JSON.parse(new TextDecoder().decode(await pull(data.context)))
      if (
        manifest.type !== 'expense' ||
        ![1, 2, 3].includes(manifest.version) ||
        typeof manifest.expense?.id !== 'string' ||
        !/^[a-zA-Z0-9_-]+$/.test(manifest.expense.id) ||
        (!shared &&
          data.operation !== 'readExpenseSnapshot' &&
          manifest.expense.id !== data.expenseId)
      )
        throw new Error('Invalid expense revision')
      const receipts = manifest.version === 1 ? [] : manifest.receipts
      if (!Array.isArray(receipts) || receipts.length !== manifest.expense.receipts_count)
        throw new Error('Incomplete expense')
      const readReceipt = async (selected) => {
        if (manifest.version !== 3) return readPrivateFileParts(data, selected)
        const bytes = Uint8Array.fromBase64(selected.content)
        if (bytes.length !== selected.file.size) throw new Error('Invalid receipt size')
        return new File([bytes], selected.file.name, { type: selected.file.type })
      }
      if (data.operation !== 'readExpenseReceipt') {
        result = {
          expense: manifest.expense,
          receipts: receipts.map(({ file }) => file),
          approvalTrail: manifest.approvalTrail,
        }
        if (
          data.operation === 'readExpenseSnapshot' &&
          data.includeMigrationStatus &&
          Array.isArray(manifest.approvalTrail)
        ) {
          const { workspace, record, revision } = data.context
          const path = `/api/v1/private-records/${workspace}/${record}/${revision}/expense-migration`
          try {
            const { status } = await (await migrationSource(data, path)).json()
            result.migrationStatus = ['copy', 'pending', 'complete'].includes(status)
              ? status
              : 'unknown'
          } catch {
            result.migrationStatus = 'unknown'
          }
        }
        if (data.includeFiles) {
          result.files = []
          await Array.fromAsync(receipts, async (receipt) => {
            result.files.push(await readReceipt(receipt))
          })
        }
        break
      }
      const selected = receipts.find(({ file }) => file.id === data.receiptId)
      if (!selected) throw new Error('Receipt unavailable')
      result = await readReceipt(selected)
      break
    }
    case 'importExpenseCSVRow': {
      const { workspace } = data.context
      if (
        !/^[a-zA-Z0-9_-]+$/.test(workspace ?? '') ||
        !/^[a-zA-Z0-9_-]+$/.test(data.user ?? '') ||
        !/^[a-f0-9]{64}$/.test(data.source ?? '') ||
        !Number.isInteger(data.row) ||
        data.row < 2 ||
        data.row > 1001
      )
        throw new Error('Invalid expense import address')
      const context = await privateCopyAddress(
        data.keyFile,
        'helvetly/private-expense-csv/v1',
        workspace,
        data.user,
        data.source,
        data.row,
      )
      const lock = JSON.stringify(['expense-import', workspace, data.user, context.record])
      result = await navigator.locks.request(lock, async () => {
        const pending = { ...data, context, operation: 'pendingExpenseDraft' }
        if (await localOperation(pending)) {
          try {
            await localOperation({ ...pending, operation: 'resumePush' })
          } catch (error) {
            if (!(error instanceof RevisionConflict)) throw error
          }
        }
        const url =
          '/api/v1/private-records/' + workspace + '/' + context.record + '/' + context.revision
        const response = await fetch(url, {
          redirect: 'error',
          cache: 'no-store',
          headers: { 'X-Helvetly-User': data.user },
        })
        if (response.ok) {
          const bytes = await localOperation({ ...data, context, operation: 'pull' })
          const existing = JSON.parse(new TextDecoder().decode(bytes))
          if (existing.type !== 'expense' || existing.expense?.id !== context.record)
            throw new Error('Invalid imported expense')
          return { ...context, exists: true }
        }
        if (response.status !== 404) throw new Error('Private expense lookup failed')
        await runOperation({
          ...data,
          context,
          operation: 'createExpenseDraft',
          expense: { ...data.expense, id: context.record },
        })
        return { ...context, exists: false }
      })
      break
    }
    case 'createExpenseDraft': {
      const expense = data.expense
      const uploads = data.receipts ?? (data.receipt ? [data.receipt] : [])
      if (
        !Array.isArray(uploads) ||
        !uploads.every((file) => file instanceof File) ||
        uploads.reduce((size, file) => size + file.size, 0) > 750000
      )
        throw new Error('Invalid expense receipt')
      if (
        expense?.id !== data.context.record ||
        expense.status !== 'draft' ||
        !Array.isArray(expense.lines) ||
        expense.receipts_count !== uploads.length
      )
        throw new Error('Invalid draft expense')
      const receipts = await Promise.all(
        uploads.map(async (receipt) => ({
          file: {
            id: crypto.randomUUID(),
            name: receipt.name,
            type: receipt.type,
            size: receipt.size,
          },
          content: new Uint8Array(await receipt.arrayBuffer()).toBase64(),
        })),
      )
      await copyPrivateRevision(
        data,
        data.context,
        new TextEncoder().encode(
          JSON.stringify({ type: 'expense', version: receipts.length ? 3 : 2, expense, receipts }),
        ),
      )
      result = true
      break
    }
    case 'copyExpense': {
      if (typeof data.expenseId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(data.expenseId))
        throw new Error('Invalid expense ID')
      const base = '/api/v1/expenses/' + data.expenseId
      const source = (suffix = '') => migrationSource(data, base + suffix)
      const expense = (await (await source()).json()).data
      const list = async () => (await (await source('/receipts')).json()).data
      const files = await list()
      if (
        expense?.id !== data.expenseId ||
        !Array.isArray(files) ||
        files.length !== expense.receipts_count
      )
        throw new Error('Expense receipts changed')
      const readTrail = async () => {
        if (expense.kind === 'private') return []
        const trail = (await (await source('/approval')).json()).data?.trail
        if (!Array.isArray(trail)) throw new Error('Invalid expense approval history')
        return trail
      }
      const approvalTrail = await readTrail()
      const receipts = []
      await Array.fromAsync(files, async (file) => {
        const {
          file: original,
          bytes,
          sha256,
          sourceDigestVerified,
        } = await readExpenseReceiptSource(data, base, file)
        const parts = await copyPrivateFileParts(data, bytes)
        receipts.push({ file: original, sha256, parts, sourceDigestVerified })
      })
      if (
        JSON.stringify(await readTrail()) !== JSON.stringify(approvalTrail) ||
        JSON.stringify(await list()) !== JSON.stringify(files) ||
        JSON.stringify((await (await source()).json()).data) !== JSON.stringify(expense)
      )
        throw new Error('Expense changed during copy')
      result = await copySnapshotBytes(
        data,
        'manifest',
        new TextEncoder().encode(
          JSON.stringify({ type: 'expense', version: 2, expense, receipts, approvalTrail }),
        ),
      )
      break
    }
    case 'initialSettingsAddress':
      result = await initialSettingsAddress(data.keyFile, data.context.workspace, data.user)
      break
    case 'copyInvoiceSettings': {
      const source = async () =>
        (await (await migrationSource(data, '/api/v1/invoice-settings')).json()).data
      const settings =
        data.startEmpty === true ? { intro: '', footer: '', logo_file_id: null } : await source()
      if (!settings || typeof settings !== 'object' || Array.isArray(settings))
        throw new Error('Invalid settings')
      const logo = []
      if (settings.logo_file_id) {
        const image = await migrationSource(
          data,
          '/api/v1/invoice-settings/logo?file_id=' + encodeURIComponent(settings.logo_file_id),
        )
        const bytes = await readPrivateBytes(image, 2 * 1024 * 1024)
        if (!bytes.length || bytes.length > 2 * 1024 * 1024)
          throw new Error('Invalid settings logo')
        await Array.fromAsync(chunkOffsets(bytes.length, 512 * 1024), async (offset) => {
          const address = await copySnapshotBytes(
            { ...data, logoFileId: settings.logo_file_id },
            'logo',
            bytes.subarray(offset, offset + 512 * 1024),
          )
          logo.push(address)
        })
      }
      if (data.startEmpty !== true && JSON.stringify(await source()) !== JSON.stringify(settings))
        throw new Error('Invoice settings changed during copy')
      await copyPrivateRevision(
        data,
        data.context,
        new TextEncoder().encode(
          JSON.stringify({ type: 'invoice-settings', version: 2, settings, logo }),
        ),
      )
      result = true
      break
    }
    case 'checkPrivateInvoiceNumber': {
      const tag = await localOperation({
        ...data,
        operation: data.author ? 'openGrantedNumberTag' : 'ownerInvoiceNumberTag',
      })
      result = await privateNumberUsed(data, tag)
      break
    }
    case 'cutoverInvoiceNumbers':
    case 'reserveLegacyInvoiceNumbers':
    case 'verifyLegacyInvoiceNumbers': {
      const { workspace } = data.context
      if (!/^[a-zA-Z0-9_-]+$/.test(workspace) || !data.user) throw new Error('Missing scope')
      const path = '/api/v1/private-migration/' + workspace + '/invoice-numbers'
      const read = async (query) =>
        JSON.parse(
          new TextDecoder().decode(
            await readPrivateBytes(await migrationSource(data, path + query), 1024 * 1024),
          ),
        )
      const snapshot = (await read('?digest=1')).digest
      let digest = new Uint8Array(32)
      const tags = []
      let count = 0
      let after = ''
      for await (const more of repeatAsync(async () => {
        const { data: rows } = await read('?after=' + encodeURIComponent(after))
        if (!Array.isArray(rows) || rows.length > 100)
          throw new Error('Invalid numbering inventory')
        await Array.fromAsync(rows, async ({ id, number }) => {
          if (
            typeof id !== 'string' ||
            !/^[a-zA-Z0-9_-]+$/.test(id) ||
            id <= after ||
            typeof number !== 'string' ||
            number.includes('\0')
          )
            throw new Error('Invalid numbering row')
          const row = new TextEncoder().encode(id + '\0' + number + '\0')
          const input = new Uint8Array(digest.length + row.length)
          input.set(digest)
          input.set(row, digest.length)
          digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
          after = id
          count++
        })
        if (data.operation !== 'verifyLegacyInvoiceNumbers' && rows.length) {
          tags.push(
            ...(await localOperation({
              ...data,
              operation: 'legacyNumberTags',
              numbers: rows.map((row) => row.number),
            })),
          )
        }
        return rows.length === 100
      })) {
        if (!more) break
      }
      if (digest.toHex() !== snapshot || (await read('?digest=1')).digest !== snapshot)
        throw new Error('Invoice number inventory changed')
      // Send in tag order so the reservation stream does not disclose the source row order.
      tags.sort((a, b) => {
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
        return 0
      })
      await Array.fromAsync(chunkOffsets(tags.length, 100), async (i) => {
        const response = await fetch(path, {
          method: 'PUT',
          redirect: 'error',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Helvetly-User': data.user,
            'X-Helvetly-Workspace': workspace,
            'X-CSRF-Token': data.csrfToken,
          },
          body: new Blob(tags.slice(i, i + 100)),
        })
        if (
          response.status !== 204 ||
          response.headers.get('X-Helvetly-Workspace') !== workspace ||
          response.headers.get('X-Helvetly-User') !== data.user
        )
          throw new Error('Historical number reservation failed')
      })
      if (tags.length && (await read('?digest=1')).digest !== snapshot)
        throw new Error('Invoice number inventory changed during reservation')
      if (data.operation === 'cutoverInvoiceNumbers') {
        const initial = await localOperation({ ...data, operation: 'initializeCounterState' })
        const request = {
          method: 'POST',
          redirect: 'error',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'X-Helvetly-User': data.user,
            'X-Helvetly-Workspace': workspace,
            'X-CSRF-Token': data.csrfToken,
          },
          body: JSON.stringify({
            digest: snapshot,
            tags: tags.map((tag) => tag.toBase64()),
            counters: initial.counters,
            envelope: new Uint8Array(initial.envelope).toBase64(),
          }),
        }
        // The transaction may already have committed when the connection drops.
        const send = () => fetch(path + '/cutover', request)
        const response = await send().catch(send)
        if (
          response.status !== 204 ||
          response.headers.get('X-Helvetly-Workspace') !== workspace ||
          response.headers.get('X-Helvetly-User') !== data.user
        )
          throw new Error('Invoice numbering cutover unconfirmed')
      }
      result = { count, digest: snapshot }
      break
    }
    case 'findInvoiceNumbering': {
      const { workspace } = data.context
      if (typeof workspace !== 'string' || !/^[A-Za-z0-9_-]+$/.test(workspace) || !data.user)
        throw new Error('Missing scope')
      const response = await fetch(
        '/api/v1/private-records/' + workspace + '?resource=invoice-numbering',
        {
          redirect: 'error',
          cache: 'no-store',
          headers: { 'X-Helvetly-User': data.user },
        },
      )
      if (!response.ok) throw new Error('Private numbering lookup failed')
      const { data: rows } = JSON.parse(
        new TextDecoder().decode(await readPrivateBytes(response, 1024)),
      )
      if (!Array.isArray(rows) || rows.length > 1)
        throw new Error('Invalid private numbering directory')
      result = null
      if (rows.length) {
        const context = { workspace, record: rows[0].record, revision: rows[0].revision }
        await localOperation({
          ...data,
          context,
          operation: 'ownerInvoiceNumberTag',
          number: 'key verification',
        })
        result = context
      }
      break
    }
    case 'initializeInvoiceNumbering': {
      const secret = crypto.getRandomValues(new Uint8Array(32))
      try {
        await localOperation({
          ...data,
          operation: 'push',
          copyScope: 'invoice-numbering',
          plaintext: secret,
        })
      } finally {
        secret.fill(0)
      }
      result = true
      break
    }
    case 'invoiceEditConflicts':
    case 'recoverInvoiceEdit':
    case 'grantSettingsRevision':
    case 'openGrantedSettingsRevision':
    case 'grantExpenseRevision':
    case 'openGrantedExpenseRevision':
    case 'initializeCounterState':
    case 'advanceCounterState':
    case 'openGrantedCounterAdvance':
    case 'ownerInvoiceNumberTag':
    case 'forwardInvoiceNumbering':
    case 'grantNumberingRevision':
    case 'openGrantedNumberTag':
    case 'grantInvoiceRevision':
    case 'openGrantedInvoiceRevision':
    case 'grantDocumentMember':
    case 'openGrantedMemberDocument':
    case 'grantFile':
    case 'openGrantedFile':
    case 'uploadPortalFile':
    case 'uploadFile':
    case 'downloadFile':
    case 'createPublicFileLink':
    case 'backup':
    case 'restore':
    case 'listInvoiceSnapshots':
    case 'draftSnapshotAddress':
    case 'rememberDraftSnapshot':
    case 'pendingExpenseDraft':
    case 'pendingPushes':
    case 'classifyInvoiceDraft':
    case 'resumePush':
    case 'push':
    case 'pull':
    case 'recipient':
    case 'openShared':
    case 'save':
    case 'load':
    case 'verifyInvoiceReview':
    case 'signInvoiceReview':
      result = await localOperation(data)
      break
    case 'share': {
      const recipient = await pinnedKey(
        data.publicKey,
        data.expectedFingerprint,
        'ML-KEM-768',
        'encapsulateKey',
      )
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
  return result
}

self.addEventListener('message', async ({ data, ports }) => {
  const [reply] = ports
  if (!reply) return
  try {
    const result = await runOperation(data)
    reply.postMessage({ result }, [])
  } catch (error) {
    reply.postMessage(
      {
        error:
          error instanceof RevisionConflict
            ? 'revision_conflict'
            : 'Private record operation failed',
        ...(error instanceof RevisionConflict && { address: error.address }),
      },
      [],
    )
  } finally {
    reply.close()
  }
})

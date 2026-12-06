import assert from 'node:assert/strict'
import test from 'node:test'

import {
  initialSettingsAddress,
  privateInvoiceNumberTag,
  prepareInvoiceCounter,
  forwardNumberingGrant,
  openRecord,
  sealRecord,
  grantFileRevision,
  openGrantedFileRevision,
  openPublicFileLink,
  wrapPublicFileKey,
} from '../packages/ui/src/lib/private-envelope.mjs'
import {
  readPrivateBytes,
  readPrivateFile,
  readPrivateGrant,
} from '../packages/ui/src/lib/private-response.mjs'

test('a public link key only opens the covered document revision', async () => {
  const owner = await crypto.subtle.generateKey('ML-KEM-768', false, [
    'encapsulateKey',
    'decapsulateKey',
  ])
  const context = { workspace: 'a', record: 'file:b', revision: 'c' }
  const bytes = Uint8Array.of(12, 34)
  const envelope = await sealRecord(owner.publicKey, context, bytes)
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const grant = await wrapPublicFileKey(owner.privateKey, 'doc_a', context, envelope, secret)
  assert.deepEqual(
    new Uint8Array(await openPublicFileLink(secret, 'doc_a', context, grant, envelope)),
    bytes,
  )
  await assert.rejects(openPublicFileLink(secret, 'doc_other', context, grant, envelope))
  await assert.rejects(
    openPublicFileLink(secret, 'doc_a', { ...context, revision: 'd' }, grant, envelope),
  )
  await assert.rejects(
    openPublicFileLink(
      crypto.getRandomValues(new Uint8Array(32)),
      'doc_a',
      context,
      grant,
      envelope,
    ),
  )
  new Uint8Array(envelope.ciphertext)[0] ^= 1
  await assert.rejects(openPublicFileLink(secret, 'doc_a', context, grant, envelope))
})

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

test('portal grant opens only the selected ciphertext for the intended recipient and trusted issuer', async () => {
  const kem = () =>
    crypto.subtle.generateKey('ML-KEM-768', false, ['encapsulateKey', 'decapsulateKey'])
  const signing = () => crypto.subtle.generateKey('ML-DSA-65', false, ['sign', 'verify'])
  const [owner, recipient, other, issuer, unknown] = await Promise.all([
    kem(),
    kem(),
    kem(),
    signing(),
    signing(),
  ])
  const context = { workspace: 'workspace', record: 'file:contract', revision: '1' }
  const original = Uint8Array.of(0, 37, 255)
  const file = await sealRecord(owner.publicKey, context, original)
  const sibling = await sealRecord(owner.publicKey, context, original)
  const grant = await grantFileRevision(
    owner.privateKey,
    recipient.publicKey,
    issuer.privateKey,
    'doc_a',
    context,
    file,
  )
  const open = (
    key = recipient.privateKey,
    signer = issuer.publicKey,
    ctx = context,
    bytes = grant,
    env = file,
  ) => openGrantedFileRevision(key, signer, 'doc_a', ctx, bytes, env)
  assert.deepEqual(new Uint8Array(await open()), original)
  await assert.rejects(open(other.privateKey))
  await assert.rejects(open(recipient.privateKey, unknown.publicKey))
  await assert.rejects(open(recipient.privateKey, issuer.publicKey, { ...context, revision: '2' }))
  await assert.rejects(open(recipient.privateKey, issuer.publicKey, context, grant, sibling))
  new Uint8Array(grant)[grant.byteLength - 1] ^= 1
  await assert.rejects(open())
})

test('a workspace member can open a granted invoice revision with an independently pinned author key', async () => {
  const kem = () =>
    crypto.subtle.generateKey('ML-KEM-768', false, ['encapsulateKey', 'decapsulateKey'])
  const [anna, piotr, outsider, signer] = await Promise.all([
    kem(),
    kem(),
    kem(),
    crypto.subtle.generateKey('ML-DSA-65', false, ['sign', 'verify']),
  ])
  const context = { workspace: 'company', record: 'invoice', revision: 'first' }
  const audience = { author: 'anna', member: 'piotr' }
  const original = new TextEncoder().encode('invoice amount 1081 CHF')
  const envelope = await sealRecord(anna.publicKey, context, original)
  const grant = await grantFileRevision(
    anna.privateKey,
    piotr.publicKey,
    signer.privateKey,
    audience,
    context,
    envelope,
  )
  const open = (key, target, address = context) =>
    openGrantedFileRevision(key, signer.publicKey, target, address, grant, envelope)
  assert.deepEqual(new Uint8Array(await open(piotr.privateKey, audience)), original)
  await assert.rejects(open(outsider.privateKey, audience))
  await assert.rejects(open(piotr.privateKey, { ...audience, member: 'outsider' }))
  await assert.rejects(open(piotr.privateKey, { ...audience, author: 'outsider' }))
  await assert.rejects(open(piotr.privateKey, 'piotr'))
  await assert.rejects(open(piotr.privateKey, audience, { ...context, workspace: 'other' }))
  const documentAudience = { ...audience, document: 'doc_1' }
  const documentGrant = await grantFileRevision(
    anna.privateKey,
    piotr.publicKey,
    signer.privateKey,
    documentAudience,
    context,
    envelope,
  )
  const openDocument = (target) =>
    openGrantedFileRevision(
      piotr.privateKey,
      signer.publicKey,
      target,
      context,
      documentGrant,
      envelope,
    )
  assert.deepEqual(new Uint8Array(await openDocument(documentAudience)), original)
  await assert.rejects(openDocument({ ...documentAudience, document: 'doc_2' }))
  await assert.rejects(openDocument({ ...documentAudience, member: 'outsider' }))
  await assert.rejects(openDocument(audience))
  await assert.rejects(openDocument('doc_1'))
})

test('private response limits count decoded chunks and cancel an oversized stream', async () => {
  const bytes = Uint8Array.of(1, 2)
  assert.deepEqual(await readPrivateBytes(new Response(bytes), 2), bytes)
  const cancelled = Promise.withResolvers()
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(bytes)
    },
    cancel(reason) {
      cancelled.resolve(reason)
    },
  })
  await assert.rejects(
    readPrivateBytes(new Response(body, { headers: { 'Content-Length': '1' } }), 3),
    /size limit/,
  )
  assert.match((await cancelled.promise).message, /size limit/)
})

test('private document responses accept the stored JSON and bound grants before parsing', async () => {
  const data = 'A'.repeat(8576)
  assert.equal(await readPrivateGrant(Response.json({ data })), data)
  await assert.rejects(readPrivateGrant(Response.json({ data: data + data })), /size limit/)
  await assert.rejects(readPrivateGrant(Response.json({ data: 1 })), /Invalid private grant/)
  assert.deepEqual(await readPrivateFile(Response.json({ envelope: data })), { envelope: data })
  const chunk = new Uint8Array(1024 * 1024)
  const oversized = new ReadableStream({
    pull(controller) {
      controller.enqueue(chunk)
    },
  })
  await assert.rejects(readPrivateFile(new Response(oversized)), /size limit/)
})

test('recovering the same unlock file reproduces only its own workspace and user settings address', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const file = () => new File([secret], 'unlock')
  const first = await initialSettingsAddress(file(), 'workspace-a', 'member-a')
  assert.deepEqual(await initialSettingsAddress(file(), 'workspace-a', 'member-a'), first)
  for (const [workspace, user] of [
    ['workspace-b', 'member-a'],
    ['workspace-a', 'member-b'],
  ]) {
    assert.notEqual((await initialSettingsAddress(file(), workspace, user)).record, first.record)
  }
  assert.notEqual(
    (
      await initialSettingsAddress(
        new File([new Uint8Array(32)], 'other'),
        'workspace-a',
        'member-a',
      )
    ).record,
    first.record,
  )
  assert.match(
    first.revision,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  )
})

test('issuers with separate device keys derive identical number claims from a signed numbering grant', async () => {
  const kem = () =>
    crypto.subtle.generateKey('ML-KEM-768', false, ['encapsulateKey', 'decapsulateKey'])
  const [owner, member, signer] = await Promise.all([
    kem(),
    kem(),
    crypto.subtle.generateKey('ML-DSA-65', false, ['sign', 'verify']),
  ])
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const context = { workspace: 'w', record: 'numbering', revision: '1' }
  const audience = { author: 'owner', member: 'member', purpose: 'invoice-numbering' }
  const envelope = await sealRecord(owner.publicKey, context, secret)
  const grant = await grantFileRevision(
    owner.privateKey,
    member.publicKey,
    signer.privateKey,
    audience,
    context,
    envelope,
  )
  const open = (target) =>
    openGrantedFileRevision(member.privateKey, signer.publicKey, target, context, grant, envelope)
  const memberSecret = new Uint8Array(await open(audience))
  const tag = await privateInvoiceNumberTag(secret, 'w', '2026/001')
  assert.equal(tag.length, 32)
  assert.deepEqual(await privateInvoiceNumberTag(memberSecret, 'w', '2026/001'), tag)
  assert.notDeepEqual(await privateInvoiceNumberTag(memberSecret, 'other', '2026/001'), tag)
  assert.notDeepEqual(await privateInvoiceNumberTag(memberSecret, 'w', '2026/002'), tag)
  const next = await kem()
  const successorSigner = await crypto.subtle.generateKey('ML-DSA-65', false, ['sign', 'verify'])
  const forwarded = await forwardNumberingGrant(
    member.privateKey,
    signer.publicKey,
    audience,
    context,
    grant,
    next.publicKey,
    successorSigner.privateKey,
    'next',
  )
  const openNext = (verifier) =>
    openGrantedFileRevision(
      next.privateKey,
      verifier,
      { author: 'member', member: 'next', purpose: 'invoice-numbering' },
      context,
      forwarded,
      envelope,
    )
  assert.deepEqual(new Uint8Array(await openNext(successorSigner.publicKey)), secret)
  await assert.rejects(openNext(signer.publicKey))
  await assert.rejects(open({ author: 'owner', member: 'member' }))
})

test('counter state rejects another workspace and exhausted sequences', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const state = await prepareInvoiceCounter(secret, 'a', '0', [
    { series: 'invoice', year: 0, sequence: '9223372036854775807' },
  ])
  await assert.rejects(
    prepareInvoiceCounter(secret, 'b', '1', undefined, state.envelope, 'proforma', 2026),
  )
  await assert.rejects(
    prepareInvoiceCounter(secret, 'a', '1', undefined, state.envelope, 'invoice', 0),
  )
})

test('occupied sequences advance once and a failed lookup leaves the encrypted parent reusable', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const initial = await prepareInvoiceCounter(secret, 'ws', '0', [
    { series: 'invoice', year: 0, sequence: '9007199254740992' },
  ])
  const advance = (check) =>
    prepareInvoiceCounter(secret, 'ws', '1', undefined, initial.envelope, 'invoice', 0, check)
  await assert.rejects(
    advance(async () => {
      throw new Error('lookup unavailable')
    }),
    /lookup unavailable/,
  )
  const checked = []
  const next = await advance(async (sequence) => {
    checked.push(sequence)
    return checked.length < 3
  })
  assert.deepEqual(checked, ['9007199254740993', '9007199254740994', '9007199254740995'])
  assert.equal(next.sequence, checked[2])
  assert.equal(next.revision, '2')
  const following = await prepareInvoiceCounter(
    secret,
    'ws',
    '2',
    undefined,
    next.envelope,
    'invoice',
    0,
  )
  assert.equal(following.sequence, '9007199254740996')
})

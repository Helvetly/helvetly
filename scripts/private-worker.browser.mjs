// Run with the e2e workspace dependencies installed and Chrome available.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../e2e/package.json', import.meta.url))
const { chromium } = require('@playwright/test')
let uploaded
let lostResponse
let numberingEnvelope
const numberingGrants = new Map()
let currentCounter
let numberingPath
let settingsGrant
let invoiceGrant
let settingsReads = 0
const settingsRoots = new Map()
const expenseRows = new Map()
const tamperedReads = []
let remoteEnvelope
const legacyNumbers = Array.from({ length: 101 }, (_, index) => ({
  id: 'inv_' + String(index).padStart(3, '0'),
  number: 'FÄ/' + index,
}))
const legacyDigest = legacyNumbers
  .reduce(
    (previous, row) =>
      createHash('sha256')
        .update(previous)
        .update(row.id + '\0' + row.number + '\0')
        .digest(),
    Buffer.alloc(32),
  )
  .toString('hex')
const reservedNumbers = []
let inventoryMode = 'stable'
let inventoryPages = 0
let committedCutover
const server = createServer(async (request, response) => {
  if (
    request.method === 'POST' &&
    request.url === '/api/v1/private-migration/firm/invoice-numbers/cutover'
  ) {
    const payload = await new Response(request).json()
    assert.deepEqual(payload.counters, [
      { series: 'invoice', year: 0, sequence: '9007199254740993' },
    ])
    assert.equal(payload.digest, legacyDigest)
    assert.deepEqual(
      payload.tags.map((tag) => Buffer.from(tag, 'base64').toString('hex')),
      reservedNumbers.slice(-101),
    )
    assert.equal(Buffer.from(payload.envelope, 'base64')[0], 1)
    if (!committedCutover) {
      committedCutover = payload
      response.destroy()
      return
    }
    assert.deepEqual(payload, committedCutover)
    response.setHeader('X-Helvetly-Workspace', 'firm')
    response.setHeader('X-Helvetly-User', 'member-a')
    response.writeHead(204).end()
    return
  }
  if (
    request.method === 'PUT' &&
    request.url === '/api/v1/private-migration/firm/invoice-numbers'
  ) {
    const bytes = Buffer.from(await new Response(request).arrayBuffer())
    assert.ok(bytes.length && bytes.length <= 3200 && bytes.length % 32 === 0)
    for (let i = 0; i < bytes.length; i += 32)
      reservedNumbers.push(bytes.subarray(i, i + 32).toString('hex'))
    if (inventoryMode === 'changeOnWrite') inventoryMode = 'changed'
    response.setHeader('X-Helvetly-Workspace', 'firm')
    response.setHeader('X-Helvetly-User', inventoryMode === 'wrongUser' ? 'member-b' : 'member-a')
    response.writeHead(204).end()
    return
  }
  if (request.url === '/api/v1/private-numbering/firm/number-used') {
    const body = Buffer.from(await new Response(request).arrayBuffer())
    assert.equal(request.method, 'POST')
    assert.equal(body.length, 32)
    response.setHeader('X-Helvetly-Workspace', 'firm')
    response.setHeader('X-Helvetly-User', request.headers['x-helvetly-user'])
    response.end(JSON.stringify({ used: reservedNumbers.includes(body.toString('hex')) }))
    return
  }
  if (request.url === '/api/v1/private-numbering/firm/counter?snapshot=1') {
    response.setHeader('X-Helvetly-Workspace', 'firm')
    response.setHeader('X-Helvetly-User', request.headers['x-helvetly-user'])
    response.setHeader('X-Helvetly-Counter-Revision', currentCounter.revision)
    response.end(
      JSON.stringify({
        revision: currentCounter.revision,
        envelope: Buffer.from(currentCounter.envelope).toString('base64'),
        closedMonths: ['2026-01'],
        annual: currentCounter.annual ?? false,
      }),
    )
    return
  }
  if (request.url === '/api/v1/private-migration/firm/invoice-numbers?counters=1') {
    response.setHeader('X-Helvetly-Workspace', 'firm')
    response.setHeader('X-Helvetly-User', 'member-a')
    response.end(
      JSON.stringify({ data: [{ series: 'invoice', year: 0, sequence: '9007199254740993' }] }),
    )
    return
  }
  if (request.url.startsWith('/api/v1/private-migration/firm/invoice-numbers?')) {
    response.setHeader('X-Helvetly-Workspace', 'firm')
    response.setHeader('X-Helvetly-User', 'member-a')
    const query = new URL(request.url, 'http://localhost').searchParams
    if (query.has('digest')) {
      response.end(
        JSON.stringify({
          digest: inventoryMode === 'changed' && inventoryPages ? '0'.repeat(64) : legacyDigest,
        }),
      )
    } else {
      inventoryPages++
      const rows = legacyNumbers.filter((row) => row.id > query.get('after'))
      response.end(
        JSON.stringify({
          data: (inventoryMode === 'omitted' ? rows.slice(1) : rows).slice(0, 100),
        }),
      )
    }
    return
  }
  if (request.url === '/api/v1/documents' && request.method === 'POST') {
    assert.equal(request.headers['x-helvetly-workspace'], 'firm')
    const form = await new Response(request, {
      headers: { 'content-type': request.headers['content-type'] },
    }).formData()
    const file = form.get('file')
    assert.match(file.name, /^[0-9a-f-]+\.[0-9a-f-]+\.json$/)
    uploaded = await file.text()
    response.end(JSON.stringify({ data: { id: 'doc_test' } }))
    return
  }
  if (request.url === '/api/v1/documents/doc_test/content') {
    assert.equal(request.headers['x-helvetly-workspace'], 'firm')
    response.setHeader('ETag', '"' + createHash('sha256').update(uploaded).digest('hex') + '"')
    response.setHeader('X-Helvetly-Workspace', 'firm')
    response.setHeader('X-Helvetly-User', request.headers['x-helvetly-user'] ?? '')
    response.end(uploaded)
    return
  }
  if (request.url === '/api/v1/private-records/firm?resource=invoice-numbering') {
    const [, record, revision] = numberingPath?.split('/').slice(-3) ?? []
    response.end(JSON.stringify({ data: numberingPath ? [{ record, revision }] : [] }))
    return
  }
  if (numberingPath && request.url.startsWith(numberingPath + '/invoice-numbering-grants/')) {
    assert.equal(request.method, 'PUT')
    const member = request.url.split('/').at(-1)
    assert.equal(
      request.headers['x-helvetly-user'],
      member === 'member-b' ? 'member-a' : 'member-b',
    )
    numberingGrants.set(member, Buffer.from(await new Response(request).arrayBuffer()))
    response.writeHead(204).end()
    return
  }
  if (numberingPath && request.url === numberingPath + '/invoice-numbering-grant') {
    response.end(
      Buffer.concat([numberingGrants.get(request.headers['x-helvetly-user']), numberingEnvelope]),
    )
    return
  }
  if (request.url.endsWith('/invoice-settings-grants/member-b')) {
    assert.equal(request.headers['x-helvetly-user'], 'member-a')
    settingsGrant = Buffer.from(await new Response(request).arrayBuffer())
    response.writeHead(204).end()
    return
  }
  if (request.url.endsWith('/invoice-settings-grant')) {
    assert.equal(request.headers['x-helvetly-user'], 'member-b')
    response.end(Buffer.concat([settingsGrant, remoteEnvelope]))
    return
  }
  if (request.url.endsWith('/invoice-grants/member-b')) {
    assert.equal(request.method, 'PUT')
    assert.equal(request.headers['x-helvetly-user'], 'member-a')
    assert.equal(request.headers['x-csrf-token'], 'test')
    const received = Buffer.from(await new Response(request).arrayBuffer())
    assert.equal(received.length, 6432)
    if (!invoiceGrant) {
      invoiceGrant = received
      response.destroy()
      return
    }
    assert.deepEqual(received, invoiceGrant)
    response.writeHead(204).end()
    return
  }
  if (request.url.endsWith('/invoice-grant')) {
    assert.equal(request.headers['x-helvetly-user'], 'member-b')
    response.end(Buffer.concat([invoiceGrant, remoteEnvelope]))
    return
  }
  if (request.url.startsWith('/api/v1/private-records/firm?resource=expenses')) {
    const query = new URL(request.url, 'http://localhost').searchParams
    const cursor = query.get('after_revision') ?? ''
    const rows = [...expenseRows.values()]
      .map((row) => row.context)
      .filter((row) => row.revision > cursor)
    response.end(JSON.stringify({ data: rows.slice(0, 100) }))
    return
  }
  if (request.method === 'GET' && expenseRows.has(request.url)) {
    response.end(expenseRows.get(request.url).bytes)
    return
  }
  if (request.url === '/api/v1/private-records/firm?resource=invoice-settings') {
    response.end(JSON.stringify({ data: [...settingsRoots.values()].map((row) => row.context) }))
    return
  }
  if (request.method === 'GET' && settingsRoots.has(request.url)) {
    response.end(settingsRoots.get(request.url).bytes)
    return
  }
  if (request.method === 'PUT' && request.url.endsWith('/invoice-numbering')) {
    assert.equal(request.headers['x-helvetly-revision-scope'], 'invoice-numbering')
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const received = Buffer.concat(chunks)
    if (numberingEnvelope) {
      assert.deepEqual(received, numberingEnvelope)
      response.writeHead(204).end()
    } else {
      numberingEnvelope = received
      numberingPath = request.url.slice(0, -'/invoice-numbering'.length)
      response.destroy()
    }
    return
  }
  if (request.method === 'GET' && request.url === numberingPath) {
    response.end(numberingEnvelope)
    return
  }
  if (request.url.startsWith('/api/v1/private-records/')) {
    if (request.method === 'PUT' && request.headers['x-csrf-token'] === 'test') {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const received = Buffer.concat(chunks)
      if (!lostResponse) {
        lostResponse = received
        response.destroy()
        return
      }
      if (!remoteEnvelope) assert.deepEqual(received, lostResponse)
      if (request.headers.cookie?.includes('offline=1')) {
        response.writeHead(503).end()
        return
      }
      remoteEnvelope = received
      response.writeHead(201).end()
    } else if (request.method === 'GET' && remoteEnvelope) {
      const copy = Buffer.from(remoteEnvelope)
      if (request.headers.cookie?.includes('tamper=')) {
        tamperedReads.push(request.headers['x-helvetly-user'])
      }
      if (request.headers.cookie?.includes('tamper=signature')) copy[1] ^= 1
      if (request.headers.cookie?.includes('tamper=version')) copy[0] = 1
      response.end(copy)
    } else {
      response.writeHead(403).end()
    }
    return
  }
  if (request.url === '/api/v1/invoice-settings') {
    response.writeHead(200, { 'X-Helvetly-Workspace': 'firm', 'X-Helvetly-User': 'member-a' })
    response.end(JSON.stringify({ data: { footer: ++settingsReads === 1 ? 'before' : 'after' } }))
    return
  }
  if (request.url === '/') return response.end('<html></html>')
  if (
    ![
      '/private-record.worker.mjs',
      '/private-envelope.mjs',
      '/private-response.mjs',
      '/private-expense-csv.mjs',
    ].includes(request.url)
  ) {
    response.writeHead(404).end()
    return
  }
  const source = await readFile(new URL('../packages/ui/src/lib' + request.url, import.meta.url))
  response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    await page.goto('http://127.0.0.1:' + server.address().port)
    const unlock = Array.from(crypto.getRandomValues(new Uint8Array(32)))
    const results = await page.evaluate(async (openUnlock) => {
      const worker = new Worker('/private-record.worker.mjs', { type: 'module' })
      const other = new Worker('/private-record.worker.mjs', { type: 'module' })
      function call(target, data) {
        const channel = new MessageChannel()
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Worker timed out')), 10000)
          channel.port1.addEventListener(
            'message',
            ({ data: workerResult }) => {
              clearTimeout(timer)
              channel.port1.close()
              resolve(workerResult)
            },
            { once: true },
          )
          channel.port1.start()
          target.postMessage(
            {
              user: 'member-a',
              keyFile: new File([Uint8Array.from(openUnlock)], 'unlock'),
              ...data,
            },
            [channel.port2],
          )
        })
      }
      try {
        const context = { workspace: 'firm', record: 'invoice', revision: '1' }
        const { result: envelope } = await call(worker, {
          operation: 'seal',
          context,
          plaintext: Uint8Array.of(42),
        })
        const saved = await call(worker, {
          operation: 'save',
          context,
          plaintext: Uint8Array.of(73),
        })
        if (saved.error) throw new Error(saved.error)
        if (!(await call(other, { operation: 'load', context, user: 'member-b' })).error)
          throw new Error('Another member read the first local revision')
        const second = await call(other, {
          operation: 'save',
          context,
          user: 'member-b',
          plaintext: Uint8Array.of(19),
        })
        if (second.error) throw new Error(second.error)
        const loaded = await call(other, { operation: 'load', context, user: 'member-b' })
        if (new Uint8Array(loaded.result)[0] !== 19) throw new Error('Wrong member-local revision')
        const firstBackup = await call(worker, { operation: 'backup', context })
        if (firstBackup.error || !firstBackup.result.byteLength)
          throw new Error('Missing backup before first sync')
        const remoteContext = {
          workspace: 'firm',
          record: crypto.randomUUID(),
          revision: crypto.randomUUID(),
        }
        document.cookie = 'offline=1; Path=/'
        const pushed = await call(worker, {
          operation: 'push',
          context: remoteContext,
          csrfToken: 'test',
          plaintext: new TextEncoder().encode('private-invoice-description'),
        })
        if (!pushed.error) throw new Error('Expected interrupted push')
        document.cookie = 'offline=; Max-Age=0; Path=/'
        const resumed = new Worker('/private-record.worker.mjs', { type: 'module' })
        try {
          if (
            (
              await call(resumed, {
                operation: 'pendingPushes',
                user: 'member-b',
                context: remoteContext,
              })
            ).result.length ||
            !(
              await call(resumed, {
                operation: 'resumePush',
                user: 'member-b',
                context: remoteContext,
              })
            ).error
          )
            throw new Error('Another member could resume the queue')
          const pending = (
            await call(resumed, { operation: 'pendingPushes', context: { workspace: 'firm' } })
          ).result
          if (
            pending.length !== 1 ||
            pending[0].record !== remoteContext.record ||
            pending[0].revision !== remoteContext.revision
          )
            throw new Error('Missing pending revision')
          const replay = await call(resumed, {
            operation: 'resumePush',
            context: remoteContext,
            csrfToken: 'test',
          })
          if (
            replay.error ||
            (await call(resumed, { operation: 'pendingPushes', context: { workspace: 'firm' } }))
              .result.length
          )
            throw new Error('Replay failed')
        } finally {
          resumed.terminate()
        }
        const sample = new Uint8Array(1_200_000).fill(71)
        const file = new File([sample], 'private-receipt.pdf', {
          type: 'application/pdf',
          lastModified: 123456,
        })
        const storedFile = await call(worker, {
          operation: 'uploadFile',
          context: remoteContext,
          csrfToken: 'test',
          file,
        })
        const downloaded = (
          await call(other, {
            operation: 'downloadFile',
            context: remoteContext,
            documentId: storedFile.result,
          })
        ).result
        if (
          !(downloaded instanceof File) ||
          downloaded.name !== file.name ||
          downloaded.type !== file.type ||
          downloaded.lastModified !== file.lastModified
        )
          throw new Error('Private file metadata mismatch')
        const contents = new Uint8Array(await downloaded.arrayBuffer())
        if (contents.length !== sample.length || !contents.every((byte) => byte === 71))
          throw new Error('Private file mismatch')
        const portalSecret = crypto.getRandomValues(new Uint8Array(32))
        const portalIdentity = (
          await call(other, {
            operation: 'recipient',
            context: remoteContext,
            keyFile: new File([portalSecret], 'unlock'),
            portalAccount: 'recipient-a',
          })
        ).result
        const grant = (
          await call(worker, {
            operation: 'grantFile',
            user: 'member-a',
            context: remoteContext,
            documentId: storedFile.result,
            publicKey: portalIdentity.publicKey,
            expectedFingerprint: portalIdentity.fingerprint,
          })
        ).result
        const encryptedFile = await (
          await fetch('/api/v1/documents/doc_test/content', {
            headers: { 'X-Helvetly-Workspace': 'firm' },
          })
        ).json()
        const openGrant = {
          operation: 'openGrantedFile',
          documentId: storedFile.result,
          context: remoteContext,
          keyFile: new File([portalSecret], 'unlock'),
          portalAccount: 'recipient-a',
          encryptedFile,
          ...grant,
          expectedFingerprint: grant.senderFingerprint,
        }
        if (grant.privateGrant.length !== 8576) throw new Error('Wrong private grant size')
        const wrongVersion = Uint8Array.fromBase64(grant.privateGrant)
        wrongVersion[0] = 1
        for (const invalid of [grant.privateGrant.slice(4), wrongVersion.toBase64()]) {
          if (!(await call(other, { ...openGrant, privateGrant: invalid })).error)
            throw new Error('Accepted malformed portal grant')
        }
        if (!(await call(other, { ...openGrant, documentId: 'doc_other' })).error)
          throw new Error('Accepted grant under another document ID')
        await call(other, { ...openGrant, operation: 'recipient', portalAccount: 'recipient-b' })
        if (!(await call(other, { ...openGrant, portalAccount: 'recipient-b' })).error)
          throw new Error('Another portal login opened the file with the same unlock file')
        const fromPortal = (await call(other, openGrant)).result
        if (
          !(fromPortal instanceof File) ||
          fromPortal.name !== file.name ||
          fromPortal.size !== sample.length ||
          !new Uint8Array(await fromPortal.arrayBuffer()).every((byte) => byte === 71)
        )
          throw new Error('Portal file mismatch')
        if (
          !(
            await call(worker, {
              ...openGrant,
              keyFile: new File([Uint8Array.from(openUnlock)], 'unlock'),
            })
          ).error ||
          !(await call(other, { ...openGrant, expectedFingerprint: new Uint8Array(32) })).error
        )
          throw new Error('Accepted an unauthorized portal read')
        const pulled = await call(other, { operation: 'pull', context: remoteContext })
        if (new TextDecoder().decode(pulled.result) !== 'private-invoice-description')
          throw new Error('Remote round trip failed')
        for (const mutation of ['signature', 'version']) {
          document.cookie = 'tamper=' + mutation + '; Path=/'
          const rejected = await call(other, { operation: 'pull', context: remoteContext })
          if (!rejected.error) throw new Error('Accepted modified signed record')
        }
        document.cookie = 'tamper=; Max-Age=0; Path=/'
        const receiverContext = { ...context, workspace: 'recipient-workspace' }
        const receiver = (await call(other, { operation: 'recipient', context: receiverContext }))
          .result
        const sender = (await call(worker, { operation: 'recipient', context })).result
        const share = {
          operation: 'share',
          context: receiverContext,
          publicKey: receiver.publicKey,
          expectedFingerprint: receiver.fingerprint,
          plaintext: Uint8Array.of(7, 0, 255),
        }
        const shared = (await call(worker, share)).result
        const sharedRequest = {
          operation: 'openShared',
          context: receiverContext,
          envelope: shared,
        }
        const received = await call(other, sharedRequest)
        const request = { operation: 'open', context, envelope }
        const opened = await call(worker, request)
        return {
          portal: {
            documentId: storedFile.result,
            privateGrant: grant.privateGrant,
            senderFingerprint: Array.from(new Uint8Array(grant.senderFingerprint)),
            name: file.name,
            size: file.size,
            sha256: new Uint8Array(await crypto.subtle.digest('SHA-256', sample)).toHex(),
            secret: Array.from(portalSecret),
            fingerprint: Array.from(new Uint8Array(portalIdentity.fingerprint)),
            backup: Array.from(
              new Uint8Array(
                (
                  await call(other, {
                    operation: 'backup',
                    context: remoteContext,
                    portalAccount: 'recipient-a',
                    user: 'recipient-a',
                    keyFile: new File([portalSecret], 'unlock'),
                  })
                ).result,
              ),
            ),
          },
          backup: Array.from(new Uint8Array(firstBackup.result)),
          remoteContext,
          received: Array.from(new Uint8Array(received.result)),
          wrongRecipient: await call(worker, {
            operation: 'open',
            context: receiverContext,
            envelope: shared,
          }),
          substituted: await call(worker, { ...share, publicKey: sender.publicKey }),
          locked: await call(other, { operation: 'load', context, keyFile: undefined }),
          otherIdentity: await call(other, {
            operation: 'load',
            context,
            keyFile: new File([crypto.getRandomValues(new Uint8Array(32))], 'unlock'),
          }),
          overwrite: await call(worker, {
            operation: 'save',
            context,
            plaintext: Uint8Array.of(9),
          }),
          bytes: Array.from(new Uint8Array(opened.result)),
          fields: Object.keys(envelope).toSorted(),
          other: await call(other, request),
          export: await call(worker, { operation: 'export' }),
        }
      } finally {
        worker.terminate()
        other.terminate()
      }
    }, unlock)
    assert.deepEqual(Object.keys(JSON.parse(uploaded)), ['record', 'revision', 'envelope'])
    assert.ok(!uploaded.includes('private-receipt.pdf') && !uploaded.includes('application/pdf'))
    assert.ok(results.locked.error)
    assert.ok(results.otherIdentity.error)
    assert.equal(remoteEnvelope.length, 4426 + Buffer.byteLength('private-invoice-description'))
    assert.equal(remoteEnvelope.includes('private-invoice-description'), false)
    assert.deepEqual(results.received, [7, 0, 255])
    assert.ok(results.wrongRecipient.error)
    assert.ok(results.substituted.error)
    assert.ok(results.overwrite.error)
    assert.deepEqual(results.bytes, [42])
    assert.deepEqual(results.fields, ['ciphertext', 'encapsulation', 'iv'])
    assert.ok(results.other.error)
    assert.ok(results.export.error)
    const restoredProfile = await browser.newContext()
    try {
      const recovery = await restoredProfile.newPage()
      await recovery.goto(page.url())
      const recovered = await recovery.evaluate(
        async ({ unlock: backupUnlock, backup, context, portal }) => {
          const worker = new Worker('/private-record.worker.mjs', { type: 'module' })
          async function call(data) {
            const channel = new MessageChannel()
            try {
              return await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Recovery timed out')), 10000)
                channel.port1.addEventListener(
                  'message',
                  (event) => {
                    clearTimeout(timer)
                    resolve(event.data)
                  },
                  { once: true },
                )
                channel.port1.start()
                worker.postMessage(
                  {
                    context,
                    user: 'member-a',
                    keyFile: new File([Uint8Array.from(backupUnlock)], 'unlock'),
                    ...data,
                  },
                  [channel.port2],
                )
              })
            } finally {
              channel.port1.close()
            }
          }
          try {
            const portalRequest = {
              operation: 'restore',
              backup: Uint8Array.from(portal.backup),
              keyFile: new File([Uint8Array.from(portal.secret)], 'unlock'),
            }
            if (
              !(await call({ ...portalRequest, portalAccount: 'recipient-b', user: 'recipient-b' }))
                .error
            )
              throw new Error('Restored another portal identity')
            const account = { portalAccount: 'recipient-a', user: 'recipient-a' }
            if ((await call({ ...portalRequest, ...account })).error)
              throw new Error('Portal restore failed')
            const identity = await call({
              ...account,
              operation: 'recipient',
              keyFile: portalRequest.keyFile,
            })
            if (
              new Uint8Array(identity.result.fingerprint).toString() !==
              portal.fingerprint.toString()
            )
              throw new Error('Portal recipient changed after restore')
            const response = await fetch('/api/v1/documents/' + portal.documentId + '/content', {
              headers: { 'X-Helvetly-Workspace': context.workspace },
            })
            if (!response.ok) throw new Error('Encrypted portal document unavailable')
            const opened = await call({
              ...account,
              operation: 'openGrantedFile',
              keyFile: portalRequest.keyFile,
              documentId: portal.documentId,
              encryptedFile: await response.json(),
              privateGrant: portal.privateGrant,
              expectedFingerprint: Uint8Array.from(portal.senderFingerprint),
            })
            const file = opened.result
            if (
              !(file instanceof File) ||
              file.name !== portal.name ||
              file.size !== portal.size ||
              new Uint8Array(
                await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
              ).toHex() !== portal.sha256
            )
              throw new Error('Restored portal identity failed to recover original document')
            const bytes = Uint8Array.from(backup)
            const damaged = bytes.slice()
            damaged[damaged.length - 1] ^= 1
            if (!(await call({ operation: 'pull' })).error)
              throw new Error('Opened a revision before key recovery')
            const db = await new Promise((resolve, reject) => {
              const open = indexedDB.open('helvetly-private-record-experiment')
              open.addEventListener('success', () => resolve(open.result), { once: true })
              open.addEventListener('error', () => reject(open.error), { once: true })
            })
            const keyCount = () =>
              new Promise((resolve, reject) => {
                const count = db.transaction('keys').objectStore('keys').count()
                count.addEventListener('success', () => resolve(count.result), { once: true })
                count.addEventListener('error', () => reject(count.error), { once: true })
              })
            const before = await keyCount()
            for (const request of [
              { operation: 'restore', user: 'member-b', backup: bytes },
              { operation: 'restore', backup: damaged },
              {
                operation: 'restore',
                backup: bytes,
                keyFile: new File([crypto.getRandomValues(new Uint8Array(32))], 'unlock'),
              },
              {
                operation: 'restore',
                backup: bytes,
                context: { ...context, workspace: 'elsewhere' },
              },
            ])
              if (!(await call(request)).error) throw new Error('Unexpected recovery success')
            if ((await keyCount()) !== before)
              throw new Error('Rejected restore left keys in IndexedDB')
            db.close()
            if ((await call({ operation: 'restore', backup: bytes })).error)
              throw new Error('Recovery failed')
            if ((await call({ operation: 'restore', backup: bytes })).error)
              throw new Error('Repeated recovery failed')
            return new TextDecoder().decode((await call({ operation: 'pull' })).result)
          } finally {
            worker.terminate()
          }
        },
        { unlock, backup: results.backup, context: results.remoteContext, portal: results.portal },
      )
      assert.equal(recovered, 'private-invoice-description')
    } finally {
      await restoredProfile.close()
    }
    await page.reload()
    const persisted = await page.evaluate(
      (restoreUnlock) =>
        new Promise((resolve, reject) => {
          const worker = new Worker('/private-record.worker.mjs', { type: 'module' })
          const channel = new MessageChannel()
          const timer = setTimeout(() => reject(new Error('Reload timed out')), 10000)
          channel.port1.addEventListener(
            'message',
            ({ data }) => {
              clearTimeout(timer)
              worker.terminate()
              channel.port1.close()
              resolve(Array.from(new Uint8Array(data.result)))
            },
            { once: true },
          )
          channel.port1.start()
          worker.postMessage(
            {
              operation: 'load',
              user: 'member-a',
              keyFile: new File([Uint8Array.from(restoreUnlock)], 'unlock'),
              context: { workspace: 'firm', record: 'invoice', revision: '1' },
            },
            [channel.port2],
          )
        }),
      unlock,
    )
    assert.deepEqual(persisted, [73])
    const recipientPage = await browser.newPage()
    await recipientPage.goto(page.url())
    const context = {
      workspace: 'firm',
      record: crypto.randomUUID(),
      revision: crypto.randomUUID(),
    }
    async function invoke(profile, user, secret, operation, input = {}) {
      return profile.evaluate(
        async ({
          user: reviewMember,
          secret: reviewUnlock,
          operation: reviewOperation,
          input: reviewInput,
          context: reviewContext,
        }) => {
          const worker = new Worker('/private-record.worker.mjs', { type: 'module' })
          const channel = new MessageChannel()
          try {
            const reply = new Promise((resolve, reject) => {
              worker.addEventListener('error', reject, { once: true })
              channel.port1.addEventListener('message', ({ data }) => resolve(data), { once: true })
              channel.port1.start()
              channel.port1.addEventListener('messageerror', reject, { once: true })
            })
            for (const field of [
              'publicKey',
              'expectedFingerprint',
              'plaintext',
              'backup',
              'rootPublicKey',
              'rootFingerprint',
              'recipientFingerprint',
            ]) {
              if (reviewInput[field])
                reviewInput[field] = Uint8Array.from(reviewInput[field]).buffer
            }
            worker.postMessage(
              {
                operation: reviewOperation,
                context: reviewContext,
                user: reviewMember,
                keyFile: new File([Uint8Array.from(reviewUnlock)], 'unlock'),
                csrfToken: 'test',
                ...reviewInput,
              },
              [channel.port2],
            )
            const { result, error } = await reply
            if (error) return { error }
            if (result instanceof ArrayBuffer) return Array.from(new Uint8Array(result))
            if (result && typeof result === 'object')
              return Object.fromEntries(
                Object.entries(result).map(([k, v]) => [
                  k,
                  v instanceof ArrayBuffer ? Array.from(new Uint8Array(v)) : v,
                ]),
              )
            return result
          } finally {
            worker.terminate()
            channel.port1.close()
          }
        },
        { user, secret, operation, input, context },
      )
    }
    const memberSecret = Array.from(crypto.getRandomValues(new Uint8Array(32)))
    const owner = (op, input) => invoke(page, 'member-a', unlock, op, input)
    const member = (op, input) => invoke(recipientPage, 'member-b', memberSecret, op, input)
    assert.deepEqual(await owner('verifyLegacyInvoiceNumbers'), {
      count: 101,
      digest: legacyDigest,
    })
    assert.equal(inventoryPages, 2)
    for (inventoryMode of ['omitted', 'changed']) {
      inventoryPages = 0
      assert.ok((await owner('verifyLegacyInvoiceNumbers')).error)
    }
    const numbering = {
      workspace: 'firm',
      record: crypto.randomUUID(),
      revision: crypto.randomUUID(),
    }
    assert.equal(await owner('initializeInvoiceNumbering', { context: numbering }), true)
    inventoryMode = 'stable'
    assert.deepEqual(await owner('reserveLegacyInvoiceNumbers', { context: numbering }), {
      count: 101,
      digest: legacyDigest,
    })
    assert.equal(new Set(reservedNumbers).size, 101)
    assert.deepEqual(reservedNumbers, reservedNumbers.toSorted())
    assert.deepEqual(await owner('cutoverInvoiceNumbers', { context: numbering }), {
      count: 101,
      digest: legacyDigest,
    })
    for (inventoryMode of ['changeOnWrite', 'wrongUser']) {
      inventoryPages = 0
      assert.ok((await owner('reserveLegacyInvoiceNumbers', { context: numbering })).error)
    }
    const recoveredPage = await browser.newPage()
    try {
      await recoveredPage.goto(page.url())
      const restore = (operation, input) =>
        invoke(recoveredPage, 'member-a', unlock, operation, input)
      assert.ok((await restore('findInvoiceNumbering', { context: numbering })).error)
      assert.ok(!(await restore('restore', { context: numbering, backup: results.backup }))?.error)
      assert.deepEqual(
        await restore('findInvoiceNumbering', { context: { workspace: 'firm' } }),
        numbering,
      )
    } finally {
      await recoveredPage.close()
    }
    const tagInput = { context: numbering, number: '2026/001' }
    const tag = await owner('ownerInvoiceNumberTag', tagInput)
    assert.equal(Object.keys(tag).length, 32)
    assert.deepEqual(await owner('ownerInvoiceNumberTag', tagInput), tag)
    assert.ok((await owner('pull', { context: numbering })).error)
    const checkpoint = {
      workspace: 'firm',
      record: crypto.randomUUID(),
      revision: crypto.randomUUID(),
    }
    for (const root of [checkpoint, { ...checkpoint, record: crypto.randomUUID() }]) {
      await owner('push', {
        context: root,
        plaintext: Array.from(
          new TextEncoder().encode(
            JSON.stringify({
              type: 'invoice-settings',
              version: 2,
              settings: {},
              logo: [],
            }),
          ),
        ),
      })
      settingsRoots.set('/api/v1/private-records/firm/' + root.record + '/' + root.revision, {
        context: root,
        bytes: remoteEnvelope,
      })
      const found = await owner('findInvoiceSettings', { checkpoint })
      if (root === checkpoint) assert.ok(found && !found.error)
      else assert.ok(found.error)
    }
    for (let i = 1; i <= 101; i++) {
      const revision = '00000000-0000-4000-8000-' + String(i).padStart(12, '0')
      const address = { ...context, revision }
      const expense = { id: 'expense-' + i, supplier_name: 'Supplier ' + i }
      assert.equal(
        await owner('push', {
          context: address,
          copyScope: 'expenses',
          plaintext: Array.from(
            new TextEncoder().encode(JSON.stringify({ type: 'expense', version: 2, expense })),
          ),
        }),
        undefined,
      )
      expenseRows.set('/api/v1/private-records/firm/' + address.record + '/' + revision, {
        context: address,
        bytes: remoteEnvelope,
      })
    }
    const firstExpenses = await owner('listExpenseSnapshotPage')
    assert.equal(firstExpenses.items.length, 100)
    assert.equal(firstExpenses.items.at(-1).label, 'Supplier 100')
    const lastExpenses = await owner('listExpenseSnapshotPage', { after: firstExpenses.after })
    assert.deepEqual(
      lastExpenses.items.map((row) => row.label),
      ['Supplier 101'],
    )
    assert.equal(lastExpenses.after, null)
    const beforeSettingsCopy = remoteEnvelope
    assert.ok((await owner('copyInvoiceSettings', {})).error)
    assert.equal(settingsReads, 2)
    assert.equal(remoteEnvelope, beforeSettingsCopy)
    const plaintext = Array.from(new TextEncoder().encode('CHF 1081'))
    assert.equal(await owner('push', { plaintext }), undefined)
    const recipient = await member('recipient')
    const sharedNumbering = await owner('grantNumberingRevision', {
      context: numbering,
      member: 'member-b',
      publicKey: recipient.publicKey,
      expectedFingerprint: recipient.fingerprint,
    })
    assert.equal(sharedNumbering.senderFingerprint.length, 32)
    const memberTagInput = {
      ...tagInput,
      issueDate: '2026-02-01',
      closedMonths: [],
      author: 'member-a',
      expectedFingerprint: sharedNumbering.senderFingerprint,
    }
    assert.deepEqual(await member('openGrantedNumberTag', memberTagInput), tag)
    assert.ok(
      (
        await member('openGrantedNumberTag', {
          ...memberTagInput,
          expectedFingerprint: Array(32).fill(0),
        })
      ).error,
    )
    for (const [number, used] of [
      ['FÄ/0', true],
      ['unused', false],
    ]) {
      assert.equal(await owner('checkPrivateInvoiceNumber', { ...tagInput, number }), used)
      assert.equal(await member('checkPrivateInvoiceNumber', { ...memberTagInput, number }), used)
    }
    const counters = await owner('initializeCounterState', { context: numbering })
    assert.equal(counters.revision, '1')
    currentCounter = counters
    async function numberingDraft(profile, issue_date, kind = 'invoice', credited_invoice) {
      const draft = {
        workspace: 'firm',
        record: crypto.randomUUID(),
        revision: crypto.randomUUID(),
      }
      const invoice = {
        id: draft.record,
        status: 'draft',
        lines: [],
        issue_date,
        kind,
        credited_invoice,
      }
      const prior = remoteEnvelope
      assert.equal(
        await profile('push', {
          context: draft,
          plaintext: Array.from(
            new TextEncoder().encode(
              JSON.stringify({ type: 'invoice-draft', version: 1, invoice }),
            ),
          ),
        }),
        undefined,
      )
      settingsRoots.set('/api/v1/private-records/firm/' + draft.record + '/' + draft.revision, {
        bytes: remoteEnvelope,
      })
      remoteEnvelope = prior
      return { draft, invoiceId: invoice.id }
    }
    const openDraft = await numberingDraft(member, '2026-02-01')
    const closedDraft = await numberingDraft(member, '2026-01-31')
    const fromAPI = await member('openGrantedCounterAdvance', {
      ...memberTagInput,
      ...openDraft,
      series: 'invoice',
      year: 0,
    })
    assert.deepEqual(fromAPI.closedMonths, ['2026-01'])
    for (const [kind, series] of [
      ['prepayment', 'invoice'],
      ['corrected', 'invoice'],
      ['proforma', 'proforma'],
      ['self_billed', 'self_billed'],
    ]) {
      const input = await numberingDraft(member, '2026-02-01', kind)
      const result = await member('openGrantedCounterAdvance', {
        ...memberTagInput,
        ...input,
        series: 'credit_note',
        year: 0,
      })
      assert.equal(result.series, series)
    }
    for (const [kind, expectedSeries] of [
      ['invoice', 'credit_note'],
      ['self_billed', 'self_billed'],
    ]) {
      const creditedSnapshot = {
        workspace: 'firm',
        record: crypto.randomUUID(),
        revision: crypto.randomUUID(),
      }
      const previous = remoteEnvelope
      const original = { id: creditedSnapshot.record, number: 'original-1', status: 'open', kind }
      assert.equal(
        await member('push', {
          context: creditedSnapshot,
          plaintext: Array.from(
            new TextEncoder().encode(
              JSON.stringify({ type: 'issued-invoice', version: 2, invoice: original }),
            ),
          ),
        }),
        undefined,
      )
      settingsRoots.set(
        '/api/v1/private-records/firm/' + creditedSnapshot.record + '/' + creditedSnapshot.revision,
        { bytes: remoteEnvelope },
      )
      remoteEnvelope = previous
      const credit = await numberingDraft(member, '2026-02-01', 'credit_note', {
        id: original.id,
        number: original.number,
      })
      const creditInput = { ...memberTagInput, ...credit, year: 0 }
      assert.ok((await member('openGrantedCounterAdvance', creditInput)).error)
      assert.equal(
        (await member('openGrantedCounterAdvance', { ...creditInput, creditedSnapshot })).series,
        expectedSeries,
      )
    }

    assert.ok(
      (
        await member('openGrantedCounterAdvance', {
          ...memberTagInput,
          ...openDraft,
          series: 'invoice',
          year: 0,
          ...closedDraft,
          issueDate: '2026-02-01',
        })
      ).error,
    )
    assert.equal(
      (await member('openGrantedCounterAdvance', { ...memberTagInput, ...openDraft, year: 2025 }))
        .sequence,
      fromAPI.sequence,
    )
    assert.equal(fromAPI.sequence, '9007199254740994')
    currentCounter = { ...counters, revision: '2' }
    assert.ok(
      (
        await member('openGrantedCounterAdvance', {
          ...memberTagInput,
          ...openDraft,
          series: 'invoice',
          year: 0,
        })
      ).error,
    )
    currentCounter = { ...fromAPI, annual: true }
    const nextCounter = await owner('advanceCounterState', {
      ...tagInput,
      ...(await numberingDraft(owner, '2026-02-01')),
      series: 'invoice',
      year: 2026,
    })
    assert.equal(nextCounter.sequence, '1')
    const third = await browser.newPage()
    try {
      await third.goto(page.url())
      const thirdSecret = Array.from(crypto.getRandomValues(new Uint8Array(32)))
      const next = (op, input) => invoke(third, 'member-c', thirdSecret, op, input)
      const nextIdentity = await next('recipient')
      const forwarded = await member('forwardInvoiceNumbering', {
        ...memberTagInput,
        member: 'member-c',
        publicKey: nextIdentity.publicKey,
        recipientFingerprint: nextIdentity.fingerprint,
      })
      assert.equal(forwarded.senderFingerprint?.length, 32, JSON.stringify(forwarded))
      const nextInput = {
        ...tagInput,
        author: 'member-b',
        expectedFingerprint: forwarded.senderFingerprint,
        rootPublicKey: sharedNumbering.rootPublicKey,
        rootFingerprint: sharedNumbering.senderFingerprint,
      }
      assert.deepEqual(await next('openGrantedNumberTag', nextInput), tag)
      assert.ok(
        (await next('openGrantedNumberTag', { ...nextInput, rootFingerprint: Array(32).fill(0) }))
          .error,
      )
    } finally {
      await third.close()
    }
    const substituted = await owner('recipient')
    assert.notDeepEqual(substituted.publicKey, recipient.publicKey)
    const rejected = await owner('grantInvoiceRevision', {
      member: 'member-b',
      publicKey: substituted.publicKey,
      expectedFingerprint: recipient.fingerprint,
    })
    assert.ok(rejected.error)
    assert.equal(invoiceGrant, undefined)
    const grant = await owner('grantInvoiceRevision', {
      member: 'member-b',
      publicKey: recipient.publicKey,
      expectedFingerprint: recipient.fingerprint,
    })
    assert.equal(grant.senderFingerprint.length, 32)
    assert.deepEqual(
      await member('openGrantedInvoiceRevision', {
        author: 'member-a',
        expectedFingerprint: grant.senderFingerprint,
      }),
      plaintext,
    )
    assert.ok(
      (
        await member('openGrantedInvoiceRevision', {
          author: 'member-a',
          expectedFingerprint: Array(32).fill(0),
        })
      ).error,
    )
    const settingsText = Array.from(
      new TextEncoder().encode(JSON.stringify({ footer: 'Shared footer' })),
    )
    const settingsContext = { ...context, record: crypto.randomUUID() }
    await owner('push', {
      context: settingsContext,
      plaintext: settingsText,
      copyScope: 'invoice-settings',
    })
    const sharedSettings = await owner('grantSettingsRevision', {
      context: settingsContext,
      member: 'member-b',
      publicKey: recipient.publicKey,
      expectedFingerprint: recipient.fingerprint,
    })
    assert.deepEqual(
      await member('openGrantedSettingsRevision', {
        context: settingsContext,
        author: 'member-a',
        expectedFingerprint: sharedSettings.senderFingerprint,
      }),
      settingsText,
    )
    await recipientPage.close()
    const keyShapes = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('helvetly-private-record-experiment')
        request.addEventListener('success', () => resolve(request.result), { once: true })
        request.addEventListener('error', () => reject(request.error), { once: true })
      })
      try {
        const rows = await new Promise((resolve, reject) => {
          const request = db.transaction('keys').objectStore('keys').getAll()
          request.addEventListener('success', () => resolve(request.result), { once: true })
          request.addEventListener('error', () => reject(request.error), { once: true })
        })
        return rows.map((row) => ({
          fields: Object.keys(row).toSorted(),
          encryptedBytes: row.wrapped instanceof ArrayBuffer && row.wrapped.byteLength > 16,
        }))
      } finally {
        db.close()
      }
    })
    assert.deepEqual(tamperedReads, ['member-a', 'member-a'])
    assert.ok(keyShapes.length >= 2)
    for (const row of keyShapes)
      assert.deepEqual(row, { fields: ['iv', 'spki', 'wrapped'], encryptedBytes: true })
  } finally {
    await browser.close()
  }
} finally {
  server.close()
}

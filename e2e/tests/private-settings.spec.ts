import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { runSequentially, expect, join, object, signIn, test, text } from './fixtures'

async function runNumberingWorker({
  workerURL,
  message,
  bytes,
}: {
  workerURL: string
  message: Record<string, unknown>
  bytes: number[]
}) {
  const worker = new Worker(workerURL)
  const channel = new MessageChannel()
  try {
    return await new Promise((resolve, reject) => {
      worker.addEventListener('error', (event) => reject(new Error(event.message)), { once: true })
      channel.port1.addEventListener(
        'message',
        (event) => {
          if (event.data.error) return reject(new Error(event.data.error))
          const result = event.data.result
          if (message.operation === 'signInvoiceReview') {
            return resolve({
              opening: result.opening,
              commitment: result.commitment,
              signature: Array.from(new Uint8Array(result.signature)),
              publicKey: Array.from(new Uint8Array(result.publicKey)),
            })
          }
          resolve(result)
        },
        { once: true },
      )
      channel.port1.start()
      if (Array.isArray(message.publicKey)) message.publicKey = Uint8Array.from(message.publicKey)
      if (Array.isArray(message.signature)) message.signature = Uint8Array.from(message.signature)
      worker.postMessage(
        { ...message, keyFile: new File([Uint8Array.from(bytes)], 'unlock.key') },
        [channel.port2],
      )
    })
  } finally {
    channel.port1.close()
    worker.terminate()
  }
}

test('two profiles with restored keys initialize one private settings revision', async ({
  api,
  page,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  const workspaceName = 'Private restore ' + randomBytes(8).toString('hex')
  const created = await api.write('/workspaces', { name: workspaceName, timezone: 'Europe/Zurich' })
  await expect(created).toBeOK()
  api.csrf = (await created.json()).csrf_token
  await api.settings()
  await api.finishOnboarding()
  const logo = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAA5UlEQVR42u3PhUECAAAAQea0u7u727d7BJDuThHGcgQX+NvgAj10e+n20emnM8DvIL9DtIdpj/Azys8YrXFaEzQnaU7RmKYxQ32W+hy1eWoLVBepLlFZprJCeZXyGqV1ShsUNyluUdimsEN+l/weuX1yB2QPyR6ROSZzQvqU9Bmpc1IXJC9JXpG4JnFD/JY4xO6I3RN9IPpI5InIM+EXwq98v/H9TuiD0CfBL4IBAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwMB/gT+jseGWU2gTOAAAAABJRU5ErkJggg==',
    'base64',
  )
  await expect(
    await api.request.put('/api/v1/invoice-settings/logo', {
      headers: { 'X-CSRF-Token': api.csrf },
      multipart: { file: { name: 'logo.png', mimeType: 'image/png', buffer: logo } },
    }),
  ).toBeOK()
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  await page.goto('/expenses/snapshot/')
  const identity = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Recipient public key' }) })
  await identity.locator('summary').click()
  await identity.getByLabel('Unlock file').setInputFiles(key)
  await expect(identity.locator('input[readonly]').first()).not.toHaveValue('')
  const backup = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Encrypted key backup' }) })
  await backup.locator('summary').click()
  await backup.getByLabel('Unlock file').setInputFiles(key)
  const download = page.waitForEvent('download')
  await backup.getByRole('button', { name: 'Download' }).click()
  const bytes = await readFile((await (await download).path())!)
  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  const ready = Promise.withResolvers<void>()
  const writes: string[] = []
  const statuses: number[] = []
  try {
    const other = await fresh.newPage()
    await other.goto('/expenses/snapshot/')
    const recovery = other
      .locator('details')
      .filter({ has: other.locator('summary', { hasText: 'Encrypted key backup' }) })
    await recovery.locator('summary').click()
    await recovery.getByLabel('Unlock file').setInputFiles(key)
    await recovery
      .getByLabel('Encrypted key backup', { exact: true })
      .setInputFiles({ ...key, buffer: bytes })
    await recovery.getByRole('button', { name: 'Restore' }).click()
    await expect(recovery.getByRole('status')).toHaveText('Done')
    const profiles = [page, other]
    await runSequentially(profiles, async (profile) => {
      await profile.goto('/settings/documents/?privateTexts=1')
      await profile.context().route('**/api/v1/private-records/**', async (route) => {
        if (route.request().method() !== 'PUT') return route.continue()
        writes.push(route.request().url())
        if (writes.length === 2) ready.resolve()
        await ready.promise
        const response = await route.fetch()
        statuses.push(response.status())
        await route.fulfill({ response })
      })
    })
    await Promise.all(
      profiles.map((profile) => profile.getByLabel(/Select your unlock file/).setInputFiles(key)),
    )
    await Promise.all(
      profiles.map(
        async (profile) => await expect(profile.locator('textarea').first()).toBeVisible(),
      ),
    )
    expect(writes).toHaveLength(4)
    expect(new Set(writes).size).toBe(2)
    expect(statuses.toSorted()).toEqual([201, 201, 409, 409])
    await runSequentially(profiles, async (profile) => {
      await profile.getByRole('button', { name: 'Set up or unlock private numbering' }).click()
      await expect(profile.getByText('Private numbering is ready')).toBeVisible()
    })
    expect(writes.filter((url) => url.endsWith('/invoice-numbering'))).toHaveLength(1)
    const legacyClient = await api.client()
    const pendingDraft = await api.draft(legacyClient, { reference: 'Before private numbering' })
    const legacyDraft = await api.draft(legacyClient, {
      issue_date: '2025-01-15',
      due_date: '2025-02-15',
    })
    await api.save('/invoices/' + text(legacyDraft.id) + '/issue')
    const workerStarted = page.waitForEvent('worker')
    await runSequentially(profiles, async (profile) => {
      const reserved = profile.waitForResponse(
        (response) =>
          response.request().method() === 'PUT' && response.url().endsWith('/invoice-numbers'),
      )
      await profile.getByRole('button', { name: 'Reserve historical invoice numbers' }).click()
      const response = await reserved
      expect(response.status()).toBe(204)
      expect(response.request().postDataBuffer()).toHaveLength(32)
      await expect(profile.getByText('Historical invoices processed: 1.')).toBeVisible()
    })
    const numberingURL = writes.find((url) => url.endsWith('/invoice-numbering'))!
    const [workspace, record, revision] = new URL(numberingURL).pathname.split('/').slice(-4)
    if (!workspace || !record || !revision) throw new Error('Missing private numbering address')
    const ownerSession = await (await api.request.get('/api/v1/session')).json()
    const cutover = await page.evaluate(runNumberingWorker, {
      workerURL: (await workerStarted).url(),
      message: {
        operation: 'cutoverInvoiceNumbers',
        context: { workspace, record, revision },
        user: ownerSession.user.id,
        csrfToken: api.csrf,
      },
      bytes: Array.from(key.buffer),
    })
    expect(cutover).toMatchObject({ count: 1 })
    const pendingPath = '/invoices/' + text(pendingDraft.id)
    const refused = await api.write(pendingPath, { reference: 'After private numbering' }, 'PATCH')
    expect(refused.status()).toBe(409)
    expect(object((await refused.json()).error).code).toBe('private_invoice_required')
    expect((await api.read(pendingPath)).reference).toBe('Before private numbering')
    const footer = 'Private footer ' + randomBytes(8).toString('hex')
    await page.getByRole('textbox', { name: 'Footer', exact: true }).fill(footer)
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && response.url().includes('/private-records/'),
    )
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    expect((await saved).status()).toBe(201)
    await other.locator('textarea').first().fill('Concurrent local edit')
    await other.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(other.getByRole('textbox', { name: 'Footer', exact: true })).toHaveValue(footer)
    const listing = '**/private-records/*?resource=invoice-settings'
    const latestRevision = new URL((await saved).url()).pathname.split('/').at(-1)
    await fresh.route(listing, async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      const data = body.data.filter((row: { revision: string }) => row.revision !== latestRevision)
      expect(data.length).toBe(body.data.length - 1)
      await route.fulfill({ response, json: { ...body, data } })
    })
    await other.reload()
    await other.getByLabel(/Select your unlock file/).setInputFiles(key)
    await expect(other.getByRole('alert')).toBeVisible()
    await expect(other.getByRole('textbox', { name: 'Footer', exact: true })).toHaveCount(0)
    await fresh.unroute(listing)
    await other.reload()
    await other.getByLabel(/Select your unlock file/).setInputFiles(key)
    await expect(other.getByRole('textbox', { name: 'Footer', exact: true })).toHaveValue(footer)
    expect((await api.read('/invoice-settings')).footer).not.toBe(footer)
    await fresh.route('**/api/v1/invoice-settings**', (route) => route.abort())
    await other.reload()
    await other.getByLabel(/Select your unlock file/).setInputFiles(key)
    await expect(other.getByRole('textbox', { name: 'Footer', exact: true })).toHaveValue(footer)
    const restoredLogo = other.getByRole('img', { name: 'Document logo' })
    await expect(restoredLogo).toHaveAttribute('src', /^blob:/)
    const restoredBytes = await restoredLogo.evaluate(async (image) =>
      Array.from(
        new Uint8Array(await (await fetch((image as HTMLImageElement).src)).arrayBuffer()),
      ),
    )
    expect(Buffer.from(restoredBytes)).toEqual(logo)
    await other.goto('/expenses/snapshot/')
    await recovery.locator('summary').click()
    await recovery.getByLabel('Unlock file').setInputFiles(key)
    const updatedDownload = other.waitForEvent('download')
    await recovery.getByRole('button', { name: 'Download' }).click()
    const updatedBackup = await readFile((await (await updatedDownload).path())!)
    expect(updatedBackup[0]).toBe(3)
    expect(updatedBackup.includes(latestRevision!)).toBe(false)
    const clean = await browser.newContext({
      baseURL,
      storageState: { cookies: await fresh.cookies(), origins: [] },
    })
    try {
      const restored = await clean.newPage()
      await restored.goto('/expenses/snapshot/')
      const card = restored
        .locator('details')
        .filter({ has: restored.locator('summary', { hasText: 'Encrypted key backup' }) })
      await card.locator('summary').click()
      await card.getByLabel('Unlock file').setInputFiles(key)
      await card
        .getByLabel('Encrypted key backup', { exact: true })
        .setInputFiles({ ...key, buffer: updatedBackup })
      await card.getByRole('button', { name: 'Restore' }).click()
      await expect(card.getByRole('status')).toHaveText('Done')
      await clean.route(listing, async (route) => {
        const response = await route.fetch()
        const body = await response.json()
        await route.fulfill({
          response,
          json: {
            ...body,
            data: body.data.filter((row: { revision: string }) => row.revision !== latestRevision),
          },
        })
      })
      await restored.goto('/settings/documents/?privateTexts=1')
      await restored.getByLabel(/Select your unlock file/).setInputFiles(key)
      await expect(restored.getByRole('alert')).toBeVisible()
      await expect(restored.getByRole('textbox', { name: 'Footer', exact: true })).toHaveCount(0)
    } finally {
      await clean.close()
    }
    const reader = await join(api, browser, baseURL, 'Settings reader')
    try {
      await expect(
        await api.write(
          '/members/' + reader.id,
          { role: 'member', scopes: ['read:invoice-settings'] },
          'PATCH',
        ),
      ).toBeOK()
      await reader.page.goto('/settings/documents/?privateTexts=1')
      const recipient = reader.page
        .locator('details')
        .filter({ has: reader.page.getByText('Recipient public key', { exact: true }) })
      await recipient.locator('summary').click()
      const readerKey = { ...key, buffer: randomBytes(32) }
      await recipient.getByLabel('Unlock file').setInputFiles(readerKey)
      const readerReviewFingerprint = await recipient
        .getByLabel(/Review signing key fingerprint/)
        .inputValue()
      const share = page
        .locator('details')
        .filter({ has: page.locator('summary', { hasText: 'Share invoice settings' }) })
      await share.locator('summary').click()
      await share
        .getByLabel('Recipient public key')
        .fill(await recipient.getByLabel('Recipient public key', { exact: true }).inputValue())
      await share
        .getByLabel(/Recipient fingerprint/)
        .fill(await recipient.getByLabel(/Confirm this fingerprint/).inputValue())
      await share.getByLabel('Unlock file').setInputFiles(key)
      await share.getByRole('button', { name: 'Share', exact: true }).click()
      await reader.page.goto(await share.getByLabel('Shared settings link').inputValue())
      const open = reader.page
        .locator('form')
        .filter({ has: reader.page.getByLabel(/Sender fingerprint confirmed/) })
      await open
        .getByLabel(/Sender fingerprint confirmed/)
        .fill(await share.getByLabel(/Give this fingerprint/).inputValue())
      await open.getByLabel('Unlock file').setInputFiles(readerKey)
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.locator('pre')).toContainText(footer)
      const fingerprintField = open.getByLabel(/Sender fingerprint confirmed/)
      const verifiedFingerprint = await fingerprintField.inputValue()
      await fingerprintField.fill('')
      await expect(open.locator('pre')).toHaveCount(0)
      await fingerprintField.fill(verifiedFingerprint)
      await expect(
        await api.write(
          '/members/' + reader.id,
          { role: 'member', scopes: ['read:invoices'] },
          'PATCH',
        ),
      ).toBeOK()
      const denied = reader.page.waitForResponse((response) =>
        response.url().endsWith('/invoice-settings-grant'),
      )
      await open.getByRole('button', { name: 'Open' }).click()
      expect((await denied).status()).toBe(403)
      await expect(open.getByRole('alert')).toBeVisible()
      await expect(open.locator('pre')).toHaveCount(0)
      await expect(
        await api.write(
          '/members/' + reader.id,
          { role: 'member', scopes: ['read:invoice-settings'] },
          'PATCH',
        ),
      ).toBeOK()
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.locator('pre')).toContainText(footer)
      await share.getByRole('button', { name: 'Revoke' }).click()
      await expect(share.getByRole('status')).toBeVisible()
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.getByRole('alert')).toBeVisible()
      await expect(open.locator('pre')).toHaveCount(0)
      await share.getByRole('button', { name: 'Share', exact: true }).click()
      const sharedUrl = await share.getByLabel('Shared settings link').inputValue()
      const sender = await share.getByLabel(/Give this fingerprint/).inputValue()
      await expect(
        await api.write(
          '/members/' + reader.id,
          { role: 'member', scopes: ['write:invoices', 'read:invoice-settings'] },
          'PATCH',
        ),
      ).toBeOK()
      const numberingShare = page
        .locator('details')
        .filter({ has: page.locator('summary', { hasText: 'Share private numbering' }) })
      await numberingShare.locator('summary').click()
      await numberingShare
        .getByLabel('Recipient public key')
        .fill(await share.getByLabel('Recipient public key').inputValue())
      await numberingShare
        .getByLabel(/Recipient fingerprint/)
        .fill(await share.getByLabel(/Recipient fingerprint/).inputValue())
      await numberingShare.getByLabel('Unlock file').setInputFiles(key)
      await numberingShare.getByRole('button', { name: 'Share', exact: true }).click()
      await reader.page.goto(await numberingShare.getByLabel('Shared settings link').inputValue())
      await open
        .getByLabel(/Sender fingerprint confirmed/)
        .fill(await numberingShare.getByLabel(/Give this fingerprint/).inputValue())
      await open.getByLabel('Unlock file').setInputFiles(readerKey)
      const recipientWorker = reader.page.waitForEvent('worker')
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.locator('pre')).toHaveText('Private numbering is ready')
      const readerSession = await (await reader.api.request.get('/api/v1/session')).json()
      const counter = await reader.api.request.get(
        '/api/v1/private-numbering/' + workspace + '/counter',
        {
          headers: { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': reader.id },
        },
      )
      expect(counter.status()).toBe(200)
      expect(counter.headers()['x-helvetly-counter-revision']).toBe('1')
      expect((await counter.body())[0]).toBe(1)
      const historical = await api.request.get(
        '/api/v1/private-migration/' + workspace + '/invoice-numbers?counters=1',
        {
          headers: { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': ownerSession.user.id },
        },
      )
      expect(historical.status()).toBe(200)
      const {
        data: [series],
      } = await historical.json()
      expect(series).toMatchObject({ series: 'invoice', sequence: '1' })
      const workerURL = (await recipientWorker).url()
      const draft = { workspace, record: randomUUID(), revision: randomUUID() }
      const ownerWorkerURL = (await workerStarted).url()
      await page.evaluate(runNumberingWorker, {
        workerURL: ownerWorkerURL,
        bytes: Array.from(key.buffer),
        message: {
          operation: 'createInvoiceDraft',
          context: draft,
          user: ownerSession.user.id,
          csrfToken: api.csrf,
          invoiceId: draft.record,
          invoice: { ...legacyDraft, id: draft.record },
        },
      })
      const settingsAddress = new URL((await saved).url()).pathname.split('/').slice(-2)
      const prepare = () =>
        page.evaluate(runNumberingWorker, {
          workerURL: ownerWorkerURL,
          bytes: Array.from(key.buffer),
          message: {
            operation: 'advanceCounterState',
            prepareNumber: true,
            context: { workspace, record, revision },
            user: ownerSession.user.id,
            csrfToken: api.csrf,
            draft,
            invoiceId: draft.record,
            settingsRevision: {
              workspace,
              record: settingsAddress[0],
              revision: settingsAddress[1],
            },
          },
        })
      const approvalPolicy = (minimum: string) =>
        api.save(
          '/approvals/policies/invoice',
          { enabled: true, min_total: minimum, rules: [{ group_id: null, min: 1 }] },
          'PUT',
        )
      const payable = Number(legacyDraft.total) + Number(legacyDraft.rounding_amount)
      await approvalPolicy((payable + 0.01).toFixed(2))
      expect(await prepare()).toMatchObject({ approvalRequired: false })
      await approvalPolicy(payable.toFixed(2))
      const storedDraft = await api.request.get(
        '/api/v1/private-records/' + workspace + '/' + draft.record + '/' + draft.revision,
        {
          headers: { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': ownerSession.user.id },
        },
      )
      expect(storedDraft.status()).toBe(200)
      const reviewedDraft = {
        ...draft,
        digest: createHash('sha256')
          .update(await storedDraft.body())
          .digest('hex'),
      }
      const firstNumber = (await prepare()) as { number: string; tag: Uint8Array }
      const openReview = (digest: string) =>
        api.request.put(
          '/api/v1/private-records/' +
            workspace +
            '/' +
            draft.record +
            '/' +
            draft.revision +
            '/review-request',
          {
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-CSRF-Token': api.csrf,
              'X-Helvetly-Workspace': workspace,
              'X-Helvetly-User': ownerSession.user.id,
            },
            data: Buffer.from(digest, 'hex'),
          },
        )
      expect((await openReview('0'.repeat(64))).status()).toBe(404)
      const openReviewInBrowser = (profile = page) =>
        profile.evaluate(runNumberingWorker, {
          workerURL: ownerWorkerURL,
          bytes: Array.from(key.buffer),
          message: {
            operation: 'openInvoiceReviewRequest',
            context: draft,
            invoiceId: draft.record,
            user: ownerSession.user.id,
            csrfToken: api.csrf,
          },
        }) as Promise<{ requestId: string; digest: string }>
      const openedReview = await openReviewInBrowser()
      expect(openedReview.digest).toBe(reviewedDraft.digest)
      const requestId = openedReview.requestId
      expect(await (await openReview(reviewedDraft.digest)).json()).toBe(requestId)
      const signReview = (reviewedDigest: string, profile = page) =>
        profile.evaluate(runNumberingWorker, {
          workerURL: ownerWorkerURL,
          bytes: Array.from(key.buffer),
          message: {
            operation: 'signInvoiceReview',
            context: draft,
            invoiceId: draft.record,
            user: ownerSession.user.id,
            requestId,
            decision: 'approve',
            reviewedDigest,
          },
        })
      await expect(signReview('0'.repeat(64))).rejects.toThrow('Private record operation failed')
      const signed = (await signReview(reviewedDraft.digest)) as {
        signature: number[]
        publicKey: number[]
        opening: string
        commitment: string
      }
      const recoveredReview = (await signReview(reviewedDraft.digest, other)) as typeof signed
      expect(recoveredReview.opening).toBe(signed.opening)
      expect(recoveredReview.commitment).toBe(signed.commitment)
      expect(recoveredReview.publicKey).toEqual(signed.publicKey)
      const reviewKey = createPublicKey({
        format: 'der',
        type: 'spki',
        key: Buffer.from(signed.publicKey),
      })
      const verifyReview = (request: string, decision: string) =>
        verify(
          null,
          Buffer.from(
            JSON.stringify([
              'helvetly/invoice-review/v2',
              workspace,
              draft.record,
              draft.revision,
              reviewedDraft.digest,
              request,
              ownerSession.user.id,
              createHash('sha256')
                .update(
                  JSON.stringify(['helvetly/invoice-review-opening/v1', signed.opening, decision]),
                )
                .digest('hex'),
            ]),
          ),
          reviewKey,
          Buffer.from(signed.signature),
        )
      expect(verifyReview(requestId, 'approve')).toBe(true)
      expect(verifyReview(randomUUID(), 'approve')).toBe(false)
      expect(verifyReview(requestId, 'reject')).toBe(false)
      expect(firstNumber.number).toBe('2025-002')
      const reserveTag = await api.request.put(
        '/api/v1/private-migration/' + workspace + '/invoice-numbers',
        {
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-CSRF-Token': api.csrf,
            'X-Helvetly-User': ownerSession.user.id,
            'X-Helvetly-Workspace': workspace,
          },
          data: Buffer.from(firstNumber.tag),
        },
      )
      expect(reserveTag.status()).toBe(204)
      expect(await prepare()).toMatchObject({
        number: '2025-003',
        sequence: '3',
        revision: '2',
        counterParent: '1',
        approvalRequired: true,
        reviewedDraft,
      })
      const reviewerPublicKey = await numberingShare.getByLabel('Recipient public key').inputValue()
      const reviewerFingerprint = await numberingShare
        .getByLabel(/Recipient fingerprint/)
        .inputValue()
      await page.evaluate(runNumberingWorker, {
        workerURL: ownerWorkerURL,
        bytes: Array.from(key.buffer),
        message: {
          operation: 'rememberDraftSnapshot',
          context: draft,
          user: ownerSession.user.id,
          invoiceId: draft.record,
        },
      })
      await page.goto('/invoices/snapshot/#' + draft.record)
      await page.getByLabel('Open encrypted snapshot').setInputFiles(key)
      const draftShare = page
        .locator('details')
        .filter({ has: page.locator('summary', { hasText: /^Share$/ }) })
      await draftShare.locator('summary').click()
      await draftShare.getByLabel('Recipient public key').fill(reviewerPublicKey)
      await draftShare.getByLabel(/Recipient fingerprint/).fill(reviewerFingerprint)
      await draftShare.getByLabel(/Review signing key fingerprint/).fill(readerReviewFingerprint)
      await draftShare.getByLabel('Unlock file').setInputFiles(key)
      await draftShare.getByRole('button', { name: 'Submit for approval' }).click()
      const reviewLink = draftShare.getByLabel('Shared invoice link')
      await expect(reviewLink).toHaveValue(new RegExp('review=' + requestId))
      const reviewURL = await reviewLink.inputValue()
      const advance = (draftFingerprint = sender) =>
        reader.page.evaluate(runNumberingWorker, {
          workerURL,
          bytes: Array.from(readerKey.buffer),
          message: {
            operation: 'openGrantedCounterAdvance',
            draft,
            draftGrant: {
              author: ownerSession.user.id,
              expectedFingerprint: Array.from(Buffer.from(draftFingerprint, 'hex')),
            },
            invoiceId: draft.record,
            issueDate: '2099-12-01',
            context: { workspace, record, revision },
            user: reader.id,
            author: ownerSession.user.id,
            expectedFingerprint: Array.from(Buffer.from(sender, 'hex')),
            series: 'self_billed',
            year: 0,
          },
        })
      const sharedSettings = new URLSearchParams(new URL(sharedUrl).hash.slice(1))
      const fingerprintBytes = Array.from(Buffer.from(sender, 'hex'))
      const verifyOwnerReview = (overrides: Record<string, unknown>) =>
        reader.page.evaluate(runNumberingWorker, {
          workerURL,
          bytes: Array.from(readerKey.buffer),
          message: {
            operation: 'verifyInvoiceReview',
            context: draft,
            invoiceId: draft.record,
            user: reader.id,
            draftGrant: { author: ownerSession.user.id, expectedFingerprint: fingerprintBytes },
            requestId,
            decision: 'approve',
            reviewedDigest: reviewedDraft.digest,
            reviewer: ownerSession.user.id,
            reviewerFingerprint: fingerprintBytes,
            ...signed,
            ...overrides,
          },
        })
      expect(await verifyOwnerReview({})).toBe(true)
      await expect(verifyOwnerReview({ reviewerFingerprint: Array(32).fill(0) })).rejects.toThrow()
      await expect(verifyOwnerReview({ reviewer: reader.id })).rejects.toThrow()
      const reviewShared = (fingerprint = fingerprintBytes, decision = 'reject') =>
        reader.page.evaluate(runNumberingWorker, {
          workerURL,
          bytes: Array.from(readerKey.buffer),
          message: {
            operation: 'signInvoiceReview',
            context: draft,
            invoiceId: draft.record,
            user: reader.id,
            draftGrant: { author: ownerSession.user.id, expectedFingerprint: fingerprint },
            requestId,
            decision,
            reviewedDigest: reviewedDraft.digest,
          },
        })
      await expect(reviewShared(Array(32).fill(0))).rejects.toThrow()
      const readerReview = (await reviewShared()) as {
        publicKey: number[]
        signature: number[]
        commitment: string
        opening: string
      }
      expect(createHash('sha256').update(Buffer.from(readerReview.publicKey)).digest('hex')).toBe(
        readerReviewFingerprint,
      )
      const submitReview = (
        commitment = readerReview.commitment,
        signature = readerReview.signature,
      ) =>
        reader.api.request.put(
          '/api/v1/private-records/' +
            workspace +
            '/' +
            draft.record +
            '/' +
            draft.revision +
            '/review-decision',
          {
            headers: {
              'X-CSRF-Token': reader.api.csrf,
              'X-Helvetly-Workspace': workspace,
              'X-Helvetly-User': reader.id,
            },
            data: {
              requestId,
              commitment: Buffer.from(commitment, 'hex').toString('base64'),
              publicKey: Buffer.from(readerReview.publicKey).toString('base64'),
              signature: Buffer.from(signature).toString('base64'),
            },
          },
        )
      expect((await submitReview('0'.repeat(64))).status()).toBe(409)
      expect((await submitReview()).status()).toBe(204)
      await reader.page.goto(reviewURL)
      await expect(reader.page.getByRole('button', { name: 'Request changes' })).toHaveCount(0)
      await reader.page.getByLabel(/Sender fingerprint confirmed/).fill(sender)
      await reader.page.getByLabel('Open encrypted snapshot').setInputFiles(readerKey)
      const invitation = new URLSearchParams(new URL(reviewURL).hash.slice(1))
      await expect(
        reader.page.evaluate(runNumberingWorker, {
          workerURL,
          bytes: Array.from(readerKey.buffer),
          message: {
            operation: 'submitInvoiceReview',
            context: draft,
            invoiceId: draft.record,
            user: reader.id,
            csrfToken: reader.api.csrf,
            draftGrant: { author: ownerSession.user.id, expectedFingerprint: fingerprintBytes },
            requestId,
            decision: 'reject',
            reviewedDigest: reviewedDraft.digest,
            reviewReply: {
              publicKey: JSON.parse(reviewerPublicKey).publicKey,
              proof: invitation.get('replyProof'),
            },
          },
        }),
      ).rejects.toThrow()
      let alteredEnvelopeStatus: number | undefined
      await reader.page.route(
        '**/review-decision',
        async (route) => {
          const original = route.request().postDataJSON()
          const altered = Buffer.from(original.openingEnvelope, 'base64')
          altered[altered.length - 1] = altered.readUInt8(altered.length - 1) ^ 1
          const response = await route.fetch({
            postData: { ...original, openingEnvelope: altered.toString('base64') },
          })
          alteredEnvelopeStatus = response.status()
          await route.continue()
        },
        { times: 1 },
      )
      const recorded = reader.page.waitForRequest((req) => req.url().endsWith('/review-decision'))
      await reader.page.getByRole('button', { name: 'Request changes' }).click()
      await expect(reader.page.getByRole('status')).toHaveText('Review decision recorded.')
      expect(alteredEnvelopeStatus).toBe(409)
      const wire = (await recorded).postDataJSON()
      expect(Object.keys(wire).toSorted()).toEqual([
        'commitment',
        'openingEnvelope',
        'publicKey',
        'requestId',
        'signature',
      ])
      expect(wire.commitment).toBe(Buffer.from(readerReview.commitment, 'hex').toString('base64'))
      const envelope = Buffer.from(wire.openingEnvelope, 'base64')
      expect(envelope).toHaveLength(1150)
      expect(envelope[0]).toBe(2)
      expect(envelope.includes(Buffer.from(readerReview.opening, 'hex'))).toBe(false)
      const unauthorized = await reader.api.request.get(
        `/api/v1/private-records/${workspace}/${draft.record}/${draft.revision}/review-decision/${reader.id}`,
        {
          headers: { 'X-Helvetly-User': reader.id, 'X-Helvetly-Workspace': workspace },
        },
      )
      expect(unauthorized.status()).toBe(404)
      const readDecision = (expectedReviewerFingerprint: string, profile = page) =>
        profile.evaluate(runNumberingWorker, {
          workerURL: ownerWorkerURL,
          bytes: Array.from(key.buffer),
          message: {
            operation: 'openInvoiceReviewDecision',
            context: draft,
            user: ownerSession.user.id,
            invoiceId: draft.record,
            reviewer: reader.id,
            reviewerFingerprint: Array.from(Buffer.from(expectedReviewerFingerprint, 'hex')),
          },
        })
      await expect(readDecision('0'.repeat(64))).rejects.toThrow()
      await expect(readDecision(readerReviewFingerprint, other)).rejects.toThrow()
      expect((await openReviewInBrowser(other)).requestId).toBe(requestId)
      expect(await readDecision(readerReviewFingerprint, other)).toBe('reject')
      await draftShare.getByRole('button', { name: 'Read private review' }).click()
      await expect(draftShare.getByRole('status')).toHaveText('Changes requested')
      const retried = (await reviewShared()) as typeof readerReview
      expect(retried.commitment).toBe(readerReview.commitment)
      expect((await submitReview(retried.commitment, retried.signature)).status()).toBe(204)
      const changed = (await reviewShared(fingerprintBytes, 'approve')) as typeof readerReview
      expect(changed.commitment).not.toBe(readerReview.commitment)
      expect((await submitReview(changed.commitment, changed.signature)).status()).toBe(409)
      const prepared = await reader.page.evaluate(runNumberingWorker, {
        workerURL,
        bytes: Array.from(readerKey.buffer),
        message: {
          operation: 'openGrantedCounterAdvance',
          prepareNumber: true,
          context: { workspace, record, revision },
          settingsRevision: {
            workspace,
            record: sharedSettings.get('record'),
            revision: sharedSettings.get('revision'),
          },
          settingsGrant: { author: ownerSession.user.id, expectedFingerprint: fingerprintBytes },
          draftGrant: { author: ownerSession.user.id, expectedFingerprint: fingerprintBytes },
          draft,
          invoiceId: draft.record,
          author: ownerSession.user.id,
          expectedFingerprint: fingerprintBytes,
          user: reader.id,
          csrfToken: reader.api.csrf,
        },
      })
      expect(prepared).toMatchObject({
        approvalRequired: true,
        reviewedDraft,
        number: '2025-003',
        sequence: '3',
        revision: '2',
      })
      await expect(advance('00'.repeat(32))).rejects.toThrow()
      expect(await advance()).toMatchObject({
        sequence: '2',
        revision: '2',
        series: 'invoice',
        annual: true,
        closedMonths: [],
      })
      await api.save('/periods', { month: text(legacyDraft.issue_date).slice(0, 7) })
      await expect(advance()).rejects.toThrow()
      await api.save('/periods/2025-01/reopen', { reason: 'Verify restored numbering access' })
      expect(await advance()).toMatchObject({
        sequence: '2',
        revision: '2',
        series: 'invoice',
        annual: true,
        closedMonths: [],
      })
      await api.save('/invoice-settings', { number_format: 'CH-{YYYY}-{NNN}' }, 'PUT')
      await expect(prepare()).rejects.toThrow()
      await api.save('/invoice-settings', { number_format: 'INV-{NNNN}' }, 'PUT')
      expect(await advance()).toMatchObject({
        sequence: '1',
        revision: '2',
        series: 'invoice',
        annual: false,
      })
      await approvalPolicy((payable + 0.01).toFixed(2))
      expect((await submitReview()).status()).toBe(409)
      test.info().annotations.push({
        type: 'expected-api-404',
        description: `/api/v1/private-records/${workspace}/${draft.record}/${draft.revision}/review-decision/${reader.id}`,
      })
      await expect(readDecision(readerReviewFingerprint)).rejects.toThrow()
      const revokeDraft = await api.request.delete(
        '/api/v1/private-records/' +
          workspace +
          '/' +
          draft.record +
          '/' +
          draft.revision +
          '/invoice-grants/' +
          reader.id,
        {
          headers: {
            'X-Helvetly-Workspace': workspace,
            'X-Helvetly-User': ownerSession.user.id,
            'X-CSRF-Token': api.csrf,
          },
        },
      )
      expect(revokeDraft.status()).toBe(204)
      expect((await submitReview()).status()).toBe(409)
      await expect(reviewShared()).rejects.toThrow()
      await expect(advance()).rejects.toThrow()
      const deleted = await api.write('/workspace', { confirm: workspaceName }, 'DELETE')
      await expect(deleted).toBeOK()
      expect((await reader.api.request.get('/api/v1/session')).status()).toBe(401)
      await page.goto('/account')
      const deletedSection = page.getByRole('region', { name: 'Deleted workspaces' })
      await expect(deletedSection.getByText(workspaceName, { exact: true })).toBeVisible()
      await deletedSection.getByRole('button', { name: 'Restore' }).click()
      await expect(page).toHaveURL('/')
      await signIn(reader.context.request, readerSession.user.email)
      await reader.page.goto(sharedUrl)
      await open.getByLabel(/Sender fingerprint confirmed/).fill(sender)
      await open.getByLabel('Unlock file').setInputFiles(readerKey)
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.locator('pre')).toContainText(footer)
    } finally {
      await reader.context.close()
    }
  } finally {
    ready.resolve()
    await fresh.close()
  }
})

test('a delayed settings save preserves the newer revision verified in another tab', async ({
  api,
  page,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const url = '/settings/documents/?privateTexts=1'
  await page.goto(url)
  const standardReads: string[] = []
  await page.context().route('**/api/v1/invoice-settings**', (route) => {
    standardReads.push(route.request().url())
    return route.abort()
  })
  await page.getByLabel('Start with blank settings if no private copy exists').check()
  await page.getByLabel(/Select your unlock file/).setInputFiles(key)
  const footer = page.getByRole('textbox', { name: 'Footer', exact: true })
  await footer.fill('First edit')
  const persisted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let held = false
  await page.context().route('**/api/v1/private-records/**', async (route) => {
    if (held || route.request().method() !== 'PUT') return route.continue()
    held = true
    const response = await route.fetch()
    persisted.resolve()
    await release.promise
    await route.fulfill({ response })
  })
  const snapshotKey = await page.evaluate(() =>
    Object.keys(localStorage).find((k) => k.startsWith('["helvetly.private-invoice-text"'))!,
  )
  const tab = await page.context().newPage()
  try {
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await persisted.promise
    await tab.goto(url)
    await tab.getByLabel(/Select your unlock file/).setInputFiles(key)
    const secondFooter = tab.getByRole('textbox', { name: 'Footer', exact: true })
    await expect(secondFooter).toHaveValue('First edit')
    const previous = await tab.evaluate((k) => localStorage.getItem(k), snapshotKey)
    await secondFooter.fill('Second edit')
    await tab.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(() => tab.evaluate((k) => localStorage.getItem(k), snapshotKey))
      .not.toBe(previous)
    const latest = await tab.evaluate((k) => localStorage.getItem(k), snapshotKey)
    release.resolve()
    await expect(footer).toBeEnabled()
    expect(await page.evaluate((k) => localStorage.getItem(k), snapshotKey)).toBe(latest)
    await tab.goto('/invoices/snapshot/')
    await tab.getByText('New invoice', { exact: true }).click()
    await tab
      .getByRole('group', { name: 'Billed by' })
      .getByLabel('Name', { exact: true })
      .fill('Private seller')
    await tab.getByRole('button', { name: /Document language/ }).click()
    await tab.getByRole('option', { name: /Français/i }).click()
    await tab.getByLabel('Issue date').fill('2026-12-01')
    await tab.getByRole('button', { name: /^Service date:/ }).click()
    await tab.getByRole('radio', { name: 'Period', exact: true }).check()
    const days = tab.locator('button[data-day]').filter({ hasText: /^12$/ })
    await days.click()
    await tab.locator('button[data-day]').filter({ hasText: /^15$/ }).click()
    await tab.getByLabel('Due date').fill('2026-12-31')
    await tab.getByLabel('Description', { exact: true }).fill('Service')
    await tab.getByLabel('Unit price', { exact: true }).fill('15')
    await tab.getByLabel(/Select your unlock file to create/).setInputFiles(key)
    await tab.getByRole('button', { name: 'Save draft' }).click()
    await expect(tab).toHaveURL(/snapshot\/?#.+/)
    await tab.reload()
    await tab.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(key)
    await expect(tab.getByText('Second edit', { exact: true })).toBeVisible()
    expect(JSON.parse((await tab.locator('pre').textContent()) ?? '')).toMatchObject({
      language: 'fr',
      seller: { name: 'Private seller' },
      issue_date: '2026-12-01',
      due_date: '2026-12-31',
      footer: 'Second edit',
    })
    const period = JSON.parse((await tab.locator('pre').textContent()) ?? '')
    expect(period.service_date).toMatch(/^\d{4}-\d{2}-12$/)
    expect(period.service_date_end).toBe(period.service_date.slice(0, 8) + '15')
    const downloading = tab.waitForEvent('download')
    await tab.getByRole('button', { name: 'PDF preview' }).click()
    const download = await downloading
    expect(download.suggestedFilename()).toBe('draft.pdf')
    const pdf = await readFile((await download.path())!)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(standardReads).toEqual([])
  } finally {
    release.resolve()
    await tab.close()
  }
})

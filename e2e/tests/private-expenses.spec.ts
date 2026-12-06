import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

import type { BrowserContext, Page } from '@playwright/test'

import {
  runSequentially,
  expect,
  join,
  portalPath,
  portalURL,
  signInToPortal,
  test,
} from './fixtures'

const descriptions = (lines: { description: string | null }[]) =>
  lines.map((line) => line.description)

const serveWorker = (context: BrowserContext) =>
  context.route(
    /\/__receipt_worker\/private-(record\.worker|envelope|response|expense-csv)\.mjs$/,
    async (route) => {
      const moduleName = new URL(route.request().url()).pathname.split('/').at(-1)
      await route.fulfill({
        contentType: 'text/javascript',
        body: await readFile(new URL('../../packages/ui/src/lib/' + moduleName, import.meta.url)),
      })
    },
  )

const names = (archive: string) =>
  execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n').toSorted()

type UnlockFile = { name: string; mimeType: string; buffer: Buffer }

async function exportExpenseKey(page: Page, key: UnlockFile) {
  const backup = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Encrypted key backup' }) })
  await backup.locator('summary').click()
  await backup.getByLabel('Unlock file').setInputFiles(key)
  const exported = page.waitForEvent('download')
  await backup.getByRole('button', { name: 'Download' }).click()
  return await readFile((await (await exported).path())!)
}

async function restoreExpenseKey(page: Page, key: UnlockFile, backupBytes: Buffer) {
  const restore = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Encrypted key backup' }) })
  await restore.locator('summary').click()
  await restore.getByLabel('Unlock file').setInputFiles(key)
  await restore
    .getByLabel('Encrypted key backup', { exact: true })
    .setInputFiles({ ...key, buffer: backupBytes })
  await restore.getByRole('button', { name: 'Restore' }).click()
  await expect(restore.getByRole('status')).toHaveText('Done')
}

test('resume an encrypted expense after reloading a failed save', async ({
  page,
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const supplier = 'Private supplier ' + randomBytes(8).toString('hex')
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const clearRequests: string[] = []
  const context = page.context()
  context.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/v1\/expenses(?:\/|$)/.test(path) || request.postDataBuffer()?.includes(supplier))
      clearRequests.push(path)
  })

  await page.goto('/expenses/snapshot/')
  const receipt = {
    name: 'receipt-' + randomBytes(8).toString('hex') + '.txt',
    mimeType: 'text/plain',
    buffer: randomBytes(160),
  }
  const receipts = [receipt, { ...receipt, buffer: randomBytes(268) }]
  await page.locator('input[name=receipt]').setInputFiles(receipts)
  await page.locator('input[name=supplier]').fill(supplier)
  await page.locator('input[name=amount]').fill('108.10')
  await page.locator('input[name=rate]').fill('8.1')
  await page.locator('input[name=key]').setInputFiles(key)
  await context.route('**/expense-draft', (route) => route.abort('internetdisconnected'))
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('form [role=alert]')).toBeVisible()
  const address = new URLSearchParams(new URL(page.url()).hash.slice(1))
  expect(address.get('record')).toBeTruthy()
  expect(address.get('revision')).toBeTruthy()

  await context.unroute('**/expense-draft')
  await page.reload()
  await page.locator('input[name=key]').setInputFiles(key)
  const written = context.waitForEvent(
    'response',
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/expense-draft'),
  )
  await page.locator('form button[type=submit]').click()
  const response = await written
  expect(response.status()).toBe(201)
  const revision = new URL(response.url()).pathname.replace(/\/expense-draft$/, '')
  expect(revision.endsWith('/' + address.get('record') + '/' + address.get('revision'))).toBe(true)
  await expect(page.locator('pre')).toContainText(supplier)
  const draft = JSON.parse(await page.locator('pre').innerText())
  expect(draft.lines[0].amount).toBe('108.10')
  expect(draft.net_total).toBe('100.00')
  expect(draft.vat_total).toBe('8.10')
  expect(draft.total).toBe('108.10')
  const stored = await api.request.get(revision)
  await expect(stored).toBeOK()
  const bytes = await stored.body()
  expect(bytes[0]).toBe(2)
  expect(bytes.includes(supplier)).toBe(false)
  expect(bytes.includes(receipt.name)).toBe(false)
  expect(bytes.includes(receipt.buffer.toString('base64'))).toBe(false)
  const links = page.getByRole('link', { name: receipt.name })
  await expect(links).toHaveCount(receipts.length)
  await runSequentially(receipts.entries(), async ([index, original]) => {
    const content = await links
      .nth(index)
      .evaluate(async (a) =>
        Array.from(
          new Uint8Array(await (await fetch((a as HTMLAnchorElement).href)).arrayBuffer()),
        ),
      )
    expect(Buffer.from(content)).toEqual(original.buffer)
  })
  expect(bytes.includes(key.buffer)).toBe(false)
  await page.reload()
  let revisionReads = 0
  context.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === revision) revisionReads++
  })
  await page.locator('input[name=key]').setInputFiles(key)
  await page.locator('form button[type=submit]').click()
  await expect(links).toHaveCount(receipts.length)
  expect(revisionReads).toBe(1)
  const backupBytes = await exportExpenseKey(page, key)
  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await context.cookies(), origins: [] },
  })
  try {
    const recovered = await fresh.newPage()
    await fresh.route('**/api/v1/expenses**', (route) => {
      clearRequests.push(route.request().url())
      return route.abort()
    })
    await recovered.goto('/expenses/snapshot/')
    await restoreExpenseKey(recovered, key, backupBytes)
    const directory = recovered
      .locator('details')
      .filter({ has: recovered.getByText('Find private expense snapshots') })
    await directory.locator('summary').click()
    await fresh.route('**' + revision, (route) => route.fulfill({ status: 503 }), { times: 1 })
    await directory.getByLabel('Unlock file').setInputFiles(key)
    await expect(directory.getByRole('alert')).toBeVisible()
    await expect(directory.getByRole('link')).toHaveCount(0)
    await directory.getByRole('button', { name: 'Retry' }).click()
    await directory.getByRole('link', { name: new RegExp(supplier) }).click()
    await expect(recovered.locator('input[name=supplier]')).toHaveCount(0)
    await recovered.locator('input[name=key]').setInputFiles(key)
    await recovered.locator('form button[type=submit]').click()
    await expect(recovered.locator('pre')).toContainText(supplier)
    await expect(recovered.getByRole('link', { name: receipt.name })).toHaveCount(receipts.length)
  } finally {
    await fresh.close()
  }
  expect(clearRequests).toEqual([])
})

for (const mode of ['gross', 'net']) {
  test(`private ${mode} expense agrees with the standard expense preview`, async ({
    page,
    api,
  }) => {
    test.skip(
      process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
      'Requires private workspace build',
    )
    await api.settings()
    const amount = '101.13'
    const rate = '8.1'
    const paid = mode === 'gross' ? '145.63' : undefined
    const reference = await api.save('/expenses/preview', {
      description: ' Office supplies ',
      due_date: '2026-12-31',
      reference: '  AB-703  ',
      note: '  Approved\nby finance  ',
      payment_method: 'card',
      paid_base_total: paid,
      document_date: '2026-12-01',
      paid_on: paid ? '2026-12-03' : undefined,
      exchange_rate_date: paid ? undefined : '2026-11-30',
      exchange_rate_source: paid ? undefined : 'bank',
      amount_mode: mode,
      deductible_percent: '37.5',
      currency: 'EUR',
      exchange_rate: '0.9412',
      supplier_country: 'CH',
      lines: [
        { amount, vat_rate: rate, description: ' Paper ' },
        { amount: '53.27', vat_rate: '2.6' },
      ],
    })
    await page.goto('/expenses/snapshot/')
    await page.locator('input[name=supplier]').fill('Private test supplier')
    await page.locator('input[name=currency]').fill('EUR')
    await page.locator('input[name=exchangeRate]').fill('0.9412')
    await page.locator('input[name=expenseDescription]').fill(' Office supplies ')
    await page.locator('input[name=description]').fill(' Paper ')
    await page.locator('input[name=documentDate]').fill('2026-12-01')
    const dueDate = page.locator('input[name=dueDate]')
    await dueDate.fill('2026-11-30')
    expect(
      await dueDate.evaluate((input) => (input as HTMLInputElement).validity.rangeUnderflow),
    ).toBe(true)
    await dueDate.fill('2026-12-31')
    await page.locator('input[name=reference]').fill('  AB-703  ')
    await page.locator('textarea[name=note]').fill('  Approved\nby finance  ')
    if (paid) {
      await page.locator('input[name=paidBaseTotal]').fill(paid)
      await page.locator('input[name=paidOn]').fill('2026-12-03')
      await page.locator('select[name=paymentMethod]').selectOption('card')
    } else {
      await expect(page.locator('select[name=paymentMethod]')).toBeDisabled()
      await page.locator('input[name=rateDate]').fill('2026-11-30')
      await page.locator('select[name=rateSource]').selectOption('bank')
    }
    await page.locator('input[name=deductible]').fill('37.5')
    await page.locator('select[name=amountMode]').selectOption(mode)
    await page.locator('input[name=amount]').fill(amount)
    await page.locator('input[name=rate]').fill(rate)
    await page.getByRole('button', { name: 'Add line', exact: true }).click()
    await page.locator('input[name=amount]').nth(1).fill('53.27')
    await page.locator('input[name=rate]').nth(1).fill('2.6')
    await page.locator('input[name=key]').setInputFiles({
      name: 'unlock.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    })
    await page.locator('form button[type=submit]').click()
    await expect(page.locator('pre')).toBeVisible()
    const draft = JSON.parse(await page.locator('pre').innerText())
    expect(draft.lines.map((line: { vat_rate: string }) => line.vat_rate)).toEqual([rate, '2.6'])
    const breakdown = reference.vat_breakdown as {
      rate: string
      taxable_amount: string
      vat_amount: string
    }[]
    expect(breakdown).toHaveLength(2)
    expect(draft.vat_breakdown).toEqual(breakdown)
    expect(draft.deductible_vat).toBe(reference.deductible_vat)
    expect(draft.input_tax).toBe(reference.input_tax)
    for (const field of [
      'reference',
      'note',
      'due_date',
      'document_date',
      'paid_on',
      'payment_status',
      'payment_method',
      'exchange_rate_source',
      'exchange_rate_date',
      'exchange_rate',
    ])
      expect(draft[field]).toBe(reference[field])
    expect(draft.paid_base_total).toBe(reference.paid_base_total)
    expect(draft.base).toEqual(reference.base)
    expect(draft.description).toBe(reference.description)
    expect(descriptions(draft.lines)).toEqual(
      descriptions(reference.lines as { description: string | null }[]),
    )
    expect(draft.amount_mode).toBe(mode)
    for (const field of ['net_total', 'vat_total', 'total'])
      expect(draft[field]).toBe(reference[field])
  })
}

test('device PIN unlocks private expenses across reloads and directory navigation', async ({
  api,
  page,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const authenticator = await page.context().newCDPSession(page)
  await authenticator.send('WebAuthn.enable')
  await authenticator.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      hasPrf: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  const pin = '62540791'
  const wrongPin = '99999999'
  const key = randomBytes(32)
  const supplier = 'PIN supplier ' + randomBytes(8).toString('hex')
  const secrets = [key, Buffer.from(pin), Buffer.from(wrongPin), Buffer.from(supplier)]
  const exposed: string[] = []
  page.context().on('request', (request) => {
    const body = request.postDataBuffer()
    if (body && secrets.some((value) => body.includes(value)))
      exposed.push(new URL(request.url()).pathname)
  })
  const devicePin = page.getByLabel('Device PIN (8–32 digits)', { exact: true })
  await page.goto('/documents')
  const activate = { name: 'Require encrypted document uploads' }
  await page.getByRole('button', activate).click()
  await page.getByRole('dialog').getByRole('button', activate).click()
  await page.getByLabel(/32-byte unlock file/).setInputFiles({
    name: 'local.key',
    mimeType: 'application/octet-stream',
    buffer: key,
  })
  await devicePin.fill(pin)
  await page.getByLabel('Confirm device PIN').fill(pin)
  await page.getByRole('button', { name: 'Set PIN with passkey' }).click()
  await expect(page.getByText('Device PIN saved.', { exact: false })).toBeVisible()

  await page.goto('/expenses/snapshot/')
  const unlock = page.getByRole('button', { name: 'Unlock with PIN and passkey' })
  const file = page.locator('input[name=key]')
  await expect(devicePin).toBeVisible()
  await devicePin.fill(wrongPin)
  await unlock.click()
  await expect(
    page.getByText('Could not unlock or set up this device.', { exact: false }),
  ).toBeVisible()
  await expect(file).toHaveAttribute('required', '')
  await devicePin.fill(pin)
  await unlock.click()
  await expect(file).not.toHaveAttribute('required', '')
  await expect(file).toHaveValue('')
  await page.locator('input[name=supplier]').fill(supplier)
  await page.locator('input[name=amount]').fill('42.50')
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page.locator('pre')).toContainText(supplier)

  await page.reload()
  await expect(file).toHaveAttribute('required', '')
  await devicePin.fill(pin)
  await unlock.click()
  await expect(file).not.toHaveAttribute('required', '')
  const directory = page.locator('details').filter({
    has: page.locator('summary', { hasText: 'Find private expense snapshots' }),
  })
  await directory.locator('summary').click()
  await directory.getByRole('button', { name: 'Open', exact: true }).click()
  await directory.getByRole('link', { name: new RegExp(supplier) }).click()
  await expect(file).not.toHaveAttribute('required', '')
  await page.getByRole('button', { name: 'Details', exact: true }).click()
  await expect(page.locator('pre')).toContainText(supplier)
  await page.goto('/expenses/snapshot/?import=1')
  await devicePin.fill(pin)
  await unlock.click()
  const csv = page.locator('input[name=csv]')
  await csv.setInputFiles({
    name: 'expenses.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'supplier_name;amount;currency;document_date\n' + supplier + ';21.35;CHF;2026-01-12',
    ),
  })
  await page.getByRole('button', { name: 'Review CSV' }).click()
  await expect(page.getByRole('checkbox', { name: new RegExp(supplier) })).toBeChecked()
  const imported = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith('/expense-draft'),
  )
  await page.getByRole('button', { name: 'Save selected drafts' }).click()
  const response = await imported
  expect(response.ok()).toBe(true)
  test.info().annotations.push({
    type: 'expected-api-404',
    description: new URL(response.url()).pathname.replace(/\/expense-draft$/, ''),
  })
  await expect(page.getByRole('link', { name: 'Open saved draft' })).toBeVisible()
  expect(exposed).toEqual([])
})

test('expense permissions control the private draft page for workspace members', async ({
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  const member = await join(api, browser, baseURL, 'Expense collaborator')
  try {
    const { page } = member
    const navigation = page.getByRole('link', { name: 'Private expense drafts', exact: true })
    const supplier = page.locator('input[name=supplier]')
    await runSequentially(['read:expenses', 'write:expenses', 'read:invoices'], async (scope) => {
      await expect(
        await api.write('/members/' + member.id, { role: 'member', scopes: [scope] }, 'PATCH'),
      ).toBeOK()
      await page.goto('/account/')
      await expect(navigation).toHaveCount(scope === 'read:invoices' ? 0 : 1)
      await page.goto('/expenses/snapshot/')
      if (scope === 'read:expenses') {
        await expect(page.getByText(/Open the saved link/)).toBeVisible()
        const card = page
          .locator('details')
          .filter({ has: page.locator('summary', { hasText: 'Recipient public key' }) })
        await card.locator('summary').click()
        await card.getByLabel('Unlock file', { exact: true }).setInputFiles({
          name: 'reader.key',
          mimeType: 'application/octet-stream',
          buffer: randomBytes(32),
        })
        const encoded = card.getByLabel('Recipient public key', { exact: true })
        await expect(encoded).toBeVisible()
        const identity = JSON.parse(await encoded.inputValue())
        expect(identity.member).toBe(member.id)
        const fingerprint = createHash('sha256')
          .update(Buffer.from(identity.publicKey, 'base64'))
          .digest('hex')
        await expect(
          card.getByLabel('Confirm this fingerprint with the sender through a separate channel.'),
        ).toHaveValue(fingerprint)
      }
      if (scope === 'write:expenses') await expect(supplier).toBeVisible()
      else await expect(supplier).toHaveCount(0)
      if (scope === 'read:invoices')
        await expect(page.getByRole('heading', { name: 'Private expense drafts' })).toHaveCount(0)
    })
  } finally {
    await member.context.close()
  }
})

test('a workspace reader cannot open another member’s personal expense by its address', async ({
  page,
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const reader = await join(api, browser, baseURL, 'Expense reader')
  try {
    await expect(
      await api.write(
        '/members/' + reader.id,
        { role: 'member', scopes: ['read:expenses'] },
        'PATCH',
      ),
    ).toBeOK()
    await page.goto('/expenses/snapshot/')
    await page.locator('input[name=supplier]').fill('Confidential supplier')
    await page.locator('input[name=amount]').fill('10.00')
    const key = { name: 'owner.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
    const readerKey = { ...key, buffer: randomBytes(32) }
    await page.locator('input[name=key]').setInputFiles(key)
    const receipt = { name: 'shared-receipt.txt', mimeType: 'text/plain', buffer: randomBytes(64) }
    const exposed: string[] = []
    reader.context.on('request', (request) => {
      const url = new URL(request.url())
      if (!['https:', 'http:'].includes(url.protocol)) return
      const metadata = Buffer.from(decodeURI(url.href) + JSON.stringify(request.headers()))
      const body = request.postDataBuffer()
      const privateValues = [
        'Confidential supplier',
        receipt.name,
        receipt.buffer,
        receipt.buffer.toString('base64'),
        readerKey.buffer,
        readerKey.buffer.toString('base64'),
      ]
      if (
        url.origin !== new URL(baseURL!).origin ||
        /^\/api\/v1\/expenses(?:\/|$)/.test(url.pathname) ||
        privateValues.some((value) => metadata.includes(value) || body?.includes(value))
      )
        exposed.push(url.pathname)
    })
    await page.locator('input[name=receipt]').setInputFiles(receipt)
    const write = page.context().waitForEvent('response', (r) => r.url().endsWith('/expense-draft'))
    await page.locator('form button[type=submit]').click()
    const revision = new URL((await write).url()).pathname.replace(/\/expense-draft$/, '')
    await expect(page.locator('pre')).toContainText('Confidential supplier')
    await expect(await api.request.get(revision)).toBeOK()
    expect((await reader.api.request.get(revision)).status()).toBe(404)

    await reader.page.goto(page.url())
    await reader.page.locator('input[name=key]').setInputFiles({
      name: 'reader.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    })
    await reader.page.locator('form button[type=submit]').click()
    await expect(reader.page.locator('form [role=alert]')).toBeVisible()
    await expect(reader.page.locator('pre')).toHaveCount(0)
    const card = reader.page
      .locator('details')
      .filter({ has: reader.page.locator('summary', { hasText: 'Recipient public key' }) })
    await card.locator('summary').click()
    await card.getByLabel('Unlock file').setInputFiles(readerKey)
    const publicKey = card.getByLabel('Recipient public key', { exact: true })
    await expect(publicKey).toBeVisible()
    const share = page
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: /^Share$/ }) })
    await share.locator('summary').click()
    await share.getByLabel('Recipient public key').fill(await publicKey.inputValue())
    let grantWrites = 0
    page.context().on('request', (request) => {
      if (request.method() === 'PUT' && request.url().includes('/expense-grants/')) grantWrites++
    })
    await share.getByLabel(/Recipient fingerprint/).fill('0'.repeat(64))
    await share.getByLabel('Unlock file').setInputFiles(key)
    await share.getByRole('button', { name: 'Share', exact: true }).click()
    await expect(share.getByRole('alert')).toBeVisible()
    expect(grantWrites).toBe(0)
    await share
      .getByLabel(/Recipient fingerprint/)
      .fill(
        await card
          .getByLabel('Confirm this fingerprint with the sender through a separate channel.')
          .inputValue(),
      )
    await share.getByRole('button', { name: 'Share', exact: true }).click()
    const link = share.getByLabel('Shared expense link')
    await expect(link).toBeVisible()
    await reader.page.goto(await link.inputValue())
    expect(grantWrites).toBe(1)
    const unlock = async (fingerprint: string) => {
      await reader.page.locator('input[name=fingerprint]').fill(fingerprint)
      await reader.page.locator('input[name=key]').setInputFiles(readerKey)
      await reader.page.locator('form button[type=submit]').click()
    }
    const sharedURL = await link.inputValue()
    const originalWorkspace = new URLSearchParams(new URL(sharedURL).hash.slice(1)).get('workspace')
    const other = await reader.api.write('/workspaces', {
      name: 'Other expense workspace',
      timezone: 'Europe/Zurich',
    })
    await expect(other).toBeOK()
    reader.api.csrf = (await other.json()).csrf_token
    await reader.api.settings()
    await reader.api.finishOnboarding()
    let reads = 0
    reader.context.on('request', (request) => {
      if (request.url().endsWith('/expense-grant')) reads++
    })
    await reader.page.reload()
    await unlock(await share.getByLabel(/Give this fingerprint/).inputValue())
    await expect(reader.page.locator('form [role=alert]')).toBeVisible()
    expect(reads).toBe(0)
    expect(
      (
        await reader.api.request.get(revision + '/expense-grant', {
          headers: { 'X-Helvetly-User': reader.id },
        })
      ).status(),
    ).toBe(404)
    const switched = await reader.api.write('/session/workspace', {
      workspace_id: originalWorkspace,
    })
    await expect(switched).toBeOK()
    reader.api.csrf = (await switched.json()).csrf_token
    await reader.page.reload()
    await unlock('0'.repeat(64))
    await expect(reader.page.locator('form [role=alert]')).toBeVisible()
    await expect(reader.page.locator('pre')).toHaveCount(0)
    await expect(reader.page.getByRole('link', { name: receipt.name })).toHaveCount(0)
    await unlock(await share.getByLabel(/Give this fingerprint/).inputValue())
    await expect(reader.page.locator('pre')).toContainText('Confidential supplier')
    const file = reader.page.getByRole('link', { name: receipt.name })
    const content = await file.evaluate(async (a) =>
      Array.from(new Uint8Array(await (await fetch((a as HTMLAnchorElement).href)).arrayBuffer())),
    )
    expect(Buffer.from(content)).toEqual(receipt.buffer)
    const backupCard = reader.page
      .locator('details')
      .filter({ has: reader.page.locator('summary', { hasText: /^Encrypted key backup$/ }) })
    await backupCard.locator('summary').click()
    await backupCard.getByLabel('Unlock file').setInputFiles(readerKey)
    const downloading = reader.page.waitForEvent('download')
    await backupCard.getByRole('button', { name: 'Download' }).click()
    const backup = await downloading
    const fresh = await browser.newContext({
      baseURL,
      storageState: { cookies: await reader.context.cookies(), origins: [] },
    })
    try {
      const restored = await fresh.newPage()
      await restored.goto(sharedURL)
      const recovery = restored
        .locator('details')
        .filter({ has: restored.locator('summary', { hasText: /^Encrypted key backup$/ }) })
      await recovery.locator('summary').click()
      await recovery.getByLabel('Unlock file').setInputFiles(readerKey)
      await recovery.getByLabel('Encrypted key backup', { exact: true }).setInputFiles({
        name: backup.suggestedFilename(),
        mimeType: 'application/octet-stream',
        buffer: await readFile((await backup.path())!),
      })
      await recovery.getByRole('button', { name: 'Restore' }).click()
      await expect(recovery.getByRole('status')).toHaveText('Done')
      await restored
        .getByLabel(/Sender fingerprint confirmed/)
        .fill(await share.getByLabel(/Give this fingerprint/).inputValue())
      await restored.locator('input[name=key]').setInputFiles(readerKey)
      await restored.locator('form button[type=submit]').click()
      await expect(restored.locator('pre')).toContainText('Confidential supplier')
      const bytes = await restored
        .getByRole('link', { name: receipt.name })
        .evaluate(async (a) =>
          Array.from(
            new Uint8Array(await (await fetch((a as HTMLAnchorElement).href)).arrayBuffer()),
          ),
        )
      expect(Buffer.from(bytes)).toEqual(receipt.buffer)
    } finally {
      await fresh.close()
    }
    const fingerprint = await share.getByLabel(/Give this fingerprint/).inputValue()
    await expect(
      await api.write(
        '/members/' + reader.id,
        { role: 'member', scopes: ['read:invoices'] },
        'PATCH',
      ),
    ).toBeOK()
    const denied = reader.context.waitForEvent('response', (response) =>
      response.url().endsWith('/expense-grant'),
    )
    await unlock(fingerprint)
    expect((await denied).status()).toBe(403)
    await expect(reader.page.locator('form [role=alert]')).toBeVisible()
    await expect(reader.page.locator('pre')).toHaveCount(0)
    await expect(file).toHaveCount(0)
    await share.getByRole('button', { name: 'Revoke', exact: true }).click()
    await expect(share.getByRole('status')).toHaveText('Access to this revision has been revoked.')
    await expect(
      await api.write(
        '/members/' + reader.id,
        { role: 'member', scopes: ['read:expenses'] },
        'PATCH',
      ),
    ).toBeOK()
    await reader.page.reload()
    const revoked = reader.context.waitForEvent('response', (response) =>
      response.url().endsWith('/expense-grant'),
    )
    await unlock(fingerprint)
    expect((await revoked).status()).toBe(404)
    await expect(reader.page.locator('form [role=alert]')).toBeVisible()
    await expect(file).toHaveCount(0)

    expect(exposed).toEqual([])
  } finally {
    await reader.context.close()
  }
})

test('migrate an expense draft after checking recovery and reopen it from the private list', async ({
  page,
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  const supplier = 'Supplier only in encrypted draft'
  const expense = await api.save('/expenses', { supplier_name: supplier })
  const legacyPath = '/api/v1/expenses/' + expense.id
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const openCopyForm = async () => {
    await page.goto('/expenses/?id=' + expense.id)
    const copy = page
      .locator('details')
      .filter({ hasText: 'Create encrypted copy of this expense' })
    await copy.locator('summary').click()
    return copy
  }
  const copy = await openCopyForm()
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await copy.getByRole('link', { name: 'Open encrypted snapshot' }).click()
  await page.locator('input[name=key]').setInputFiles(key)
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('form').getByRole('status')).toHaveText(
    'Encrypted copy saved. Removal of the original has not been confirmed.',
  )
  const backupBytes = await exportExpenseKey(page, key)

  const verifiedCopy = await openCopyForm()
  await verifiedCopy
    .getByLabel('Encrypted key backup to verify (optional)')
    .setInputFiles({ ...key, buffer: backupBytes })
  await verifiedCopy.getByLabel('Unlock file').setInputFiles(key)
  const finish = verifiedCopy.getByRole('button', { name: 'Finish private migration' })
  await finish.click()
  await page.getByRole('button', { name: 'Keep it' }).click()
  expect((await api.request.get(legacyPath)).status()).toBe(200)
  await finish.click()
  const migration = page.waitForResponse((response) =>
    response.url().endsWith('/private-migration'),
  )
  await page.getByRole('button', { name: 'Delete the original draft' }).click()
  const response = await migration
  expect(response.status()).toBe(204)
  expect(Object.keys(response.request().postDataJSON()).toSorted()).toEqual([
    'digest',
    'record',
    'revision',
  ])
  await expect(page).toHaveURL(/\/expenses\/snapshot\/?#/)
  expect((await api.request.get(legacyPath)).status()).toBe(404)

  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  try {
    const recovered = await fresh.newPage()
    await recovered.goto('/expenses/snapshot/')
    await restoreExpenseKey(recovered, key, backupBytes)
    const directory = recovered.locator('details').filter({
      has: recovered.locator('summary', { hasText: /^Find private expense snapshots$/ }),
    })
    await directory.locator('summary').click()
    await directory.getByLabel('Unlock file').setInputFiles(key)
    await directory.getByRole('link', { name: new RegExp(supplier) }).click()
    await expect(recovered.locator('input[name=supplier]')).toHaveCount(0)
    await recovered.locator('input[name=key]').setInputFiles(key)
    await recovered.locator('form button[type=submit]').click()
    await expect(recovered.locator('pre')).toContainText(supplier)
    await expect(recovered.locator('form').getByRole('status')).toHaveText(
      'Original draft and its queued receipt files removed.',
    )
  } finally {
    await fresh.close()
  }
})

for (const sharing of ['direct', 'folder']) {
  test(`migrate a shared receipt document with ${sharing} access`, async ({
    page,
    api,
    browser,
    baseURL,
  }) => {
    test.skip(
      process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
      'Requires the private workspace build',
    )
    const expense = await api.save('/expenses', { supplier_name: 'Receipt migration' })
    const original = Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(128)])
    const filename = 'source-' + randomBytes(8).toString('hex') + '.pdf'
    const upload = await api.request.post(`/api/v1/expenses/${expense.id}/receipts`, {
      headers: { 'X-CSRF-Token': api.csrf },
      multipart: { 'files[]': { name: filename, mimeType: 'application/pdf', buffer: original } },
    })
    await expect(upload).toBeOK()
    const list = await api.request.get('/api/v1/documents?search=' + filename)
    await expect(list).toBeOK()
    const [document] = (await list.json()).data
    expect(document.name).toBe(filename)
    const client = await api.client()
    const email = 'receipt-recipient-' + randomBytes(8).toString('hex') + '@example.test'
    await api.save('/clients/' + client.id, { email, portal_enabled: true }, 'PATCH')
    const sharePath =
      sharing === 'folder'
        ? '/documents/folders/' + document.folder_id + '/shares'
        : '/documents/' + document.id + '/shares'
    await expect(await api.write(sharePath, { client_id: client.id })).toBeOK()
    const sessionResponse = await api.request.get('/api/v1/session')
    await expect(sessionResponse).toBeOK()
    const session = await sessionResponse.json()
    const unlock = Array.from(randomBytes(32))
    const run = (target: Page, input: Record<string, unknown>, keyBytes = unlock) =>
      target.evaluate(
        async ({ scope, bytes, operation }) => {
          const worker = new Worker('/__receipt_worker/private-record.worker.mjs', {
            type: 'module',
          })
          const channel = new MessageChannel()
          try {
            return await new Promise((resolve, reject) => {
              worker.addEventListener('error', reject, { once: true })
              channel.port1.addEventListener(
                'message',
                async ({ data }) => {
                  if (data.error) return reject(new Error(data.error))
                  const result = data.result
                  resolve(
                    operation.operation === 'recipient'
                      ? {
                          publicKey: btoa(String.fromCharCode(...new Uint8Array(result.publicKey))),
                          fingerprint: Array.from(new Uint8Array(result.fingerprint), (byte) =>
                            byte.toString(16).padStart(2, '0'),
                          ).join(''),
                        }
                      : result instanceof File
                        ? {
                            name: result.name,
                            bytes: Array.from(new Uint8Array(await result.arrayBuffer())),
                          }
                        : result instanceof ArrayBuffer
                          ? Array.from(new Uint8Array(result))
                          : result,
                  )
                },
                { once: true },
              )
              channel.port1.start()
              worker.postMessage(
                {
                  ...scope,
                  ...operation,
                  ...(Array.isArray(operation.backup)
                    ? { backup: Uint8Array.from(operation.backup).buffer }
                    : {}),
                  ...(typeof operation.expectedFingerprint === 'string'
                    ? {
                        expectedFingerprint: Uint8Array.from(
                          operation.expectedFingerprint.match(/../g) ?? [],
                          (pair) => parseInt(pair, 16),
                        ),
                      }
                    : {}),
                  keyFile: new File([Uint8Array.from(bytes)], 'unlock.key'),
                },
                [channel.port2],
              )
            })
          } finally {
            channel.port1.close()
            worker.terminate()
          }
        },
        {
          scope: { context: { workspace: session.workspace.id }, user: session.user.id },
          bytes: keyBytes,
          operation: input,
        },
      )
    await serveWorker(page.context())
    await page.goto('/expenses/')
    await run(page, { operation: 'recipient' })
    const backup = (await run(page, { operation: 'backup' })) as number[]
    const portal = await browser.newContext({ baseURL: portalURL })
    try {
      await serveWorker(portal)
      const portalScope = await portalPath(api.request)
      const portalPage = await signInToPortal(portal, portalScope, email)
      const portalKey = Array.from(randomBytes(32))
      const identity = { portalAccount: email, user: undefined }
      const recipient = (await run(
        portalPage,
        { ...identity, operation: 'recipient' },
        portalKey,
      )) as {
        fingerprint: string
        publicKey: string
      }
      const migration = {
        operation: 'migrateReceiptDocument',
        documentId: document.id,
        csrfToken: api.csrf,
      }
      const damaged = backup.with(backup.length - 1, backup[backup.length - 1]! ^ 1)
      await expect(run(page, { ...migration, backup: damaged })).rejects.toThrow()
      await expect(
        run(page, {
          ...migration,
          backup,
          receiptRecipients: [{ ...recipient, client: client.id, fingerprint: '00'.repeat(32) }],
        }),
      ).rejects.toThrow()
      expect((await api.read('/documents/' + document.id)).name).toBe(filename)
      await page.goto('/expenses/?id=' + expense.id)
      const copy = page
        .locator('details')
        .filter({ hasText: 'Create encrypted copy of this expense' })
      await copy.locator('summary').click()
      const keyFile = {
        name: 'unlock.key',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(unlock),
      }
      await copy.getByLabel('Encrypted key backup to verify (optional)').setInputFiles({
        ...keyFile,
        buffer: Buffer.from(backup),
      })
      await copy.getByLabel('Unlock file').setInputFiles(keyFile)
      const finish = copy.getByRole('button', { name: 'Finish private migration' })
      await expect(finish).toBeDisabled()
      await copy.getByLabel('Recipient public key').fill(recipient.publicKey)
      await copy
        .getByLabel('Recipient fingerprint confirmed through a separate channel')
        .fill(recipient.fingerprint)
      await finish.click()
      const [replacement, cutover] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().endsWith('/documents/' + document.id + '/private-migration'),
        ),
        page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().endsWith('/expenses/' + expense.id + '/private-migration'),
        ),
        page.getByRole('button', { name: 'Delete the original draft', exact: true }).click(),
      ])
      expect(replacement.status()).toBe(202)
      expect(replacement.request().postDataBuffer()?.includes(original)).toBe(false)
      expect(cutover.status()).toBe(202)
      const signer = copy.getByLabel(
        'Give this fingerprint to the recipient through a separate channel.',
      )
      await expect(signer).toHaveValue(/^[a-f0-9]{64}$/)
      const senderFingerprint = await signer.inputValue()
      expect((await api.request.get('/api/v1/expenses/' + expense.id)).status()).toBe(404)
      const updated = await api.read('/documents/' + document.id)
      expect(updated.folder_id).toBe(document.folder_id)
      expect(updated.links).toHaveLength(0)
      const [record, revision] = String(updated.name).split('.')
      const portalDownload =
        portalScope + 'api/v1/public/portal/documents/' + document.id + '/download'
      const [grant, content] = await Promise.all([
        portal.request.get(portalDownload + '?private_grant=1'),
        portal.request.get(portalDownload + '?private_content=1'),
      ])
      await expect(grant).toBeOK()
      await expect(content).toBeOK()
      const received = await run(
        portalPage,
        {
          ...identity,
          operation: 'openGrantedFile',
          documentId: document.id,
          expectedFingerprint: senderFingerprint,
          privateGrant: (await grant.json()).data,
          encryptedFile: await content.json(),
        },
        portalKey,
      )
      expect(received).toEqual({ name: filename, bytes: Array.from(original) })
      await expect(
        await api.write(sharePath + '?client_id=' + client.id, undefined, 'DELETE'),
      ).toBeOK()
      expect((await portal.request.get(portalDownload + '?private_grant=1')).status()).toBe(404)
      const fresh = await browser.newContext({
        baseURL,
        storageState: { cookies: await page.context().cookies(), origins: [] },
      })
      try {
        await serveWorker(fresh)
        const recovered = await fresh.newPage()
        await recovered.goto('/expenses/')
        await run(recovered, { operation: 'restore', backup })
        const opened = await run(recovered, {
          operation: 'downloadFile',
          documentId: document.id,
          context: {
            workspace: session.workspace.id,
            record,
            revision,
          },
        })
        expect(opened).toEqual({ name: filename, bytes: Array.from(original) })
      } finally {
        await fresh.close()
      }
    } finally {
      await portal.close()
    }
  })
}

test('migrate an imported expense after discarding its review history', async ({ page, api }) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private expense migration',
  )
  await api.settings()
  await api.approveAI()
  const supplier = 'Imported migration supplier'
  const upload = await api.request.post('/api/v1/imports', {
    headers: { 'X-CSRF-Token': api.csrf },
    multipart: {
      kind: 'expenses',
      'files[]': {
        name: 'history.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(`supplier_name,amount,currency\n${supplier},59.00,CHF\n`),
      },
    },
  })
  await expect(upload).toBeOK()
  const batch = (await upload.json()).data as { id: string }
  const path = '/imports/' + batch.id
  let record = ''
  await expect
    .poll(
      async () => {
        const current = await api.read(path)
        record = (current.records as { id: string }[])[0]?.id ?? ''
        return record
      },
      { timeout: 15_000 },
    )
    .not.toBe('')
  const committed = await api.save(path + '/commit', { record_ids: [record] })
  const result = (committed.results as { status: string; entity_id: string }[])[0]!
  expect(result.status).toBe('created')
  const expensePath = '/expenses/' + result.entity_id
  expect((await api.read(expensePath)).source).toBe('import')

  const receipt = {
    name: 'imported-draft-receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(2048)]),
  }
  await expect(
    await api.request.post('/api/v1' + expensePath + '/receipts', {
      headers: { 'X-CSRF-Token': api.csrf },
      multipart: { 'files[]': receipt },
    }),
  ).toBeOK()
  await expect(await api.write(path, {}, 'DELETE')).toBeOK()

  const copy = page.locator('details').filter({ hasText: 'Create encrypted copy' })
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  async function openCopy() {
    await page.goto('/expenses/?id=' + result.entity_id)
    await copy.locator('summary').click()
    return copy
  }
  await openCopy()
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect(copy.getByRole('link', { name: 'Open encrypted snapshot' })).toBeVisible()
  await page.goto('/expenses/snapshot')
  const backup = await exportExpenseKey(page, key)
  await openCopy()
  await copy.getByLabel('Encrypted key backup').setInputFiles({ ...key, buffer: backup })
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await copy.getByRole('button', { name: 'Finish private migration' }).click()
  const [cutover] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(expensePath + '/private-migration')),
    page.getByRole('button', { name: 'Delete the original draft', exact: true }).click(),
  ])
  expect(cutover.status()).toBe(202)
  expect((await api.request.get('/api/v1' + expensePath)).status()).toBe(404)
  await page.waitForURL(/\/expenses\/snapshot/)
  await page.locator('form input[name=key]').setInputFiles(key)
  await page.locator('form button[type=submit]').click()
  const restored = page.getByRole('link', { name: receipt.name })
  await expect(restored).toBeVisible()
  const bytes = await restored.evaluate(async (link: HTMLAnchorElement) =>
    Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())),
  )
  expect(Buffer.from(bytes)).toEqual(receipt.buffer)
  await expect(page.locator('pre')).toContainText(supplier)
})

test('verify a draft receipt backup and replace its public link', async ({
  page,
  api,
  browser,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  const expense = await api.save('/expenses', { supplier_name: 'Receipt verification supplier' })
  const expensePath = '/api/v1/expenses/' + expense.id
  const receipt = {
    name: 'source.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(550000)]),
  }
  const upload = await api.request.post(expensePath + '/receipts', {
    headers: { 'X-CSRF-Token': api.csrf },
    multipart: { 'files[]': receipt },
  })
  await expect(upload).toBeOK()
  const files = (await upload.json()).data as { id: string }[]
  const documents = await api.request.get('/api/v1/documents?search=' + receipt.name)
  await expect(documents).toBeOK()
  const [linked] = (await documents.json()).data
  const old = await api.save('/documents/' + linked.id + '/share-links', { single_use: true })
  const folderSharePath = '/documents/folders/' + linked.folder_id + '/share-links'
  const folderShare = await api.save(folderSharePath, {})
  const receiptRoute = '**' + expensePath + '/receipts/' + files[0]!.id
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const openCopy = async () => {
    await page.goto('/expenses/?id=' + expense.id)
    const copy = page
      .locator('details')
      .filter({ hasText: 'Create encrypted copy of this expense' })
    await copy.locator('summary').click()
    return copy
  }
  const initial = await openCopy()
  await initial.getByLabel('Unlock file').setInputFiles(key)
  await initial.getByRole('link', { name: 'Open encrypted snapshot' }).click()
  const backup = await exportExpenseKey(page, key)

  const copy = await openCopy()
  await copy
    .getByLabel('Encrypted key backup to verify (optional)')
    .setInputFiles({ ...key, buffer: backup })
  let reads = 0
  await page.route(receiptRoute, async (route) => {
    reads++
    if (reads !== 2) return route.continue()
    const response = await route.fetch()
    const body = await response.body()
    body[body.length - 1] = body.readUInt8(body.length - 1) ^ 1
    const headers = response.headers()
    delete headers['x-helvetly-receipt-sha256']
    await route.fulfill({ response, headers, body })
  })
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect(copy.getByRole('alert')).toHaveText(
    'Could not create or verify the encrypted snapshot.',
  )
  expect(reads).toBe(2)
  await page.unroute(receiptRoute)
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect(copy.getByRole('status')).toHaveText(
    'Encrypted snapshot and recovery backup verified.',
  )
  const source = await api.request.get(expensePath + '/receipts')
  await expect(source).toBeOK()
  expect((await source.json()).data).toHaveLength(1)
  const finish = copy.getByRole('button', { name: 'Finish private migration' })
  await expect(copy.getByText(/A public folder link still covers this receipt/)).toBeVisible()
  await expect(finish).toBeDisabled()
  await expect(await api.write(folderSharePath + '?id=' + folderShare.id, {}, 'DELETE')).toBeOK()
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect(finish).toBeEnabled()
  await finish.click()
  const [cutover] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith(expensePath + '/private-migration')),
    page.getByRole('button', { name: 'Delete the original draft', exact: true }).click(),
  ])
  expect(cutover.status()).toBe(202)
  const replacement = copy.getByLabel('Share by link')
  await expect(replacement).toHaveValue(/\/share#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/)
  const replacementUrl = await replacement.inputValue()
  expect((await api.request.get(expensePath)).status()).toBe(404)
  const oldResponse = await api.request.post('/api/v1/public/document-share/download', {
    form: { token: String(old.token) },
  })
  expect(oldResponse.status()).toBe(404)
  const document = await api.read('/documents/' + linked.id)
  expect(document.folder_id).toBe(linked.folder_id)
  expect(document.name).toMatch(/^[a-f0-9-]+\.[a-f0-9-]+\.json$/)
  expect(document.links).toHaveLength(0)
  await copy.getByRole('link', { name: 'Open encrypted snapshot' }).click()
  await page.locator('input[name=key]').setInputFiles(key)
  await page.locator('form button[type=submit]').click()
  const saved = page.getByRole('link', { name: receipt.name })
  await expect(saved).toBeVisible()
  await expect(page.locator('form').getByRole('status')).toHaveText(
    /Receipt cleanup is pending|queued receipt files removed/,
  )
  expect(
    Buffer.from(
      await saved.evaluate(async (link: HTMLAnchorElement) =>
        Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer())),
      ),
    ),
  ).toEqual(receipt.buffer)

  await page.goto(`/documents?folder=${document.folder_id}`)
  await page.getByRole('button', { name: 'Share ' + document.name, exact: true }).click()
  const sharing = page.getByRole('dialog', { name: 'Share document' })
  await sharing.getByRole('radio', { name: 'Share by link' }).check()
  await sharing
    .getByRole('form', { name: 'Create link' })
    .getByLabel('Unlock file')
    .setInputFiles(key)
  await sharing.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(sharing.getByRole('textbox', { name: 'Share by link' })).toHaveValue(replacementUrl)
  const guest = await browser.newContext()
  try {
    const recipient = await guest.newPage()
    await recipient.goto(replacementUrl)
    const [download] = await Promise.all([
      recipient.waitForEvent('download'),
      recipient.getByRole('button', { name: 'Download' }).click(),
    ])
    expect(download.suggestedFilename()).toBe(receipt.name)
    expect(await readFile((await download.path())!)).toEqual(receipt.buffer)
    await recipient.getByRole('button', { name: 'Download' }).click()
    await expect(recipient.getByRole('alert').filter({ hasText: /shared file/ })).toContainText(
      'Could not open the shared file',
    )
  } finally {
    await guest.close()
  }
})

test('copy a booked expense with a multipart receipt and reopen the verified snapshot', async ({
  page,
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const categories = await api.request.get('/api/v1/expense-categories')
  await expect(categories).toBeOK()
  const expense = await api.save('/expenses', {
    supplier_name: 'Source supplier',
    supplier_country: 'CH',
    document_date: '2026-12-05',
    category_id: (await categories.json()).data[0].id,
    input_tax: 'full',
    lines: [{ amount: '108.10', vat_rate: '8.1' }],
  })
  const path = '/expenses/' + expense.id
  const receipt = {
    name: 'source-receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(600000)]),
  }
  const uploaded = await api.request.post('/api/v1' + path + '/receipts', {
    headers: { 'X-CSRF-Token': api.csrf },
    multipart: { 'files[]': receipt },
  })
  await expect(uploaded).toBeOK()
  const approver = await join(api, browser, baseURL, 'Expense approver')
  try {
    const group = await api.save('/approvals/groups', {
      name: 'Management',
      member_ids: [approver.id],
    })
    await api.save(
      '/approvals/policies/expense',
      { enabled: true, min_total: null, rules: [{ group_id: group.id, min: 1 }] },
      'PUT',
    )
    const submitted = await api.save(path + '/approval')
    await approver.api.save(path + '/approval/approve', {
      request_id: submitted.request_id,
      comment: 'Confirmed original receipt',
    })
  } finally {
    await approver.context.close()
  }
  const sourceTrail = (await api.read(path + '/approval')).trail
  await api.save(path + '/book')
  const source = await api.request.get('/api/v1' + path)
  await expect(source).toBeOK()
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  await page.goto('/expenses/?id=' + expense.id)
  const copy = page.locator('details').filter({ hasText: 'Create encrypted copy of this expense' })
  await copy.locator('summary').click()
  const snapshot = copy.getByRole('link', { name: 'Open encrypted snapshot' })
  const sourceRoute = '**/api/v1' + path
  let sourceUser = ''
  await page.context().route(sourceRoute, async (route) => {
    const response = await route.fetch()
    sourceUser = response.headers()['x-helvetly-user'] ?? ''
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'x-helvetly-user': 'another-member' },
    })
  })
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect.poll(() => sourceUser).not.toBe('')
  await expect(copy.getByRole('alert')).toBeVisible()
  await expect(snapshot).toHaveCount(0)
  await page.context().unroute(sourceRoute)
  const receiptRoute = '**/api/v1' + path + '/receipts/*'
  await page.context().route(receiptRoute, (route) => route.abort('internetdisconnected'))
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect(copy.getByRole('alert')).toBeVisible()
  await expect(snapshot).toHaveCount(0)
  const afterFailure = await api.request.get('/api/v1' + path)
  expect((await afterFailure.json()).data).toEqual((await source.json()).data)
  await page.context().unroute(receiptRoute)
  let checkedDigest = ''
  await page.context().route(receiptRoute, async (route) => {
    const response = await route.fetch()
    checkedDigest = response.headers()['x-helvetly-receipt-sha256'] ?? ''
    const bytes = Buffer.from(await response.body())
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1
    await route.fulfill({ response, body: bytes })
  })
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect
    .poll(() => checkedDigest)
    .toBe(createHash('sha256').update(receipt.buffer).digest('hex'))
  await expect(copy.getByRole('alert')).toBeVisible()
  await expect(snapshot).toHaveCount(0)
  await page.context().unroute(receiptRoute)
  const privateRoute = '**/api/v1/private-records/**'
  const committed = new Set<string>()
  let missingAck = ''
  await page.context().route(privateRoute, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    committed.add(route.request().url())
    // This fixture has two receipt parts followed by the expense manifest.
    if (committed.size === 3) {
      missingAck = route.request().url()
      return route.abort('internetdisconnected')
    }
    await route.fulfill({ response })
  })
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect(copy.getByRole('alert')).toBeVisible()
  await expect.poll(() => missingAck).not.toBe('')
  await page.context().unroute(privateRoute)
  await copy.getByLabel('Unlock file').setInputFiles(key)
  await expect(snapshot).toBeVisible()
  const restoredLink = new URL((await snapshot.getAttribute('href')) as string, page.url())
  const restoredAddress = new URLSearchParams(restoredLink.hash.slice(1))
  expect(
    missingAck.endsWith(
      '/' + restoredAddress.get('record') + '/' + restoredAddress.get('revision'),
    ),
  ).toBe(true)
  const listing = await api.request.get(
    missingAck.split('/').slice(0, -2).join('/') + '?resource=expenses',
  )
  await expect(listing).toBeOK()
  expect((await listing.json()).data).toHaveLength(3)
  await snapshot.click()
  await page.locator('input[name=key]').setInputFiles(key)
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('pre')).toContainText('Source supplier')
  expect(JSON.parse(await page.locator('pre').innerText())).toEqual((await source.json()).data)
  const download = page.getByRole('link', { name: receipt.name })
  const digest = await download.evaluate(async (link) => {
    const bytes = await (await fetch((link as HTMLAnchorElement).href)).arrayBuffer()
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
  })
  expect(Buffer.from(digest)).toEqual(createHash('sha256').update(receipt.buffer).digest())
  const backupBytes = await exportExpenseKey(page, key)
  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  try {
    const recovered = await fresh.newPage()
    const sourceRequests: string[] = []
    await fresh.route('**/api/v1/expenses**', (route) => {
      sourceRequests.push(route.request().url())
      return route.abort()
    })
    await recovered.goto('/expenses/snapshot/')
    await restoreExpenseKey(recovered, key, backupBytes)
    const directory = recovered
      .locator('details')
      .filter({ has: recovered.getByText('Find private expense snapshots') })
    await directory.locator('summary').click()
    await directory.getByLabel('Unlock file').setInputFiles(key)
    await expect(directory.getByRole('link')).toHaveCount(1)
    await directory.getByRole('link', { name: /Source supplier/ }).click()
    await expect(recovered.locator('input[name=supplier]')).toHaveCount(0)
    await recovered.locator('input[name=key]').setInputFiles(key)
    await recovered.locator('form button[type=submit]').click()
    await expect(recovered.locator('pre')).toContainText('Source supplier')
    expect(JSON.parse(await recovered.locator('pre').innerText())).toEqual(
      (await source.json()).data,
    )
    const history = recovered
      .locator('details')
      .filter({ has: recovered.locator('summary', { hasText: /^History$/ }) })
    await history.locator('summary').click()
    expect(JSON.parse(await history.locator('code').innerText())).toEqual(sourceTrail)
    await expect(history).toContainText('Confirmed original receipt')
    const restoredDigest = await recovered
      .getByRole('link', { name: receipt.name })
      .evaluate(async (link) => {
        const bytes = await (await fetch((link as HTMLAnchorElement).href)).arrayBuffer()
        return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      })
    expect(restoredDigest).toEqual(digest)
    expect(sourceRequests).toEqual([])
  } finally {
    await fresh.close()
  }
  const recipient = await join(api, browser, baseURL, 'Receipt reader')
  try {
    const allow = async (scope: string) => {
      await expect(
        await api.write('/members/' + recipient.id, { role: 'member', scopes: [scope] }, 'PATCH'),
      ).toBeOK()
    }
    await allow('read:expenses')
    const readerKey = { ...key, buffer: randomBytes(32) }
    const reader = recipient.page
    await reader.goto('/expenses/snapshot/')
    const card = reader
      .locator('details')
      .filter({ has: reader.locator('summary', { hasText: 'Recipient public key' }) })
    await card.locator('summary').click()
    await card.getByLabel('Unlock file').setInputFiles(readerKey)
    const share = page
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: /^Share$/ }) })
    await share.locator('summary').click()
    await share
      .getByLabel('Recipient public key')
      .fill(await card.getByLabel('Recipient public key', { exact: true }).inputValue())
    await share
      .getByLabel(/Recipient fingerprint/)
      .fill(await card.getByLabel(/Confirm this fingerprint/).inputValue())
    await share.getByLabel('Unlock file').setInputFiles(key)
    await share.getByRole('button', { name: 'Share', exact: true }).click()
    const sharedURL = await share.getByLabel(/Shared expense link/).inputValue()
    const pin = await share.getByLabel(/Give this fingerprint/).inputValue()
    const grantedReads = new Set<string>()
    recipient.context.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/expense-grant')) grantedReads.add(url.pathname + url.search)
    })
    await reader.goto(sharedURL)
    await reader.locator('input[name=fingerprint]').fill(pin)
    await reader.locator('input[name=key]').setInputFiles(readerKey)
    await reader.locator('form button[type=submit]').click()
    const decrypted = await reader
      .getByRole('link', { name: receipt.name })
      .evaluate(async (link) => {
        const bytes = await (await fetch((link as HTMLAnchorElement).href)).arrayBuffer()
        return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      })
    expect(decrypted).toEqual(digest)
    expect(grantedReads.size).toBe(3) // The expense manifest and both receipt parts.
    const checkGrantAccess = async (status: number) => {
      await Promise.all(
        Array.from(grantedReads, async (url) => {
          const response = await recipient.api.request.get(url, {
            headers: { 'X-Helvetly-User': recipient.id },
          })
          expect(response.status()).toBe(status)
          await response.dispose()
        }),
      )
    }
    await allow('read:invoices')
    await checkGrantAccess(403)
    await allow('read:expenses')
    await checkGrantAccess(200)
    await share.getByRole('button', { name: 'Revoke' }).click()
    await expect(share.getByRole('status')).toBeVisible()
    await checkGrantAccess(404)
    await reader.reload()
    await reader.locator('input[name=fingerprint]').fill(pin)
    await reader.locator('input[name=key]').setInputFiles(readerKey)
    await reader.locator('form button[type=submit]').click()
    await expect(reader.locator('form [role=alert]')).toBeVisible()
    await expect(reader.getByRole('link', { name: receipt.name })).toHaveCount(0)
  } finally {
    await recipient.context.close()
  }
})

test('leaving a private expense while its save is acknowledged preserves the new page address', async ({
  page,
  api,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  await page.goto('/expenses/snapshot/')
  await page.locator('input[name=supplier]').fill('Navigation test')
  await page.locator('input[name=amount]').fill('10')
  await page.locator('input[name=key]').setInputFiles({
    name: 'unlock.key',
    mimeType: 'application/octet-stream',
    buffer: randomBytes(32),
  })
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (
      message,
      options?: Transferable[] | StructuredSerializeOptions,
    ) {
      if (message.operation === 'createExpenseDraft') {
        const terminate = this.terminate.bind(this)
        this.terminate = () => {
          terminate()
          setTimeout(() => (document.documentElement.dataset.expenseWorkerFinished = 'yes'), 0)
        }
      }
      post.call(this, message, Array.isArray(options) ? { transfer: options } : options)
    }
  })
  const saved = Promise.withResolvers<void>()
  const acknowledge = Promise.withResolvers<void>()
  await page.context().route('**/expense-draft', async (route) => {
    const response = await route.fetch()
    saved.resolve()
    await acknowledge.promise
    await route.fulfill({ response })
  })
  try {
    await page.locator('form button[type=submit]').click()
    await saved.promise
    await page
      .locator('a[href="/expenses"], a[href="/expenses/"]')
      .filter({ visible: true })
      .first()
      .click()
    await expect(page).toHaveURL(/\/expenses\/?$/)
  } finally {
    acknowledge.resolve()
  }
  await expect(page.locator('html')).toHaveAttribute('data-expense-worker-finished', 'yes')
  expect(new URL(page.url()).hash).toBe('')
})

test('an encrypted copy preserves a tax deduction without its source API', async ({
  api,
  page,
}, testInfo) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const supplier = 'Training provider ' + randomBytes(8).toString('hex')
  const expense = await api.save('/expenses', {
    kind: 'private',
    deduction_category: 'training',
    document_date: '2026-12-05',
    currency: 'CHF',
    supplier_name: supplier,
    description: 'Course, "advanced"',
    note: '=confidential',
    lines: [{ amount: '179.35' }],
  })
  const path = '/api/v1/expenses/' + expense.id
  const receipt = {
    name: 'course-receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(4096)]),
  }
  await expect(
    await api.request.post(path + '/receipts', {
      headers: { 'X-CSRF-Token': api.csrf },
      multipart: { 'files[]': receipt },
    }),
  ).toBeOK()
  const source = await api.request.get(path)
  await expect(source).toBeOK()
  const ordinary = await api.request.get('/api/v1/expenses/private-deductions/export?year=2026')
  await expect(ordinary).toBeOK()
  const ordinaryPath = testInfo.outputPath('ordinary.zip')
  await writeFile(ordinaryPath, await ordinary.body())
  const expected = (await source.json()).data
  expect(expected).toMatchObject({
    kind: 'private',
    deduction_category: 'training',
    supplier_name: supplier,
  })
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  await page.goto('/expenses/?id=' + expense.id)
  const copy = page.locator('details').filter({ hasText: 'Create encrypted copy of this expense' })
  await copy.locator('summary').click()
  await copy.getByLabel('Unlock file').setInputFiles(key)
  const link = copy.getByRole('link', { name: 'Open encrypted snapshot' })
  await expect(link).toBeVisible()
  const deleted = await api.write('/expenses/' + expense.id, {}, 'DELETE')
  expect(deleted.status()).toBe(204)
  expect((await api.request.get(path)).status()).toBe(404)
  await page.context().route('**' + path + '**', (route) => route.abort())
  await link.click()
  await page.reload()
  await page.locator('input[name=key]').setInputFiles(key)
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('pre')).toContainText(supplier)
  expect(JSON.parse(await page.locator('pre').innerText())).toEqual(expected)
  const file = page.getByRole('link', { name: receipt.name })
  const content = await file.evaluate(async (a) =>
    Array.from(new Uint8Array(await (await fetch((a as HTMLAnchorElement).href)).arrayBuffer())),
  )
  expect(Buffer.from(content)).toEqual(receipt.buffer)
  const directory = page
    .locator('details')
    .filter({ has: page.getByText('Find private expense snapshots', { exact: true }) })
  await directory.locator('summary').click()
  await directory.getByLabel('Unlock file').setInputFiles(key)
  await directory.getByRole('spinbutton').fill('2026')
  const downloading = page.waitForEvent('download')
  await directory.getByRole('button', { name: 'Export ZIP' }).click()
  const exported = (await (await downloading).path())!
  const entries = names(ordinaryPath)
  expect(names(exported)).toEqual(entries)
  expect(entries).toHaveLength(2)
  for (const entry of entries)
    expect(execFileSync('unzip', ['-p', exported, entry])).toEqual(
      execFileSync('unzip', ['-p', ordinaryPath, entry]),
    )
})

test('create a tax deduction directly in encrypted storage', async ({ api, browser, baseURL }) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const member = await join(api, browser, baseURL, 'Deduction editor')
  const setScope = async (scope: string) => {
    await expect(
      await api.write('/members/' + member.id, { role: 'member', scopes: [scope] }, 'PATCH'),
    ).toBeOK()
  }
  try {
    await setScope('write:expenses')
    const { page } = member
    const supplier = 'Confidential course ' + randomBytes(8).toString('hex')
    const exposed: string[] = []
    page.context().on('request', (request) => {
      if (
        /\/api\/v1\/expenses(?:\/|$)/.test(new URL(request.url()).pathname) ||
        request.postDataBuffer()?.includes(supplier)
      )
        exposed.push(request.url())
    })
    await page.goto('/expenses/snapshot/')
    await page.locator('input[name=documentDate]').fill('2024-12-31')
    await page.locator('input[name=paidOn]').fill('2025-01-02')
    await page.getByLabel('Kind of expense').selectOption('private')
    await page.getByLabel('Deduction category').selectOption('training')
    const receipt = { name: 'course.pdf', mimeType: 'application/pdf', buffer: randomBytes(64) }
    await page.locator('input[name=receipt]').setInputFiles(receipt)
    await page.locator('input[name=supplier]').fill(supplier)
    await page.locator('input[name=amount]').fill('179.35')
    const key = {
      name: 'unlock.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    }
    await page.locator('input[name=key]').setInputFiles(key)
    await page.locator('form button[type=submit]').click()
    await expect(page.locator('pre')).toContainText(supplier)
    expect(JSON.parse(await page.locator('pre').innerText())).toMatchObject({
      kind: 'private',
      deduction_category: 'training',
      total: '179.35',
      vat_total: '0.00',
      input_tax: 'none',
      due_date: null,
    })
    const directory = page
      .locator('details')
      .filter({ has: page.getByText('Find private expense snapshots', { exact: true }) })
    await directory.locator('summary').click()
    await directory.getByLabel('Unlock file').setInputFiles(key)
    const year = directory.getByRole('spinbutton')
    await year.fill('2025')
    await expect(directory.getByRole('link')).toHaveCount(0)
    await year.fill('2024')
    await expect(directory.getByRole('link', { name: new RegExp(supplier) })).toBeVisible()
    const exportButton = directory.getByRole('button', { name: 'Export ZIP' })
    await setScope('read:invoices')
    let downloads = 0
    page.on('download', () => {
      downloads++
    })
    const denied = page.waitForResponse(
      (response) => new URL(response.url()).searchParams.get('resource') === 'expenses',
    )
    await exportButton.click()
    expect((await denied).status()).toBe(403)
    await expect(directory.getByRole('alert')).toBeVisible()
    expect(downloads).toBe(0)
    await setScope('read:expenses')
    const downloading = page.waitForEvent('download')
    await directory.getByRole('button', { name: 'Export ZIP' }).click()
    const download = await downloading
    expect(download.suggestedFilename()).toBe('private-deductions-2024.zip')
    const zipPath = (await download.path())!
    const entries = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).trim().split('\n')
    const receiptPath = entries.find((entry) => entry.startsWith('receipts/'))!
    expect(execFileSync('unzip', ['-p', zipPath, receiptPath])).toEqual(receipt.buffer)
    const csv = execFileSync('unzip', ['-p', zipPath, 'private-deductions-2024.csv'], {
      encoding: 'utf8',
    })
    expect(csv).toContain('2024-12-31,Training & education,' + supplier)
    expect(csv).toContain(receiptPath)
    expect(exposed).toEqual([])
  } finally {
    await member.context.close()
  }
})

import { randomUUID } from 'node:crypto'

import { blankPdf } from '../../apps/platform/src/mocks/blank-pdf'
import { expect, object, openPage, signIn, test, text, uniqueName } from './fixtures'

test('a guest can download a one-time document link once', async ({
  api,
  browser,
  baseURL,
  page,
}) => {
  const bytes = Buffer.from(`%PDF-1.4\n${randomUUID()}\n%%EOF`)
  const upload = await api.request.post('/api/v1/documents', {
    headers: { 'X-CSRF-Token': api.csrf },
    multipart: { file: { name: 'Agreement.pdf', mimeType: 'application/pdf', buffer: bytes } },
  })
  await expect(upload).toBeOK()
  const file = object(object(await upload.json()).data)

  await page.goto('/documents')
  await page.getByRole('button', { name: 'Share Agreement.pdf' }).click()
  const dialog = page.getByRole('dialog', { name: 'Share document' })
  await dialog.getByRole('radio', { name: 'Share by link' }).check()
  await dialog.getByRole('button', { name: /^Visible for/ }).click()
  await page.getByRole('option', { name: '1 hour', exact: true }).click()
  await dialog.getByRole('switch', { name: 'One-time download' }).click()
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const link = dialog.getByRole('textbox', { name: 'Share by link' })
  await expect(link).toHaveValue(/\/share#[A-Za-z0-9_-]{43}$/)
  const address = await link.inputValue()

  const guest = await browser.newContext({ baseURL })
  const recipient = await guest.newPage()
  await recipient.goto(address)
  await expect(recipient.getByRole('heading', { name: 'Shared document' })).toBeVisible()
  await recipient.reload()
  const [download] = await Promise.all([
    recipient.waitForEvent('download'),
    recipient.getByRole('button', { name: 'Download' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('Agreement.pdf')
  expect(await download.failure()).toBeNull()
  const stream = await download.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  expect(Buffer.concat(chunks)).toEqual(bytes)

  const redeemed = await guest.request.post('/api/v1/public/document-share/download', {
    form: { token: new URL(address).hash.slice(1) },
  })
  expect(redeemed.status()).toBe(404)
  await guest.close()

  const list = await api.request.get(`/api/v1/documents/${text(file.id)}/share-links`)
  await expect(list).toBeOK()
  const response = await list.text()
  expect(response).not.toContain(new URL(address).hash.slice(1))
  expect(object(JSON.parse(response)).data).toEqual([
    expect.objectContaining({ single_use: true, used_at: expect.any(String) }),
  ])
})

test('a guest browses a shared folder and downloads a file from a subfolder', async ({
  api,
  browser,
  baseURL,
  page,
}) => {
  const name = uniqueName('Handover')
  const folder = await api.save('/documents/folders', { name })
  const plans = await api.save('/documents/folders', { name: 'Plans', parent_id: folder.id })
  const bytes = Buffer.from(`%PDF-1.4\n${randomUUID()}\n%%EOF`)
  const upload = await api.request.post('/api/v1/documents', {
    headers: { 'X-CSRF-Token': api.csrf },
    multipart: {
      folder_id: text(plans.id),
      file: { name: 'Plan.pdf', mimeType: 'application/pdf', buffer: bytes },
    },
  })
  await expect(upload).toBeOK()

  await openPage(page, '/documents', 'Documents')
  await page.getByText(name, { exact: true }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Share…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Share folder' })
  await dialog.getByRole('radio', { name: 'Share by link' }).check()
  await expect(dialog.getByRole('switch', { name: 'One-time download' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const link = dialog.getByRole('textbox', { name: 'Share by link' })
  await expect(link).toHaveValue(/\/share\/folder#[A-Za-z0-9_-]{43}$/)
  const address = await link.inputValue()

  const guest = await browser.newContext({ baseURL })
  try {
    const recipient = await guest.newPage()
    await recipient.goto(address)
    await expect(recipient.getByRole('heading', { name: 'Shared folder' })).toBeVisible()
    await recipient.getByRole('button', { name: 'Plans' }).click()
    const [download] = await Promise.all([
      recipient.waitForEvent('download'),
      recipient.getByRole('button', { name: 'Download Plan.pdf' }).click(),
    ])
    expect(download.suggestedFilename()).toBe('Plan.pdf')
    const chunks: Buffer[] = []
    for await (const chunk of await download.createReadStream()) chunks.push(Buffer.from(chunk))
    expect(Buffer.concat(chunks)).toEqual(bytes)

    // Revoked: the page and every download answer as for any dead link.
    const listed = await api.request.get(`/api/v1/documents/folders/${text(folder.id)}/share-links`)
    const { data } = object(await listed.json())
    if (!Array.isArray(data) || data.length !== 1) throw new Error('Expected the one folder link')
    await expect(
      await api.write(
        `/documents/folders/${text(folder.id)}/share-links?id=${text(object(data[0]).id)}`,
        {},
        'DELETE',
      ),
    ).toBeOK()
    const opened = await guest.request.post('/api/v1/public/folder-share', {
      form: { token: new URL(address).hash.slice(1) },
    })
    expect(opened.status()).toBe(404)
  } finally {
    await guest.close()
  }
})

test('Documents only shows filed quotes to members with financial access', async ({
  api,
  browser,
  baseURL,
  page,
}) => {
  const client = await api.client()
  const draft = await api.save('/quotes', {
    client_id: client.id,
    lines: [{ description: 'Consulting', quantity: '1', unit_price: '150' }],
  })
  const quote = await api.save(`/quotes/${text(draft.id)}/send`, { email: false })
  const response = await api.request.get(`/api/v1/documents?search=${text(quote.number)}`)
  await expect(response).toBeOK()
  const { data } = object(await response.json())
  if (!Array.isArray(data) || data.length !== 1) throw new Error('Expected the filed quote PDF')
  const pdf = object(data[0])
  const folder = `/documents?folder=${text(pdf.folder_id)}`
  const filename = text(pdf.name)

  await openPage(page, folder, 'Documents')
  await expect(page.getByText(filename, { exact: true })).toBeVisible()

  const email = `documents-reader-${randomUUID()}@example.test`
  await api.save('/members/invitations', {
    email,
    role: 'member',
    scopes: ['read:documents'],
    send_email: false,
  })
  const member = await browser.newContext({ baseURL })
  try {
    await signIn(member.request, email)
    const memberPage = await member.newPage()
    const list = memberPage.waitForResponse(
      (res) => res.url().includes('/api/v1/documents?') && res.url().includes(text(pdf.folder_id)),
    )
    await openPage(memberPage, folder, 'Documents')
    expect((await list).ok()).toBe(true)
    await expect(memberPage.getByText(filename, { exact: true })).toHaveCount(0)
  } finally {
    await member.close()
  }
})

test('reopening the document grid retries a thumbnail after a temporary failure', async ({
  api,
  page,
}) => {
  const name = 'Thumbnail.pdf'
  const upload = await api.request.post('/api/v1/documents', {
    headers: { 'X-CSRF-Token': api.csrf },
    multipart: { file: { name, mimeType: 'application/pdf', buffer: Buffer.from(blankPdf()) } },
  })
  await expect(upload).toBeOK()
  const id = text(object(object(await upload.json()).data).id)
  await page.route(`**/documents/${id}/content`, (route) => route.fulfill({ status: 503 }), {
    times: 1,
  })
  await page.goto('/documents/?q=Thumbnail.pdf')
  const card = page.locator(`[data-key="file:${id}"]`)
  await expect(card.getByText('PDF', { exact: true })).toBeVisible()
  const list = page.getByRole('button', { name: 'List', exact: true })
  await list.click()
  // The switch is a navigation: Grid clicked before List commits replaces it and the card never remounts.
  await expect(list).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Grid', exact: true }).click()
  const image = card.locator('img')
  await expect(image).toBeVisible()
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0)
})

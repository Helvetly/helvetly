import { randomBytes } from 'node:crypto'

import { expect, object, test, text } from './fixtures'

test('expense CSV review and repeated import keep the source and values in the browser', async ({
  api,
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires private expenses')
  await api.settings()
  const session = object(await (await api.request.get('/api/v1/session')).json())
  const workspace = text(object(session.workspace).id)
  const user = text(object(session.user).id)
  await expect(
    await api.request.put('/api/v1/private-records/' + workspace + '/document-upload-policy', {
      headers: { 'X-CSRF-Token': api.csrf, 'X-Helvetly-User': user },
    }),
  ).toBeOK()

  const supplier = 'Confidential supplier & associates'
  const supplierVAT = 'CHE-123.456.789 MWST'
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const csv = {
    name: 'confidential-tax.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'supplier_name;amount;vat_rate;amount_2;vat_rate_2;currency;supplier_country;document_date;reference;charged_amount;charged_currency;supplier_vat_number',
        `${supplier};108,10;8,1;51,30;2,6;CHF;CH;2026-02-28;Supplier-reference-2125;;;${supplierVAT}`,
        'Other supplier;32;;; ;EUR;DE;2026-01-12;Other-ref;;;',
        'Invalid date;32;;;;CHF;CH;2026-02-29;invalid-ref;;;',
        'Converted supplier;32;;;;EUR;DE;2026-01-12;fx-ref;28,80;CHF;',
      ].join('\n'),
    ),
  }
  const writes: string[] = []
  const leaks: string[] = []
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname
    if (request.method() === 'PUT' && pathname.endsWith('/expense-draft')) writes.push(pathname)
    if (
      request.method() === 'POST' &&
      (pathname.includes('/imports') || pathname.includes('/expenses'))
    )
      leaks.push(pathname)
    const bytes = request.postDataBuffer()
    if (
      [supplier, supplierVAT, csv.name, 'Supplier-reference-2125'].some(
        (string) => request.url().includes(encodeURIComponent(string)) || bytes?.includes(string),
      )
    )
      leaks.push(pathname)
  })

  await page.goto('/expenses')
  await page
    .getByRole('button', { name: 'Import private expenses from CSV', exact: true })
    .first()
    .click()
  await expect(page).toHaveURL(/\/expenses\/snapshot\/?\?import=1/)
  const section = page.locator('details').filter({
    has: page.locator('summary', { hasText: /^Import private expenses from CSV$/ }),
  })
  async function review() {
    await section.getByLabel('Unlock file', { exact: true }).setInputFiles(key)
    await section.locator('input[name=csv]').setInputFiles(csv)
    await section.getByRole('button', { name: 'Review CSV' }).click()
    await expect(section.getByRole('checkbox', { name: /Row 2/ })).toBeChecked()
    await expect(section.getByRole('checkbox', { name: /Row 3/ })).toBeDisabled()
    await expect(section.getByRole('checkbox', { name: /Row 4/ })).toBeDisabled()
    await expect(section.getByRole('checkbox', { name: /Row 5/ })).toBeChecked()
  }
  await review()
  expect(writes).toEqual([])
  await section.getByRole('checkbox', { name: /Row 5/ }).uncheck()
  await section.getByRole('button', { name: 'Save selected drafts' }).click()
  const opened = section.getByRole('link', { name: 'Open saved draft' })
  await expect(opened).toBeVisible()
  expect(writes).toHaveLength(1)
  test.info().annotations.push({
    type: 'expected-api-404',
    description: writes[0]!.replace(/\/expense-draft$/, ''),
  })

  const cipher = await api.request.get(writes[0]!.replace(/\/expense-draft$/, ''), {
    headers: { 'X-Helvetly-User': user },
  })
  await expect(cipher).toBeOK()
  const sealed = await cipher.body()
  for (const value of [
    Buffer.from(supplier),
    Buffer.from(supplierVAT),
    Buffer.from(csv.name),
    key.buffer,
    csv.buffer,
  ]) {
    expect(sealed.includes(value)).toBe(false)
  }
  await page.goto('/expenses/snapshot' + (await opened.getAttribute('href')))
  await expect(page.getByRole('button', { name: 'Details', exact: true })).toBeVisible()
  await page.locator('input[name=key]').setInputFiles(key)
  await page.getByRole('button', { name: 'Details', exact: true }).click()
  await expect(page.locator('pre').filter({ hasText: supplier })).toContainText('"total": "159.40"')
  await expect(page.locator('pre').filter({ hasText: supplier })).toContainText(supplierVAT)
  await expect(page.locator('pre').filter({ hasText: supplier })).toContainText(
    '"vat_total": "9.40"',
  )

  await page.goto('/expenses/snapshot?import=1')
  await review()
  await section.getByRole('button', { name: 'Save selected drafts' }).click()
  await expect(section.getByRole('link', { name: 'Open existing draft' })).toBeVisible()
  const converted = section.getByRole('link', { name: 'Open saved draft' })
  await expect(converted).toBeVisible()
  expect(writes).toHaveLength(2)
  test.info().annotations.push({
    type: 'expected-api-404',
    description: writes[1]!.replace(/\/expense-draft$/, ''),
  })
  await page.goto('/expenses/snapshot' + (await converted.getAttribute('href')))
  await expect(page.getByRole('button', { name: 'Details', exact: true })).toBeVisible()
  await page.locator('input[name=key]').setInputFiles(key)
  await page.getByRole('button', { name: 'Details', exact: true }).click()
  const draft = page.locator('pre').filter({ hasText: 'Converted supplier' })
  await expect(draft).toContainText('"exchange_rate_source": "paid_amount"')
  expect(JSON.parse(await draft.innerText()).base.total).toBe('28.80')
  expect(leaks).toEqual([])
})

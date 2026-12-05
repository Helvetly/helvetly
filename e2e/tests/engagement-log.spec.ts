import { expect, object, openPage, test, text, today, uniqueName } from './fixtures'

const dayBefore = (iso: string) => {
  const day = new Date(`${iso}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() - 1)
  return day.toISOString().slice(0, 10)
}

test('Log delivery in the detail opens a dialog that logs a delivery, with client performance on the invoice, and points at the date when it falls before the start', async ({
  page,
  api,
}) => {
  const client = await api.client()
  const engagement = await api.save('/engagements', {
    client_id: text(client.id),
    title: uniqueName('E2E Log'),
    quantity: '10',
    unit: 'hour',
    billing: 'arrears',
    // Only a line per entry can carry the client performance.
    invoice_detail: 'per_entry',
    unit_price: '100',
    price_basis: 'net',
    currency: 'CHF',
    vat_category: 'S',
    vat_rate: '8.1',
    start_date: today(),
    recurrence: 'monthly',
  })
  const entries = `/engagements/${text(engagement.id)}/entries`
  // The API names the day to pick, for any client that skips the form's own check.
  const refused = await api.write(entries, { date: dayBefore(today()), quantity: '1' })
  expect(refused.status()).toBe(422)
  const fields = object(object(object(await refused.json()).error).details).fields
  expect(text(object(fields).date)).toMatch(/^Pick a date from .+ \(the engagement's start\)\.$/)

  await openPage(page, `/engagements?id=${text(engagement.id)}`, 'Engagement detail')
  // The drawer only shows the engagement; Log delivery in the Entries header opens the form in a dialog.
  await expect(page.getByRole('textbox', { name: 'Quantity' })).toHaveCount(0)
  const logDelivery = page.getByRole('button', { name: 'Log delivery' })
  const form = page.getByRole('dialog', { name: 'Log delivery' })
  await logDelivery.click()
  const date = form.getByLabel('Date')
  await date.fill(dayBefore(today()))
  await form.getByRole('textbox', { name: 'Quantity' }).fill('1')
  await form.getByRole('button', { name: /^Log 1/ }).click()
  await expect(form.getByText(/Pick a date from .+ \(the engagement's start\)\./)).toBeVisible()
  await expect(date).toHaveAttribute('aria-invalid', 'true')

  await date.fill(today())
  await expect(date).not.toHaveAttribute('aria-invalid')
  await form.getByRole('textbox', { name: 'Client performance' }).fill('Well prepared')
  await form.getByRole('checkbox', { name: 'Also print on the invoice line' }).check()
  await form.getByRole('button', { name: /^Log 1/ }).click()
  await expect(page.getByText(/Logged 1/)).toBeVisible()
  await expect(form).toBeHidden()
  await expect(logDelivery).toBeFocused()
  const list = await api.request.get(`/api/v1${entries}`)
  const saved = object(await list.json()).data
  if (!Array.isArray(saved)) throw new Error('Expected the entries')
  expect(saved.map((entry) => object(entry).date)).toEqual([today()])
  expect(object(saved[0])).toMatchObject({
    client_performance: 'Well prepared',
    client_performance_on_invoice: true,
  })

  // Past what is left of the 10 agreed: Enter asks first, Cancel logs nothing, Log anyway logs it.
  await logDelivery.click()
  const quantity = form.getByRole('textbox', { name: 'Quantity' })
  await quantity.fill('10')
  await quantity.press('Enter')
  const ask = page.getByRole('dialog', { name: 'Log beyond the engagement?' })
  await expect(ask).toContainText(/This goes 1 h beyond the 10 h agreed for this period\./)
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toBeHidden()
  const count = async () => {
    const data = object(await (await api.request.get(`/api/v1${entries}`)).json()).data
    return Array.isArray(data) ? data.length : -1
  }
  expect(await count()).toBe(1)
  await quantity.press('Enter')
  await ask.getByRole('button', { name: 'Log anyway' }).click()
  await expect(page.getByText(/Logged 10/)).toBeVisible()
  expect(await count()).toBe(2)
})

test('an owner can undo a pending engagement cancellation in both menus', async ({ page, api }) => {
  const client = await api.client()
  const title = uniqueName('Cancellation')
  const engagement = await api.save('/engagements', {
    client_id: text(client.id),
    title,
    quantity: '5',
    unit: 'hour',
    unit_price: '80',
    start_date: today(),
    recurrence: 'monthly',
  })
  const path = `/engagements/${text(engagement.id)}`
  await page.goto('/engagements')
  const actions = page.getByRole('button', { name: `Actions for ${title}` })
  await actions.click()
  await page.getByRole('menuitem', { name: 'Cancel engagement', exact: true }).click()
  await expect.poll(async () => (await api.read(path)).cancelled_on).not.toBeNull()

  await page.reload()
  await actions.click()
  await expect(page.getByRole('menuitem', { name: 'Resume', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Cancel engagement' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto(`/engagements?id=${text(engagement.id)}`)
  await page.getByRole('button', { name: 'Change status: Active' }).click()
  await page.getByRole('menuitem', { name: 'Resume', exact: true }).click()
  await expect.poll(async () => (await api.read(path)).cancelled_on).toBeNull()

  await page.reload()
  await page.getByRole('button', { name: 'Change status: Active' }).click()
  await expect(page.getByRole('menuitem', { name: 'Cancel engagement' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Resume', exact: true })).toHaveCount(0)
})

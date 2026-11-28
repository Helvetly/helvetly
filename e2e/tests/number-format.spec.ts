import { expect, object, test, text, today } from './fixtures'

test('a custom number format is refused without a running number, saved from the browser and numbers issued invoices', async ({
  page,
  api,
}) => {
  await api.settings()
  await page.goto('/settings/documents')
  const numbering = page.getByRole('region', { name: 'Numbering' })
  await numbering.getByRole('button', { name: /Number format/ }).click()
  await page.getByRole('option', { name: /Custom format/ }).click()
  const field = numbering.getByRole('textbox', { name: 'Custom format' })

  await field.fill('E2E/{YYYY}')
  await numbering.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(numbering.getByText('Put the running number in exactly once.')).toBeVisible()
  // the API refuses it too, whatever the browser lets through
  const refused = await api.write('/invoice-settings', { number_format: 'E2E/{YYYY}' }, 'PUT')
  expect(refused.status()).toBe(422)

  await field.fill('E2E/{TYPE}/{MM}/{YYYY}/{NN}')
  const [year, month] = today().split('-')
  // the next numbers sit in a portalled popover behind the (i) beside the format
  await numbering.getByRole('button', { name: 'Next numbers' }).click()
  await expect(page.getByRole('dialog', { name: 'Next numbers' })).toContainText(
    `E2E/INV/${month}/${year}/01`,
  )
  await page.keyboard.press('Escape')
  await numbering.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(numbering.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(field).toHaveValue('E2E/{TYPE}/{MM}/{YYYY}/{NN}')

  const client = await api.client()
  const first = await api.save(`/invoices/${text((await api.draft(client)).id)}/issue`)
  const second = await api.save(`/invoices/${text((await api.draft(client)).id)}/issue`)
  expect([first.number, second.number]).toEqual([
    `E2E/INV/${month}/${year}/01`,
    `E2E/INV/${month}/${year}/02`,
  ])
  const listed = await api.request.get(`/api/v1/invoices/${text(second.id)}`)
  expect(object(object(await listed.json()).data).number).toBe(`E2E/INV/${month}/${year}/02`)
})

test('legacy invoice settings links open Documents with their focus and anchor', async ({
  page,
  api,
}) => {
  await api.settings()
  await page.goto('/settings/invoices?focus=qr_bill_enabled#payment')
  await expect(page).toHaveURL(/\/settings\/documents\/?\?focus=qr_bill_enabled#payment$/)
  await expect(page.getByRole('switch', { name: 'Swiss QR bill' })).toBeFocused()
})

test('PDF footer contacts default on and can be switched off independently', async ({
  page,
  api,
}) => {
  await page.goto('/settings/documents#defaults')
  const defaults = page.getByRole('region', { name: 'Defaults', exact: true })
  const phone = defaults.getByRole('switch', { name: 'Show phone in the footer' })
  const email = defaults.getByRole('switch', { name: 'Show email in the footer' })
  await expect(phone).toBeChecked()
  await expect(email).toBeChecked()
  await phone.click()
  await defaults.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(defaults.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(phone).not.toBeChecked()
  await expect(email).toBeChecked()
  await email.click()
  await defaults.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(defaults.getByText('Saved', { exact: true })).toBeVisible()
  const settings = await api.read('/invoice-settings')
  expect(settings).toMatchObject({ show_footer_phone: false, show_footer_email: false })
})

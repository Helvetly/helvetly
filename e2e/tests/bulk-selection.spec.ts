import type { Page } from '@playwright/test'

import { expect, object, test, text, today, type FinancialAPI } from './fixtures'

type List = 'clients' | 'products' | 'engagements'
type Item = { id: string; name: string }

async function seed(api: FinancialAPI, list: List): Promise<Item[]> {
  const client = list === 'engagements' ? await api.client() : undefined
  // The smallest page size offered by the list is 25.
  return Promise.all(
    Array.from({ length: 26 }, async (_, index) => {
      const name = `Selection row ${String(index + 1).padStart(2, '0')}`
      const data =
        list === 'engagements'
          ? {
              client_id: client?.id,
              title: name,
              quantity: '5',
              unit: 'hour',
              unit_price: '80',
              start_date: today(),
              recurrence: 'monthly',
            }
          : list === 'products'
            ? { name, unit_price: '80' }
            : { name }
      return { name, id: text((await api.save(`/${list}`, data)).id) }
    }),
  )
}

async function selectFirstVisible(page: Page, items: Item[]): Promise<Item> {
  const checkbox = page
    .getByRole('table')
    .getByRole('checkbox', { name: /^Select Selection row/ })
    .first()
  const label = await checkbox.getAttribute('aria-label')
  const item = items.find((row) => label === `Select ${row.name}`)
  if (!item) throw new Error(`Unknown row checkbox: ${label}`)
  await checkbox.check()
  return item
}

for (const list of ['clients', 'products', 'engagements'] as const) {
  test(`${list} export and delete exactly the selection shown after paging`, async ({
    api,
    page,
  }) => {
    const items = await seed(api, list)
    await page.goto(`/${list}`)
    const pager = page.getByRole('navigation', { name: 'Pages' })
    await pager.getByRole('button', { name: '50 / page' }).click()
    await page.getByRole('menuitemradio', { name: '25', exact: true }).click()
    await expect(pager).toContainText('1–25 of 26')

    if (list !== 'engagements') {
      await page.goto(`/${list}?page=9&q=Selection&sort=-name`)
      await expect(pager).toContainText('26–26 of 26')
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get('page') === '2' &&
          url.searchParams.get('q') === 'Selection' &&
          url.searchParams.get('sort') === '-name',
      )
      await pager.getByRole('button', { name: 'Previous page' }).click()
      await expect(pager).toContainText('1–25 of 26')
    }

    const toolbar = page.getByRole('toolbar', { name: 'Selected rows' })
    const first = await selectFirstVisible(page, items)
    await expect(toolbar).toContainText('Selected: 1')
    await pager.getByRole('button', { name: 'Next page' }).click()
    await expect(pager).toContainText('26–26 of 26')
    const keepsSelection = list === 'clients'
    if (keepsSelection) await expect(toolbar).toContainText('Selected: 1')
    else await expect(toolbar).toBeHidden()
    const second = await selectFirstVisible(page, items)
    expect(second.id).not.toBe(first.id)
    const selected = keepsSelection ? [first, second] : [second]
    await expect(toolbar).toContainText(`Selected: ${selected.length}`)

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      toolbar.getByRole('button', { name: 'Export CSV' }).click(),
    ])
    const parts: Buffer[] = []
    for await (const part of await download.createReadStream()) parts.push(Buffer.from(part))
    const csv = Buffer.concat(parts).toString('utf8')
    expect(
      items
        .filter(({ name }) => csv.includes(name))
        .map(({ id }) => id)
        .toSorted(),
    ).toEqual(selected.map(({ id }) => id).toSorted())

    await toolbar.getByRole('button', { name: 'Delete', exact: true }).click()
    const title = keepsSelection
      ? 'Delete 2 clients?'
      : list === 'products'
        ? `Delete ${second.name}?`
        : 'Delete this engagement?'
    const dialog = page.getByRole('dialog', { name: title, exact: true })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: /^Delete/ }).click()
    await expect(toolbar).toBeHidden()

    const remaining = page
      .getByRole('table')
      .getByRole('checkbox', { name: /^Select Selection row/ })
    await expect(remaining).toHaveCount(26 - selected.length)
    await page.reload()
    await expect(remaining).toHaveCount(26 - selected.length)
    const status = async (id: string) => (await api.request.get(`/api/v1/${list}/${id}`)).status()
    await Promise.all(selected.map((item) => expect.poll(() => status(item.id)).toBe(404)))
    const untouched = items.find((item) => item.id !== first.id && item.id !== second.id)!
    expect(await status(untouched.id)).toBe(200)
    if (!keepsSelection) expect(await status(first.id)).toBe(200)
  })
}

for (const list of ['expenses', 'invoices', 'quotes'] as const) {
  test(`${list} return an empty filtered list to its first page`, async ({ api, page }) => {
    const empty = await api.request.get(`/api/v1/${list}?page=9`)
    await expect(empty).toBeOK()
    expect(object(await empty.json()).meta).toMatchObject({ page: 9, total_pages: 0 })
    await page.goto(`/${list}?page=9&q=no-matching-record&sort=total`)
    await expect(page).toHaveURL(
      (url) =>
        !url.searchParams.has('page') &&
        url.searchParams.get('q') === 'no-matching-record' &&
        url.searchParams.get('sort') === 'total',
    )
  })
}

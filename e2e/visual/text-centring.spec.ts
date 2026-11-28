import { expect, test } from '@playwright/test'

import { offCentre } from './text-centring'

test('the check sees a label a pixel too high', async ({ page }) => {
  await page.setContent(
    `<button style="display:inline-flex;align-items:center;height:28px;padding:0 10px 2px;font:13px/1 Inter, sans-serif">Save draft</button>`,
  )
  expect(await offCentre(page)).not.toEqual([])
})

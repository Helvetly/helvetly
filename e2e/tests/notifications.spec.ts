import { randomUUID } from 'node:crypto'

import { expect, signIn, test } from './fixtures'

test('a teammate joining reaches the bell, which forgets it 5 minutes after it was read', async ({
  api,
  page,
  browser,
  baseURL,
}) => {
  // The browser's clock drives the bubble's 5-minute cutoff (read_after), so it can be moved ahead.
  await page.clock.install()
  await page.goto('/clients')
  // The sidebar's Notifications item, under Ask Heidi; its description is the unread count.
  const bell = page.getByRole('button', { name: 'Notifications', exact: true })
  await expect(bell).toHaveAccessibleDescription('')

  // The action: an invited person signs in and joins; the owner is told.
  const email = `e2e-joiner-${randomUUID()}@example.test`
  await api.save('/members/invitations', { email, role: 'member', send_email: false })
  const joiner = await browser.newContext({ baseURL })
  try {
    await signIn(joiner.request, email)
  } finally {
    await joiner.close()
  }

  // The bell checks every minute.
  await page.clock.runFor(61_000)
  await expect(bell).toHaveAccessibleDescription('1 unread')

  // Opening the bubble marks nothing read; "Mark all as read" does.
  await bell.click()
  const bubble = page.getByRole('dialog', { name: 'Notifications' })
  const item = bubble.getByRole('region', { name: 'Updates' }).getByText(/joined the workspace/)
  await expect(item).toBeVisible()
  await expect(bubble.getByText('New', { exact: true })).toBeVisible()
  await expect(bell).toHaveAccessibleDescription('1 unread')
  await bubble.getByRole('button', { name: 'Mark all as read' }).click()
  await expect(bell).toHaveAccessibleDescription('')

  // Read a minute ago: still in the bubble, without the dot.
  await page.keyboard.press('Escape')
  await bell.click()
  await expect(item).toBeVisible()
  await expect(bubble.getByText('New', { exact: true })).toHaveCount(0)

  // Read more than 5 minutes ago: gone from the bubble.
  await page.keyboard.press('Escape')
  await page.clock.fastForward('06:00')
  await bell.click()
  await expect(bubble.getByText('You’re all caught up')).toBeVisible()
  await expect(item).toHaveCount(0)

  // It stays on the Notifications page.
  await bubble.getByRole('link', { name: 'View all notifications' }).click()
  await expect(page).toHaveURL(/\/notifications\/?$/)
  await expect(page.getByRole('link', { name: /joined the workspace/ }).first()).toBeVisible()
  const response = await page.request.get('/api/v1/notifications')
  const body: unknown = await response.json()
  expect(JSON.stringify(body)).toContain(email)

  // Preferences are their own settings tab; the old addresses (an email's link, the old tab) land there too.
  await page.getByRole('link', { name: 'Preferences' }).click()
  await expect(page).toHaveURL(/\/settings\/notifications\/?$/)
  const prefs = page.getByRole('heading', { name: 'Notification preferences', level: 1 })
  await expect(prefs).toBeVisible()
  await expect(page.getByRole('button', { name: /Team/ })).toBeVisible()
  await page.goto('/notifications?prefs=1')
  await expect(page).toHaveURL(/\/settings\/notifications\/?$/)
  await expect(prefs).toBeVisible()
  await page.goto('/account/notifications')
  await expect(page).toHaveURL(/\/settings\/notifications\/?$/)
  await expect(prefs).toBeVisible()
  await page.goto('/account#notifications')
  await expect(page).toHaveURL(/\/settings\/notifications\/?$/)
  await expect(prefs).toBeVisible()
})

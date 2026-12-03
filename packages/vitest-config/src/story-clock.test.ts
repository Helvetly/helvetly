import { resetStoryClock, storyNow } from './story-clock'

test('new Date() and Date.now() start at the story instant and tick; explicit dates stay put', async () => {
  resetStoryClock()
  const start = Date.now()
  expect(start - storyNow).toBeGreaterThanOrEqual(0)
  expect(start - storyNow).toBeLessThan(1000)
  expect(Math.abs(new Date().getTime() - start)).toBeLessThan(1000)
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect(Date.now()).toBeGreaterThan(start)
  expect(new Date('2025-01-02T03:04:05Z').toISOString()).toBe('2025-01-02T03:04:05.000Z')
  expect(new Date(0).getTime()).toBe(0)
  expect(new Date()).toBeInstanceOf(Date)
  expect(Date.UTC(2026, 0, 1)).toBe(Date.parse('2026-01-01T00:00:00Z'))
  expect(Date()).toMatch(/ 2026 /)
})

test('resetStoryClock starts the next story at the same instant', async () => {
  await new Promise((resolve) => setTimeout(resolve, 30))
  resetStoryClock()
  expect(Date.now() - storyNow).toBeLessThan(1000)
})

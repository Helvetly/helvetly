import type { APIRequestContext } from '@playwright/test'

import { expect, object, test, text, uniqueName } from './fixtures'
import { objects, soon, zurichLocal } from './scheduling-fixtures'

// calsync's fake Zoom, served by the API under test (HELVETLY_E2E_FAKE_CALENDARS in scripts/e2e-server.mjs).
const fake = '/api/test/fake-calendars/zoom/_test'

/** The fake Zoom's meeting with this join link: its start, or null once it was deleted. */
async function meetingAt(request: APIRequestContext, joinURL: string) {
  const response = await request.post(`${fake}/events`, { data: {} })
  await expect(response).toBeOK()
  const events = object(await response.json()).events
  const meeting = (Array.isArray(events) ? events.map(object) : []).find(
    (each) => text(each.Meeting) === joinURL,
  )
  return meeting ? text(meeting.Start) : null
}

test('a host connects Zoom: an online session gets its meeting, which follows a move and goes with the cancellation', async ({
  api,
  page,
}) => {
  test.setTimeout(90_000)
  const landed = await page.request.get('/api/v1/scheduling/zoom/connect')
  expect(new URL(landed.url()).pathname).toMatch(/^\/settings\/scheduling\/?$/)
  expect(new URL(landed.url()).searchParams.get('zoom')).toBe('connected')
  const calendars = object(await (await api.request.get('/api/v1/scheduling/calendars')).json())
  expect(object(calendars.zoom).connection).toMatchObject({
    account_email: 'host@zoom.test',
    status: 'active',
  })
  expect(JSON.stringify(calendars)).not.toMatch(/"(at|rt)-/)

  await page.goto('/settings/scheduling')
  await expect(page.getByText('host@zoom.test')).toBeVisible()

  const client = await api.client(uniqueName('Zoom client'))
  const start = soon(60 * 24 * 3)
  const created = await api.save('/scheduling/events', {
    client_id: text(client.id),
    title: uniqueName('Zoom session'),
    starts_local: zurichLocal(start),
    time_zone: 'Europe/Zurich',
    duration_minutes: 45,
    mode: 'online',
    meeting: { provider: 'zoom' },
    notify: false,
  })
  const meeting = object(object(created.event).meeting)
  const joinURL = text(meeting.url)
  expect(meeting.provider).toBe('zoom')
  expect(joinURL).toMatch(/^https:\/\/zoom\.us\/j\/\d+$/)
  expect(new Date(text(await meetingAt(page.request, joinURL))).getTime()).toBe(start.getTime())
  const [occurrence] = objects(created.occurrences)
  if (!occurrence) throw new Error('Expected the session')
  const id = text(occurrence.id)

  // The session's .ics carries the link like a Meet or Teams one.
  const ics = await api.request.get(`/api/v1/scheduling/occurrences/${id}/ics`)
  await expect(ics).toBeOK()
  expect(await ics.text()).toContain(joinURL)

  // Moved two hours later: the meeting follows (in the background).
  const moved = new Date(start.getTime() + 2 * 3_600_000)
  await expect(
    await api.write(
      `/scheduling/occurrences/${id}`,
      { starts_local: zurichLocal(moved), notify: false },
      'PATCH',
    ),
  ).toBeOK()
  await expect
    .poll(async () => new Date(text(await meetingAt(page.request, joinURL))).getTime(), {
      timeout: 15_000,
    })
    .toBe(moved.getTime())

  // Cancelled: no session holds the meeting any more, so it is deleted in Zoom.
  await expect(
    await api.write(`/scheduling/occurrences/${id}/cancel`, { as: 'on_time', notify: false }),
  ).toBeOK()
  await expect.poll(() => meetingAt(page.request, joinURL), { timeout: 15_000 }).toBeNull()

  // Disconnecting forgets the account at once.
  expect((await api.write('/scheduling/zoom', {}, 'DELETE')).status()).toBe(204)
  const after = object(await (await api.request.get('/api/v1/scheduling/calendars')).json())
  expect(object(after.zoom).connection).toBeNull()
})

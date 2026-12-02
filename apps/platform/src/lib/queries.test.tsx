import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'

import { useSession } from '@/lib/queries'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())
afterEach(() => server.resetHandlers())

const session = (language: string | null | undefined) => ({
  user: { id: 'usr_1', email: 'a@example.com', name: 'Ana', avatar_url: null, language },
  workspace: { id: 'wsp_1', name: 'Acme', timezone: 'UTC', number_format: null },
  role: 'owner',
  scopes: ['*:*'],
  onboarded: true,
  csrf_token: 'csrf',
})

async function readSession(language: string | null | undefined) {
  const saved: unknown[] = []
  server.use(
    http.get('/api/v1/session', () => HttpResponse.json(session(language))),
    http.put('/api/v1/account/language', async ({ request }) => {
      saved.push(await request.json())
      return new HttpResponse(null, { status: 204 })
    }),
  )
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useSession(), { wrapper })
  await waitFor(() => expect(result.current.data).toBeDefined())
  return { saved, user: result.current.data!.user }
}

// The UI's language is saved for the person, so their notification emails are written in it.
test('saves the UI language when the session has another or none', async () => {
  const { saved, user } = await readSession(null)
  await waitFor(() => expect(saved).toEqual([{ language: 'en' }]))
  expect(user.language).toBe('en')
  expect((await readSession('de')).saved).toEqual([{ language: 'en' }])
})

test('leaves a saved language that matches, and an older API without one, alone', async () => {
  const same = await readSession('en')
  const older = await readSession(undefined)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(same.saved).toEqual([])
  expect(older.saved).toEqual([])
})

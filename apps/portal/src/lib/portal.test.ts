import { ApiError, setUnauthorizedHandler } from '@helvetly/ui/lib/http'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import {
  portalHandlers,
  portalInvoices,
  portalPaidIn,
  portalSession,
  unauthenticated,
} from '@/mocks/portal'

import {
  deletePortalAvatar,
  getPortalSession,
  listPortalInvoices,
  portalDocumentUrl,
  portalInvoicePdfUrl,
  requestProfileChange,
  sessionFrom,
  verifyPortalCode,
} from './portal'

const server = setupServer(...portalHandlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('portal client', () => {
  it('returns null on 401', async () => {
    server.use(http.get('/api/v1/public/portal/session', unauthenticated))
    expect(await getPortalSession()).toBeNull()
  })

  it('lists invoices', async () => {
    expect(await listPortalInvoices()).toEqual({ data: portalInvoices, paid_in: portalPaidIn })
  })

  it('builds download urls', () => {
    expect(portalInvoicePdfUrl('inv_1')).toBe('/api/v1/public/portal/invoices/inv_1/pdf')
    expect(portalDocumentUrl('d 1')).toBe('/api/v1/public/portal/documents/d%201/download')
  })

  it('sends the session csrf token with a change request', async () => {
    await getPortalSession()
    expect(await requestProfileChange({ city: 'Zürich' })).toMatchObject({
      id: 'ccr_1',
      fields: { city: 'Zürich' },
    })
  })

  // The upload's multipart body is covered by the Photo stories in a real browser: jsdom's FormData
  // does not reach Node's fetch.
  it('removes the photo with the session csrf token', async () => {
    await getPortalSession()
    await expect(deletePortalAvatar()).resolves.toBeNull()
  })

  it('reads a session without avatar_url as having no photo', () => {
    const { avatar_url: _none, ...older } = portalSession
    expect(sessionFrom(older).avatar_url).toBe('')
  })

  it('takes the csrf token from verify', async () => {
    expect(await verifyPortalCode('a@b.ch', '123456')).toEqual({ csrf_token: 'portal-csrf' })
  })

  it('surfaces 422 field details', async () => {
    await getPortalSession()
    const error = await requestProfileChange({ zip: 'bad' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error instanceof ApiError && error.details).toEqual({ fields: { zip: 'invalid' } })
  })

  it('handles an expired protected request while a signed-out session probe stays on login', async () => {
    const expired = vi.fn<() => void>()
    setUnauthorizedHandler(expired)
    server.use(
      http.get('/api/v1/public/portal/session', unauthenticated),
      http.get('/api/v1/public/portal/invoices', unauthenticated),
    )
    try {
      expect(await getPortalSession()).toBeNull()
      expect(expired).not.toHaveBeenCalled()
      await expect(listPortalInvoices()).rejects.toMatchObject({ status: 401 })
      expect(expired).toHaveBeenCalledOnce()
    } finally {
      setUnauthorizedHandler(() => {})
    }
  })

  it('reads a session from an older API without email or clients', async () => {
    const { email: _, clients: __, ...older } = portalSession
    server.use(http.get('/api/v1/public/portal/session', () => HttpResponse.json(older)))
    expect(await getPortalSession()).toEqual({
      ...older,
      email: '',
      clients: [
        { id: older.client.id, name: older.client.name, workspace_name: older.workspace.name },
      ],
    })
  })
})

describe('portal sign-in', () => {
  it('sends the browser zone with the code', async () => {
    let sent: unknown
    server.use(
      http.post('/api/v1/public/portal/auth/verify', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ csrf_token: 't' }, { status: 201 })
      }),
    )
    await verifyPortalCode('a@b.ch', '123456')
    expect(sent).toEqual({
      email: 'a@b.ch',
      code: '123456',
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  })
})

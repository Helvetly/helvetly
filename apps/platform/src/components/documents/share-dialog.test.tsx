import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { DocFile } from '@/lib/documents'
import type * as PrivateFile from '@/lib/private-file'

import { ShareDialog } from './share-dialog'

const privateMode = vi.hoisted(() => ({ enabled: false }))
vi.mock('@/lib/private-file', async (importOriginal) => ({
  ...(await importOriginal<typeof PrivateFile>()),
  get privateFileUploads() {
    return privateMode.enabled
  },
}))

let shares: { client_id: string; client_name: string; shared_at: string }[] = []
let owners: { client_id: string; client_name: string }[] = []
let clients = [
  { id: 'cli_1', name: 'Keller AG', contacts: [] },
  { id: 'cli_2', name: 'Meier GmbH', contacts: [] },
]
const posted: unknown[] = []
const deleted: string[] = []

const server = setupServer(
  http.get('/api/v1/documents/doc_1/shares', () => HttpResponse.json({ data: shares, owners })),
  http.get('/api/v1/clients', () => HttpResponse.json({ data: clients })),
  http.post('/api/v1/documents/doc_1/shares', async ({ request }) => {
    const body = {
      client_id: String(
        Object.entries((await request.json()) ?? {}).find(([k]) => k === 'client_id')?.[1],
      ),
    }
    posted.push(body)
    shares = [
      ...shares,
      { client_id: body.client_id, client_name: 'Meier GmbH', shared_at: '2026-11-10T10:00:00Z' },
    ]
    return new HttpResponse(null, { status: 204 })
  }),
  http.delete('/api/v1/documents/doc_1/shares', ({ request }) => {
    const client = new URL(request.url).searchParams.get('client_id')
    deleted.push(String(client))
    shares = shares.filter((share) => share.client_id !== client)
    return new HttpResponse(null, { status: 204 })
  }),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  privateMode.enabled = false
  server.resetHandlers()
  shares = []
  owners = []
  clients = [
    { id: 'cli_1', name: 'Keller AG', contacts: [] },
    { id: 'cli_2', name: 'Meier GmbH', contacts: [] },
  ]
  posted.length = 0
  deleted.length = 0
})
afterAll(() => server.close())

const file = (links: DocFile['links'] = []) =>
  ({ id: 'doc_1', name: 'Contract.pdf', kind: 'pdf', links }) satisfies Pick<
    DocFile,
    'id' | 'name' | 'kind' | 'links'
  >

function open(doc: Pick<DocFile, 'id' | 'name' | 'kind' | 'links'>) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ShareDialog file={doc} onClose={() => {}} />
    </QueryClientProvider>,
  )
}

describe('ShareDialog', () => {
  it('preselects the linked client and shares with it', async () => {
    open(file([{ type: 'client', id: 'cli_2', label: 'Meier GmbH', retains: false }]))
    const share = await screen.findByRole('button', { name: 'Share' })
    await waitFor(() => expect(share).toBeEnabled())
    await userEvent.click(share)
    await waitFor(() => expect(posted).toEqual([{ client_id: 'cli_2' }]))
    expect(
      await screen.findByRole('button', { name: 'Stop sharing with Meier GmbH' }),
    ).toBeEnabled()
  })

  it('preselects the client the file belongs to, before a linked one', async () => {
    owners = [{ client_id: 'cli_1', client_name: 'Keller AG' }]
    open(file([{ type: 'client', id: 'cli_2', label: 'Meier GmbH', retains: false }]))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Client/ })).toHaveTextContent('Keller AG'),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(posted).toEqual([{ client_id: 'cli_1' }]))
  })

  it('asks before sharing with a client the file does not belong to', async () => {
    owners = [{ client_id: 'cli_1', client_name: 'Keller AG' }]
    open(file())
    const picker = screen.getByRole('button', { name: /^Client/ })
    await waitFor(() => expect(picker).toHaveTextContent('Keller AG'))
    await userEvent.click(picker)
    await userEvent.click(await screen.findByRole('option', { name: /Meier GmbH/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Share' }))
    const confirm = await screen.findByRole('dialog', { name: 'Share with Meier GmbH?' })
    expect(confirm).toHaveTextContent('This file belongs to Keller AG.')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(posted).toEqual([{ client_id: 'cli_2' }]))
  })

  it('requires the new client’s recipient key and verified fingerprint after switching clients', async () => {
    privateMode.enabled = true
    owners = [{ client_id: 'cli_1', client_name: 'Keller AG' }]
    open(file())
    const picker = screen.getByRole('button', { name: /^Client/ })
    await waitFor(() => expect(picker).toHaveTextContent('Keller AG'))
    const key = screen.getByLabelText('Recipient public key')
    const fingerprint = screen.getByLabelText(/Recipient fingerprint/)
    await userEvent.type(key, 'first recipient key')
    await userEvent.type(fingerprint, 'abcd')
    await userEvent.click(picker)
    await userEvent.click(await screen.findByRole('option', { name: /Meier GmbH/ }))
    expect(key).toHaveValue('')
    expect(fingerprint).toHaveValue('')
    expect(key).toBeRequired()
    expect(fingerprint).toBeRequired()
  })

  it('stops sharing at once, without a confirmation', async () => {
    shares = [{ client_id: 'cli_1', client_name: 'Keller AG', shared_at: '2026-11-01T10:00:00Z' }]
    open(file())
    await userEvent.click(
      await screen.findByRole('button', { name: 'Stop sharing with Keller AG' }),
    )
    await waitFor(() => expect(deleted).toEqual(['cli_1']))
    expect(await screen.findByText(/No client sees this file yet/)).toBeInTheDocument()
  })

  it('disables the picker when there is no client to share with', async () => {
    clients = []
    open(file())
    await screen.findByText(/No client sees this file yet/)
    await waitFor(() => expect(screen.getByRole('button', { name: /^Client/ })).toBeDisabled())
    expect(screen.getByRole('button', { name: 'Share' })).toBeDisabled()
  })
})

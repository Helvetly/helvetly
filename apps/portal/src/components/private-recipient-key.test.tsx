import * as privateFiles from '@helvetly/ui/lib/private-file-request'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { PrivateDocumentDownload } from './private-recipient-key'

vi.mock('@helvetly/ui/lib/private-file-request', async (importOriginal) => ({
  ...(await importOriginal<typeof privateFiles>()),
  privateFileRequest: vi.fn<typeof privateFiles.privateFileRequest>(),
}))
const { session } = vi.hoisted(() => ({
  session: {
    workspace: { id: 'w' },
    client: { id: 'c' },
    email: 'a@example.com',
    participant: { id: 'p' },
    preview: false,
  },
}))
vi.mock('./portal-shell', () => ({ usePortalSession: () => session }))

test.each(['document', 'workspace', 'client', 'email', 'participant', 'preview'])(
  'changing %s discards a pending decrypted download',
  async (change) => {
    Object.assign(session, {
      workspace: { id: 'w' },
      client: { id: 'c' },
      email: 'a@example.com',
      participant: { id: 'p' },
      preview: false,
    })
    vi.mocked(privateFiles.privateFileRequest).mockClear()
    const result = Promise.withResolvers<File>()
    vi.mocked(privateFiles.privateFileRequest).mockReturnValue(result.promise)
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ data: 'A'.repeat(8576) }))
      .mockResolvedValueOnce(
        Response.json({ record: 'test-record', revision: 'test-revision', envelope: 'AA==' }),
      )
    vi.stubGlobal('fetch', fetch)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const createURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:private')
    try {
      const view = render(<PrivateDocumentDownload id="first" />)
      fireEvent.change(view.container.querySelector('input[type=file]')!, {
        target: { files: [new File([new Uint8Array(32)], 'key')] },
      })
      fireEvent.change(view.getByRole('textbox', { hidden: true }), {
        target: { value: 'a'.repeat(64) },
      })
      fireEvent.submit(view.container.querySelector('form')!)
      await waitFor(() => expect(privateFiles.privateFileRequest).toHaveBeenCalledOnce())
      if (change === 'workspace') session.workspace.id = 'other'
      if (change === 'client') session.client.id = 'other'
      if (change === 'email') session.email = 'other@example.com'
      if (change === 'participant') session.participant.id = 'other'
      if (change === 'preview') session.preview = true
      view.rerender(<PrivateDocumentDownload id={change === 'document' ? 'second' : 'first'} />)
      expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      await act(async () => result.resolve(new File(['cleartext'], 'original.pdf')))
      expect(createURL).not.toHaveBeenCalled()
      expect(click).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  },
)

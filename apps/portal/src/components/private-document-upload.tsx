'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState, type FormEvent } from 'react'

import { translate } from '@/lib/i18n'
import { portalPrivateUploadUrl, type PortalSession } from '@/lib/portal'

import { usePortalSession } from './portal-shell'

export function PrivateDocumentUpload() {
  const session = usePortalSession()
  if (session.preview || !session.workspace.require_private_document_uploads) return null
  const account = JSON.stringify([session.client.id, session.email, session.participant?.id])
  return <PrivateUploadForm key={account} account={account} session={session} />
}

function PrivateUploadForm({ account, session }: { account: string; session: PortalSession }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [fingerprint, setFingerprint] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fields = new FormData(form)
    setFailed(false)
    setFingerprint('')
    setBusy(true)
    try {
      const key = fields.get('unlock')
      const file = fields.get('file')
      const pin = String(fields.get('fingerprint')).trim()
      if (!(key instanceof File) || !(file instanceof File) || !/^[a-f0-9]{64}$/i.test(pin))
        throw new Error('Invalid private upload')
      const sender = await privateFileRequest(key, {
        operation: 'uploadPortalFile',
        context: {
          workspace: session.workspace.id,
          record: crypto.randomUUID(),
          revision: crypto.randomUUID(),
        },
        portalAccount: account,
        clientId: session.client.id,
        participant: session.participant?.id ?? '',
        recipient: JSON.parse(String(fields.get('recipient'))),
        recipientFingerprint: Uint8Array.from(pin.match(/../g)!, (byte) => parseInt(byte, 16)),
        endpoint: portalPrivateUploadUrl(),
        csrfToken: session.csrf_token,
        file,
      })
      if (typeof sender !== 'string') throw new Error('Missing sender fingerprint')
      form.reset()
      setFingerprint(sender)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details>
      <summary>{translate('privateUpload')}</summary>
      <form onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy} className="grid gap-3">
          <label>
            {translate('privateUploadRecipient')}
            <Input
              name="recipient"
              required
              autoComplete="off"
              spellCheck={false}
              maxLength={4096}
            />
          </label>
          <label>
            {translate('privateUploadRecipientFingerprint')}
            <Input name="fingerprint" required pattern="[A-Fa-f0-9]{64}" autoComplete="off" />
          </label>
          <label>
            {translate('selectPrivateUnlockFile')}
            <Input name="unlock" type="file" required />
          </label>
          <label>
            {translate('documents')}
            <Input name="file" type="file" required />
          </label>
          <Button type="submit" className="justify-self-start">
            {translate(busy ? 'uploading' : 'privateUpload')}
          </Button>
        </fieldset>
        {failed && <p role="alert">{translate('privateUploadFailed')}</p>}
        <output className="block">
          {fingerprint && (
            <>
              {translate('privateUploadSent')} <code className="break-all">{fingerprint}</code>
            </>
          )}
        </output>
      </form>
    </details>
  )
}

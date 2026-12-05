'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState, type FormEvent } from 'react'
import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'

export function PrivateInvoiceShare({ workspace, user, invoiceId }: { workspace: string; user: string; invoiceId: string }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [grant, setGrant] = useState<{ url: string; fingerprint: string }>()
  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setFailed(false)
    setGrant(undefined)
    try {
      const file = fields.get('key')
      const recipient = JSON.parse(String(fields.get('recipient')))
      const fingerprint = String(fields.get('fingerprint')).trim()
      if (!(file instanceof File) || recipient.workspace !== workspace ||
          typeof recipient.member !== 'string' || typeof recipient.publicKey !== 'string' ||
          recipient.publicKey.length !== 1608 || !/^[a-f0-9]{64}$/i.test(fingerprint)) throw new Error()
      const context = await privateFileRequest(file, {
        operation: 'draftSnapshotAddress', user, invoiceId, context: { workspace },
      }) as { workspace: string; record: string; revision: string }
      const result = await privateFileRequest(file, {
        operation: 'grantInvoiceRevision', context, user, member: recipient.member,
        expectedFingerprint: Uint8Array.from(fingerprint.match(/../g)!, byte => parseInt(byte, 16)),
        publicKey: Uint8Array.from(atob(recipient.publicKey), ch => ch.charCodeAt(0)), csrfToken: getCsrfToken(),
      }) as { senderFingerprint: ArrayBuffer }
      const fragment = new URLSearchParams({ workspace, record: context.record, revision: context.revision, author: user })
      setGrant({ url: location.origin + '/invoices/snapshot/#' + fragment,
        fingerprint: Array.from(new Uint8Array(result.senderFingerprint), byte => byte.toString(16).padStart(2, '0')).join('') })
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <details>
    <summary>{translate('share')}</summary>
    <form onSubmit={share} onChange={() => setGrant(undefined)}>
      <fieldset disabled={busy}>
        <label>{translate('privateRecipientPublicKey')}<Input required name="recipient" /></label>
        <label>{translate('privateRecipientFingerprint')}<Input required name="fingerprint" pattern="[A-Fa-f0-9]{64}" /></label>
        <label>{translate('unlockFile')}<Input required type="file" name="key" /></label>
        <Button type="submit">{translate('share')}</Button>
      </fieldset>
    </form>
    {failed && <p role="alert">{translate('privateRecipientCredentials')}</p>}
    {grant && <>
      <label>{translate('sharedInvoiceLink')}<Input readOnly value={grant.url} /></label>
      <label>{translate('privateSenderFingerprint')}<Input readOnly value={grant.fingerprint} /></label>
    </>}
  </details>
}

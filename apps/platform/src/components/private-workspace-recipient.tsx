'use client'

import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { translate } from '@/lib/i18n'

export function PrivateWorkspaceRecipient({
  workspace,
  user,
  includeReviewFingerprint = false,
}: {
  workspace: string
  user: string
  includeReviewFingerprint?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [identity, setIdentity] = useState<{
    recipient: string
    fingerprint: string
    reviewFingerprint?: string
  }>()
  async function identify(file?: File) {
    setIdentity(undefined)
    setFailed(false)
    if (!file) return
    setBusy(true)
    try {
      const { publicKey, fingerprint, reviewFingerprint } = (await privateFileRequest(file, {
        operation: 'recipient',
        includeReviewFingerprint,
        context: { workspace },
        user,
      })) as { publicKey: ArrayBuffer; fingerprint: ArrayBuffer; reviewFingerprint?: string }
      const key = btoa(String.fromCharCode(...new Uint8Array(publicKey)))
      setIdentity({
        reviewFingerprint,
        recipient: JSON.stringify({ workspace, member: user, publicKey: key }),
        fingerprint: Array.from(new Uint8Array(fingerprint), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
      })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details>
      <summary>{translate('privateRecipientPublicKey')}</summary>
      <label>
        {translate('unlockFile')}
        <Input type="file" disabled={busy} onChange={(e) => void identify(e.target.files?.[0])} />
      </label>
      {failed && <p role="alert">{translate('privateRecipientCredentials')}</p>}
      {identity && (
        <>
          <label>
            {translate('privateRecipientPublicKey')}
            <Input readOnly value={identity.recipient} />
          </label>
          <label>
            {translate('confirmPrivateKeyFingerprint')}
            <Input readOnly value={identity.fingerprint} />
          </label>
          {identity.reviewFingerprint && (
            <label>
              {translate('privateReviewFingerprint')}
              <Input readOnly value={identity.reviewFingerprint} />
            </label>
          )}
        </>
      )}
    </details>
  )
}

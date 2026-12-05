'use client'

import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useRef, useState } from 'react'

import { translate } from '@/lib/i18n'

import { usePortalSession } from './portal-shell'

export function PrivateRecipientKey() {
  const session = usePortalSession()
  if (session.preview) return null
  const account = JSON.stringify([session.client.id, session.email, session.participant?.id])
  return (
    <RecipientKey
      key={JSON.stringify([session.workspace.id, account])}
      workspace={session.workspace.id}
      account={account}
    />
  )
}

function RecipientKey({ workspace, account }: { workspace: string; account: string }) {
  const selection = useRef(0)
  const [result, setResult] = useState<{ key: string; fingerprint: string }>()
  const [failed, setFailed] = useState(false)
  async function identify(file?: File) {
    const current = ++selection.current
    setResult(undefined)
    setFailed(false)
    if (!file) return
    try {
      const identity = (await privateFileRequest(file, {
        operation: 'recipient',
        portalAccount: account,
        context: { workspace },
      })) as { publicKey: ArrayBuffer; fingerprint: ArrayBuffer }
      if (current === selection.current)
        setResult({
          key: btoa(
            Array.from(new Uint8Array(identity.publicKey), (byte) =>
              String.fromCharCode(byte),
            ).join(''),
          ),
          fingerprint: Array.from(new Uint8Array(identity.fingerprint), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join(''),
        })
    } catch {
      if (current === selection.current) setFailed(true)
    }
  }
  return (
    <details>
      <summary>{translate('privateRecipientKey')}</summary>
      <label>
        {translate('selectPrivateUnlockFile')}
        <Input type="file" onChange={(event) => void identify(event.target.files?.[0])} />
      </label>
      {failed && <p role="alert">{translate('privateKeyUnavailable')}</p>}
      {result && (
        <>
          <label>
            {translate('privateRecipientKey')}
            <textarea readOnly value={result.key} />
          </label>
          <p>
            {translate('confirmPrivateKeyFingerprint')}{' '}
            <code className="break-all">{result.fingerprint}</code>
          </p>
        </>
      )}
    </details>
  )
}

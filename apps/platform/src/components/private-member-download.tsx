'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { translate } from '@/lib/i18n'
import { savePrivateFile } from '@/lib/private-file'

import { PrivateWorkspaceRecipient } from './private-workspace-recipient'

export function PrivateMemberDownload({
  workspace,
  user,
  documentId,
  employeeId,
  author,
}: {
  workspace: string
  user: string
  documentId: string
  employeeId?: string
  author?: string
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <details>
      <summary>{translate('member')}</summary>
      <PrivateWorkspaceRecipient workspace={workspace} user={user} />
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (busy) return
          const fields = new FormData(event.currentTarget)
          const key = fields.get('key')
          const pin = String(fields.get('fingerprint')).trim()
          setFailed(false)
          setBusy(true)
          try {
            if (!(key instanceof File) || !/^[a-f0-9]{64}$/i.test(pin)) throw new Error()
            savePrivateFile(
              await privateFileRequest(key, {
                operation: 'openGrantedMemberDocument',
                context: { workspace },
                documentId,
                employeeId,
                author,
                user,
                expectedFingerprint: Uint8Array.from(pin.match(/../g)!, (byte) =>
                  parseInt(byte, 16),
                ),
              }),
            )
          } catch {
            setFailed(true)
          } finally {
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy}>
          <label>
            {translate('verifiedSenderFingerprint')}
            <Input name="fingerprint" required pattern="[a-fA-F0-9]{64}" />
          </label>
          <label>
            {translate('unlockFile')}
            <Input type="file" name="key" required />
          </label>
          <Button type="submit">{translate('download')}</Button>
        </fieldset>
      </form>
      {failed && <p role="alert">{translate('privateRecipientCredentials')}</p>}
    </details>
  )
}

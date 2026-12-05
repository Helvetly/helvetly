'use client'

import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useLoadedSession } from '@/lib/queries'

export function PrivateExpenseCopy({ expenseId }: { expenseId: string }) {
  const session = useLoadedSession()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [link, setLink] = useState('')
  async function copy(key: File) {
    if (!session || busy) return
    setBusy(true)
    setFailed(false)
    setLink('')
    try {
      const address = (await privateFileRequest(key, {
        operation: 'copyExpense',
        context: { workspace: session.workspace.id },
        user: session.user.id,
        expenseId,
        csrfToken: getCsrfToken(),
      })) as { record: string; revision: string }
      setLink('/expenses/snapshot/#' + new URLSearchParams(address))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="px-4 py-2">
      <summary>{translate('copyEncryptedExpense')}</summary>
      <p>{translate('encryptedCopySourceAccess')}</p>
      <label>
        {translate('unlockFile')}
        <Input
          type="file"
          disabled={busy || !session}
          onChange={(event) => {
            const key = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (key) void copy(key)
          }}
        />
      </label>
      {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
      {link && <a href={link}>{translate('openDraftSnapshot')}</a>}
    </details>
  )
}

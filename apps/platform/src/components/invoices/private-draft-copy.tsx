'use client'

import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useLoadedSession } from '@/lib/queries'

export function PrivateDraftCopy({ invoiceId }: { invoiceId: string }) {
  const session = useLoadedSession()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function copy(file: File) {
    if (!session || busy) return
    setBusy(true)
    setMessage('')
    const workspace = session.workspace.id
    const user = session.user.id
    const pointer = JSON.stringify(['helvetly.private-draft-copy', workspace, user, invoiceId])
    try {
      await navigator.locks.request(pointer, async () => {
        const saved = localStorage.getItem(pointer)
        const context = saved
          ? JSON.parse(saved)
          : { workspace, record: crypto.randomUUID(), revision: crypto.randomUUID() }
        if (context.workspace !== workspace) throw new Error()
        if (!saved) {
          await privateFileRequest(file, {
            operation: 'copyInvoiceDraft',
            context,
            user,
            invoiceId,
            csrfToken: getCsrfToken(),
          })
          localStorage.setItem(pointer, JSON.stringify(context))
        } else {
          await privateFileRequest(file, {
            operation: 'readInvoiceDraft',
            context,
            user,
            invoiceId,
          })
        }
        setMessage(translate('draftCopyVerified'))
      })
    } catch {
      setMessage(translate('draftCopyFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <label>
        {translate('draftCopyUnlock')}
        <Input
          type="file"
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void copy(file)
          }}
        />
      </label>
      <p role="status">{message}</p>
    </div>
  )
}

'use client'

import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { translate } from '@/lib/i18n'
import { privateFileUploads } from '@/lib/private-file'
import { useLoadedSession } from '@/lib/queries'

export default function Page() {
  const session = useLoadedSession()
  if (!session || !privateFileUploads) return null
  return <Snapshot key={JSON.stringify([session.workspace.id, session.user.id])} workspace={session.workspace.id} user={session.user.id} />
}

function Snapshot({ workspace, user }: { workspace: string; user: string }) {
  const [invoice, setInvoice] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)

  async function open(file: File) {
    setInvoice('')
    setFailed(false)
    setBusy(true)
    try {
      const invoiceId = decodeURIComponent(window.location.hash.slice(1))
      const request = { user, invoiceId, context: { workspace } }
      const context = await privateFileRequest(file, { ...request, operation: 'draftSnapshotAddress' })
      if (!context) throw new Error()
      const draft = await privateFileRequest(file, { ...request, context, operation: 'readInvoiceDraft' })
      setInvoice(JSON.stringify(draft, null, 2))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <label>
        {translate('openDraftSnapshot')}
        <Input type="file" disabled={busy} onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void open(file)
        }} />
      </label>
      {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
      {invoice && <pre className="whitespace-pre-wrap break-words">{invoice}</pre>}
    </section>
  )
}

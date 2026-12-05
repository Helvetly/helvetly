'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'
import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'

export function PrivateKeyBackup({ workspace, user, scanInvoices }: { workspace: string; user: string; scanInvoices: boolean }) {
  const [key, setKey] = useState<File>()
  const [backup, setBackup] = useState<File>()
  const [restored, setRestored] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  async function run(restore: boolean) {
    if (!key || busy) return
    setBusy(true)
    setStatus('')
    const request = { context: { workspace }, user }
    try {
      if (restore) {
        if (!backup || backup.size > 65536) throw new Error()
        if (!restored) {
          await privateFileRequest(key, { ...request, operation: 'restore', backup: await backup.arrayBuffer() })
          setRestored(true)
        }
        if (!scanInvoices) {
          setStatus(translate('done'))
          return
        }
        type Cursor = { record: string; revision: string; digest: string }
        let after: Cursor | null = null
        let count = 0
        do {
          const page = await privateFileRequest(key, {
            ...request, operation: 'classifyInvoiceDraftPage', csrfToken: getCsrfToken(), after,
          }) as { after: Cursor | null; classified: number; restart?: boolean }
          if (page.restart) { setStatus(translate('draftScanChanged')); return }
          count += page.classified
          after = page.after
        } while (after)
        setStatus(translate('draftScanDone', { count }))
      } else {
        const bytes = await privateFileRequest(key, { ...request, operation: 'backup' }) as ArrayBuffer
        const link = document.createElement('a')
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
        link.href = url
        link.download = 'helvetly-keys.backup'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 60000)
      }
    } catch {
      setStatus(translate('privateKeyBackupFailed'))
    } finally {
      setBusy(false)
    }
  }
  return <details>
    <summary>{translate('encryptedKeyBackup')}</summary>
    <fieldset disabled={busy}>
      <label>{translate('unlockFile')}<Input type="file" onChange={e => { setKey(e.target.files?.[0]); setRestored(false) }} /></label>
      <Button type="button" disabled={!key} onClick={() => void run(false)}>{translate('download')}</Button>
      <label>{translate('encryptedKeyBackup')}<Input type="file" onChange={e => { setBackup(e.target.files?.[0]); setRestored(false) }} /></label>
      <Button type="button" disabled={!key || !backup} onClick={() => void run(true)}>{translate(restored && scanInvoices ? 'draftScanAction' : 'restore')}</Button>
    </fieldset>
    <p role="status">{status}</p>
  </details>
}

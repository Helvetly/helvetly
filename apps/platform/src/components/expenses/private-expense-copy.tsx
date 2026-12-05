'use client'

import { Button } from '@helvetly/ui/components/button'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useLoadedSession } from '@/lib/queries'

export function PrivateExpenseCopy({
  expenseId,
  draft,
  canMigrate,
}: {
  expenseId: string
  draft: boolean
  canMigrate: boolean
}) {
  const session = useLoadedSession()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [backup, setBackup] = useState<File>()
  const [confirm, setConfirm] = useState(false)
  const [verified, setVerified] = useState<{
    key: File
    context: { workspace: string; record: string; revision: string }
  }>()
  const [link, setLink] = useState('')
  async function finalize() {
    if (
      !verified ||
      !backup ||
      busy ||
      !canMigrate ||
      session?.role !== 'owner' ||
      session.workspace.id !== verified.context.workspace
    )
      return
    setBusy(true)
    setMessage('')
    try {
      await privateFileRequest(verified.key, {
        operation: 'finalizeExpenseDraftMigration',
        context: verified.context,
        user: session.user.id,
        expenseId,
        csrfToken: getCsrfToken(),
        backup: await backup.arrayBuffer(),
      })
      window.location.assign(link)
    } catch {
      setVerified(undefined)
      setMessage(translate('draftMigrationFailed'))
    } finally {
      setBusy(false)
    }
  }
  async function copy(key: File) {
    if (!session || busy) return
    setBusy(true)
    setMessage('')
    setVerified(undefined)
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
      if (backup && draft && session.role === 'owner') {
        if (backup.size > 65536) throw new Error('Invalid key backup')
        const context = { workspace: session.workspace.id, ...address }
        await privateFileRequest(key, {
          operation: 'verifyExpenseDraftCopy',
          context,
          user: session.user.id,
          expenseId,
          backup: await backup.arrayBuffer(),
        })
        setVerified({ key, context })
        setMessage(translate('draftRecoveryVerified'))
      }
    } catch {
      setMessage(translate('draftCopyFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="px-4 py-2">
      <summary>{translate('copyEncryptedExpense')}</summary>
      <p>{translate('encryptedCopySourceAccess')}</p>
      {draft && session?.role === 'owner' && (
        <label>
          {translate('draftRecoveryBackup')}
          <Input
            type="file"
            disabled={busy}
            onChange={(event) => {
              setBackup(event.currentTarget.files?.[0])
              setVerified(undefined)
              setMessage('')
            }}
          />
        </label>
      )}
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
      {message === translate('draftRecoveryVerified') ? (
        <output>{message}</output>
      ) : (
        message && <p role="alert">{message}</p>
      )}
      {canMigrate && verified && session?.role === 'owner' && (
        <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
          {translate('draftMigrate')}
        </Button>
      )}
      {confirm && (
        <ConfirmDialog
          tone="destructive"
          title={translate('draftMigrate')}
          body={translate('draftMigrateBody')}
          confirmLabel={translate('draftMigrateConfirm')}
          onDecide={(approved) => {
            setConfirm(false)
            if (approved) void finalize()
          }}
        />
      )}
      {link && <a href={link}>{translate('openDraftSnapshot')}</a>}
    </details>
  )
}

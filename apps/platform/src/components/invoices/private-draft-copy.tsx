'use client'

import { Button } from '@helvetly/ui/components/button'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { resumePrivateRevisions } from '@/lib/private-file'
import { useLoadedSession } from '@/lib/queries'

export function PrivateDraftCopy({ invoiceId }: { invoiceId: string }) {
  const session = useLoadedSession()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [backup, setBackup] = useState<File>()
  const [verified, setVerified] = useState<{
    context: { workspace: string; record: string; revision: string }
    unlock: File
  }>()
  const [confirm, setConfirm] = useState(false)
  const snapshot = `/invoices/snapshot/#${encodeURIComponent(invoiceId)}`

  async function finalize() {
    if (
      busy ||
      !verified ||
      !backup ||
      session?.role !== 'owner' ||
      session.workspace.id !== verified.context.workspace
    )
      return
    setBusy(true)
    setMessage('')
    try {
      await privateFileRequest(verified.unlock, {
        operation: 'finalizeInvoiceDraftMigration',
        context: verified.context,
        user: session.user.id,
        invoiceId,
        backup: await backup.arrayBuffer(),
        csrfToken: getCsrfToken(),
      })
      window.location.assign(snapshot)
    } catch {
      setMessage(translate('draftMigrationFailed'))
      setVerified(undefined)
    } finally {
      setBusy(false)
    }
  }
  async function copy(file: File) {
    if (!session || busy) return
    setVerified(undefined)
    setBusy(true)
    setMessage('')
    const workspace = session.workspace.id
    const user = session.user.id
    const pointer = JSON.stringify(['helvetly.private-draft-copy', workspace, user, invoiceId])
    try {
      await navigator.locks.request(
        JSON.stringify(['draft snapshots', workspace, user]),
        async () => {
          const request = { context: { workspace }, user, invoiceId }
          await resumePrivateRevisions(file, workspace, user)
          const stored = await privateFileRequest(file, {
            ...request,
            operation: 'draftSnapshotAddress',
          })
          const legacy = localStorage.getItem(pointer)
          const context =
            stored ??
            (legacy
              ? JSON.parse(legacy)
              : {
                  workspace,
                  record: crypto.randomUUID(),
                  revision: crypto.randomUUID(),
                })
          if (context.workspace !== workspace || (backup && backup.size > 65536)) throw new Error()
          const recovery = await backup?.arrayBuffer()
          await privateFileRequest(file, {
            ...request,
            context,
            operation: stored || legacy ? 'verifyInvoiceDraftCopy' : 'copyInvoiceDraft',
            backup: recovery,
            csrfToken: getCsrfToken(),
          })
          if (!stored) {
            await privateFileRequest(file, {
              ...request,
              context,
              operation: 'rememberDraftSnapshot',
            })
            const remembered = (await privateFileRequest(file, {
              ...request,
              operation: 'draftSnapshotAddress',
            })) as typeof context
            if (remembered.record !== context.record || remembered.revision !== context.revision)
              throw new Error()
          }
          if (legacy) {
            const previous = JSON.parse(legacy)
            if (
              previous.workspace !== workspace ||
              previous.record !== context.record ||
              previous.revision !== context.revision
            )
              throw new Error()
            localStorage.removeItem(pointer)
          }
          if (recovery && !stored && !legacy) {
            await privateFileRequest(file, {
              ...request,
              context,
              operation: 'verifyInvoiceDraftCopy',
              backup: recovery,
            })
          }
          if (backup && session.role === 'owner') setVerified({ context, unlock: file })
          setMessage(translate(backup ? 'draftRecoveryVerified' : 'draftCopyVerified'))
        },
      )
    } catch {
      setMessage(translate('draftCopyFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <p>{translate('encryptedCopySourceAccess')}</p>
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
      <output>{message}</output>
      {verified && session?.role === 'owner' && (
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
      <a href={snapshot}>{translate('openDraftSnapshot')}</a>
    </div>
  )
}

export function PrivateIssuedInvoiceCopy({ invoiceId }: { invoiceId: string }) {
  const session = useLoadedSession()
  if (!session) return null
  const workspace = session.workspace.id
  const user = session.user.id
  return (
    <IssuedCopyForm
      key={JSON.stringify([workspace, user, invoiceId])}
      {...{ workspace, user, invoiceId }}
    />
  )
}

function IssuedCopyForm({
  workspace,
  user,
  invoiceId,
}: {
  workspace: string
  user: string
  invoiceId: string
}) {
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function copy(file: File) {
    if (busy) return
    setBusy(true)
    setLink('')
    setFailed(false)
    try {
      const context = (await privateFileRequest(file, {
        operation: 'copyIssuedInvoice',
        invoiceId,
        context: { workspace },
        user,
        csrfToken: getCsrfToken(),
      })) as { workspace: string; record: string; revision: string }
      setLink('/invoices/snapshot/#' + new URLSearchParams({ issued: invoiceId, ...context }))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <p>{translate('encryptedCopySourceAccess')}</p>
      <label>
        {translate('copyIssuedInvoiceSnapshot')}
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
      {link && <a href={link}>{translate('open')}</a>}
      {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
    </div>
  )
}

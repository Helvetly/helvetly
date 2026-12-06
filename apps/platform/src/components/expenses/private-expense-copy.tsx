'use client'

import { Button } from '@helvetly/ui/components/button'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useLoadedSession } from '@/lib/queries'

type ReceiptRecipient = { client: string; participant?: string; label: string }
type ReceiptCredentials = { publicKey: string; fingerprint: string }

export function PrivateExpenseCopy({ expenseId, draft }: { expenseId: string; draft: boolean }) {
  const session = useLoadedSession()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [backup, setBackup] = useState<File>()
  const [confirm, setConfirm] = useState(false)
  const [verified, setVerified] = useState<{
    key: File
    context: { workspace: string; record: string; revision: string }
    recipients: ReceiptRecipient[]
    hasPublicLinks: boolean
    hasPublicFolderLinks: boolean
  }>()
  const [credentials, setCredentials] = useState<ReceiptCredentials[]>([])
  const [senderFingerprint, setSenderFingerprint] = useState('')
  const [rotatedLinks, setRotatedLinks] = useState<{ id: string; fragment: string }[]>([])
  const completed = Boolean(senderFingerprint || rotatedLinks.length)
  const [link, setLink] = useState('')
  const ready = verified?.recipients.every((_, index) => {
    const key = credentials[index]
    return key?.publicKey.length === 1608 && /^[a-f0-9]{64}$/i.test(key.fingerprint)
  })
  async function finalize() {
    if (
      !verified ||
      verified.hasPublicFolderLinks ||
      !backup ||
      !ready ||
      busy ||
      !draft ||
      session?.role !== 'owner' ||
      session.workspace.id !== verified.context.workspace
    )
      return
    setBusy(true)
    setMessage('')
    try {
      const result = (await privateFileRequest(verified.key, {
        operation: 'finalizeExpenseDraftMigration',
        context: verified.context,
        user: session.user.id,
        expenseId,
        csrfToken: getCsrfToken(),
        backup: await backup.arrayBuffer(),
        allowReceiptLinkRotation: verified.hasPublicLinks,
        receiptRecipients: verified.recipients.map((recipient, index) => ({
          ...recipient,
          ...credentials[index],
        })),
      })) as { senderFingerprint?: string; rotatedLinks: { id: string; fragment: string }[] }
      if (result.senderFingerprint || result.rotatedLinks.length) {
        setSenderFingerprint(result.senderFingerprint ?? '')
        setRotatedLinks(result.rotatedLinks)
        setVerified(undefined)
        setCredentials([])
      } else window.location.assign(link)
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
    setCredentials([])
    setSenderFingerprint('')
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
        const { recipients, hasPublicLinks, hasPublicFolderLinks } = (await privateFileRequest(
          key,
          {
            operation: 'verifyExpenseDraftCopy',
            context,
            user: session.user.id,
            expenseId,
            backup: await backup.arrayBuffer(),
            includeReceiptRecipients: true,
          },
        )) as {
          recipients: ReceiptRecipient[]
          hasPublicLinks: boolean
          hasPublicFolderLinks: boolean
        }
        setCredentials(recipients.map(() => ({ publicKey: '', fingerprint: '' })))
        setVerified({ key, context, recipients, hasPublicLinks, hasPublicFolderLinks })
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
      {draft && session?.role === 'owner' && !completed && (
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
      {!completed && (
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
      )}
      {message === translate('draftRecoveryVerified') ? (
        <output>{message}</output>
      ) : (
        message && <p role="alert">{message}</p>
      )}
      {verified?.recipients.map(({ client, participant, label }, index) => (
        <fieldset key={JSON.stringify([client, participant])} disabled={busy}>
          <legend>{label}</legend>
          <label>
            {translate('privateRecipientPublicKey')}
            <Input
              value={credentials[index]?.publicKey ?? ''}
              onChange={(event) => {
                const publicKey = event.currentTarget.value.trim()
                setCredentials((current) => current.with(index, { ...current[index]!, publicKey }))
              }}
            />
          </label>
          <label>
            {translate('privateRecipientFingerprint')}
            <Input
              value={credentials[index]?.fingerprint ?? ''}
              onChange={(event) => {
                const fingerprint = event.currentTarget.value.trim()
                setCredentials((current) =>
                  current.with(index, { ...current[index]!, fingerprint }),
                )
              }}
            />
          </label>
        </fieldset>
      ))}
      {verified?.hasPublicFolderLinks && <p>{translate('expenseMigrationPublicFolderLink')}</p>}
      {draft && verified && session?.role === 'owner' && (
        <Button
          type="button"
          variant="outline"
          disabled={busy || !ready || verified.hasPublicFolderLinks}
          onClick={() => setConfirm(true)}
        >
          {translate('draftMigrate')}
        </Button>
      )}
      {senderFingerprint && (
        <label>
          {translate('privateSenderFingerprint')}
          <Input readOnly value={senderFingerprint} />
        </label>
      )}
      {confirm && (
        <ConfirmDialog
          tone="destructive"
          title={translate('draftMigrate')}
          body={
            translate('expenseDraftMigrateBody') +
            (verified?.hasPublicLinks ? ' ' + translate('expenseMigrationRotateLinks') : '')
          }
          confirmLabel={translate('draftMigrateConfirm')}
          onDecide={(approved) => {
            setConfirm(false)
            if (approved) void finalize()
          }}
        />
      )}
      {link && <a href={link}>{translate('openDraftSnapshot')}</a>}
      {rotatedLinks.length > 0 && <p>{translate('documentShareSaveLink')}</p>}
      {rotatedLinks.map(({ id, fragment }) => (
        <label key={id}>
          {translate('documentShareLinkMode')}
          <Input
            readOnly
            value={new URL('/share#' + fragment, window.location.origin).href}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      ))}
    </details>
  )
}

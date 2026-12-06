'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { getCsrfToken } from '@/lib/api'
import { employeeKeys } from '@/lib/employees'
import { translate } from '@/lib/i18n'

type MigrationInventory =
  | { recipients: { id: string; label: string }[] }
  | { sealed: true; cleanup_pending: boolean }

export function PrivateEmployeeMigration({
  employee,
  document,
  workspace,
  user,
  keyFile,
}: {
  employee: string
  document: string
  workspace: string
  user: string
  keyFile?: File
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sender, setSender] = useState('')
  const queryClient = useQueryClient()
  const query = useQuery({
    enabled: open,
    queryKey: ['employee-private-migration', workspace, user, employee, document],
    queryFn: async ({ signal }): Promise<MigrationInventory> => {
      const path =
        '/api/v1/employees/' +
        encodeURIComponent(employee) +
        '/documents/' +
        encodeURIComponent(document) +
        '/private-migration'
      const response = await fetch(path, {
        redirect: 'error',
        cache: 'no-store',
        headers: { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': user },
        signal,
      })
      if (!response.ok) throw new Error()
      return response.json()
    },
  })
  const inventory = query.data

  async function migrate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || keyFile?.size !== 32 || !inventory || !('recipients' in inventory)) return
    const form = new FormData(event.currentTarget)
    const backup = form.get('backup')
    setFailed(false)
    setBusy(true)
    try {
      if (!(backup instanceof File) || !backup.size || backup.size > 65536) throw new Error()
      const employeeRecipients = inventory.recipients.map(({ id }) => {
        const card = JSON.parse(String(form.get('card-' + id)))
        if (card.workspace !== workspace || card.member !== id) throw new Error()
        return {
          workspace,
          member: id,
          publicKey: card.publicKey,
          fingerprint: String(form.get('pin-' + id)).trim(),
        }
      })
      const outcome = (await privateFileRequest(keyFile, {
        operation: 'migrateEmployeeDocument',
        context: { workspace },
        user,
        employeeId: employee,
        documentId: document,
        employeeRecipients,
        backup: await backup.arrayBuffer(),
        csrfToken: getCsrfToken(),
      })) as { senderFingerprint?: ArrayBuffer }
      if (outcome.senderFingerprint) {
        setSender(
          Array.from(new Uint8Array(outcome.senderFingerprint), (byte) =>
            byte.toString(16).padStart(2, '0'),
          ).join(''),
        )
      }
      await Promise.all([
        query.refetch(),
        queryClient.invalidateQueries({ queryKey: employeeKeys.part(employee, 'documents') }),
        queryClient.invalidateQueries({ queryKey: employeeKeys.part(employee, 'history') }),
      ])
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{translate('employeePrivateMigration')}</summary>
      {(failed || query.isError) && (
        <p role="alert">{translate('employeePrivateMigrationFailed')}</p>
      )}
      {inventory &&
        ('sealed' in inventory ? (
          <div>
            <output className="block">
              {translate(
                inventory.cleanup_pending
                  ? 'employeePrivateMigrationPending'
                  : 'employeePrivateMigrationComplete',
              )}
            </output>
            {inventory.cleanup_pending && (
              <Button type="button" variant="outline" onClick={() => void query.refetch()}>
                {translate('employeePrivateMigrationRefresh')}
              </Button>
            )}
            {sender && (
              <p>
                {translate('privateSenderFingerprint')} <code>{sender}</code>
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={(event) => void migrate(event)}>
            <p className="text-body-sm text-muted-foreground">
              {translate('employeePrivateMigrationBackupHint')}
            </p>
            <fieldset disabled={busy} className="grid gap-2">
              <label>
                {translate('encryptedKeyBackup')}
                <Input name="backup" type="file" required />
              </label>
              {inventory.recipients.map(({ id, label }) => (
                <fieldset key={id} className="grid gap-1">
                  <legend>{label}</legend>
                  <label>
                    {translate('privateRecipientPublicKey')}
                    <Input name={'card-' + id} maxLength={4096} autoComplete="off" required />
                  </label>
                  <label>
                    {translate('employeePrivateMigrationRecipientPin')}
                    <Input
                      name={'pin-' + id}
                      pattern="[a-fA-F0-9]{64}"
                      autoComplete="off"
                      required
                    />
                  </label>
                </fieldset>
              ))}
              <Button type="submit" disabled={keyFile?.size !== 32}>
                {translate('employeePrivateMigration')}
              </Button>
            </fieldset>
          </form>
        ))}
    </details>
  )
}

'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import {
  privateFileRequest,
  readPrivateFile,
  readPrivateGrant,
} from '@helvetly/ui/lib/private-file-request'
import { useLayoutEffect, useRef, useState } from 'react'

import { translate } from '@/lib/i18n'
import { portalDocumentUrl } from '@/lib/portal'

import { usePortalSession } from './portal-shell'

export function PrivateRecipientKey() {
  const session = usePortalSession()
  if (session.preview || session.workspace.require_private_document_uploads === false) return null
  const account = JSON.stringify([session.client.id, session.email, session.participant?.id])
  return (
    <div key={JSON.stringify([session.workspace.id, account])}>
      <RecipientKey workspace={session.workspace.id} account={account} />
      <RecipientBackup workspace={session.workspace.id} account={account} />
    </div>
  )
}

function RecipientBackup({ workspace, account }: { workspace: string; account: string }) {
  const [key, setKey] = useState<File>()
  const [backup, setBackup] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function run(restore: boolean) {
    if (!key || busy) return
    setBusy(true)
    setStatus('')
    const request = { portalAccount: account, user: account, context: { workspace } }
    try {
      if (restore) {
        if (!backup || backup.size > 65536) throw new Error()
        await privateFileRequest(key, {
          ...request,
          operation: 'restore',
          backup: await backup.arrayBuffer(),
        })
      } else {
        const bytes = (await privateFileRequest(key, {
          ...request,
          operation: 'backup',
        })) as ArrayBuffer
        if (!mounted.current) return
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
        link.download = 'helvetly-portal-keys.backup'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 60000)
      }
      setStatus(translate('done'))
    } catch {
      setStatus(translate('privateKeyUnavailable'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details>
      <summary>{translate('encryptedKeyBackup')}</summary>
      <fieldset disabled={busy} onChange={() => setStatus('')}>
        <label>
          {translate('selectPrivateUnlockFile')}
          <Input type="file" onChange={(e) => setKey(e.target.files?.[0])} />
        </label>
        <Button type="button" disabled={!key} onClick={() => void run(false)}>
          {translate('download')}
        </Button>
        <label>
          {translate('encryptedKeyBackup')}
          <Input type="file" onChange={(e) => setBackup(e.target.files?.[0])} />
        </label>
        <Button type="button" disabled={!key || !backup} onClick={() => void run(true)}>
          {translate('restore')}
        </Button>
      </fieldset>
      <output className="block">{status}</output>
    </details>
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

export function PrivateDocumentDownload({ id }: { id: string }) {
  const session = usePortalSession()
  if (session.preview) return null
  const account = JSON.stringify([session.client.id, session.email, session.participant?.id])
  return (
    <PrivateDownloadForm
      key={JSON.stringify([id, account, session.workspace.id])}
      id={id}
      workspace={session.workspace.id}
      account={account}
    />
  )
}

function PrivateDownloadForm({
  id,
  workspace,
  account,
}: {
  id: string
  workspace: string
  account: string
}) {
  const [unlock, setUnlock] = useState<File>()
  const [fingerprint, setFingerprint] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const activeDownload = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => activeDownload.current?.abort(), [])

  async function download() {
    if (!unlock || !/^[0-9a-f]{64}$/i.test(fingerprint) || busy) return
    const controller = new AbortController()
    activeDownload.current = controller
    setBusy(true)
    setFailed(false)
    try {
      const url = portalDocumentUrl(id)
      const options = {
        cache: 'no-store',
        redirect: 'error',
        credentials: 'include',
        signal: controller.signal,
      } as const
      const grant = await fetch(url + '?private_grant=1', options)
      if (!grant.ok) throw new Error()
      const privateGrant = await readPrivateGrant(grant)
      const content = await fetch(url + '?private_content=1', options)
      if (!content.ok) throw new Error()
      const file = await privateFileRequest(unlock, {
        operation: 'openGrantedFile',
        documentId: id,
        portalAccount: account,
        context: { workspace },
        privateGrant,
        encryptedFile: await readPrivateFile(content),
        expectedFingerprint: Uint8Array.from(fingerprint.match(/../g)!, (pair) =>
          parseInt(pair, 16),
        ),
      })
      controller.signal.throwIfAborted()
      if (!(file instanceof File)) throw new Error()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = file.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details>
      <summary>{translate('decryptFile')}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void download()
        }}
      >
        <label>
          {translate('selectPrivateUnlockFile')}
          <Input
            type="file"
            required
            disabled={busy}
            onChange={(e) => setUnlock(e.target.files?.[0])}
          />
        </label>
        <label>
          {translate('verifiedSenderFingerprint')}
          <Input
            required
            pattern="[A-Fa-f0-9]{64}"
            disabled={busy}
            value={fingerprint}
            onChange={(e) => setFingerprint(e.target.value.trim())}
          />
        </label>
        <Button type="submit" disabled={busy}>
          {translate('download')}
        </Button>
        {failed && <p role="alert">{translate('privateDownloadFailed')}</p>}
      </form>
    </details>
  )
}

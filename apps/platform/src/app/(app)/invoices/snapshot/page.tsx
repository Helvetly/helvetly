'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest, supportsPrivateInvoices } from '@helvetly/ui/lib/private-file-request'
import { useEffect, useState } from 'react'

import { InvoiceLineSummary } from '@/components/invoices/invoice-detail'
import { PrivateKeyBackup } from '@/components/invoices/private-key-backup'
import { PrivateNewDraft } from '@/components/invoices/private-new-draft'
import { PrivateDevicePanel } from '@/components/private-device-panel'
import { PrivateRevisionShare } from '@/components/private-revision-share'
import { PrivateWorkspaceRecipient } from '@/components/private-workspace-recipient'
import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import type { Invoice } from '@/lib/invoices'
import { useCan } from '@/lib/permissions'
import { privateFileUploads } from '@/lib/private-file'
import { privateDraftPDF } from '@/lib/private-invoice-preview'
import { useLoadedSession } from '@/lib/queries'

export default function Page() {
  const session = useLoadedSession()
  const canRead = useCan('read:invoices')
  if (!session || !privateFileUploads || !canRead) return null
  return (
    <SupportedSnapshot
      key={JSON.stringify([session.workspace.id, session.user.id])}
      workspace={session.workspace.id}
      user={session.user.id}
      canPinReviewer={session.role === 'owner'}
    />
  )
}

type Scope = { workspace: string; user: string; canPinReviewer: boolean }

function SupportedSnapshot(scope: Scope) {
  const [addressVersion, setAddressVersion] = useState(0)
  const [deviceKey, setDeviceKey] = useState<File>()
  useEffect(() => {
    const changed = () => setAddressVersion((version) => version + 1)
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  const [supported, setSupported] = useState<boolean>()
  useEffect(() => {
    let active = true
    void supportsPrivateInvoices().then((value) => {
      if (active) setSupported(value)
    })
    return () => {
      active = false
    }
  }, [])
  if (supported === undefined) return null
  if (!supported) return <p role="alert">{translate('privateInvoiceCryptoUnavailable')}</p>
  return (
    <>
      <PrivateDevicePanel user={scope.user} onUnlock={setDeviceKey} />
      <Snapshot key={addressVersion} {...scope} deviceKey={deviceKey} />
    </>
  )
}

function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

function Snapshot({ workspace, user, canPinReviewer, deviceKey }: Scope & { deviceKey?: File }) {
  const canWrite = useCan('write:invoices')
  const [created, setCreated] = useState('')
  const [invoice, setInvoice] = useState<Invoice | null>(null)
  const [ids, setIds] = useState<{ value: string; label: string }[] | null>(null)
  const [fingerprint, setFingerprint] = useState('')
  const [original, setOriginal] = useState<{
    file: File
    context: { workspace: string; record: string; revision: string }
  }>()
  const [shared, setShared] = useState(false)
  const [selected, setSelected] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<{
    file: File
    context: { workspace: string; record: string; revision: string }
    draftGrant: { author: string; expectedFingerprint: Uint8Array }
    reviewedDigest: string
    requestId: string
    reviewReply: { publicKey: string; proof: string }
  }>()
  const [reviewStatus, setReviewStatus] = useState<'saved' | 'error'>()

  async function submitReview(decision: 'approve' | 'reject') {
    if (!review || !invoice || busy) return
    const { file, ...request } = review
    setBusy(true)
    setReviewStatus(undefined)
    try {
      await privateFileRequest(file, {
        ...request,
        operation: 'submitInvoiceReview',
        invoiceId: invoice.id,
        user,
        decision,
        csrfToken: getCsrfToken(),
      })
      setReview(undefined)
      setReviewStatus('saved')
    } catch {
      setReviewStatus('error')
    } finally {
      setBusy(false)
    }
  }

  async function open(file: File) {
    if (busy) return
    setInvoice(null)
    setOriginal(undefined)
    setIds(null)
    setFailed(false)
    setReview(undefined)
    setReviewStatus(undefined)
    setBusy(true)
    try {
      const address = selected || window.location.hash.slice(1)
      const grant = new URLSearchParams(address)
      if (grant.has('issued') && !grant.has('author')) {
        const record = grant.get('record'),
          revision = grant.get('revision')
        if (grant.get('workspace') !== workspace || !record || !revision) throw new Error()
        const request = {
          user,
          invoiceId: grant.get('issued'),
          context: { workspace, record, revision },
        }
        const issued = (await privateFileRequest(file, {
          ...request,
          operation: 'readIssuedInvoice',
        })) as Invoice
        const document = (await privateFileRequest(file, {
          ...request,
          operation: 'readIssuedInvoiceOriginal',
        })) as File
        setOriginal({ file: document, context: request.context })
        setInvoice(issued)
        return
      }
      if (grant.has('author')) {
        const author = grant.get('author'),
          record = grant.get('record'),
          revision = grant.get('revision')
        if (
          grant.get('workspace') !== workspace ||
          !author ||
          !record ||
          !revision ||
          !/^[0-9a-f]{64}$/i.test(fingerprint)
        )
          throw new Error()
        const context = { workspace, record, revision }
        const draftGrant = {
          author,
          expectedFingerprint: Uint8Array.from(fingerprint.match(/../g)!, (byte) =>
            parseInt(byte, 16),
          ),
        }
        const { plaintext, digest } = (await privateFileRequest(file, {
          operation: 'openGrantedInvoiceRevision',
          user,
          context,
          ...draftGrant,
          includeDraftDigest: true,
        })) as { plaintext: ArrayBuffer; digest: string }
        const manifest = JSON.parse(new TextDecoder().decode(plaintext))
        if (
          manifest.type !== 'invoice-draft' ||
          manifest.version !== 1 ||
          manifest.invoice?.status !== 'draft' ||
          !Array.isArray(manifest.invoice.lines)
        )
          throw new Error()
        const requestId = grant.get('review')
        if (requestId && author !== user) {
          const publicKey = grant.get('replyKey'),
            proof = grant.get('replyProof')
          if (!publicKey || !proof) throw new Error()
          setReview({
            file,
            context,
            draftGrant,
            reviewedDigest: digest,
            requestId,
            reviewReply: { publicKey, proof },
          })
        }
        setShared(true)
        setInvoice(manifest.invoice)
        return
      }
      setShared(false)
      const invoiceId = decodeURIComponent(address)
      const request = { user, invoiceId, context: { workspace } }
      if (!invoiceId) {
        const available = await privateFileRequest(file, {
          ...request,
          operation: 'listInvoiceSnapshots',
        })
        setIds(available as { value: string; label: string }[])
        return
      }
      const context = await privateFileRequest(file, {
        ...request,
        operation: 'draftSnapshotAddress',
      })
      if (!context) throw new Error()
      const draft = await privateFileRequest(file, {
        ...request,
        context,
        operation: 'readInvoiceDraft',
      })
      setInvoice(draft as Invoice)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <PrivateWorkspaceRecipient workspace={workspace} user={user} includeReviewFingerprint />
      <PrivateKeyBackup scanInvoices workspace={workspace} user={user} />
      {canWrite && (
        <PrivateNewDraft
          key={created}
          workspace={workspace}
          user={user}
          deviceKey={deviceKey}
          onCreated={(id) => {
            window.history.replaceState(null, '', '#' + id)
            setCreated(id)
            setSelected(id)
            setIds(null)
            setInvoice(null)
            setReview(undefined)
            setReviewStatus(undefined)
            setFailed(false)
          }}
        />
      )}
      {ids &&
        (ids.length ? (
          <select
            aria-label={translate('invoices')}
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
          >
            <option value="">{translate('invoices')}</option>
            {ids.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : (
          <p>{translate('noInvoicesYet')}</p>
        ))}
      {typeof window !== 'undefined' &&
        new URLSearchParams(window.location.hash.slice(1)).has('author') && (
          <label>
            {translate('verifiedSenderFingerprint')}
            <Input
              value={fingerprint}
              disabled={busy}
              onChange={(e) => {
                setFingerprint(e.target.value.trim())
                setInvoice(null)
                setReview(undefined)
                setReviewStatus(undefined)
              }}
            />
          </label>
        )}
      <label>
        {translate(
          new URLSearchParams(window.location.hash.slice(1)).has('issued')
            ? 'unlockFile'
            : 'openDraftSnapshot',
        )}
        <Input
          type="file"
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void open(file)
          }}
        />
      </label>
      {deviceKey && (
        <Button type="button" disabled={busy} onClick={() => void open(deviceKey)}>
          {translate('open')}
        </Button>
      )}
      {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
      {invoice && (
        <>
          {invoice.intro && <p className="whitespace-pre-wrap">{invoice.intro}</p>}
          {invoice.buyer && (
            <section>
              <h2>{translate('billedTo')}</h2>
              <p>{invoice.buyer.name}</p>
              <p>
                {[invoice.buyer.street, invoice.buyer.street_number, invoice.buyer.apt]
                  .filter(Boolean)
                  .join(' ')}
              </p>
              <p>
                {[invoice.buyer.zip, invoice.buyer.city, invoice.buyer.country]
                  .filter(Boolean)
                  .join(' ')}
              </p>
              {invoice.buyer.vat_number && (
                <p>
                  {translate('vatNumber')} {invoice.buyer.vat_number}
                </p>
              )}
              {invoice.buyer.email && <p>{invoice.buyer.email}</p>}
            </section>
          )}
          {canWrite && !shared && !original && (
            <PrivateRevisionShare
              key={invoice.id}
              workspace={workspace}
              user={user}
              invoiceId={invoice.id}
              canPinReviewer={canPinReviewer}
            />
          )}
          {original && (
            <>
              <button type="button" onClick={() => downloadFile(original.file)}>
                {translate('download')} · {original.file.name}
              </button>
              {[...(invoice.payments ?? []), ...(invoice.refunds ?? [])].map((movement) =>
                (movement.documents ?? []).map((doc) => (
                  <label key={movement.id + '/' + doc.id}>
                    {translate('unlockFile')} · {doc.name}
                    <Input
                      type="file"
                      disabled={busy}
                      onChange={async (event) => {
                        const input = event.currentTarget
                        const key = input.files?.[0]
                        input.value = ''
                        if (!key) return
                        setBusy(true)
                        setFailed(false)
                        try {
                          const file = (await privateFileRequest(key, {
                            operation: 'readInvoicePaymentDocument',
                            invoiceId: invoice.id,
                            documentId: doc.id,
                            user,
                            context: original.context,
                          })) as File
                          if (input.isConnected) downloadFile(file)
                        } catch {
                          setFailed(true)
                        } finally {
                          setBusy(false)
                        }
                      }}
                    />
                  </label>
                )),
              )}
            </>
          )}
          {invoice.status === 'draft' && (
            <button
              type="button"
              disabled={busy}
              onClick={async (event) => {
                const button = event.currentTarget
                setBusy(true)
                setFailed(false)
                try {
                  const pdf = await privateDraftPDF(invoice)
                  if (button.isConnected) downloadFile(pdf)
                } catch {
                  setFailed(true)
                } finally {
                  setBusy(false)
                }
              }}
            >
              {translate('pdfPreview')}
            </button>
          )}
          <InvoiceLineSummary invoice={invoice} />
          {invoice.footer && <p className="whitespace-pre-wrap">{invoice.footer}</p>}
          {review && (
            <div className="flex gap-2">
              <Button disabled={busy} onClick={() => void submitReview('approve')}>
                {translate('approvalApprove')}
              </Button>
              <Button disabled={busy} variant="outline" onClick={() => void submitReview('reject')}>
                {translate('approvalReject')}
              </Button>
            </div>
          )}
          {reviewStatus === 'saved' && (
            <output className="block">{translate('privateReviewRecorded')}</output>
          )}
          {reviewStatus === 'error' && <p role="alert">{translate('privateReviewFailed')}</p>}
          <details>
            <summary>{translate('details')}</summary>
            <pre className="break-words whitespace-pre-wrap">
              {JSON.stringify(invoice, null, 2)}
            </pre>
          </details>
        </>
      )}
    </section>
  )
}

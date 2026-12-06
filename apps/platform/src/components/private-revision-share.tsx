'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState, type FormEvent } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'

type Address = { workspace: string; record: string; revision: string }

export function PrivateRevisionShare({
  workspace,
  user,
  ...source
}: { workspace: string; user: string } & (
  | { documentId: string; employeeId?: string }
  | { invoiceId: string; canPinReviewer: boolean }
  | { expense: Address }
  | { settings: Address }
  | { numbering: Address }
)) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [revoked, setRevoked] = useState(false)
  const [grant, setGrant] = useState<{ url?: string; fingerprint: string }>()
  const [decision, setDecision] = useState<'approve' | 'reject'>()
  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const action = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value
    const revoke = action === 'revoke'
    setBusy(true)
    setRevoked(false)
    setFailed(false)
    setGrant(undefined)
    setDecision(undefined)
    try {
      const file = fields.get('key')
      const recipient = JSON.parse(String(fields.get('recipient')))
      const fingerprint = String(fields.get('fingerprint')).trim()
      if (
        !(file instanceof File) ||
        recipient.workspace !== workspace ||
        typeof recipient.member !== 'string' ||
        !/^[a-z0-9_-]+$/i.test(recipient.member) ||
        (!revoke &&
          action !== 'result' &&
          (typeof recipient.publicKey !== 'string' ||
            recipient.publicKey.length !== 1608 ||
            !/^[a-f0-9]{64}$/i.test(fingerprint)))
      )
        throw new Error()
      const resource =
        'numbering' in source
          ? 'invoice-numbering'
          : 'settings' in source
            ? 'invoice-settings'
            : 'expense' in source
              ? 'expense'
              : 'invoice'
      const context =
        'documentId' in source
          ? undefined
          : 'numbering' in source
            ? source.numbering
            : 'settings' in source
              ? source.settings
              : 'expense' in source
                ? source.expense
                : ((await privateFileRequest(file, {
                    operation: 'draftSnapshotAddress',
                    user,
                    invoiceId: source.invoiceId,
                    context: { workspace },
                  })) as { workspace: string; record: string; revision: string })
      if (revoke) {
        const endpoint =
          'documentId' in source
            ? (source.employeeId
                ? '/api/v1/employees/' + encodeURIComponent(source.employeeId) + '/documents/'
                : '/api/v1/documents/') +
              encodeURIComponent(source.documentId) +
              '/member-grant?recipient=' +
              encodeURIComponent(recipient.member)
            : `/api/v1/private-records/${workspace}/${context!.record}/${context!.revision}/${resource}-grants/${recipient.member}`
        const response = await fetch(endpoint, {
          method: 'DELETE',
          redirect: 'error',
          headers: {
            'X-CSRF-Token': getCsrfToken(),
            'X-Helvetly-User': user,
            'X-Helvetly-Workspace': workspace,
          },
        })
        if (!response.ok) throw new Error()
        setRevoked(true)
        return
      }
      const reviewFingerprint = String(fields.get('reviewFingerprint') ?? '').trim()
      if (action === 'result' && 'invoiceId' in source && context) {
        if (!/^[a-f0-9]{64}$/i.test(reviewFingerprint)) throw new Error()
        const result = await privateFileRequest(file, {
          operation: 'openInvoiceReviewDecision',
          invoiceId: source.invoiceId,
          context,
          user,
          reviewer: recipient.member,
          reviewerFingerprint: Uint8Array.from(reviewFingerprint.match(/../g)!, (byte) =>
            parseInt(byte, 16),
          ),
        })
        if (result !== 'approve' && result !== 'reject') throw new Error()
        setDecision(result)
        return
      }
      let invitation:
        | { requestId: string; reviewReply: { publicKey: string; proof: string } }
        | undefined
      if (action === 'review' && 'invoiceId' in source && context) {
        if (reviewFingerprint && source.canPinReviewer) {
          if (!/^[a-f0-9]{64}$/i.test(reviewFingerprint)) throw new Error()
          const response = await fetch(
            `/api/v1/private-records/${workspace}/reviewers/${recipient.member}/fingerprint`,
            {
              method: 'PUT',
              redirect: 'error',
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-CSRF-Token': getCsrfToken(),
                'X-Helvetly-User': user,
                'X-Helvetly-Workspace': workspace,
              },
              body: Uint8Array.from(reviewFingerprint.match(/../g)!, (byte) => parseInt(byte, 16)),
            },
          )
          if (response.status !== 204) throw new Error()
        }
        invitation = (await privateFileRequest(file, {
          operation: 'openInvoiceReviewRequest',
          invoiceId: source.invoiceId,
          context,
          user,
          csrfToken: getCsrfToken(),
        })) as typeof invitation
      }
      const result = (await privateFileRequest(file, {
        operation:
          'documentId' in source
            ? 'grantDocumentMember'
            : resource === 'invoice-numbering'
              ? 'grantNumberingRevision'
              : resource === 'invoice-settings'
                ? 'grantSettingsRevision'
                : resource === 'expense'
                  ? 'grantExpenseRevision'
                  : 'grantInvoiceRevision',
        context: context ?? { workspace },
        ...('documentId' in source && {
          documentId: source.documentId,
          employeeId: source.employeeId,
        }),
        user,
        member: recipient.member,
        expectedFingerprint: Uint8Array.from(fingerprint.match(/../g)!, (byte) =>
          parseInt(byte, 16),
        ),
        publicKey: Uint8Array.from(atob(recipient.publicKey), (ch) => ch.charCodeAt(0)),
        csrfToken: getCsrfToken(),
      })) as { senderFingerprint: ArrayBuffer }
      let url: string | undefined
      if (context) {
        const fragment = new URLSearchParams({
          workspace,
          record: context.record,
          revision: context.revision,
          author: user,
        })
        if (invitation) {
          fragment.set('review', invitation.requestId)
          fragment.set('replyKey', invitation.reviewReply.publicKey)
          fragment.set('replyProof', invitation.reviewReply.proof)
        }
        if (resource === 'invoice-numbering') fragment.set('purpose', 'invoice-numbering')
        url =
          location.origin +
          (resource === 'invoice-settings' || resource === 'invoice-numbering'
            ? '/settings/documents/?privateTexts=shared#'
            : '/' + resource + 's/snapshot/#') +
          fragment
      }
      setGrant({
        url,
        fingerprint: Array.from(new Uint8Array(result.senderFingerprint), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join(''),
      })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details>
      <summary>
        {translate(
          'documentId' in source
            ? 'member'
            : 'numbering' in source
              ? 'sharePrivateNumbering'
              : 'settings' in source
                ? 'shareInvoiceSettings'
                : 'share',
        )}
      </summary>
      <form
        onSubmit={share}
        onChange={() => {
          setGrant(undefined)
          setRevoked(false)
          setDecision(undefined)
        }}
      >
        <fieldset disabled={busy}>
          <label>
            {translate('privateRecipientPublicKey')}
            <Input required name="recipient" />
          </label>
          <label>
            {translate('privateRecipientFingerprint')}
            <Input required name="fingerprint" pattern="[A-Fa-f0-9]{64}" />
          </label>
          {'invoiceId' in source && (
            <label>
              {translate('privateReviewPin')}
              <Input name="reviewFingerprint" />
            </label>
          )}
          <label>
            {translate('unlockFile')}
            <Input required type="file" name="key" />
          </label>
          <Button type="submit">{translate('share')}</Button>
          {'invoiceId' in source && (
            <>
              <Button type="submit" value="review" variant="outline">
                {translate('approvalSubmit')}
              </Button>
              <Button type="submit" value="result" formNoValidate variant="outline">
                {translate('privateReviewRead')}
              </Button>
            </>
          )}
          <Button type="submit" value="revoke" formNoValidate variant="outline">
            {translate('revoke')}
          </Button>
        </fieldset>
      </form>
      {revoked && <output className="block">{translate('privateGrantRevoked')}</output>}
      {decision && (
        <output className="block">
          {translate(decision === 'approve' ? 'approvalApproved' : 'approvalChangesRequested')}
        </output>
      )}
      {failed && <p role="alert">{translate('privateRecipientCredentials')}</p>}
      {grant && (
        <>
          {grant.url && (
            <label>
              {translate(
                'numbering' in source || 'settings' in source
                  ? 'sharedSettingsLink'
                  : 'expense' in source
                    ? 'sharedExpenseLink'
                    : 'sharedInvoiceLink',
              )}
              <Input readOnly value={grant.url} />
            </label>
          )}
          <label>
            {translate('privateSenderFingerprint')}
            <Input readOnly value={grant.fingerprint} />
          </label>
        </>
      )}
    </details>
  )
}

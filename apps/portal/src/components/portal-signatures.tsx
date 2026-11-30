'use client'
import { formatDate } from '@helvetly/ui/lib/format'
import { STATUS_TONES } from '@helvetly/ui/lib/status-tones'
import { cn } from '@helvetly/ui/lib/utils'

import { translate } from '@/lib/i18n'
import { type PortalSignature, portalSignatureUrl } from '@/lib/portal'

import {
  cardClass,
  DownloadLink,
  FileTile,
  labelClass,
  metaClass,
  rowClass,
  StatusDot,
} from './portal-bits'

function badge(signature: PortalSignature) {
  if (signature.status === 'completed')
    return { tone: STATUS_TONES.signatureRequest.completed, label: translate('signatureSigned') }
  if (signature.status === 'declined')
    return { tone: STATUS_TONES.signatureRequest.declined, label: translate('signatureDeclined') }
  if (signature.status === 'expired')
    return { tone: STATUS_TONES.signatureRequest.expired, label: translate('signatureExpired') }
  return signature.awaiting_you
    ? { tone: STATUS_TONES.signer.viewed, label: translate('signatureToSign') }
    : { tone: STATUS_TONES.signatureRequest.pending, label: translate('signatureAwaitingOthers') }
}

function detail(signature: PortalSignature) {
  if (signature.status === 'completed' && signature.completed_at)
    return translate('signedOn', { date: formatDate(signature.completed_at) })
  if (signature.status === 'pending' && signature.awaiting_you)
    return translate('signWithTheLinkInYourEmail')
  return translate('sentOn', { date: formatDate(signature.sent_at) })
}

function SignatureRow({ signature }: { signature: PortalSignature }) {
  const { tone, label } = badge(signature)
  return (
    <li className={rowClass}>
      <FileTile contentType="application/pdf" />
      <span className="grid min-w-0 flex-1 gap-1 leading-tight">
        <span className="truncate text-body font-medium">{signature.title}</span>
        <span className={cn(metaClass, 'truncate')}>{detail(signature)}</span>
      </span>
      <span className="shrink-0">
        <StatusDot tone={tone}>{label}</StatusDot>
      </span>
      {signature.signed_file && (
        <DownloadLink
          href={portalSignatureUrl(signature.id)}
          label={translate('downloadSignedPdf', { name: signature.title })}
          text={translate('download')}
        />
      )}
    </li>
  )
}

const awaitsYou = (signature: PortalSignature) =>
  signature.status === 'pending' && signature.awaiting_you

/**
 * The documents sent to the client for signature: those waiting for them first, on a highlighted card of their own,
 * then the rest with their status and the signed PDF once everyone signed.
 */
export function SignatureList({ signatures }: { signatures: PortalSignature[] }) {
  const toSign = signatures.filter(awaitsYou)
  const rest = signatures.filter((signature) => !awaitsYou(signature))
  return (
    <div className="grid gap-3">
      {toSign.length > 0 && (
        <div
          data-awaiting-signature
          className={cn(cardClass, 'overflow-hidden border-brand/30 bg-brand-surface')}
        >
          <p className={cn(labelClass, 'px-5 pt-5 sm:px-6 sm:pt-6')}>
            {translate('listsWaitingForYourSignature')}
          </p>
          <ul className="grid divide-y divide-brand/15">
            {toSign.map((signature) => (
              <SignatureRow key={signature.id} signature={signature} />
            ))}
          </ul>
        </div>
      )}
      {rest.length > 0 && (
        <ul className={cn(cardClass, 'grid divide-y overflow-hidden')}>
          {rest.map((signature) => (
            <SignatureRow key={signature.id} signature={signature} />
          ))}
        </ul>
      )}
    </div>
  )
}

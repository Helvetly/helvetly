'use client'
import { Input } from '@helvetly/ui/components/input'
import { Loader } from '@helvetly/ui/components/loader'
import { formatSize } from '@helvetly/ui/lib/format'
import { cn } from '@helvetly/ui/lib/utils'
import { useQuery } from '@tanstack/react-query'
import { FolderOpen, Search, SearchX } from 'lucide-react'
import { useState } from 'react'

import { civilToday, sharedText } from '@/lib/dates'
import { translate } from '@/lib/i18n'
import {
  listPortalDocuments,
  listPortalSignatures,
  portalDocumentUrl,
  portalKeys,
} from '@/lib/portal'
import { documentTitle } from '@/lib/quotes'

import {
  cardClass,
  DownloadLink,
  EmptyState,
  FileTile,
  metaClass,
  PageHeader,
  RetryAlert,
  rowClass,
  SectionTitle,
} from './portal-bits'
import { usePortalParticipant } from './portal-shell'
import { SignatureList } from './portal-signatures'
import { PrivateDocumentUpload } from './private-document-upload'
import { PrivateDocumentDownload, PrivateRecipientKey } from './private-recipient-key'

/** Above this many documents a search box helps. */
const SEARCH_FROM = 7

export function PortalDocuments() {
  const query = useQuery({ queryKey: portalKeys.documents, queryFn: listPortalDocuments })
  const canSign = usePortalParticipant()?.documents !== false
  const signatures = useQuery({
    queryKey: portalKeys.signatures,
    queryFn: listPortalSignatures,
    enabled: canSign,
  })
  const signed = (canSign && signatures.data) || []
  const [search, setSearch] = useState('')
  const today = civilToday()

  const body = () => {
    if (query.isPending) return <Loader className={cn(cardClass, 'min-h-28')} />
    if (query.error)
      return (
        <div className={cn(cardClass, 'p-5 sm:p-6')}>
          <RetryAlert what={translate('yourDocuments')} onRetry={() => void query.refetch()} />
        </div>
      )
    if (query.data.length === 0)
      return signed.length > 0 ? null : (
        <EmptyState icon={FolderOpen} title={translate('nothingHasBeenSharedWithYouYet')}>
          {translate('contractsReportsAndOtherFilesAppearHereWhenThey')}
        </EmptyState>
      )
    const needle = query.data.length >= SEARCH_FROM ? search.trim().toLowerCase() : ''
    const shown = query.data.filter((doc) => documentTitle(doc).toLowerCase().includes(needle))
    return (
      <>
        {query.data.length >= SEARCH_FROM && (
          <div className="relative sm:max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              aria-label={translate('searchDocuments')}
              placeholder={translate('searchDocuments')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="pl-8"
            />
          </div>
        )}
        {shown.length === 0 ? (
          <EmptyState icon={SearchX} title={translate('noMatchingDocuments')}>
            {translate('tryAnotherName')}
          </EmptyState>
        ) : (
          <ul className={cn(cardClass, 'grid divide-y overflow-hidden')}>
            {shown.map((doc) => (
              <li key={doc.id} className={rowClass}>
                <FileTile contentType={doc.content_type} />
                <span className="grid min-w-0 flex-1 gap-1 leading-tight">
                  <span className="truncate text-body font-medium">{documentTitle(doc)}</span>
                  <span className={cn(metaClass, 'truncate')}>
                    <span className="max-sm:hidden">{formatSize(doc.size)} · </span>
                    {sharedText(doc.shared_at, today)}
                  </span>
                </span>
                {process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS === '1' && doc.has_private_grant ? (
                  <PrivateDocumentDownload id={doc.id} />
                ) : (
                  <DownloadLink
                    href={portalDocumentUrl(doc.id)}
                    label={translate('download2', { name: documentTitle(doc) })}
                    text={translate('download')}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </>
    )
  }

  const signatureSection = () => {
    if (signatures.error)
      return (
        <div className={cn(cardClass, 'p-5 sm:p-6')}>
          <RetryAlert
            what={translate('yourSignatures')}
            onRetry={() => void signatures.refetch()}
          />
        </div>
      )
    return signed.length > 0 && <SignatureList signatures={signed} />
  }
  // Two titled sections once there is something to sign; the files' own empty state only when there is neither.
  const titled = canSign && (signed.length > 0 || Boolean(signatures.error))
  const files = body()

  return (
    <div className="grid gap-6 sm:gap-8">
      <PageHeader title={translate('documents')}>
        {translate('filesSharedWithYouAndDocumentsSentForSignature')}
      </PageHeader>
      {process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS === '1' && (
        <>
          <PrivateRecipientKey />
          <PrivateDocumentUpload />
        </>
      )}
      {canSign && signatures.isPending ? (
        <Loader className={cn(cardClass, 'min-h-28')} />
      ) : titled ? (
        <>
          <section aria-labelledby="signatures" className="grid gap-3">
            <SectionTitle id="signatures">{translate('signatures')}</SectionTitle>
            {signatureSection()}
          </section>
          {files && (
            <section aria-labelledby="shared-files" className="grid gap-3">
              <SectionTitle id="shared-files">{translate('sharedFiles')}</SectionTitle>
              {files}
            </section>
          )}
        </>
      ) : (
        files
      )}
    </div>
  )
}

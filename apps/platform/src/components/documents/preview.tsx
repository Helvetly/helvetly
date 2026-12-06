'use client'
import { localizedHref } from '@helvetly/i18n'
import { ActionMenuContent } from '@helvetly/ui/components/action-menu'
import { Badge } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { DropdownMenu, DropdownMenuTrigger } from '@helvetly/ui/components/dropdown-menu'
import { Panel } from '@helvetly/ui/components/panel'
import { Popover, PopoverContent, PopoverTrigger } from '@helvetly/ui/components/popover'
import { Sheet, SheetContent, SheetTitle } from '@helvetly/ui/components/sheet'
import { Switch } from '@helvetly/ui/components/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { formatDate } from '@helvetly/ui/lib/format'
import { cn } from '@helvetly/ui/lib/utils'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  FileCheck2,
  FileSignature,
  FileText,
  FolderInput,
  Link2,
  Lock,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Trash2,
  Undo2,
  Wallet,
  X,
} from 'lucide-react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useContext, useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { lockedAction, offerUpgrade, useFeatureLock } from '@/components/billing/feature-lock'
import { toastError } from '@/components/billing/upgrade-prompt'
import type { KnownTag } from '@/components/clients/fields'
import { InlineTagsEditor } from '@/components/clients/inline-tags'
import { Initials } from '@/components/initials'
import { PdfView } from '@/components/invoices/pdf-view'
import { LookupStatus } from '@/components/load-error'
import { LoadError } from '@/components/load-error'
import { RecordLink, RecordPageButton, RecordPageContext } from '@/components/record-link'
import { HelpTip } from '@/components/settings/help-tip'
import { Person } from '@/components/user-avatar'
import { useAI } from '@/lib/ai'
import { ApiError } from '@/lib/api'
import { useClientSearch } from '@/lib/clients'
import { automaticOnlyTag, documentTagLabel } from '@/lib/document-tags'
import {
  contentUrl,
  daysLeft,
  downloadUrl,
  formatSize,
  isRetained,
  isMoveLocked,
  KIND_LABELS,
  docsApi,
  linkHref,
  linkLabel,
  refreshDocuments,
  tagCounts,
  docQuery,
  useParticipantShares,
  useRecordShares,
  useShares,
  type DocFile,
  type DocLink,
} from '@/lib/documents'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import { folderLabel } from '@/lib/system-folders'

import { extractBlock } from './extract'
import { FolderMark } from './folder-art'
import { KindIcon, KIND_STYLE } from './kind'
import { ExpiryMenu, useShareActions } from './share-access'
import { ShareButton, ShareDialog } from './share-dialog'

export type PreviewCommands = {
  rename: (file: DocFile) => void
  move: (file: DocFile) => void
  copy: (file: DocFile) => void
  trash: (file: DocFile) => void
  restore: (file: DocFile) => void
  link: (file: DocFile, clientId: string) => void
  unlink: (file: DocFile, link: DocLink) => void
  openFolder: (folder: string | null) => void
  /** Starts a contract for signature from this PDF. */
  sign: (file: DocFile) => void
  /** Reads the file with AI into the import drawer's review. */
  extract: (file: DocFile) => void
}

const LINK_ICONS = {
  client: Building2,
  invoice: FileText,
  expense: Receipt,
  signature: FileSignature,
  quote: FileCheck2,
  payment: Wallet,
  refund: Undo2,
}

/** The file large, with its details and links on the right; ← and → step through the list. */
export function Preview({
  id,
  siblings,
  commands,
  onNavigate,
  onClose,
}: {
  id: string
  siblings: DocFile[]
  commands: PreviewCommands
  onNavigate: (id: string) => void
  onClose: () => void
}) {
  const canWrite = useCan('write:documents')
  const signLock = useFeatureLock('simple_signatures')
  const aiLock = useFeatureLock('ai_import')
  const ai = useAI()
  // Check even a recently opened file before showing its details again.
  const query = useQuery({
    queryKey: [...docQuery(id).queryKey, 'format'],
    queryFn: async () => (await docsApi.downloadInfo(id)).data,
    refetchOnMount: 'always',
  })
  const router = useRouter()
  const page = useContext(RecordPageContext)
  const missing = query.error instanceof ApiError && query.error.status === 404
  useEffect(() => {
    if (missing) {
      page?.leave()
      toast.error(translate('documentUnavailableHere'), { id: 'document-not-found' })
      router.replace('/documents/')
    }
  }, [missing, page, router])
  const file = query.isSuccess ? query.data : undefined
  const checking = query.isPending || (query.isFetching && !query.isFetchedAfterMount)
  const index = siblings.findIndex((sibling) => sibling.id === id)
  const prev = index > 0 ? siblings[index - 1] : undefined
  const next = index >= 0 ? siblings[index + 1] : undefined

  useEffect(() => {
    if (checking || !file) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && target.closest('input, textarea')) return
      if (event.key === 'ArrowLeft' && prev) onNavigate(prev.id)
      if (event.key === 'ArrowRight' && next) onNavigate(next.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [checking, file, prev, next, onNavigate])

  const trashed = !!file?.deleted_at
  const [sharing, setSharing] = useState(false)
  if (checking || missing) return null
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        showCloseButton={false}
        aria-describedby={undefined}
        // Focus stays on the drawer itself, so no button (and its tooltip) lights up on open.
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="w-full! max-w-none! gap-0 overflow-hidden bg-card p-0 sm:w-[min(1680px,calc(100vw-3.5rem))]!"
      >
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3 md:px-4">
          {file && <KindIcon kind={file.kind} />}
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate text-[15px] font-medium">
              {file?.name ?? translate('thePreviewCouldnTLoad')}
            </SheetTitle>
            {file && (
              <p className="truncate text-[12px] text-muted-foreground">
                {trashed
                  ? translate('inTheTrashDeletedForGoodInDays', {
                      value1: daysLeft(file.purge_at ?? ''),
                    })
                  : `${KIND_LABELS[file.kind]} · ${formatSize(file.size)}`}
              </p>
            )}
          </div>
          {siblings.length > 1 && index >= 0 && (
            <span className="hidden text-[12px] text-muted-foreground tabular-nums md:block">
              {index + 1}
              {translate('of5')}
              {siblings.length}
            </span>
          )}
          <HeaderButton
            label={translate('previous')}
            disabled={!prev}
            onClick={() => prev && onNavigate(prev.id)}
          >
            <ChevronLeft />
          </HeaderButton>
          <HeaderButton
            label={translate('next')}
            disabled={!next}
            onClick={() => next && onNavigate(next.id)}
          >
            <ChevronRight />
          </HeaderButton>
          <span className="mx-1 h-5 w-px bg-border" />
          {canWrite && file && !trashed && ai.available && (
            <ExtractButton
              reason={aiLock ? null : extractBlock([file], 0)}
              onClick={() => (aiLock ? offerUpgrade(aiLock) : commands.extract(file))}
            />
          )}
          {canWrite && file && !trashed && (
            <ShareButton file={file} onOpen={() => setSharing(true)} />
          )}
          {file && (
            <Button asChild variant="outline" className="cursor-pointer gap-1.5">
              <a href={localizedHref(downloadUrl(file.id))}>
                <Download className="size-4" />
                <span className="max-sm:sr-only">{translate('download')}</span>
              </a>
            </Button>
          )}
          {canWrite && file && !trashed && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={translate('more')}
                  className="cursor-pointer"
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <ActionMenuContent
                kind="dropdown"
                menu={{
                  header: file.name,
                  actions: [
                    file.kind === 'pdf' && {
                      id: 'sign',
                      group: 'send',
                      icon: <FileSignature />,
                      label: translate('sendForSignature'),
                      onSelect: () => commands.sign(file),
                      ...lockedAction(signLock),
                    },
                    {
                      id: 'share',
                      group: 'send',
                      icon: <Share2 />,
                      label: translate('documentShareMenu'),
                      onSelect: () => setSharing(true),
                    },
                    {
                      id: 'rename',
                      group: 'edit',
                      icon: <Pencil />,
                      label: translate('rename2'),
                      onSelect: () => commands.rename(file),
                    },
                    {
                      id: 'move',
                      disabled: isMoveLocked(file),
                      group: 'edit',
                      icon: <FolderInput />,
                      label: translate('moveTo2'),
                      onSelect: () => commands.move(file),
                    },
                    {
                      id: 'copy',
                      group: 'edit',
                      icon: <Copy />,
                      label: translate('makeACopy'),
                      onSelect: () => commands.copy(file),
                    },
                    {
                      id: 'trash',
                      group: 'danger',
                      icon: <Trash2 />,
                      label: translate('moveToTrash3'),
                      disabled: isMoveLocked(file),
                      onSelect: () => commands.trash(file),
                    },
                  ],
                }}
              />
            </DropdownMenu>
          )}
          {canWrite && file && trashed && (
            <Button className="cursor-pointer gap-1.5" onClick={() => commands.restore(file)}>
              <RotateCcw className="size-4" />
              {translate('restore2')}
            </Button>
          )}
          <RecordPageButton />
          <HeaderButton label={translate('closeEsc')} onClick={onClose}>
            <X />
          </HeaderButton>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className="relative min-w-0 flex-1 bg-muted/50 dark:bg-background">
            {file && <Stage file={file} />}
            {query.isError && (
              <div className="mx-auto max-w-lg p-4">
                <LoadError
                  what={translate('preview')}
                  error={query.error}
                  onRetry={() => void query.refetch()}
                />
              </div>
            )}
          </div>
          {file && (
            <aside className="hidden w-[380px] shrink-0 overflow-y-auto border-l bg-panel lg:block dark:bg-background">
              <Details
                file={file}
                commands={commands}
                known={tagCounts(siblings)}
                onShare={() => setSharing(true)}
              />
            </aside>
          )}
        </div>
        {sharing && file && <ShareDialog file={file} onClose={() => setSharing(false)} />}
      </SheetContent>
    </Sheet>
  )
}

/** "Extract with AI": stays focusable when it cannot run, so its tooltip can say why. */
function ExtractButton({ reason, onClick }: { reason: string | null; onClick: () => void }) {
  const label = translate('extractWithAI')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ai"
          size="icon-sm"
          aria-label={label}
          aria-disabled={Boolean(reason)}
          className={cn('cursor-pointer', reason && 'cursor-not-allowed opacity-50')}
          onClick={reason ? undefined : onClick}
        >
          <Sparkles />
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-pretty">
        {reason ? `${label}: ${reason}` : translate('extractWithAIHint')}
      </TooltipContent>
    </Tooltip>
  )
}

function HeaderButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          className="cursor-pointer"
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** What the file looks like: PDF pages, the image fitted, or a card to download it. */
function Stage({ file }: { file: DocFile }) {
  if (file.kind === 'pdf')
    return <PdfView src={contentUrl(file.id)} title={file.name} className="absolute inset-0" />
  if (file.kind === 'image')
    return (
      <div className="absolute inset-0 p-6 md:p-10">
        <div className="relative size-full">
          <Image
            src={contentUrl(file.id)}
            alt={file.name}
            fill
            unoptimized
            sizes="100vw"
            className="object-contain drop-shadow-[0_8px_24px_rgb(0_0_0/0.18)]"
          />
        </div>
      </div>
    )
  const { icon: Icon, tint } = KIND_STYLE[file.kind]
  return (
    <div className="absolute inset-0 flex items-center justify-center p-6">
      <div className="grid max-w-xs justify-items-center gap-3 text-center">
        <span className={cn('flex size-16 items-center justify-center rounded-2xl', tint)}>
          <Icon className="size-7 stroke-[1.5]" />
        </span>
        <p className="text-[15px] font-medium">
          {translate('noPreviewFor')}
          {KIND_LABELS[file.kind].toLowerCase()}
          {translate('files2')}
        </p>
        <p className="text-sm text-muted-foreground">{translate('downloadItToOpenItInItsApp')}</p>
        <Button asChild size="sm" className="mt-1 cursor-pointer">
          <a href={localizedHref(downloadUrl(file.id))}>
            <Download className="size-4" />
            {translate('download4')}
            {formatSize(file.size)}
          </a>
        </Button>
      </div>
    </div>
  )
}

function Details({
  file,
  commands,
  known,
  onShare,
}: {
  file: DocFile
  commands: PreviewCommands
  known: KnownTag[]
  onShare: () => void
}) {
  const canWrite = useCan('write:documents')
  const retained = isRetained(file.retained_until)
  const uploader: [string, ReactNode][] = file.uploaded_by
    ? [[translate('uploadedBy'), <Person key="uploader" person={file.uploaded_by} size="xs" />]]
    : []
  const rows: [string, ReactNode][] = [
    [translate('kind'), KIND_LABELS[file.kind]],
    [translate('size'), formatSize(file.size)],
    [
      translate('location'),
      <button
        key="location"
        type="button"
        onClick={() => commands.openFolder(file.folder_id)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1.5 underline underline-offset-2 hover:no-underline"
      >
        <FolderMark className="size-3.5" />
        <span className="truncate">
          {file.folder ? folderLabel(file.folder) : translate('allDocuments')}
        </span>
      </button>,
    ],
    [translate('uploaded2'), formatDate(file.created_at)],
    ...uploader,
    [translate('modified'), formatDate(file.updated_at)],
  ]
  return (
    // minmax(0, 1fr): a long link label truncates instead of widening the column.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-4">
      {retained && (
        <Callout tone="warning" icon={Lock}>
          <p>
            {translate('businessRecordKeptUntil2')}
            {formatDate(file.retained_until ?? '')}
            {translate('orArt958fItCanTBeMovedTo')}
          </p>
        </Callout>
      )}
      <Panel title={translate('details')} className="grid grid-cols-[minmax(0,1fr)]">
        <dl className="grid grid-cols-[minmax(0,1fr)] text-[13.5px]">
          {rows.map(([label, value]) => (
            <div
              key={label}
              className="flex min-h-10 items-center gap-3 border-t border-border/60 first:border-t-0"
            >
              <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 flex-1 py-2 break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <TagsPanel
        file={file}
        canWrite={canWrite && !file.deleted_at && !file.private_envelope}
        known={known}
      />
      <ClientsPanel
        file={file}
        canWrite={canWrite && !file.deleted_at}
        onLink={(clientId) => commands.link(file, clientId)}
        onUnlink={(link) => commands.unlink(file, link)}
        onShare={onShare}
      />
      <LinksPanel
        file={file}
        canWrite={canWrite && !file.deleted_at}
        onUnlink={(link) => commands.unlink(file, link)}
      />
      {file.sha256 && (
        <Panel title={translate('integrity')} className="grid grid-cols-[minmax(0,1fr)]">
          <button
            type="button"
            aria-label={translate('copySHA256', { sha256: file.sha256 })}
            onClick={() =>
              void navigator.clipboard
                .writeText(file.sha256 ?? '')
                .then(() => toast.success(translate('sha256Copied')))
            }
            className="group/sha font-code flex w-full cursor-pointer items-center gap-2 rounded-lg bg-muted/60 py-2 pr-2 pl-2.5 text-left text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="min-w-0 flex-1 truncate">
              {translate('sha256')}
              {file.sha256}
            </span>
            <Copy className="size-3.5 shrink-0 opacity-60 transition-opacity group-hover/sha:opacity-100" />
          </button>
        </Panel>
      )}
    </div>
  )
}

function AutomaticTag({ tag, locked }: { tag: string; locked: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge size="sm" variant="outline" tabIndex={0} data-auto-tag="">
          {documentTagLabel(tag)}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-pretty">
        {translate(locked ? 'protectedDocumentTagHint' : 'autoTagHint')}
      </TooltipContent>
    </Tooltip>
  )
}

/** The file's tags, edited in place, and what AI filing did with it (with Undo). */
function TagsPanel({
  file,
  canWrite,
  known,
}: {
  file: DocFile
  canWrite: boolean
  known: KnownTag[]
}) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const undo = () =>
    void docsApi.undoFiling(file.id).then(() => {
      refreshDocuments(queryClient)
      toast.success(translate('aiFilingUndone', { count: 1 }))
    }, toastError)
  const locked = file.locked_tags ?? []
  const filed = file.ai_filing?.status === 'filed' ? file.ai_filing : null
  return (
    <Panel
      title={translate('tags')}
      className="grid grid-cols-[minmax(0,1fr)] gap-2"
      action={
        canWrite &&
        !editing && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <Pencil />
            {translate('edit')}
          </Button>
        )
      }
    >
      {editing && canWrite ? (
        <div className="grid gap-1">
          {locked.length > 0 && (
            <span className="flex flex-wrap gap-1">
              {locked.map((tag) => (
                <AutomaticTag key={tag} tag={tag} locked />
              ))}
            </span>
          )}
          <InlineTagsEditor
            initial={file.tags.filter((tag) => !locked.includes(tag))}
            known={known.filter(({ name }) => !automaticOnlyTag(name))}
            validateTag={(tag) =>
              automaticOnlyTag(tag) ? translate('automaticDocumentTagHint') : undefined
            }
            displayTag={(tag) => (file.auto_tags?.includes(tag) ? documentTagLabel(tag) : tag)}
            save={(tags) =>
              docsApi.update(file.id, { tags }).then(() => refreshDocuments(queryClient))
            }
            onDone={() => setEditing(false)}
          />
        </div>
      ) : file.tags.length > 0 ? (
        <span className="flex flex-wrap gap-1">
          {file.tags.map((tag) =>
            locked.includes(tag) || file.auto_tags?.includes(tag) ? (
              <AutomaticTag key={tag} tag={tag} locked={locked.includes(tag)} />
            ) : (
              <Badge size="sm" key={tag}>
                {tag}
              </Badge>
            ),
          )}
        </span>
      ) : (
        <p className="text-body-sm text-muted-foreground">{translate('noTagsYet')}</p>
      )}
      {filed && (
        <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
          <Sparkles className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {filed.folder
              ? translate('sortedByAIInto', { folder: folderLabel(filed.folder) })
              : translate('sortedByAI')}
          </span>
          {canWrite &&
            !(filed.folder && filed.folder.id === file.folder_id && isMoveLocked(file)) && (
              <button
                type="button"
                onClick={undo}
                className="shrink-0 cursor-pointer underline underline-offset-2 hover:no-underline"
              >
                {translate('undo')}
              </button>
            )}
        </p>
      )}
    </Panel>
  )
}

/** "Attach to client": search clients and link the file to one. */
function AttachClient({ onPick }: { onPick: (clientId: string) => void }) {
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const search = useClientSearch(term, open)
  const clients = search.data?.data ?? []
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="cursor-pointer gap-1 px-2">
          <Plus className="size-3.5" />
          {translate('client3')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={translate('searchClients')}
        align="end"
        className="w-72 gap-1 p-1.5"
      >
        {/* A menu's search: quiet, the menu is its box (field-surface.spec.ts). */}
        <label className="field-quiet flex h-8 items-center gap-2 rounded-md px-2 text-muted-foreground">
          <Search className="size-4 shrink-0" />
          <input
            aria-label={translate('searchClients')}
            placeholder={translate('searchClients')}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-placeholder"
          />
        </label>
        <LookupStatus query={search} what={translate('clients')} />
        <div className="max-h-60 overflow-y-auto">
          {search.isSuccess && clients.length === 0 ? (
            <p className="px-2 py-3 text-center text-[13px] text-muted-foreground">
              {translate('noClientsFound')}
            </p>
          ) : (
            clients.map((client) => (
              <button
                key={client.id}
                type="button"
                onClick={() => {
                  onPick(client.id)
                  setOpen(false)
                }}
                className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-muted"
              >
                <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{client.name}</span>
                <span className="font-code text-[12px] text-muted-foreground">
                  #{client.number}
                </span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** The file's records (invoices, expenses, …): clients have their own panel. */
function LinksPanel({
  file,
  canWrite,
  onUnlink,
}: {
  file: DocFile
  canWrite: boolean
  onUnlink: (link: DocLink) => void
}) {
  const links = file.links.filter((link) => link.type !== 'client')
  if (links.length === 0) return null
  return (
    <Panel title={translate('linkedTo')} className="grid grid-cols-[minmax(0,1fr)]">
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {links.map((link) => {
          const Icon = LINK_ICONS[link.type]
          return (
            <li
              key={`${link.type}:${link.id}`}
              className="group/link flex h-9 items-center gap-2 rounded-lg px-2 text-[13.5px] hover:bg-muted"
            >
              <Icon className="size-4 shrink-0 stroke-[1.5] text-muted-foreground" />
              <RecordLink
                href={linkHref(link)}
                className="min-w-0 flex-1 truncate underline underline-offset-2 hover:no-underline"
              >
                {linkLabel(link)}
              </RecordLink>
              <UnlinkButton link={link} canWrite={canWrite} onUnlink={onUnlink} />
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

function UnlinkButton({
  link,
  canWrite,
  onUnlink,
}: {
  link: DocLink
  canWrite: boolean
  onUnlink: (link: DocLink) => void
}) {
  if (link.type === 'quote') return null
  if (link.retains)
    return (
      <Lock aria-label={translate('keepsThisFile')} className="size-3.5 text-muted-foreground" />
    )
  if (!canWrite) return null
  return (
    <button
      type="button"
      aria-label={translate('unlink', { label: link.label })}
      onClick={() => onUnlink(link)}
      className="cursor-pointer rounded p-1 text-destructive opacity-0 group-hover/link:opacity-100 hover:bg-destructive/10 focus-visible:opacity-100"
    >
      <X className="size-3.5" />
    </button>
  )
}

/**
 * The file's clients in one list: those it is linked to and those who see it in their portal, each with a
 * "Visible in portal" switch (sharing never emails anyone). Expiry is changed from the row; the dialog does the rest.
 */
function ClientsPanel({
  file,
  canWrite,
  onLink,
  onUnlink,
  onShare,
}: {
  file: DocFile
  canWrite: boolean
  onLink: (clientId: string) => void
  onUnlink: (link: DocLink) => void
  onShare: () => void
}) {
  const shares = useShares(file.id)
  const participants = useParticipantShares(file.id)
  const records = useRecordShares(file.id)
  const actions = useShareActions(file.id)
  const blocked = shares.error instanceof ApiError && shares.error.status === 404
  const shareOf = new Map(shares.data?.map((share) => [share.client_id, share]))
  const recordOf = new Map(records.data?.map((record) => [record.client_id, record.via]))
  const linked = file.links.filter((link) => link.type === 'client')
  const others = [
    ...(shares.data ?? []).map((share) => ({ id: share.client_id, name: share.client_name })),
    ...(records.data ?? []).map((record) => ({ id: record.client_id, name: record.client_name })),
  ]
  const rows = [
    ...linked.map((link) => ({ id: link.id, name: link.label, link })),
    ...others
      .filter((row) => !linked.some((link) => link.id === row.id))
      .filter((row, i, all) => all.findIndex((other) => other.id === row.id) === i)
      .map((row) => ({ ...row, link: undefined })),
  ]
  const ready = shares.isSuccess && canWrite
  return (
    <Panel
      title={translate('clients')}
      className="grid grid-cols-[minmax(0,1fr)]"
      action={
        canWrite && (
          <span className="flex items-center gap-0.5">
            <AttachClient onPick={onLink} />
            <Button
              variant="ghost"
              size="sm"
              className="cursor-pointer gap-1 px-2"
              onClick={onShare}
            >
              <Share2 className="size-3.5" />
              {translate('documentShareMenu')}
            </Button>
          </span>
        )
      }
    >
      {rows.length === 0 && !participants.data?.length ? (
        <p className="text-[13px] text-muted-foreground">
          {translate('documentShareClientsEmpty')}
        </p>
      ) : (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-0.5">
          {rows.map(({ id, name, link }) => {
            const share = shareOf.get(id)
            // Shown with its record whatever the shares say: the switch only stands for that, it cannot hide it.
            const via = share ? undefined : recordOf.get(id)
            return (
              <ClientRow
                key={id}
                name={link ? linkLabel(link) : name}
                href={link ? linkHref(link) : clientHref(id)}
                visible={Boolean(share ?? via)}
                disabled={!ready || blocked || actions.busy(id) || Boolean(via)}
                hint={via && translate('documentShareRecordHint')}
                onVisible={(on) =>
                  on
                    ? actions.share(id)
                    : actions.stop({ client_id: id, name, expires_at: share?.expires_at })
                }
                meta={
                  <>
                    {link && <span>{translate('documentShareLinkedHint')}</span>}
                    {link && <span aria-hidden>·</span>}
                    {via ? (
                      <>
                        <span className="whitespace-nowrap">
                          {translate('documentShareInPortal')}
                        </span>
                        <HelpTip label={translate(RECORD_VIA[via])}>
                          {translate(RECORD_VIA[via])}
                        </HelpTip>
                      </>
                    ) : share ? (
                      <ExpiryMenu
                        name={name}
                        expiresAt={share.expires_at}
                        disabled={!ready || actions.busy(id)}
                        onChange={(seconds) => actions.setExpiry(id, seconds)}
                      />
                    ) : (
                      <span>{translate('documentShareNotVisible')}</span>
                    )}
                  </>
                }
                unlink={
                  link && <UnlinkButton link={link} canWrite={canWrite} onUnlink={onUnlink} />
                }
              />
            )
          })}
          {participants.data?.map((share) => {
            const name = `${share.participant_name} · ${share.client_name}`
            return (
              <ClientRow
                key={share.participant_id}
                name={name}
                href={clientHref(share.client_id)}
                visible
                disabled={!ready || actions.busy(share.participant_id)}
                onVisible={() =>
                  actions.stop({
                    client_id: share.client_id,
                    participant_id: share.participant_id,
                    name,
                  })
                }
                meta={<span>{translate('schedParticipant')}</span>}
              />
            )
          })}
        </ul>
      )}
      {blocked && (
        <p className="mt-1 flex items-center gap-1.5 text-caption text-muted-foreground">
          <Lock className="size-3.5 shrink-0" />
          {translate('documentShareUnavailable')}
        </p>
      )}
    </Panel>
  )
}

const clientHref = (id: string) => `/clients?id=${encodeURIComponent(id)}`

const RECORD_VIA = {
  invoice: 'documentShareViaInvoice',
  quote: 'documentShareViaQuote',
  signature: 'documentShareViaSignature',
} as const

function ClientRow({
  name,
  href,
  visible,
  disabled,
  onVisible,
  meta,
  unlink,
  hint,
}: {
  name: string
  href: string
  visible: boolean
  disabled: boolean
  onVisible: (on: boolean) => void
  meta: ReactNode
  unlink?: ReactNode
  hint?: string
}) {
  return (
    <li className="group/link flex min-h-12 min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-muted/60">
      <Initials name={name} />
      <span className="grid min-w-0 flex-1">
        <RecordLink
          href={href}
          title={name}
          className="truncate text-body-sm underline underline-offset-2 hover:no-underline"
        >
          {name}
        </RecordLink>
        <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
          {meta}
        </span>
      </span>
      {unlink}
      <Tooltip>
        {/* A span: as the trigger itself, the switch would get the tooltip's data-state and lose its own. */}
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <Switch
              aria-label={translate('documentShareVisibleToggle', { name })}
              checked={visible}
              disabled={disabled}
              onCheckedChange={onVisible}
            />
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-64 text-pretty">
          {hint ?? translate('documentShareNoEmail')}
        </TooltipContent>
      </Tooltip>
    </li>
  )
}

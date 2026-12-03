'use client'
import { Button } from '@helvetly/ui/components/button'
import { FormField } from '@helvetly/ui/components/form-field'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { fieldSurface } from '@helvetly/ui/lib/field-surface'
import { cn } from '@helvetly/ui/lib/utils'
import { useQueryClient } from '@tanstack/react-query'
import { FolderOpen, Loader2, Lock, Search, Upload, X } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { toast } from 'sonner'

import { FileIcon } from '@/components/import/import-files'
import { DocRow } from '@/components/signatures/pdf-parts'
import { errorMessage } from '@/lib/api'
import { emailAttachmentCap, useBilling } from '@/lib/billing'
import { uploadClientFiles } from '@/lib/clients'
import { formatSize, refreshDocuments, useDocList } from '@/lib/documents'
import { translate } from '@/lib/i18n'

/** A file added to an email besides the document's own: a Document (an upload lands in the client's documents). */
export type ExtraAttachment = { id: string; name: string; size: number }

/** What the client-files upload accepts (the API checks the bytes as well). */
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx,.xls,.doc,.csv,.txt'
/** The API's ceiling on added files. */
export const MAX_EXTRA_ATTACHMENTS = 10

/** The message when the added files weigh more than one email may carry, else null. */
export function attachmentsTooLarge(extra: ExtraAttachment[], cap: number): string | null {
  const total = extra.reduce((sum, file) => sum + file.size, 0)
  return total > cap
    ? translate('attachmentsTooLargeForEmail', { size: formatSize(total), max: formatSize(cap) })
    : null
}

/** Adds `files` to `extra`, each once, up to the API's ceiling. */
export function withAttachments(extra: ExtraAttachment[], files: ExtraAttachment[]) {
  const next = [...extra]
  for (const file of files)
    if (!next.some((one) => one.id === file.id))
      next.push({ id: file.id, name: file.name, size: file.size })
  return next.slice(0, MAX_EXTRA_ATTACHMENTS)
}

/**
 * An email's attachments: the document's own files (fixed) and the ones the member adds from their computer (stored
 * with the client's documents first) or from Documents, each removable. The added files are held to the cap.
 */
export function SendAttachments({
  id,
  fixed,
  clientId,
  extra,
  onChange,
  onUploading,
}: {
  id: string
  /** The document's own files, by name: always attached. */
  fixed: string[]
  clientId: string
  extra: ExtraAttachment[]
  onChange: (extra: ExtraAttachment[]) => void
  onUploading: (uploading: boolean) => void
}) {
  const queryClient = useQueryClient()
  const cap = emailAttachmentCap(useBilling().data)
  const [progress, setProgress] = useState<number | null>(null)
  const [picking, setPicking] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const full = extra.length >= MAX_EXTRA_ATTACHMENTS
  const error = attachmentsTooLarge(extra, cap)

  const upload = async (files: File[]) => {
    if (files.length === 0 || full) return
    setProgress(0)
    onUploading(true)
    try {
      const stored = await uploadClientFiles(
        clientId,
        files.slice(0, MAX_EXTRA_ATTACHMENTS - extra.length),
        setProgress,
      )
      refreshDocuments(queryClient)
      onChange(withAttachments(extra, stored))
    } catch (failure) {
      toast.error(errorMessage(failure))
    } finally {
      setProgress(null)
      onUploading(false)
    }
  }

  const drop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    if (event.type === 'drop') void upload([...event.dataTransfer.files])
  }

  return (
    <FormField id={id} group label={translate('attachments')} error={error ?? undefined}>
      <section
        aria-describedby={error ? `${id}-error` : undefined}
        onDragOver={drop}
        onDrop={drop}
        className="grid gap-2"
      >
        <ul aria-label={translate('attachments')} className="grid gap-1">
          {fixed.map((name) => (
            <li
              key={name}
              className="flex h-8 min-w-0 items-center gap-2 rounded-lg bg-muted/60 px-2.5 text-body-sm"
            >
              <FileIcon name={name} className="size-3.5" />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <Lock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </li>
          ))}
          {extra.map((file) => (
            <li
              key={file.id}
              className="flex h-8 min-w-0 items-center gap-2 rounded-lg bg-muted/60 pr-1 pl-2.5 text-body-sm"
            >
              <FileIcon name={file.name} className="size-3.5" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                {formatSize(file.size)}
              </span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={translate('remove2', { name: file.name })}
                    onClick={() => onChange(extra.filter((one) => one.id !== file.id))}
                  >
                    <X />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{translate('remove2', { name: file.name })}</TooltipContent>
              </Tooltip>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            aria-hidden
            tabIndex={-1}
            data-testid={`${id}-input`}
            onChange={(event) => {
              void upload([...(event.target.files ?? [])])
              event.target.value = ''
            }}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={progress !== null || full}
                onClick={() => input.current?.click()}
              >
                {progress !== null ? (
                  <>
                    <Loader2 className="animate-spin" /> {Math.round(progress * 100)}%
                  </>
                ) : (
                  <>
                    <Upload /> {translate('attachFromComputer')}
                  </>
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              {translate('attachFromComputerTip')}
            </TooltipContent>
          </Tooltip>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={picking}
            disabled={full}
            onClick={() => setPicking(!picking)}
          >
            <FolderOpen /> {translate('attachFromDocuments')}
          </Button>
        </div>
        {picking && (
          <DocumentsPick
            chosen={extra}
            onPick={(file) => {
              onChange(withAttachments(extra, [file]))
              setPicking(false)
            }}
          />
        )}
      </section>
    </FormField>
  )
}

/** Search Documents and pick one file. */
function DocumentsPick({
  chosen,
  onPick,
}: {
  chosen: ExtraAttachment[]
  onPick: (file: ExtraAttachment) => void
}) {
  const [search, setSearch] = useState('')
  const query = new URLSearchParams({ sort: '-updated_at', page_size: '20' })
  if (search.trim()) query.set('search', search.trim())
  const list = useDocList(query)
  const files = list.data?.data ?? []
  return (
    <div className="grid gap-2">
      <label
        data-field-surface
        className={cn(
          fieldSurface,
          'flex h-9 items-center gap-2 px-2.5 text-muted-foreground focus-within:text-foreground',
        )}
      >
        <Search className="size-4 shrink-0 stroke-[1.5]" />
        <input
          type="search"
          aria-label={translate('searchFiles')}
          placeholder={translate('searchFiles')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-full bg-transparent text-foreground outline-none placeholder:text-placeholder"
        />
      </label>
      <div
        aria-label={translate('attachFromDocuments')}
        className="grid max-h-56 overflow-y-auto rounded-xl border p-1"
      >
        {files.map((file) => (
          <DocRow
            key={file.id}
            file={file}
            selected={chosen.some((one) => one.id === file.id)}
            onPick={() => onPick(file)}
          />
        ))}
        {files.length === 0 && (
          <p className="px-3 py-6 text-center text-body-sm text-muted-foreground">
            {list.isPending ? translate('loading') : translate('noMatches')}
          </p>
        )}
      </div>
    </div>
  )
}

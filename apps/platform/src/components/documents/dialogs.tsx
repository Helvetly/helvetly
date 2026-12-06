'use client'
import { Button } from '@helvetly/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { HeidiSparkle } from '@helvetly/ui/components/heidi-mark'
import { InlineError } from '@helvetly/ui/components/inline-error'
import { Input } from '@helvetly/ui/components/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { cn } from '@helvetly/ui/lib/utils'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, HardDrive, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { useAIApproval } from '@/components/ai/ai-approval'
import { AIBudgetTip } from '@/components/ai/ai-budget'
import { useFeatureLock } from '@/components/billing/feature-lock'
import { useAI } from '@/lib/ai'
import { errorMessage } from '@/lib/api'
import {
  childrenOf,
  docsApi,
  isWithin,
  pathTo,
  type Folder,
  type OrganizeProposal,
} from '@/lib/documents'
import { translate } from '@/lib/i18n'
import { folderLabel } from '@/lib/system-folders'

import { FolderMark } from './folder-art'
import { folderEntries } from './folder-combobox'
import { TreeGuide } from './folder-tree'
import { announceApplied, readablePath } from './organize-drawer'
import { FolderName } from './system-mark'

/** "New folder": a name, checked on the server (which answers a clash with a suggestion). */
export function NewFolderDialog({
  parentName,
  onCreate,
  onClose,
}: {
  parentName: string
  /** Resolves with an error message to show, or null when created. */
  onCreate: (name: string) => Promise<string | null>
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const submit = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    const problem = await onCreate(name.trim())
    setBusy(false)
    if (problem) setError(problem)
    else onClose()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-[400px]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          field.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{translate('newFolder')}</DialogTitle>
          <DialogDescription>
            {translate('in2')}
            {parentName}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <Input
            ref={field}
            aria-label={translate('folderName')}
            aria-invalid={error ? true : undefined}
            placeholder={translate('eGContracts2026')}
            value={name}
            maxLength={255}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
          />
          {error && <InlineError>{error}</InlineError>}
          <DialogFooter className="mt-3">
            <Button type="button" variant="outline" className="cursor-pointer" onClick={onClose}>
              {translate('cancel')}
            </Button>
            <Button type="submit" className="cursor-pointer" disabled={!name.trim() || busy}>
              {translate('create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Picks a destination folder for "Move to…" and "Copy to…": the tree, with forbidden places off. */
export function FolderPickerDialog({
  title,
  action,
  folders,
  initial,
  moving,
  suggestFor,
  onPick,
  onClose,
}: {
  title: string
  action: string
  folders: Folder[]
  initial: string | null
  /** Folders being moved: neither they nor anything inside them can be the destination. */
  moving: string[]
  /** Files being moved: Heidi can suggest where they belong (with AI on). */
  suggestFor?: string[]
  onPick: (folder: string | null) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<string | null>(initial)
  const tree = childrenOf(folders)
  const [open, setOpen] = useState<ReadonlySet<string>>(
    new Set(pathTo(folders, initial).map((folder) => folder.id)),
  )
  const blocked = (id: string) => moving.some((ancestor) => isWithin(folders, id, ancestor))
  const list = useRef<HTMLDivElement>(null)
  const show = (id: string | null) => {
    setPicked(id)
    setOpen((current) => new Set([...current, ...pathTo(folders, id).map((folder) => folder.id)]))
  }
  const suggestion = useSuggestion(folders, suggestFor ?? [], (id) => {
    if (id === null || !blocked(id)) show(id)
  })
  // A folder the person picks wins over Heidi's new one.
  const choose = (id: string | null) => {
    setPicked(id)
    suggestion.decline()
  }
  useEffect(() => {
    // The suggested folder may sit below the fold of a long tree.
    if (suggestion.hint?.id !== undefined)
      list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [suggestion.hint])

  const branch = (parent: string, depth: number): ReactNode =>
    (tree.get(parent) ?? []).map((folder, index, siblings) => {
      const expanded = open.has(folder.id)
      const off = blocked(folder.id)
      return (
        <div key={folder.id} className="relative">
          <TreeGuide x={PAD + 8 + (depth - 1) * INDENT} last={index === siblings.length - 1} />
          <Row
            depth={depth}
            selected={picked === folder.id}
            disabled={off}
            onClick={() => choose(folder.id)}
            toggle={
              tree.has(folder.id)
                ? {
                    expanded,
                    onToggle: () => {
                      const next = new Set(open)
                      if (!next.delete(folder.id)) next.add(folder.id)
                      setOpen(next)
                    },
                  }
                : undefined
            }
          >
            <FolderMark className="size-4" />
            <FolderName folder={folder} />
          </Row>
          {expanded && branch(folder.id, depth + 1)}
        </div>
      )
    })

  const where = picked
    ? folderLabel(pathTo(folders, picked).at(-1) ?? { name: '' })
    : translate('allDocuments')
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{translate('chooseAFolder')}</DialogDescription>
        </DialogHeader>
        <div ref={list} className="max-h-[340px] overflow-y-auto rounded-lg border p-1.5">
          <Row depth={0} selected={picked === null} onClick={() => choose(null)}>
            <HardDrive className="size-4 shrink-0 stroke-[1.5]" />
            <span className="truncate">{translate('allDocuments')}</span>
          </Row>
          {branch('', 1)}
        </div>
        {suggestion.note}
        <DialogFooter className="sm:justify-between">
          {suggestion.button ?? <span />}
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" className="cursor-pointer" onClick={onClose}>
              {translate('cancel')}
            </Button>
            {suggestion.offerNew ? (
              <Button
                className="cursor-pointer"
                disabled={suggestion.creating}
                onClick={() => void suggestion.create().then(onClose, () => {})}
              >
                {translate('moveSuggestCreate')}
              </Button>
            ) : (
              <Button className="cursor-pointer" onClick={() => onPick(picked)}>
                {action}
                {translate('to2')}
                {where}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Heidi's answer: the folder most of the files belong in (id undefined: a folder that does not exist yet). */
type Hint = {
  path: string
  id: string | null | undefined
  reason: string
  proposals: OrganizeProposal[]
}

/** The most proposed folder path among the answers, with the reason of its first proposal; null without answers. */
export function pickHint(proposals: OrganizeProposal[], folders: Folder[]): Hint | null {
  const counts = new Map<string, number>()
  for (const proposal of proposals)
    counts.set(proposal.folder, (counts.get(proposal.folder) ?? 0) + 1)
  const top = [...counts].toSorted((a, b) => b[1] - a[1])[0]
  if (!top) return null
  const path = top[0]
  const first = proposals.find((proposal) => proposal.folder === path)
  const entry = folderEntries(folders).find(
    (candidate) => candidate.path.toLowerCase() === path.toLowerCase(),
  )
  return {
    path,
    id: path === '' ? null : entry?.folder.id,
    reason: first?.reason ?? '',
    proposals: proposals.filter((proposal) => proposal.folder === path),
  }
}

/**
 * "Suggest" in the move dialog: asks organize about the files being moved and preselects the folder most of them
 * belong in; a folder that does not exist yet is offered to create, moving the files with Heidi's tags as organize
 * applies them.
 */
function useSuggestion(folders: Folder[], ids: string[], onFolder: (id: string | null) => void) {
  const ai = useAI()
  const lock = useFeatureLock('ai_import')
  const { ensure } = useAIApproval()
  const queryClient = useQueryClient()
  const [hint, setHint] = useState<Hint | null>(null)
  const [offerNew, setOfferNew] = useState(false)
  const ask = useMutation({
    mutationFn: async () => (await docsApi.organize({ documentIds: ids })).data.proposals,
    onSuccess: (proposals) => {
      const next = pickHint(proposals, folders)
      setHint(next)
      setOfferNew(next !== null && next.id === undefined)
      if (next && next.id !== undefined) onFolder(next.id)
    },
  })
  const apply = useMutation({
    mutationFn: async (chosen: Hint) =>
      (
        await docsApi.organizeApply(
          chosen.proposals.map((proposal) => ({
            document_id: proposal.document_id,
            folder: chosen.path,
            tags: proposal.tags,
          })),
        )
      ).data,
    onSuccess: (result) => announceApplied(queryClient, result),
  })
  // A plan without AI filing, more files than one request takes, or nothing to ask about: no button.
  const offered = ai.available && !lock && ids.length > 0 && ids.length <= 150
  const button = offered ? (
    <AIBudgetTip usedUp={ai.usedUp}>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ai"
            className="cursor-pointer"
            disabled={ai.usedUp || ask.isPending}
            onClick={async () => {
              if (await ensure()) ask.mutate()
            }}
          >
            {ask.isPending ? <LoaderCircle className="animate-spin" /> : <HeidiSparkle />}
            {translate('moveSuggest')}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{translate('moveSuggestTip')}</TooltipContent>
      </Tooltip>
    </AIBudgetTip>
  ) : null
  const failed = ask.error ?? apply.error
  const note = failed ? (
    <InlineError>{errorMessage(failed)}</InlineError>
  ) : ask.isSuccess ? (
    <p className="flex items-start gap-1.5 text-caption text-pretty text-muted-foreground">
      <HeidiSparkle className="mt-0.5 size-3.5 shrink-0 text-heidi" />
      <span>
        {!hint
          ? translate('moveSuggestNone')
          : hint.id === undefined
            ? `${translate('moveSuggestNew', { path: readablePath(hint.path) })} ${hint.reason}`
            : hint.reason}
      </span>
    </p>
  ) : null
  return {
    hint,
    button,
    note,
    offerNew,
    decline: () => setOfferNew(false),
    creating: apply.isPending,
    create: () => (hint ? apply.mutateAsync(hint) : Promise.resolve()),
  }
}

const PAD = 6
const INDENT = 20

function Row({
  depth,
  selected,
  disabled,
  onClick,
  toggle,
  children,
}: {
  depth: number
  selected: boolean
  disabled?: boolean
  onClick: () => void
  toggle?: { expanded: boolean; onToggle: () => void }
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-md pr-2 text-[13.5px]',
        selected ? 'bg-primary/10 text-foreground' : 'hover:bg-muted',
        disabled && 'pointer-events-none opacity-40',
      )}
      style={{ paddingLeft: PAD + depth * INDENT }}
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={selected}
        onClick={onClick}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
      >
        {children}
      </button>
      {toggle && (
        <button
          type="button"
          aria-label={toggle.expanded ? translate('collapse') : translate('expand')}
          onClick={toggle.onToggle}
          className="-mr-1 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-foreground/[0.06]"
        >
          <ChevronRight
            className={cn('size-3.5 transition-transform', toggle.expanded && 'rotate-90')}
          />
        </button>
      )}
    </div>
  )
}

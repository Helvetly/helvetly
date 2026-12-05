'use client'
import { Button } from '@helvetly/ui/components/button'
import { ChoiceCards } from '@helvetly/ui/components/choice-cards'
import { HeidiSparkle } from '@helvetly/ui/components/heidi-mark'
import { Loader } from '@helvetly/ui/components/loader'
import { Segmented } from '@helvetly/ui/components/segmented'
import { SwitchRow } from '@helvetly/ui/components/switch-row'
import { Briefcase, Camera, UserRound } from 'lucide-react'
import { useState } from 'react'

import { useFeatureLock } from '@/components/billing/feature-lock'
import { useAI } from '@/lib/ai'
import { canRecognize, type ExpenseKind } from '@/lib/expenses'
import { translate } from '@/lib/i18n'
import { useSession } from '@/lib/queries'

import { addStaged, ReceiptDrop, StagedReceipts } from './expense-receipts'

/** The server reads at most this many files, as the pages of one receipt. */
export const READ_MAX_PAGES = 5

/**
 * Why receipts cannot be read with AI right now, or null: the plan lacks the AI import, the server has no AI model,
 * or this month's automation allowance is used up. Approval is not a reason: it is asked on the first reading.
 */
export function useReceiptAIBlock(): string | null {
  const lock = useFeatureLock('ai_import')
  const ai = useAI()
  const session = useSession().data
  if (!session || session.workspace.require_private_document_uploads || !ai.available)
    return translate('receiptAIUnavailable')
  if (lock) return lock.hint
  if (ai.usedUp) return translate('receiptAIPoolUsedUp')
  return null
}

type Split = 'one' | 'each'

/** Business expense or private deduction: the start's and the form's choice. */
export function KindChoice({
  value,
  onChange,
}: {
  value: ExpenseKind
  onChange: (kind: ExpenseKind) => void
}) {
  return (
    <ChoiceCards
      label={translate('expenseKind')}
      sideBySide
      value={value}
      options={[
        {
          value: 'business',
          title: translate('businessExpense'),
          text: translate('businessExpenseHint'),
          icon: Briefcase,
        },
        {
          value: 'private',
          title: translate('privateDeduction'),
          text: translate('privateDeductionHint'),
          icon: UserRound,
        },
      ]}
      onChange={onChange}
    />
  )
}

/**
 * The first step of a new expense, in the form's own sheet: business or private, then the receipt. Continue reads it
 * with AI (on once a file is added, unless something blocks it) and opens the filled form, or opens the empty form without a file; several
 * files are one expense's pages unless the person sends each (business only) to the AI import as its own draft.
 */
export function ExpenseStart({
  onRead,
  onContinue,
  onImport,
  onCancel,
}: {
  /** Read these files with AI as one receipt; `chosen` when the person picked the kind (else the AI decides it). */
  onRead: (files: File[], kind: ExpenseKind, chosen: boolean) => void
  /** Open the form, with these files staged (none: no receipt yet). */
  onContinue: (files: File[], kind: ExpenseKind) => void
  /** One draft per file, through the AI import. */
  onImport: (files: File[]) => void
  onCancel: () => void
}) {
  const blocked = useReceiptAIBlock()
  const { available } = useAI()
  const [kind, setKind] = useState<ExpenseKind>('business')
  const [kindChosen, setKindChosen] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [ai, setAI] = useState(true)
  const [split, setSplit] = useState<Split>('one')
  const readable = files.filter(canRecognize)
  // Off and locked until there is a file to read; the person's choice comes back with the first one.
  const aiReason =
    blocked ??
    (!files.length
      ? translate('receiptAINeedsFile')
      : !readable.length
        ? translate('receiptAINothingReadable')
        : undefined)
  const reads = ai && !aiReason
  const splittable = files.length > 1 && !blocked && kind === 'business'
  const each = split === 'each' && splittable

  const add = (picked: File[]) => setFiles((current) => addStaged(current, picked))
  const next = () => {
    if (each) onImport(files)
    else if (reads && files.length) onRead(readable.slice(0, READ_MAX_PAGES), kind, kindChosen)
    else onContinue(files, kind)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 gap-0.5 border-b px-5 py-4 md:px-8">
        <h2 className="text-lg font-semibold">{translate('newExpense')}</h2>
        <p className="text-body-sm text-muted-foreground">{translate('expenseStartHint')}</p>
      </div>

      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-6 md:px-8">
        <KindChoice
          value={kind}
          onChange={(choice) => {
            setKind(choice)
            setKindChosen(true)
          }}
        />
        <ReceiptDrop onFiles={add} />
        <Button asChild variant="outline" size="xl" className="cursor-pointer sm:hidden">
          <label>
            <Camera />
            {translate('takeAPhoto')}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(event) => {
                const picked = [...(event.target.files ?? [])]
                event.target.value = ''
                add(picked)
              }}
            />
          </label>
        </Button>
        {files.length > 0 && (
          <StagedReceipts
            files={files}
            onRemove={(file) => setFiles(files.filter((entry) => entry !== file))}
          />
        )}
        {available && (
          <SwitchRow
            id="expense-read-with-ai"
            label={
              <span className="inline-flex items-center gap-1.5">
                <HeidiSparkle />
                {translate('readWithAI')}
              </span>
            }
            description={translate('readWithAIHint', { pages: READ_MAX_PAGES })}
            checked={reads}
            disabledReason={aiReason}
            onCheckedChange={setAI}
          />
        )}
        {splittable && (
          <div className="grid gap-1.5">
            <Segmented
              label={translate('severalFiles')}
              value={split}
              fill
              options={[
                { value: 'one', label: translate('oneExpense') },
                { value: 'each', label: translate('oneExpensePerFile') },
              ]}
              onChange={setSplit}
            />
            <p className="text-xs text-muted-foreground">
              {split === 'one' ? translate('oneExpenseHint') : translate('oneExpensePerFileHint')}
            </p>
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-5 py-3 md:px-7">
        <Button type="button" variant="ghost" className="ml-auto cursor-pointer" onClick={onCancel}>
          {translate('cancel')}
        </Button>
        <Button type="button" className="cursor-pointer" onClick={next}>
          {each ? translate('importEachFile', { count: files.length }) : translate('continue')}
        </Button>
      </div>
    </div>
  )
}

/** The sheet while the AI reads the receipt: placeholders where the form will be, and a way out to typing. */
export function ExpenseReading({ files, onStop }: { files: File[]; onStop: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 gap-0.5 border-b px-5 py-4 md:px-8">
        <h2 className="text-lg font-semibold">{translate('newExpense')}</h2>
        <p className="text-body-sm text-muted-foreground">
          {translate('readingFiles', { count: files.length })}
        </p>
      </div>
      <div className="grid min-h-0 flex-1 content-center justify-items-center gap-2 px-5 py-10 text-center md:px-8">
        <HeidiSparkle animated className="size-6" />
        <p className="text-body font-medium">{translate('readingTheReceipt')}</p>
        <Loader label={translate('readingTheReceipt')} className="min-h-12" />
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t px-5 py-3 md:px-7">
        <Button type="button" variant="outline" className="ml-auto cursor-pointer" onClick={onStop}>
          {translate('stopAndEnterManually')}
        </Button>
      </div>
    </div>
  )
}

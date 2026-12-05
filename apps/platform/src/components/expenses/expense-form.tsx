'use client'
import { numberLocale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { FormField as SharedField } from '@helvetly/ui/components/form-field'
import { HeidiSparkle } from '@helvetly/ui/components/heidi-mark'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@helvetly/ui/components/input-group'
import { Kbd } from '@helvetly/ui/components/kbd'
import { Panel } from '@helvetly/ui/components/panel'
import { Segmented } from '@helvetly/ui/components/segmented'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@helvetly/ui/components/sheet'
import { SwitchRow } from '@helvetly/ui/components/switch-row'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { cn } from '@helvetly/ui/lib/utils'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowRightLeft,
  Calculator,
  CreditCard,
  FileText,
  Lock,
  Paperclip,
  Percent,
  StickyNote,
} from 'lucide-react'
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'

import { isAIConsentRequired, useAIApproval } from '@/components/ai/ai-approval'
import { promptUpgrade, toastError } from '@/components/billing/upgrade-prompt'
import {
  Combobox,
  COUNTRY_OPTIONS,
  CURRENCY_OPTIONS,
  inputClass,
} from '@/components/clients/fields'
import { ExpenseCategoryField } from '@/components/expenses/expense-category-field'
import { FormSection } from '@/components/form-section'
import { FormSheetLoading, settled } from '@/components/form-sheet-loading'
import { AmountInput } from '@/components/shared/amount-input'
import { PercentInput } from '@/components/shared/percent-input'
import { SwissScopeNotice } from '@/components/swiss-scope-notice'
import { TextareaBox } from '@/components/textarea-box'
import { useAI } from '@/lib/ai'
import { ApiError, errorMessage } from '@/lib/api'
import { deductionCategoryOptions, isDeductionCategory } from '@/lib/deduction-categories'
import { treatmentRate } from '@/lib/expense-categories'
import {
  expensesApi,
  canRecognize,
  FOREIGN_VAT_HINT,
  isForeignVat,
  isHeic,
  RATE_SOURCES,
  RECEIPT_MAX_FILES,
  receiptsChanged,
  recognizeReceipt,
  refreshExpenses,
  useExpenseCategories,
  useExpensePreview,
  useSaveExpense,
  type Expense,
} from '@/lib/expenses'
import { preferred, useHabits } from '@/lib/habits'
import { usageKey } from '@/lib/heidi'
import { translate } from '@/lib/i18n'
import {
  formatMoney,
  PAYMENT_METHODS,
  today as workspaceToday,
  useInvoiceSettings,
} from '@/lib/invoices'
import { useSession } from '@/lib/queries'

import { DuplicateWarning } from './duplicate-warning'
import { ExpenseLines, ExpenseTotals } from './expense-amounts'
import {
  EXPENSE_HABITS,
  newValues,
  firstError,
  namesLines,
  NOTE_MAX,
  serverFieldErrors,
  toInput,
  validate,
  valuesFromExpense,
  withCategoryRate,
  withKind,
  withRateMode,
  withSupplierCountry,
  type FieldErrors,
  type FormValues,
} from './expense-form-model'
import { applyRecognition, type Applied } from './expense-form-recognition'
import { readFailure, ReadFailureAlert, type ReadFailure } from './expense-read-failure'
import {
  useReceiptUploads,
  AddReceiptFiles,
  addStaged,
  ReceiptDrop,
  StagedReceipts,
} from './expense-receipts'
import { recognizedLabel } from './expense-reread-model'
import {
  ExpenseReading,
  ExpenseStart,
  KindChoice,
  READ_MAX_PAGES,
  useReceiptAIBlock,
} from './expense-start'

const twoDecimals = (code: string) =>
  new Intl.NumberFormat(numberLocale, { style: 'currency', currency: code }).resolvedOptions()
    .maximumFractionDigits === 2

const fieldId = (field: string) => `expense-${field}`

function FormField({
  field,
  ...props
}: Omit<ComponentProps<typeof SharedField>, 'id'> & { field: string }) {
  return <SharedField id={fieldId(field)} {...props} />
}

const NO_FILES: File[] = []

/** Beside a field the reading filled: the sparkle, or an amber dot when it was read with low confidence. */
function AIMark({ unsure }: { unsure: boolean }) {
  const label = unsure ? translate('aiReadCheckIt') : translate('aiFilledFromReceipt')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span data-ai-mark={unsure ? 'unsure' : 'sure'} className="inline-flex">
          {unsure ? (
            <span aria-hidden className="m-1 size-2 rounded-full bg-warning-solid" />
          ) : (
            <HeidiSparkle className="size-3.5" />
          )}
          <span className="sr-only">{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-60">{label}</TooltipContent>
    </Tooltip>
  )
}

/** What the last reading did, for the review note under the receipt and the marks beside the fields. */
type Recognized =
  | (Pick<Applied, 'applied' | 'kept' | 'uncertain'> & {
      issues: string[]
      categoryConfidence: number | null
    })
  | { failure: ReadFailure }

type ExpenseFormProps = {
  expense?: Expense
  /** Receipts dropped before the form opened (a new expense only). */
  initialFiles?: File[]
  /** A new expense starts with its receipt (ExpenseStart) in this same sheet. */
  start?: boolean
  /** "One expense per file": hands the files to the AI import. */
  onImport?: (files: File[]) => void
  onClose: () => void
  onSaved: (expense: Expense, created: boolean) => void
}

/** Creates or edits an expense in a drawer from the right; a booked one only takes its payment and note. */
export function ExpenseForm(props: ExpenseFormProps) {
  const settings = useInvoiceSettings()
  const categories = useExpenseCategories()
  if (!props.expense && !(settled(settings) && settled(categories)))
    return <FormSheetLoading title={translate('newExpense')} onClose={props.onClose} />
  return <ExpenseFormBody {...props} />
}

function ExpenseFormBody({
  expense,
  initialFiles = NO_FILES,
  start = false,
  onImport,
  onClose,
  onSaved,
}: ExpenseFormProps) {
  const settings = useInvoiceSettings().data
  const { sendReceipts, unlock } = useReceiptUploads()
  const { data: session, refetch: refreshSession } = useSession()
  const categories = useExpenseCategories()
  const baseCurrency = expense?.base.currency ?? settings?.currency ?? 'CHF'
  const registered = settings?.vat_registered ?? true
  const defaultRate = settings?.default_vat_rate ?? '8.1'
  const booked = expense !== undefined && expense.status !== 'draft'
  const today = workspaceToday()

  const { readHabits, remember } = useHabits()
  const [initial] = useState(() =>
    expense
      ? valuesFromExpense(expense)
      : newValues(
          baseCurrency,
          defaultRate,
          registered,
          readHabits(),
          (categories.data ?? []).map((category) => category.id),
        ),
  )
  // A saved country (even CH) is the person's choice; without one, CH is only the form's fallback.
  const [countrySaved] = useState(
    () => !expense && preferred(readHabits(), 'expense.supplier_country') !== null,
  )
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [staged, setStaged] = useState<File[]>(initialFiles)
  const [discarding, setDiscarding] = useState(false)
  const [busy, setBusy] = useState(false)
  // One sheet: the receipt first (a new expense), the reading, then the form.
  const [step, setStep] = useState<'start' | 'reading' | 'form'>(
    start && !expense ? 'start' : 'form',
  )
  const aiBlock = useReceiptAIBlock()
  const aiOn = useAI().available
  // Receipt reading: the staged files as one receipt's pages, one request at a time; `touched` is every field the
  // person ever edited.
  const touched = useRef(new Set<string>())
  const [reading, setReading] = useState<File[] | null>(null)
  const [recognized, setRecognized] = useState<Recognized | null>(null)
  const reader = useRef<AbortController | null>(null)
  const { ensure } = useAIApproval()
  const queryClient = useQueryClient()
  // The workspace a result belongs to: a switch while reading makes it stale.
  const workspaceId = session?.workspace.id
  const currentWorkspace = useRef(workspaceId)
  const submitting = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const save = useSaveExpense()
  const dirty = JSON.stringify(values) !== JSON.stringify(initial) || staged !== initialFiles
  const foreign = values.currency !== baseCurrency
  // New input takes 2-decimal ISO codes only; a stored expense keeps the one it has.
  const currencyOptions = CURRENCY_OPTIONS.filter(
    (option) => twoDecimals(option.value) || option.value === expense?.currency,
  )
  const payer =
    values.paid_by_member_id && values.paid_by_member_id === expense?.paid_by_member?.id
      ? expense.paid_by_member
      : session?.user

  // The server computes the totals; ask it once typing pauses.
  const options = { userId: session?.user.id, baseCurrency, booked: false }
  const isPrivate = values.kind === 'private'
  // A private deduction has no totals to show: only its conversion asks the server (the rate an amount paid gives).
  const inputKey =
    booked || (isPrivate && !foreign) ? null : JSON.stringify(toInput(values, options))
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setPreviewKey(inputKey), 350)
    return () => clearTimeout(timer)
  }, [inputKey])
  const preview = useExpensePreview(previewKey)
  const totals = booked ? expense : preview.data
  // The rate the amount paid gives, as the server derived it; none until there is a total to divide by.
  const derivedRate =
    foreign && values.rate_mode === 'paid' && totals?.paid_base_total && Number(totals.total) > 0
      ? translate('derivedRate', {
          rate: totals.exchange_rate,
          baseCurrency,
          currency: totals.currency,
        })
      : null

  const latest = useRef(values)
  useEffect(() => {
    latest.current = values
    if (currentWorkspace.current !== workspaceId) reader.current?.abort() // a switch abandons the reading
    currentWorkspace.current = workspaceId
  })
  // Closing the form abandons a reading in flight too (its usage is still counted server-side).
  useEffect(() => () => reader.current?.abort(), [])
  const readable = staged.filter(canRecognize).slice(0, READ_MAX_PAGES)
  const stopReading = () => {
    reader.current?.abort()
    reader.current = null
    setReading(null)
    setRecognized(null)
    setStep('form')
  }
  const recognize = async (files: File[]) => {
    if (!session || aiBlock || reader.current || expense || !files.length) return // recognition fills a new expense only
    const controller = new AbortController()
    const startedIn = workspaceId
    reader.current = controller
    setReading(files)
    setRecognized(null)
    // Removed, replaced, closed or another workspace meanwhile (also while the approval question was open).
    const stale = () =>
      controller.signal.aborted ||
      reader.current !== controller ||
      currentWorkspace.current !== startedIn
    try {
      // The shared first-use approval: "Not now" sends nothing and keeps the form and the files.
      if (!(await ensure())) {
        if (!stale())
          setRecognized({
            failure: {
              tone: 'warning',
              title: translate('readNotSentTitle'),
              body: translate('receiptNotReadNoApproval'),
            },
          })
        return
      }
      if (stale()) return
      const read = async () => {
        const current = (await refreshSession({ throwOnError: true })).data
        if (
          !current ||
          current.user.id !== session?.user.id ||
          current.workspace.id !== startedIn ||
          current.workspace.require_private_document_uploads ||
          stale()
        )
          throw new Error(translate('receiptAIUnavailable'))
        return recognizeReceipt(files, crypto.randomUUID(), controller.signal)
      }
      let suggestions
      try {
        suggestions = await read()
      } catch (error) {
        // The server still wanted approval (withdrawn elsewhere, a new notice since): ask once and retry once.
        if (!isAIConsentRequired(error) || stale()) throw error
        await queryClient.invalidateQueries({ queryKey: usageKey })
        if (!(await ensure()) || stale()) throw error
        suggestions = await read()
      }
      if (stale()) return
      const result = applyRecognition(latest.current, initial, touched.current, suggestions, {
        registered,
        countrySaved,
        baseCurrency,
        vatRate: newRate,
        currencyOk: (code) => currencyOptions.some((option) => option.value === code),
      })
      setValues(result.values)
      setErrors((current) =>
        Object.fromEntries(
          Object.entries(current).filter(
            ([key]) =>
              !result.applied.some((field) =>
                field === 'amounts' ? key.startsWith('lines') : key === field,
              ),
          ),
        ),
      )
      setRecognized({
        applied: result.applied,
        kept: result.kept,
        uncertain: result.uncertain,
        issues: Object.values(suggestions.issues),
        categoryConfidence: suggestions.category?.confidence ?? null,
      })
    } catch (error) {
      if (controller.signal.aborted || reader.current !== controller) return
      if (!promptUpgrade(error)) setRecognized({ failure: readFailure(error) })
    } finally {
      if (reader.current === controller) {
        reader.current = null
        setReading(null)
        setStep('form')
      }
    }
  }
  const categoryRate = (id: string) =>
    treatmentRate(
      categories.data?.find((category) => category.id === id)?.vat_treatment,
      values.document_date,
    )
  const set = <K extends keyof FormValues>(field: K, value: FormValues[K]) => {
    touched.current.add(field)
    setValues((current) => ({ ...current, [field]: value }))
    if (errors[field])
      setErrors((current) =>
        Object.fromEntries(Object.entries(current).filter(([key]) => key !== field)),
      )
  }
  const setRateMode = (mode: FormValues['rate_mode']) => {
    touched.current.add('rate_mode')
    setValues((current) => withRateMode(current, mode))
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([key]) => key !== 'exchange_rate' && key !== 'paid_base_total',
        ),
      ),
    )
  }
  const setAmounts = (change: Partial<Pick<FormValues, 'lines' | 'entry_mode'>>) => {
    touched.current.add('lines')
    setValues((current) => ({ ...current, ...change }))
    setErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith('lines'))),
    )
  }
  const setLine = (index: number, change: Partial<FormValues['lines'][number]>) => {
    touched.current.add('lines')
    setValues((current) => ({
      ...current,
      lines: current.lines.map((line, i) => (i === index ? { ...line, ...change } : line)),
    }))
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([key]) => !key.startsWith(`lines.${index}.`)),
      ),
    )
  }

  const newRate = registered ? defaultRate : '0'
  const setKind = (kind: FormValues['kind']) => {
    touched.current.add('lines')
    touched.current.add('kind')
    setValues((current) => withKind(current, kind, newRate))
    setErrors({})
  }

  const showErrors = (found: FieldErrors) => {
    setErrors(found)
    const first = firstError(found)
    if (first) document.getElementById(fieldId(first))?.focus()
  }

  const submit = async (wantsBook: boolean) => {
    if (submitting.current || reader.current) return
    // A private deduction is never booked.
    const book = wantsBook && !isPrivate
    const found = validate(values, today, book && !booked)
    if (Object.keys(found).length) return showErrors(found)
    submitting.current = true
    setBusy(true)
    try {
      let saved = await save.mutateAsync({
        id: expense?.id,
        input: toInput(values, { userId: session?.user.id, baseCurrency, booked }),
      })
      if (!expense && !isPrivate) remember('expense', values, EXPENSE_HABITS)
      if (staged.length) {
        await sendReceipts(saved.id, staged, () => {}).catch((error: unknown) =>
          toast.error(
            translate('savedButTheReceiptWasnTUploaded', { value1: errorMessage(error) }),
          ),
        )
        saved = (await expensesApi.get(saved.id)).data
        receiptsChanged(queryClient, saved.id)
      }
      if (book && !booked) {
        try {
          saved = (await expensesApi.book(saved.id)).data
        } catch (error) {
          // Saved as a draft; the reasons tell what booking still needs (usually the receipt).
          const reasons =
            error instanceof ApiError && Array.isArray(error.details.reasons)
              ? error.details.reasons.filter((reason) => typeof reason === 'string')
              : []
          toast.warning(
            translate('savedAsDraft', {
              number: saved.number,
              value2: reasons.join(' ') || errorMessage(error),
            }),
          )
          refreshExpenses(queryClient, saved)
          onSaved(saved, !expense)
          return
        }
      }
      toast.success(
        book && !booked
          ? translate('expenseBooked', { number: saved.number })
          : isPrivate
            ? translate('privateDeductionSaved', { number: saved.number })
            : expense
              ? translate('expenseSaved', { number: saved.number })
              : translate('draftSaved', { number: saved.number }),
      )
      if (saved.duplicate_of)
        toast.warning(
          translate('expenseHasTheSameSupplierAndReceiptNumber', {
            number: saved.duplicate_of.number,
          }),
        )
      // The expense as it now is (receipts, booking), so its drawer opens on it and not on the first save.
      refreshExpenses(queryClient, saved)
      onSaved(saved, !expense)
    } catch (error) {
      submitting.current = false
      setBusy(false)
      const fromServer =
        error instanceof ApiError && error.status === 422 ? serverFieldErrors(error.details) : {}
      if (Object.keys(fromServer).length) showErrors(fromServer)
      else toastError(error)
    }
  }

  // ⌘Enter / Ctrl+Enter saves (and books a draft that is complete) from anywhere in the form.
  const saveShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    if (!(event.target instanceof Node) || !form.current?.contains(event.target)) return
    event.preventDefault()
    void submit(false)
  })
  useEffect(() => {
    window.addEventListener('keydown', saveShortcut)
    return () => window.removeEventListener('keydown', saveShortcut)
  }, [])

  // Closing mid-save would drop the answer: React Query skips a call's callbacks after unmount, so a
  // refusal (or the success toast) never shows and the typed data is gone.
  const requestClose = () => {
    if (busy) return
    if (dirty) setDiscarding(true)
    else onClose()
  }
  const filled = recognized && 'applied' in recognized ? recognized : null
  const mark = (field: string) =>
    filled?.applied.includes(field) ? (
      <AIMark unsure={filled.uncertain.includes(field)} />
    ) : undefined
  const describe = (field: string) => ({
    id: fieldId(field),
    'aria-invalid': errors[field] ? true : undefined,
    'aria-describedby': errors[field] ? `${fieldId(field)}-error` : undefined,
  })
  const title = isPrivate
    ? expense
      ? translate('editPrivateDeduction', { number: expense.number })
      : translate('newPrivateDeduction')
    : expense
      ? translate('editExpense', { number: expense.number })
      : translate('newExpense')

  // What the conversion gives so far, as the server worked it out: "EUR 120.00 ≈ CHF 112.94"; nothing until there
  // is an amount.
  const converted =
    foreign && totals && Number(totals.total) > 0
      ? `${formatMoney(totals.total, totals.currency)} ≈ ${formatMoney(totals.base.total, totals.base.currency)}`
      : null
  const rateDate = (
    <FormField field="exchange_rate_date" label={translate('rateDate')}>
      <input
        {...describe('exchange_rate_date')}
        type="date"
        value={values.exchange_rate_date}
        onChange={(event) => set('exchange_rate_date', event.target.value)}
        placeholder={translate('yyyyMMDD')}
        className={cn(inputClass, 'cursor-text px-2 tabular-nums')}
      />
    </FormField>
  )

  // How a foreign amount becomes the workspace's currency, for both kinds: the choice and the result in its header.
  const conversion = (
    <div data-slot="expense-conversion" className="grid gap-4">
      {/* On a phone the choice moves under the title instead of squeezing it. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 grow basis-56 items-center gap-3">
          <span
            aria-hidden
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
          >
            <ArrowRightLeft className="size-4" />
          </span>
          <div className="grid min-w-0">
            <h3 className="text-body-sm font-medium">
              {translate('conversionTo', { currency: baseCurrency })}
            </h3>
            <p
              aria-live="polite"
              className="truncate text-body-sm text-muted-foreground tabular-nums"
            >
              <span>{converted ?? `${values.currency} → ${baseCurrency}`}</span>
            </p>
          </div>
        </div>
        <Segmented
          label={translate('convertWith')}
          value={values.rate_mode}
          size="sm"
          options={[
            { value: 'rate', label: translate('exchangeRate') },
            {
              value: 'paid',
              label: translate('amountPaid'),
              name: translate('amountPaidIn', { currency: baseCurrency }),
            },
          ]}
          onChange={setRateMode}
        />
      </div>
      {values.rate_mode === 'rate' ? (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_10rem]">
          <FormField
            field="exchange_rate"
            label={translate('exchangeRate')}
            error={errors.exchange_rate}
            required
            tip={translate('theRateYouBookWithTheESTVRateFor')}
          >
            <InputGroup>
              <InputGroupAddon>
                <InputGroupText className="text-muted-foreground tabular-nums">
                  1 {values.currency} =
                </InputGroupText>
              </InputGroupAddon>
              <InputGroupInput
                {...describe('exchange_rate')}
                inputMode="decimal"
                value={values.exchange_rate}
                onChange={(event) => set('exchange_rate', event.target.value)}
                placeholder="0.9412"
                className="text-right tabular-nums"
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText className="text-muted-foreground">{baseCurrency}</InputGroupText>
              </InputGroupAddon>
            </InputGroup>
          </FormField>
          {rateDate}
          <FormField field="exchange_rate_source" label={translate('source')}>
            <Combobox
              id={fieldId('exchange_rate_source')}
              value={values.exchange_rate_source}
              options={RATE_SOURCES.map((source) => ({
                value: source.value,
                label: source.label,
              }))}
              placeholder={translate('source')}
              contentClassName="w-56"
              onChange={(source) =>
                set(
                  'exchange_rate_source',
                  RATE_SOURCES.find((s) => s.value === source)?.value ?? '',
                )
              }
            />
          </FormField>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <FormField
            field="paid_base_total"
            mark={mark('paid_base_total')}
            label={translate('paidIn', { currency: baseCurrency })}
            error={errors.paid_base_total}
            required
            tip={translate('paidInTip')}
            // Always a line, so the rate appearing never moves the form.
            status={derivedRate ?? '\u00a0'}
          >
            <AmountInput
              {...describe('paid_base_total')}
              currency={baseCurrency}
              value={values.paid_base_total}
              onValueChange={(value) => set('paid_base_total', value)}
              placeholder="0.00"
            />
          </FormField>
          {rateDate}
        </div>
      )}
    </div>
  )

  // The figures the amounts add up to, with the conversion above them when the receipt is in another currency.
  const summary = (figures?: ReactNode) => (
    <Panel className="grid gap-4 pt-4">
      {foreign && conversion}
      {foreign && figures && <hr className="border-border/70" />}
      {figures}
    </Panel>
  )

  const payment = (
    <FormSection
      wide
      icon={CreditCard}
      title={translate('payment')}
      description={translate('whetherItIsPaidAndHow')}
    >
      <SwitchRow
        id={fieldId('paid')}
        label={translate('paid')}
        description={translate('turnOnToAddWhenAndHowItWasPaid')}
        checked={values.paid}
        onCheckedChange={(paid) => set('paid', paid)}
      />
      {values.paid && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            field="paid_on"
            label={translate('paidOn')}
            error={errors.paid_on}
            tip={translate('leaveEmptyToUseTheReceiptSDate')}
          >
            <input
              {...describe('paid_on')}
              type="date"
              max={today}
              value={values.paid_on}
              onChange={(event) => set('paid_on', event.target.value)}
              placeholder={translate('yyyyMMDD')}
              className={cn(inputClass, 'cursor-text tabular-nums')}
            />
          </FormField>
          <FormField field="payment_method" label={translate('method')}>
            <Combobox
              id={fieldId('payment_method')}
              value={values.payment_method}
              options={PAYMENT_METHODS.map((method) => ({
                value: method.value,
                label: method.label,
              }))}
              placeholder={translate('howItWasPaid')}
              onChange={(method) =>
                set('payment_method', PAYMENT_METHODS.find((m) => m.value === method)?.value ?? '')
              }
            />
          </FormField>
          {/* A private deduction is the person's own: nobody pays it back. */}
          {!isPrivate && (
            <>
              <SwitchRow
                id={fieldId('out_of_pocket')}
                className="sm:col-span-2"
                label={
                  payer && payer.id !== session?.user.id
                    ? translate('paidByOutOfPocket', { name: payer.name })
                    : translate('iPaidThisMyself')
                }
                description={translate('outOfPocketTheCompanyOwesItBackTo', {
                  value1: payer?.name ?? translate('you'),
                })}
                checked={values.out_of_pocket}
                onCheckedChange={(on) =>
                  setValues((current) => ({
                    ...current,
                    out_of_pocket: on,
                    paid_by_member_id: on ? (session?.user.id ?? '') : '',
                  }))
                }
              />
              {values.out_of_pocket && (
                <FormField
                  field="reimbursed_on"
                  label={translate('reimbursedOn')}
                  error={errors.reimbursed_on}
                  tip={translate('whenTheCompanyPaidItBack')}
                >
                  <input
                    {...describe('reimbursed_on')}
                    type="date"
                    max={today}
                    value={values.reimbursed_on}
                    onChange={(event) => set('reimbursed_on', event.target.value)}
                    placeholder={translate('yyyyMMDD')}
                    className={cn(inputClass, 'cursor-text tabular-nums')}
                  />
                </FormField>
              )}
            </>
          )}
        </div>
      )}
    </FormSection>
  )

  const note = (
    <FormField
      field="note"
      label={translate('internalNote')}
      error={errors.note}
      hint={translate('onlyYourTeamSeesThis')}
    >
      <TextareaBox
        {...describe('note')}
        rows={2}
        value={values.note}
        onChange={(event) => set('note', event.target.value)}
        placeholder={translate('anythingYourTeamOrYourAccountantShouldKnow')}
        max={NOTE_MAX}
        resizable={false}
        className="min-h-14"
      />
    </FormField>
  )

  const notes = (
    <FormSection
      wide
      icon={StickyNote}
      title={translate('notes')}
      description={translate('forYourTeamAndYourAccountant')}
    >
      {note}
      <FormField
        field="receipt_missing_reason"
        label={translate('whyNoReceipt')}
        tip={translate('onlyIfTheOriginalIsMissingSayWhy')}
      >
        <input
          {...describe('receipt_missing_reason')}
          value={values.receipt_missing_reason}
          onChange={(event) => set('receipt_missing_reason', event.target.value)}
          placeholder={translate('eGParkingMeterNoReceiptIssued')}
          className={inputClass}
        />
      </FormField>
    </FormSection>
  )

  // The currency the amounts are in: first in the amounts' row, or above the items.
  const currencyInput = (
    <Combobox
      id={fieldId('currency')}
      label={translate('currency')}
      value={values.currency}
      options={currencyOptions}
      renderValue={(option) => `${option.value} · ${option.label}`}
      placeholder={translate('chooseACurrency2')}
      onChange={(code) => set('currency', code)}
    />
  )
  const currencyField = (
    <FormField field="currency" label={translate('currency')} error={errors.currency} required>
      {currencyInput}
    </FormField>
  )

  // Laid out as a business expense is: the same Details, then the same Amounts without VAT.
  const privateDetails = (
    <>
      <FormSection
        wide
        icon={FileText}
        title={translate('details')}
        description={translate('whoYouPaidWhenAndForWhat')}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            field="supplier_name"
            mark={mark('supplier_name')}
            label={translate('supplier')}
            error={errors.supplier_name}
            tip={translate('supplierTip')}
            className="sm:col-span-2"
          >
            <input
              {...describe('supplier_name')}
              value={values.supplier_name}
              onChange={(event) => set('supplier_name', event.target.value)}
              placeholder={translate('privateSupplierExample')}
              autoComplete="off"
              className={inputClass}
            />
          </FormField>
          <FormField
            field="document_date"
            mark={mark('document_date')}
            label={translate('receiptDate')}
            error={errors.document_date}
            required
          >
            <input
              {...describe('document_date')}
              type="date"
              max={today}
              value={values.document_date}
              onChange={(event) => set('document_date', event.target.value)}
              placeholder={translate('yyyyMMDD')}
              className={cn(inputClass, 'cursor-text tabular-nums')}
            />
          </FormField>
          <FormField
            field="deduction_category"
            label={translate('deductionCategory')}
            error={errors.deduction_category}
            required
            tip={translate('deductionTip')}
          >
            <Combobox
              id={fieldId('deduction_category')}
              value={values.deduction_category}
              options={deductionCategoryOptions(settings?.seller?.country)}
              placeholder={translate('chooseACategory')}
              invalid={Boolean(errors.deduction_category)}
              onChange={(category) =>
                set('deduction_category', isDeductionCategory(category) ? category : '')
              }
            />
          </FormField>
          <FormField
            field="description"
            mark={mark('description')}
            label={translate('whatFor')}
            error={errors.description}
            tip={translate('whatForTip')}
            className="sm:col-span-2"
          >
            <input
              {...describe('description')}
              value={values.description}
              onChange={(event) => set('description', event.target.value)}
              placeholder={translate('privateWhatForExample')}
              className={inputClass}
            />
          </FormField>
        </div>
      </FormSection>
      <FormSection
        wide
        icon={Calculator}
        title={translate('amounts')}
        description={translate('whatYouPaidInWhichCurrency')}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {currencyField}
          <FormField
            field="lines.0.amount"
            mark={mark('amounts')}
            label={translate('amount')}
            error={errors['lines.0.amount']}
            required
          >
            <AmountInput
              {...describe('lines.0.amount')}
              currency={values.currency}
              value={values.lines[0]?.amount ?? ''}
              onValueChange={(amount) => setLine(0, { amount })}
              placeholder="0.00"
            />
          </FormField>
        </div>
        {foreign && summary()}
        <p className="text-xs text-muted-foreground">{translate('privateDeductionNote')}</p>
      </FormSection>
    </>
  )

  const body = (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit(!booked)
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 items-start justify-between gap-4 border-b px-5 py-4 md:px-8">
        <div className="grid min-w-0 gap-0.5">
          <h2 className="truncate text-lg font-semibold">{title}</h2>
          <p className="text-[13px] text-muted-foreground">
            {booked
              ? translate('bookedTheAmountsArePartOfYourBooksNow')
              : isPrivate
                ? translate('privateDeductionFormHint')
                : translate('saveADraftAnyTimeBookingNeedsTheStarred')}
          </p>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {booked ? (
          <>
            <div className="border-b border-border/60 px-5 py-6 md:px-8">
              <output className="flex max-w-[800px] items-start gap-2.5 rounded-lg bg-muted/60 px-3 py-2.5 text-[13px] text-muted-foreground">
                <Lock className="mt-0.5 size-4 shrink-0" />
                {translate('supplierAmountsAndReceiptsAreLockedOnceBookedTo')}
              </output>
            </div>
            {payment}
            <FormSection
              wide
              icon={StickyNote}
              title={translate('note')}
              description={translate('onlyVisibleToYourTeam')}
            >
              {note}
            </FormSection>
          </>
        ) : (
          <>
            <div className="border-b border-border/60 px-5 py-6 md:px-8">
              <KindChoice value={values.kind} onChange={setKind} />
            </div>
            {!expense && (
              <FormSection
                wide
                icon={Paperclip}
                title={translate('receipt')}
                description={translate('attachItNowOrLaterBookingNeedsOne')}
              >
                {unlock}
                {staged.length ? (
                  <>
                    <StagedReceipts
                      files={staged}
                      onRemove={(file) => {
                        if (reading?.includes(file)) stopReading()
                        setStaged(staged.filter((entry) => entry !== file))
                      }}
                    />
                    {staged.length < RECEIPT_MAX_FILES && (
                      <AddReceiptFiles onFiles={(files) => setStaged(addStaged(staged, files))} />
                    )}
                    <div className="grid gap-2">
                      {aiOn && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <Button
                            type="button"
                            variant="ai"
                            size="sm"
                            disabled={!readable.length || reading !== null || aiBlock !== null}
                            title={aiBlock ?? undefined}
                            className="cursor-pointer"
                            onClick={() => void recognize(readable)}
                          >
                            <HeidiSparkle />
                            {reading
                              ? translate('readingTheReceipt')
                              : recognized
                                ? translate('readAgainWithAI')
                                : translate('readWithAI')}
                          </Button>
                          <span className="text-xs text-muted-foreground">
                            {aiBlock ?? translate('recognizeReceiptNotice')}
                          </span>
                        </div>
                      )}
                      {staged.some(isHeic) && (
                        <p className="text-xs text-muted-foreground">
                          {translate('heicCantBeRead')}
                        </p>
                      )}
                      {recognized && 'failure' in recognized && (
                        <ReadFailureAlert failure={recognized.failure} />
                      )}
                      <output
                        aria-live="polite"
                        className="grid gap-1 text-xs text-muted-foreground empty:hidden"
                      >
                        {recognized && 'applied' in recognized && (
                          <>
                            {recognized.applied.length > 0 && (
                              <span>
                                {translate('filledInFromTheReceipt', {
                                  fields: recognized.applied.map(recognizedLabel).join(', '),
                                })}
                              </span>
                            )}
                            {recognized.kept.length > 0 && (
                              <span>
                                {translate('keptYourEntries', {
                                  fields: recognized.kept.map(recognizedLabel).join(', '),
                                })}
                              </span>
                            )}
                            {recognized.uncertain.length > 0 && (
                              <span>
                                {translate('checkUnsureFromTheReceipt', {
                                  fields: recognized.uncertain.map(recognizedLabel).join(', '),
                                })}
                              </span>
                            )}
                            {recognized.issues.length > 0 && (
                              <span>
                                {translate('checkTheseFromTheReceipt', {
                                  issues: recognized.issues.join(' '),
                                })}
                              </span>
                            )}
                            {!recognized.applied.length &&
                              !recognized.kept.length &&
                              !recognized.issues.length && (
                                <span>{translate('nothingNewReadFromTheReceipt')}</span>
                              )}
                          </>
                        )}
                      </output>
                    </div>
                  </>
                ) : (
                  <ReceiptDrop onFiles={(files) => setStaged(files)} compact />
                )}
              </FormSection>
            )}

            {isPrivate ? (
              <>
                {privateDetails}
                {payment}
                {notes}
              </>
            ) : (
              <>
                <FormSection
                  wide
                  icon={FileText}
                  title={translate('details')}
                  description={translate('whoYouPaidWhenAndForWhat')}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <FormField
                      field="supplier_name"
                      mark={mark('supplier_name')}
                      label={translate('supplier')}
                      error={errors.supplier_name}
                      required
                      tip={translate('supplierTip')}
                      className="sm:col-span-2"
                    >
                      <input
                        {...describe('supplier_name')}
                        value={values.supplier_name}
                        onChange={(event) => set('supplier_name', event.target.value)}
                        placeholder={translate('swisscomSchweizAG')}
                        autoComplete="off"
                        className={inputClass}
                      />
                    </FormField>
                    <FormField
                      field="document_date"
                      mark={mark('document_date')}
                      label={translate('receiptDate')}
                      error={errors.document_date}
                      required
                    >
                      <input
                        {...describe('document_date')}
                        type="date"
                        max={today}
                        value={values.document_date}
                        onChange={(event) => set('document_date', event.target.value)}
                        placeholder={translate('yyyyMMDD')}
                        className={cn(inputClass, 'cursor-text tabular-nums')}
                      />
                    </FormField>
                    <FormField
                      field="due_date"
                      mark={mark('due_date')}
                      label={translate('dueDate')}
                      error={errors.due_date}
                      tip={translate('forSupplierInvoicesYouPayLaterUnpaidOnesPast')}
                    >
                      <input
                        {...describe('due_date')}
                        type="date"
                        min={values.document_date || undefined}
                        value={values.due_date}
                        onChange={(event) => set('due_date', event.target.value)}
                        placeholder={translate('yyyyMMDD')}
                        className={cn(inputClass, 'cursor-text tabular-nums')}
                      />
                    </FormField>
                    <FormField
                      field="category_id"
                      mark={mark('category_id')}
                      label={translate('category')}
                      error={errors.category_id}
                      required
                      tip={translate('eachCategoryBooksToAnAccountOfTheSwiss')}
                      status={
                        filled?.applied.includes('category_id') &&
                        filled.categoryConfidence !== null && (
                          <span className="text-xs text-muted-foreground">
                            {translate('aiCategoryConfidence', {
                              percent: Math.round(filled.categoryConfidence * 100),
                            })}
                          </span>
                        )
                      }
                    >
                      <ExpenseCategoryField
                        id={fieldId('category_id')}
                        value={values.category_id}
                        invalid={Boolean(errors.category_id)}
                        onChange={(id) => {
                          const from = registered
                            ? (categoryRate(values.category_id) ?? defaultRate)
                            : null
                          set('category_id', id)
                          setValues((current) => withCategoryRate(current, from, categoryRate(id)))
                        }}
                      />
                    </FormField>
                    <FormField
                      field="reference"
                      mark={mark('reference')}
                      label={translate('invoiceReceiptNo')}
                      error={errors.reference}
                    >
                      <input
                        {...describe('reference')}
                        value={values.reference}
                        onChange={(event) => set('reference', event.target.value)}
                        placeholder={translate('r20260412')}
                        className={inputClass}
                      />
                    </FormField>
                    <DuplicateWarning duplicate={expense?.duplicate_of ?? null} />
                    <FormField
                      field="supplier_country"
                      mark={mark('supplier_country')}
                      label={translate('supplierCountry')}
                      tip={translate('whereTheSupplierChargedItsVATOnlySwissAnd')}
                    >
                      <Combobox
                        id={fieldId('supplier_country')}
                        value={values.supplier_country}
                        options={COUNTRY_OPTIONS}
                        placeholder={translate('chooseACountry2')}
                        onChange={(code) => {
                          for (const field of [
                            'supplier_country',
                            'input_tax',
                            'deductible_percent',
                          ])
                            touched.current.add(field)
                          setValues((current) => withSupplierCountry(current, code, registered))
                        }}
                      />
                    </FormField>
                    <FormField
                      field="supplier_vat_number"
                      mark={mark('supplier_vat_number')}
                      label={translate('supplierVATUID')}
                      error={errors.supplier_vat_number}
                      tip={translate('printedOnTheReceiptEGCHE123456')}
                    >
                      <input
                        {...describe('supplier_vat_number')}
                        value={values.supplier_vat_number}
                        onChange={(event) => set('supplier_vat_number', event.target.value)}
                        placeholder={translate('che123456789MWST')}
                        className={cn(inputClass, 'font-code text-[13px]')}
                      />
                    </FormField>
                    <FormField
                      field="description"
                      mark={mark('description')}
                      label={translate('whatFor')}
                      error={errors.description}
                      required={!namesLines(values)}
                      tip={translate('whatForTip')}
                      className="sm:col-span-2"
                    >
                      <input
                        {...describe('description')}
                        value={values.description}
                        onChange={(event) => set('description', event.target.value)}
                        placeholder={translate('mobileSubscriptionOctober')}
                        className={inputClass}
                      />
                    </FormField>
                  </div>
                </FormSection>

                <FormSection
                  wide
                  icon={Calculator}
                  title={translate('amounts')}
                  description={translate('whatTheReceiptAddsUpToLineByLine')}
                  action={
                    <Segmented
                      label={translate('amountsAre')}
                      value={values.amount_mode}
                      options={[
                        { value: 'gross', label: translate('inclVAT') },
                        { value: 'net', label: translate('exclVAT') },
                      ]}
                      onChange={(mode) => set('amount_mode', mode)}
                    />
                  }
                >
                  <ExpenseLines
                    currency={currencyField}
                    currencyInput={currencyInput}
                    values={values}
                    errors={errors}
                    newRate={registered ? defaultRate : '0'}
                    describe={describe}
                    onValues={setAmounts}
                    onLine={setLine}
                  />

                  {(totals || foreign) &&
                    summary(
                      <ExpenseTotals
                        expense={totals}
                        foreign={foreign}
                        loading={preview.isFetching}
                      />,
                    )}
                </FormSection>

                <FormSection
                  wide
                  icon={Percent}
                  title={translate('inputTax')}
                  description={translate('howMuchOfTheVATYouCanReclaim')}
                >
                  <SwissScopeNotice area="expenses" />
                  <FormField
                    field="deductible_percent"
                    label={translate('reclaimableVAT')}
                    error={errors.deductible_percent}
                    hint={isForeignVat(values.supplier_country) ? FOREIGN_VAT_HINT : undefined}
                    tip={translate('inputTaxVorsteuerFullForBusinessCostsPartialFor')}
                  >
                    <div className="flex min-h-9 flex-wrap items-center gap-2">
                      <Segmented
                        label={translate('reclaimableVAT')}
                        value={values.input_tax}
                        options={[
                          { value: 'full', label: translate('full') },
                          { value: 'partial', label: translate('partial') },
                          { value: 'none', label: translate('none2') },
                        ]}
                        onChange={(choice) => {
                          set('input_tax', choice)
                          set(
                            'deductible_percent',
                            choice === 'full' ? '100' : choice === 'none' ? '0' : '50',
                          )
                        }}
                      />
                      {values.input_tax === 'partial' && (
                        <PercentInput
                          {...describe('deductible_percent')}
                          value={values.deductible_percent}
                          onValueChange={(value) => set('deductible_percent', value)}
                          placeholder="50"
                          aria-label={translate('deductibleShareInPercent')}
                          className="w-24"
                          inputClassName={cn(inputClass, 'text-right tabular-nums')}
                        />
                      )}
                    </div>
                  </FormField>
                </FormSection>

                {payment}

                {notes}
              </>
            )}
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t px-5 py-3 md:px-7">
        <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
          <Kbd>⌘ Enter</Kbd>
          {translate('toSave')}
        </span>
        <Button
          type="button"
          variant="ghost"
          className="ml-auto cursor-pointer"
          onClick={requestClose}
        >
          {translate('cancel')}
        </Button>
        {booked || isPrivate ? (
          <Button type="submit" disabled={busy || reading !== null} className="cursor-pointer">
            {busy ? translate('saving') : booked ? translate('saveChanges') : translate('save2')}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={busy || reading !== null}
              className="cursor-pointer"
              onClick={() => void submit(false)}
            >
              {translate('saveDraft')}
            </Button>
            <Button type="submit" disabled={busy || reading !== null} className="cursor-pointer">
              {busy ? translate('saving') : translate('saveAndBook')}
            </Button>
          </>
        )}
      </div>

      {discarding && (
        <ConfirmDialog
          title={translate('discardYourChanges')}
          body={translate('whatYouEnteredInThisFormWillBeLost')}
          confirmLabel={translate('discard')}
          cancelLabel={translate('keepEditing')}
          tone="destructive"
          onDecide={(discard) => {
            setDiscarding(false)
            if (discard) onClose()
          }}
        />
      )}
    </form>
  )

  return (
    <Sheet open onOpenChange={(open) => !open && requestClose()}>
      <SheetContent
        side="right"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          document.getElementById(fieldId(booked ? 'paid' : 'supplier_name'))?.focus()
        }}
        showCloseButton={false}
        className={cn(
          // The width follows the step at the sheet's own pace: a shorter duration would cut its slide out short.
          'w-full! max-w-none! gap-0 p-0 transition-[width] dark:bg-card',
          step === 'form'
            ? 'sm:w-[min(1080px,calc(100vw-6rem))]!'
            : 'sm:w-[min(720px,calc(100vw-6rem))]!',
        )}
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        <SheetDescription className="sr-only">{translate('expenseDetails')}</SheetDescription>
        {step === 'start' ? (
          <ExpenseStart
            onRead={(files, kind, chosen) => {
              // The person's own choice of kind stands; else the reading's kind does.
              if (chosen) touched.current.add('kind')
              // The reading merges into the latest values: the kind must be there before it starts.
              latest.current = withKind(latest.current, kind, newRate)
              setValues(latest.current)
              setStaged(files)
              setStep('reading')
              void recognize(files)
            }}
            onContinue={(files, kind) => {
              setValues((current) => withKind(current, kind, newRate))
              setStaged(files)
              setStep('form')
            }}
            onImport={(files) => onImport?.(files)}
            onCancel={onClose}
          />
        ) : step === 'reading' ? (
          <ExpenseReading files={reading ?? staged} onStop={stopReading} />
        ) : (
          body
        )}
      </SheetContent>
    </Sheet>
  )
}

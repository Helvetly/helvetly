// The expense form's values (as typed), their checks and the API input they become.
import type { DeductionCategory } from '@/lib/deduction-categories'
import {
  isForeignVat,
  type EntryMode,
  type Expense,
  type ExpenseInput,
  type ExpenseKind,
  type InputTax,
  type RateSource,
} from '@/lib/expenses'
import { withHabits, type Habits } from '@/lib/habits'
import { translate } from '@/lib/i18n'
import {
  fromCents,
  parseDecimalInput,
  PAYMENT_METHODS,
  toCents,
  type PaymentMethod,
} from '@/lib/invoices'

export type LineValues = {
  key: string
  description: string
  amount: string
  vat_rate: string
  /** Itemised only: '' is the expense's own category. */
  category_id: string
  quantity: string
  unit_price: string
}

export type FormValues = {
  kind: ExpenseKind
  deduction_category: DeductionCategory | ''
  supplier_name: string
  supplier_vat_number: string
  supplier_country: string
  reference: string
  description: string
  category_id: string
  document_date: string
  due_date: string
  currency: string
  amount_mode: 'gross' | 'net'
  entry_mode: EntryMode
  lines: LineValues[]
  input_tax: InputTax
  deductible_percent: string
  exchange_rate: string
  exchange_rate_date: string
  exchange_rate_source: RateSource | ''
  /** How a foreign currency is converted: by the rate typed, or by the amount paid in the base currency. */
  rate_mode: RateMode
  paid_base_total: string
  paid: boolean
  paid_on: string
  payment_method: PaymentMethod | ''
  out_of_pocket: boolean
  paid_by_member_id: string
  reimbursed_on: string
  note: string
  receipt_missing_reason: string
}

export type RateMode = 'rate' | 'paid'

export type FieldErrors = Partial<Record<string, string>>

/** The fields booking needs, in form order (the API's missing_fields name `category` and `total`). */
export const BOOKING_FIELDS = ['supplier_name', 'document_date', 'category_id', 'lines'] as const
export const NOTE_MAX = 1000

let lineCounter = 0
export const newLine = (vatRate: string): LineValues => ({
  key: `line-${++lineCounter}`,
  description: '',
  amount: '',
  vat_rate: vatRate,
  category_id: '',
  quantity: '',
  unit_price: '',
})

/**
 * A new category suggests its VAT rate: lines still at the rate the previous category (or the default) suggested take
 * the new one; a rate someone chose stays. `from` or `to` null: nothing to suggest.
 */
export function withCategoryRate(values: FormValues, from: string | null, to: string | null) {
  if (from === null || to === null || from === to) return values
  return {
    ...values,
    lines: values.lines.map((line) => (line.vat_rate === from ? { ...line, vat_rate: to } : line)),
  }
}

export function emptyValues(currency: string, vatRate: string, registered: boolean): FormValues {
  return {
    kind: 'business',
    deduction_category: '',
    supplier_name: '',
    supplier_vat_number: '',
    supplier_country: 'CH',
    reference: '',
    description: '',
    category_id: '',
    document_date: '',
    due_date: '',
    currency,
    amount_mode: 'gross',
    entry_mode: 'single',
    lines: [newLine(registered ? vatRate : '0')],
    input_tax: registered ? 'full' : 'none',
    deductible_percent: registered ? '100' : '0',
    exchange_rate: '',
    exchange_rate_date: '',
    exchange_rate_source: '',
    rate_mode: 'rate',
    paid_base_total: '',
    paid: false,
    paid_on: '',
    payment_method: '',
    out_of_pocket: false,
    paid_by_member_id: '',
    reimbursed_on: '',
    note: '',
    receipt_missing_reason: '',
  }
}

export function valuesFromExpense(expense: Expense): FormValues {
  const foreign = expense.currency !== expense.base.currency
  return {
    kind: expense.kind,
    deduction_category: expense.deduction_category ?? '',
    supplier_name: expense.supplier_name ?? '',
    supplier_vat_number: expense.supplier_vat_number ?? '',
    supplier_country: expense.supplier_country,
    reference: expense.reference ?? '',
    description: expense.description ?? '',
    category_id: expense.category?.id ?? '',
    document_date: expense.document_date ?? '',
    due_date: expense.due_date ?? '',
    currency: expense.currency,
    amount_mode: expense.amount_mode,
    entry_mode: expense.entry_mode,
    lines: expense.lines.length
      ? expense.lines.map((line) => ({
          ...newLine(line.vat_rate),
          description: line.description ?? '',
          amount: line.amount,
          category_id: line.category?.id ?? '',
          quantity: line.quantity ?? '',
          unit_price: line.unit_price ?? '',
        }))
      : [newLine('0')],
    input_tax: expense.input_tax,
    deductible_percent: expense.deductible_percent,
    exchange_rate: foreign ? expense.exchange_rate : '',
    exchange_rate_date: expense.exchange_rate_date ?? '',
    exchange_rate_source: expense.exchange_rate_source ?? '',
    rate_mode: foreign && expense.paid_base_total !== null ? 'paid' : 'rate',
    paid_base_total: expense.paid_base_total ?? '',
    paid: expense.payment_status === 'paid',
    paid_on: expense.paid_on ?? '',
    payment_method: expense.payment_method ?? '',
    out_of_pocket: expense.paid_by_member !== null,
    paid_by_member_id: expense.paid_by_member?.id ?? '',
    reimbursed_on: expense.reimbursed_on ?? '',
    note: expense.note ?? '',
    receipt_missing_reason: expense.receipt_missing_reason ?? '',
  }
}

/**
 * The values converted the other way. Each mode keeps what was typed for it; the amount paid is dated by the payment
 * (else the document) unless a rate date is there, and the rate list never shows the derived source.
 */
export function withRateMode(values: FormValues, mode: RateMode): FormValues {
  if (mode === values.rate_mode) return values
  if (mode === 'rate')
    return {
      ...values,
      rate_mode: mode,
      exchange_rate_source:
        values.exchange_rate_source === 'paid_amount' ? '' : values.exchange_rate_source,
    }
  return {
    ...values,
    rate_mode: mode,
    exchange_rate_date:
      values.exchange_rate_date || (values.paid && values.paid_on) || values.document_date,
  }
}

/**
 * The values as the other kind. A private deduction is one amount without VAT (the lines' sum); back in business it
 * is one line at `vatRate`, and the deduction category goes.
 */
export function withKind(values: FormValues, kind: ExpenseKind, vatRate: string): FormValues {
  if (kind === values.kind) return values
  const filled = filledLines(values)
  const amount =
    filled.length > 1
      ? fromCents(
          filled.reduce(
            (sum, line) => sum + toCents(parseDecimalInput(line.amount, 2, true) ?? '0'),
            0n,
          ),
        )
      : (filled[0]?.amount ?? '')
  return {
    ...values,
    kind,
    deduction_category: kind === 'private' ? values.deduction_category : '',
    amount_mode: 'gross',
    entry_mode: 'single',
    lines: [{ ...newLine(kind === 'private' ? '0' : vatRate), amount }],
  }
}

/**
 * A new supplier country sets the input-tax default, as the API does: foreign VAT is not Swiss input tax,
 * Swiss VAT is fully reclaimable when the workspace is VAT-registered. The person can still change it.
 */
export function withSupplierCountry(
  values: FormValues,
  country: string,
  registered: boolean,
): FormValues {
  const reclaim = !isForeignVat(country) && registered
  return {
    ...values,
    supplier_country: country,
    input_tax: reclaim ? 'full' : 'none',
    deductible_percent: reclaim ? '100' : '0',
  }
}

const blank = (value: string) => value.trim() || null
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)

/** The lines someone filled in (an empty last row is not a line). */
const filledLines = (values: FormValues) =>
  values.lines.filter((line) =>
    [line.amount, line.description, line.quantity, line.unit_price].some((text) => text.trim()),
  )

/**
 * Whether each line carries its own name (items, or one amount per VAT rate on several lines); one amount on one line
 * is described by the expense's "What for". The API's `items` missing field holds the same rule.
 */
export const namesLines = (values: Pick<FormValues, 'entry_mode' | 'lines'>) =>
  values.entry_mode === 'itemised' || values.lines.length > 1

/**
 * Errors the person can fix before saving. `booking` also requires what booking needs; dates are
 * compared as civil dates, so `today` is the workspace's (YYYY-MM-DD).
 */
export function validate(values: FormValues, today: string, booking: boolean): FieldErrors {
  if (values.kind === 'private') return validatePrivate(values, today)
  const errors: FieldErrors = {}
  const lines = filledLines(values)
  lines.forEach((line) => {
    const index = values.lines.indexOf(line)
    if (parseDecimalInput(line.amount, 2) === null || line.amount.trim().startsWith('-'))
      errors[`lines.${index}.amount`] = translate('enterAnAmountSuchAs4990')
    const rate = parseDecimalInput(line.vat_rate, 2)
    if (rate === null || Number(rate) < 0 || Number(rate) > 100)
      errors[`lines.${index}.vat_rate`] = translate('enterARateFrom0To100')
    if (values.entry_mode !== 'itemised') return
    if (line.quantity.trim() && !(Number(parseDecimalInput(line.quantity, 3) ?? 0) > 0))
      errors[`lines.${index}.quantity`] = translate('enterAQuantityAbove0')
    if (line.unit_price.trim() && parseDecimalInput(line.unit_price, 2) === null)
      errors[`lines.${index}.unit_price`] = translate('enterAnAmountSuchAs4990')
  })
  if (values.input_tax === 'partial') {
    const share = parseDecimalInput(values.deductible_percent, 2)
    if (share === null || Number(share) <= 0 || Number(share) >= 100)
      errors.deductible_percent = translate('enterAShareAbove0AndBelow100')
  }
  Object.assign(errors, conversionAndPaymentErrors(values, today))
  if (values.document_date && values.due_date && values.due_date < values.document_date)
    errors.due_date = translate('theDueDateCannotBeBeforeTheDocumentDate')
  if (values.reimbursed_on && values.reimbursed_on > today)
    errors.reimbursed_on = translate('thisDateCannotBeInTheFuture')
  if (values.note.length > NOTE_MAX)
    errors.note = translate('useAtMostCharacters2', { NOTE_MAX: NOTE_MAX })

  if (booking) {
    if (!values.supplier_name.trim()) errors.supplier_name = translate('enterTheSupplierToBook')
    if (!isDate(values.document_date))
      errors.document_date = translate('enterTheReceiptSDateToBook')
    else if (values.document_date > today)
      errors.document_date = translate('theDateCannotBeInTheFuture')
    if (!values.category_id) errors.category_id = translate('chooseACategoryToBook')
    if (!lines.some((line) => Number(parseDecimalInput(line.amount, 2) ?? 0) > 0))
      errors['lines.0.amount'] ??= translate('enterTheAmountToBook')
    if (!namesLines(values)) {
      if (!values.description.trim()) errors.description = translate('enterWhatItWasForToBook')
    } else
      for (const line of lines)
        if (!line.description.trim())
          errors[`lines.${values.lines.indexOf(line)}.description`] = translate('nameTheItemToBook')
  }
  return errors
}

/** The exchange rate or amount paid, and the payment date: checked alike for both kinds. */
function conversionAndPaymentErrors(values: FormValues, today: string): FieldErrors {
  const errors: FieldErrors = {}
  if (values.rate_mode === 'paid' && values.paid_base_total.trim()) {
    const paid = parseDecimalInput(values.paid_base_total, 2)
    if (paid === null || !(Number(paid) > 0))
      errors.paid_base_total = translate('enterTheAmountPaidAbove0')
  }
  if (values.rate_mode === 'rate' && values.exchange_rate.trim()) {
    const rate = parseDecimalInput(values.exchange_rate, 6)
    if (rate === null || Number(rate) <= 0)
      errors.exchange_rate = translate('enterARateAbove0EG09412')
  }
  if (values.paid && values.paid_on && values.paid_on > today)
    errors.paid_on = translate('thePaymentDateCannotBeInTheFuture')
  return errors
}

/** A private deduction is never booked: it needs its category, amount and date (its tax year) to be saved. */
function validatePrivate(values: FormValues, today: string): FieldErrors {
  const errors: FieldErrors = conversionAndPaymentErrors(values, today)
  const amount = values.lines[0]?.amount.trim() ?? ''
  if (!amount) errors['lines.0.amount'] = translate('enterTheAmount')
  else if (parseDecimalInput(amount, 2) === null || amount.startsWith('-'))
    errors['lines.0.amount'] = translate('enterAnAmountSuchAs4990')
  if (!values.deduction_category) errors.deduction_category = translate('chooseADeductionCategory')
  if (!values.document_date) errors.document_date = translate('enterTheReceiptDate')
  else if (values.document_date > today)
    errors.document_date = translate('theDateCannotBeInTheFuture')
  if (values.note.length > NOTE_MAX)
    errors.note = translate('useAtMostCharacters2', { NOTE_MAX: NOTE_MAX })
  return errors
}

/**
 * The API input. A new expense sends what is filled in; an edit sends every field so cleared ones
 * clear. A booked expense sends only what it still takes (payment and note).
 */
export function toInput(
  values: FormValues,
  options: { userId: string | undefined; baseCurrency: string; booked: boolean },
): Partial<ExpenseInput> {
  const payment: Partial<ExpenseInput> = values.paid
    ? {
        payment_status: 'paid',
        paid_on: values.paid_on || null,
        payment_method: values.payment_method || null,
        paid_by_member_id: values.out_of_pocket
          ? values.paid_by_member_id || options.userId || null
          : null,
        reimbursed_on: values.out_of_pocket ? values.reimbursed_on || null : null,
      }
    : { payment_status: 'unpaid' }
  if (options.booked) return { ...payment, note: blank(values.note) }
  const foreign = values.currency !== options.baseCurrency
  const paidMode = foreign && values.rate_mode === 'paid'
  const conversion: Partial<ExpenseInput> = {
    ...(foreign && !paidMode && values.exchange_rate.trim()
      ? { exchange_rate: parseDecimalInput(values.exchange_rate, 6) ?? undefined }
      : {}),
    exchange_rate_date: foreign ? values.exchange_rate_date || null : null,
    // The API sets the source paid_amount with the amount; without one the rate is still to be entered.
    exchange_rate_source: foreign && !paidMode ? values.exchange_rate_source || null : null,
    paid_base_total: paidMode ? parseDecimalInput(values.paid_base_total, 2, true) : null,
  }
  if (values.kind === 'private') {
    // A private deduction has no VAT, category, due date or reimbursement: what it is, costs and whether it is paid.
    const amount = parseDecimalInput(values.lines[0]?.amount ?? '', 2, true)
    return {
      kind: 'private',
      deduction_category: values.deduction_category || null,
      supplier_name: blank(values.supplier_name),
      description: blank(values.description),
      document_date: values.document_date || null,
      currency: values.currency,
      amount_mode: 'gross',
      entry_mode: 'single',
      lines: amount ? [{ description: null, amount, vat_rate: '0' }] : [],
      ...conversion,
      payment_status: payment.payment_status,
      paid_on: payment.paid_on ?? null,
      payment_method: payment.payment_method ?? null,
      note: blank(values.note),
      receipt_missing_reason: blank(values.receipt_missing_reason),
    }
  }

  return {
    kind: 'business',
    deduction_category: null,
    supplier_name: blank(values.supplier_name),
    supplier_vat_number: blank(values.supplier_vat_number),
    supplier_country: values.supplier_country,
    reference: blank(values.reference),
    description: blank(values.description),
    category_id: values.category_id || null,
    document_date: values.document_date || null,
    due_date: values.due_date || null,
    currency: values.currency,
    amount_mode: values.amount_mode,
    entry_mode: values.entry_mode,
    lines: filledLines(values).map((line) => ({
      description: blank(line.description),
      amount: parseDecimalInput(line.amount, 2, true) ?? '0.00',
      vat_rate: parseDecimalInput(line.vat_rate, 2) ?? '0',
      ...(values.entry_mode === 'itemised'
        ? {
            category_id: line.category_id || null,
            quantity: line.quantity.trim() ? parseDecimalInput(line.quantity, 3) : null,
            unit_price: line.unit_price.trim() ? parseDecimalInput(line.unit_price, 2, true) : null,
          }
        : {}),
    })),
    input_tax: values.input_tax,
    ...(values.input_tax === 'partial'
      ? { deductible_percent: parseDecimalInput(values.deductible_percent, 2) ?? '0' }
      : {}),
    ...conversion,
    ...payment,
    note: blank(values.note),
    receipt_missing_reason: blank(values.receipt_missing_reason),
  }
}

/** Quantity × unit price as an amount, rounded half up to cents; null while either is not a number yet. */
export function itemAmount(quantity: string, unitPrice: string): string | null {
  const q = parseDecimalInput(quantity, 3)
  const price = parseDecimalInput(unitPrice, 2, true)
  if (q === null || price === null || q.startsWith('-') || price.startsWith('-')) return null
  const [whole = '0', fraction = ''] = q.split('.')
  const thousandths = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'))
  return fromCents((thousandths * toCents(price) + 500n) / 1000n)
}

/** One line per VAT rate, in the order the rates first appear: what switching items back to one amount makes. */
export function mergedByRate(lines: LineValues[]): LineValues[] {
  const byRate = new Map<string, LineValues[]>()
  for (const line of lines) {
    if (!line.amount.trim() && !line.description.trim()) continue
    const rate = parseDecimalInput(line.vat_rate, 2) ?? line.vat_rate
    byRate.set(rate, [...(byRate.get(rate) ?? []), line])
  }
  const merged = [...byRate.values()].map((group) => {
    const [first] = group as [LineValues, ...LineValues[]]
    const amount =
      group.length === 1
        ? first.amount
        : fromCents(
            group.reduce(
              (sum, line) => sum + toCents(parseDecimalInput(line.amount, 2, true) ?? '0'),
              0n,
            ),
          )
    return {
      ...newLine(first.vat_rate),
      description: group.length === 1 ? first.description : '',
      amount,
    }
  })
  return merged.length ? merged : [lines[0] ?? newLine('0')]
}

/** Whether merging into one amount per rate drops what the person entered: descriptions, categories, quantities. */
export function mergeLoses(lines: LineValues[]): boolean {
  const merged = mergedByRate(lines)
  const kept = new Set(merged.map((line) => line.description.trim()).filter(Boolean))
  return lines.some(
    (line) =>
      line.category_id !== '' ||
      line.quantity.trim() !== '' ||
      line.unit_price.trim() !== '' ||
      (line.description.trim() !== '' && !kept.has(line.description.trim())),
  )
}

/** The values in the other entry mode: items keep their lines; one amount merges them per VAT rate. */
export function withEntryMode(values: FormValues, mode: EntryMode): FormValues {
  if (mode === values.entry_mode) return values
  return {
    ...values,
    entry_mode: mode,
    lines: mode === 'itemised' ? values.lines : mergedByRate(values.lines),
  }
}

const SERVER_FIELDS: Record<string, string> = {
  category: 'category_id',
  paid_by_member_id: 'paid_on',
}

/** The API's 422 details.fields as form errors (`lines.0.amount` keeps its name). */
export function serverFieldErrors(details: Record<string, unknown>): FieldErrors {
  const fields = details.fields
  if (typeof fields !== 'object' || fields === null) return {}
  const errors: FieldErrors = {}
  for (const [key, message] of Object.entries(fields))
    if (typeof message === 'string') errors[SERVER_FIELDS[key] ?? key] = message
  return errors
}

/** The order errors are focused in: the form's order, then lines top to bottom. */
export const ERROR_ORDER = [
  'deduction_category',
  'supplier_name',
  'supplier_vat_number',
  'supplier_country',
  'reference',
  'document_date',
  'due_date',
  'category_id',
  'description',
  'lines',
  'exchange_rate',
  'paid_base_total',
  'deductible_percent',
  'paid_on',
  'reimbursed_on',
  'note',
]

export function firstError(errors: FieldErrors) {
  const keys = Object.keys(errors).filter((key) => errors[key])
  return (
    ERROR_ORDER.flatMap((field) =>
      keys.filter((key) => key === field || key.startsWith(`${field}.`)).toSorted(),
    )[0] ?? keys[0]
  )
}

/** What a new expense starts with from this person's habits (lib/habits). */
export const EXPENSE_HABITS = [
  'supplier_country',
  'category_id',
  'amount_mode',
  'paid',
  'payment_method',
  'out_of_pocket',
] as const satisfies readonly (keyof FormValues)[]

export function newValues(
  currency: string,
  vatRate: string,
  registered: boolean,
  habits: Habits,
  /** The categories that exist now; a habit for a deleted one is ignored. */
  categoryIds: readonly string[],
): FormValues {
  return withHabits(emptyValues(currency, vatRate, registered), habits, 'expense', EXPENSE_HABITS, {
    allowed: {
      supplier_country: (code) => /^[A-Z]{2}$/.test(code),
      category_id: (id) => categoryIds.includes(id),
      amount_mode: (mode) => mode === 'gross' || mode === 'net',
      payment_method: (method) => PAYMENT_METHODS.some((entry) => entry.value === method),
    },
  })
}

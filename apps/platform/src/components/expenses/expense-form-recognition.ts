// Merges the AI's receipt suggestions into the unsaved expense form without overwriting anything the person did.
import type { ReadGroup, ReceiptSuggestions } from '@/lib/expenses'
import { parseDecimalInput, toCents } from '@/lib/invoices'

import {
  newLine,
  withRateMode,
  withKind,
  withSupplierCountry,
  type FormValues,
  type LineValues,
} from './expense-form-model'

/** The form fields a suggestion can fill, and the label key each is reported under. */
export const TEXT_FIELDS = [
  'supplier_name',
  'supplier_vat_number',
  'supplier_country',
  'reference',
  'description',
  'document_date',
  'due_date',
] as const

/** What a reading fills in a private deduction: never its VAT, category or payment. */
const PRIVATE_FIELDS: ReadonlySet<string> = new Set([
  'supplier_name',
  'description',
  'document_date',
])

/** Edits that protect the amounts: currency, mode and lines are one group, never partly reinterpreted. */
const AMOUNT_FIELDS = ['currency', 'amount_mode', 'lines'] as const

export type TextField = (typeof TEXT_FIELDS)[number]

/** The part of the reading each filled field comes from, for its confidence. */
const GROUP_OF: Partial<Record<string, ReadGroup>> = {
  supplier_name: 'supplier',
  supplier_vat_number: 'supplier',
  supplier_country: 'supplier',
  reference: 'document',
  document_date: 'document',
  due_date: 'document',
  payment: 'payment',
  paid_base_total: 'payment',
}

/** Below this the category is filled but marked to check. */
export const SURE_CATEGORY = 0.6

export type Applied = {
  values: FormValues
  /** Fields (and `amounts`, `payment`) that were filled. */
  applied: string[]
  /** Fields (and `amounts`, `payment`) the receipt suggested but the person's own entry was kept. */
  kept: string[]
  /** Filled fields the AI read with low confidence: the person checks them. */
  uncertain: string[]
}

/** The reading's value for each text field of the form. */
export const textOf = (s: ReceiptSuggestions): Record<TextField, string | null> => ({
  supplier_name: s.supplier.name,
  supplier_vat_number: s.supplier.vat_number,
  supplier_country: s.supplier.country,
  reference: s.document.number,
  description: s.description,
  document_date: s.document.date,
  due_date: s.document.due_date,
})

export const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)

/**
 * Receipt reading v2 into the form. A field that started non-blank (a habit or default) is the person's and is kept, except the supplier country,
 * whose starting value is only the form's default. `touched` holds every field the person edited, cleared or reset at any time (sticky), so an edit made while the
 * request was running is kept too. A null suggestion never clears a value. The amounts are filled only as a whole:
 * currency, mode and lines untouched, one gross line per VAT rate of the breakdown, none of it read with low
 * confidence. The payment is filled when the receipt shows it paid on a date, the category when the person chose
 * none; a category below SURE_CATEGORY is marked to check. A private deduction takes only the supplier, description,
 * date, currency and gross total. The model decides the kind: unless the person chose it, a reading that names the
 * other kind switches the form to it first (with its deduction category for a private one).
 */
export function applyRecognition(
  current: FormValues,
  initial: FormValues,
  touched: ReadonlySet<string>,
  suggestions: ReceiptSuggestions,
  options: {
    registered: boolean
    currencyOk: (code: string) => boolean
    /** The workspace's currency: a card's charge in it converts the expense by what was paid. */
    baseCurrency: string
    /** The starting country is the person's saved habit (even CH), not the form's built-in fallback. */
    countrySaved: boolean
    /** A new business line's VAT rate, for a reading that turns a private deduction into a business expense. */
    vatRate: string
  },
): Applied {
  const fields = textOf(suggestions)
  const applied: string[] = []
  const kept: string[] = []
  const kind = suggestions.kind
  if (kind && kind !== current.kind) {
    if (touched.has('kind')) kept.push('kind')
    else {
      current = withKind(current, kind, options.vatRate)
      applied.push('kind')
    }
  }
  const business = current.kind === 'business'
  let values = current
  const deduction = suggestions.deduction_category
  if (!business && deduction) {
    if (touched.has('deduction_category') || initial.deduction_category !== '')
      kept.push('deduction_category')
    else {
      values = { ...values, deduction_category: deduction }
      applied.push('deduction_category')
    }
  }

  for (const field of TEXT_FIELDS) {
    const suggestion = fields[field]
    if (suggestion === null || (!business && !PRIVATE_FIELDS.has(field))) continue
    const protectedField =
      touched.has(field) ||
      (field === 'supplier_country'
        ? touched.has('input_tax') || options.countrySaved
        : initial[field] !== '')
    if (protectedField) {
      kept.push(field)
      continue
    }
    if (field.endsWith('_date') && !isDate(suggestion)) continue
    if (field === 'supplier_country') {
      const code = suggestion.toUpperCase()
      if (!/^[A-Z]{2}$/.test(code)) continue
      // The country sets the input-tax default, unless the person already chose it.
      values = touched.has('deductible_percent')
        ? { ...values, supplier_country: code }
        : withSupplierCountry(values, code, options.registered)
    } else values = { ...values, [field]: suggestion }
    applied.push(field)
  }

  const money = business
    ? amountsFrom(suggestions, options.currencyOk)
    : totalFrom(suggestions, options.currencyOk)
  if (money) {
    // A net-mode habit is a choice: gross receipt amounts are not placed into it.
    if (AMOUNT_FIELDS.some((field) => touched.has(field)) || current.amount_mode !== 'gross')
      kept.push('amounts')
    else {
      values = { ...values, amount_mode: 'gross', ...money }
      applied.push('amounts')
    }
  }

  const { payment, category } = business ? suggestions : { payment: null, category: null }
  const paidOn =
    payment?.paid_on ?? (suggestions.document.type === 'receipt' ? suggestions.document.date : null)
  if (payment?.status === 'paid' && paidOn && isDate(paidOn)) {
    if (PAYMENT_FIELDS.some((field) => touched.has(field)) || initial.paid) kept.push('payment')
    else {
      values = {
        ...values,
        paid: true,
        paid_on: paidOn,
        payment_method: payment.method ?? values.payment_method,
      }
      applied.push('payment')
    }
  }

  if (category) {
    if (touched.has('category_id') || initial.category_id !== '') kept.push('category_id')
    else {
      values = { ...values, category_id: category.id }
      applied.push('category_id')
    }
  }

  const paid =
    business && applied.includes('amounts') ? paidFrom(suggestions, options.baseCurrency) : null
  if (paid) {
    if (RATE_FIELDS.some((field) => touched.has(field))) kept.push('paid_base_total')
    else {
      values = withRateMode({ ...values, paid_base_total: paid }, 'paid')
      applied.push('paid_base_total')
    }
  }

  const uncertain = applied.filter((field) => {
    if (field === 'category_id') return (category?.confidence ?? 0) < SURE_CATEGORY
    const group = GROUP_OF[field]
    return group !== undefined && suggestions.confidence[group] === 'low'
  })
  return { values, applied, kept, uncertain }
}

const PAYMENT_FIELDS = ['paid', 'paid_on', 'payment_method'] as const
const RATE_FIELDS = [
  'rate_mode',
  'exchange_rate',
  'exchange_rate_date',
  'exchange_rate_source',
  'paid_base_total',
] as const

/** What a foreign-currency document was charged in the base currency (a card's conversion), else null. */
export function paidFrom(s: ReceiptSuggestions, baseCurrency: string): string | null {
  const currency = s.currency?.toUpperCase()
  if (!currency || currency === baseCurrency) return null
  if (s.payment.charged_currency?.toUpperCase() !== baseCurrency) return null
  const amount = parseDecimalInput(s.payment.charged_amount ?? '', 2, true)
  return amount && Number(amount) > 0 ? amount : null
}

/**
 * The document's items when it lists several that add up to its gross total (an expense report, a hotel bill), else
 * one gross line per rate of the breakdown, or nothing: never a reverse charge (the form cannot record it yet), a
 * total without its rate, or figures the server found disagreeing.
 */
export function amountsFrom(
  s: ReceiptSuggestions,
  currencyOk: (code: string) => boolean,
): Pick<FormValues, 'currency' | 'entry_mode' | 'lines'> | null {
  const currency = s.currency?.toUpperCase()
  if (!currency || !currencyOk(currency) || s.reverse_charge || s.vat_breakdown.length === 0)
    return null
  if (s.confidence.totals === 'low' || s.confidence.vat_breakdown === 'low') return null
  const items = itemsFrom(s)
  if (items) return { currency, entry_mode: 'itemised', lines: items }
  const lines: LineValues[] = []
  for (const band of s.vat_breakdown) {
    const parsedAmount = parseDecimalInput(band.gross ?? '', 2, true)
    const parsedRate = parseDecimalInput(band.rate ?? '', 2)
    if (!parsedAmount || parsedAmount.startsWith('-') || !parsedRate || Number(parsedRate) > 100)
      return null
    lines.push({ ...newLine(parsedRate), amount: parsedAmount })
  }
  return { currency, entry_mode: 'single', lines }
}

/** A private deduction's one amount: the gross total, unless it was read with low confidence. */
function totalFrom(
  s: ReceiptSuggestions,
  currencyOk: (code: string) => boolean,
): Pick<FormValues, 'currency' | 'entry_mode' | 'lines'> | null {
  const currency = s.currency?.toUpperCase()
  const gross = parseDecimalInput(s.totals.gross ?? '', 2, true)
  if (!currency || !currencyOk(currency) || s.confidence.totals === 'low') return null
  if (!gross || gross.startsWith('-')) return null
  return { currency, entry_mode: 'single', lines: [{ ...newLine('0'), amount: gross }] }
}

// As many as the form and the API take (expenses.maxLines).
const MAX_ITEMS = 20

/** The items as gross lines, or null unless every one has an amount and a rate and they add up to the total. */
function itemsFrom(s: ReceiptSuggestions): LineValues[] | null {
  if (s.items.length < 2 || s.items.length > MAX_ITEMS || s.confidence.items === 'low') return null
  const onlyRate = s.vat_breakdown.length === 1 ? s.vat_breakdown[0]?.rate : null
  const lines: LineValues[] = []
  for (const item of s.items) {
    const amount = parseDecimalInput(item.amount ?? '', 2, true)
    const rate = parseDecimalInput(item.vat_rate ?? onlyRate ?? '', 2)
    if (!amount || amount.startsWith('-') || !rate || Number(rate) > 100) return null
    const price = parseDecimalInput(item.unit_price ?? '', 2, true)
    lines.push({
      ...newLine(rate),
      description: item.description ?? '',
      amount,
      quantity: item.quantity ?? '',
      unit_price: price && !price.startsWith('-') ? price : '',
      // The expense's own category is the default, not an override.
      category_id: item.category_id === s.category?.id ? '' : (item.category_id ?? ''),
    })
  }
  const gross = parseDecimalInput(s.totals.gross ?? '', 2, true)
  const sum = lines.reduce((total, line) => total + toCents(line.amount), 0n)
  // The server's tolerance (imports.receipt_check): a cent of rounding per item, at least two.
  const tolerance = BigInt(Math.max(2, lines.length))
  if (gross === null) return null
  const off = sum - toCents(gross)
  return off <= tolerance && -off <= tolerance ? lines : null
}

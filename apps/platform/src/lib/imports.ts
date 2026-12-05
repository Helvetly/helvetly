'use client'
import { languageTag } from '@helvetly/i18n'
// AI-assisted import, typed by hand from docs/imports-contract.md.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, FileText, UserRound, type LucideIcon } from 'lucide-react'

import { ApiError, request } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { MAX_FILE_BYTES } from '@/lib/upload-packs'

export type ImportFile = {
  id: string
  name: string
  size: number
  /** The MIME type the upload was stored with. */
  content_type: string
  status: 'queued' | 'extracting' | 'done' | 'failed'
  error: string | null
  chunks_done: number
  chunks_total: number | null
  reused: boolean
  /** What the AI recognised the file as, in an import that works it out (`auto`). */
  document_type: DocumentType | null
}

/** The document types an `auto` import tells apart. */
export const DOCUMENT_TYPES = {
  sales_invoice: translate('invoiceYouIssued'),
  bill: translate('billYouReceived'),
  contract: translate('contract'),
  client_list: translate('clientList'),
  product_list: translate('priceList'),
  other: translate('notRecognised'),
} as const

export type DocumentType = keyof typeof DOCUMENT_TYPES

/** One line of an imported invoice, as the model read it. */
export type ImportLine = Record<string, string | number | boolean>

export type ImportValue = string | number | boolean | ImportLine[]

export type ImportRecord = {
  id: string
  file_id: string
  /** The record's own kind: the batch's, or the one the AI chose in an `auto` import. */
  kind: ImportKind
  /** skipped: the person left it out (a number conflict they did not overwrite). */
  status: 'pending' | 'created' | 'failed' | 'skipped'
  data: Record<string, ImportValue>
  issues: Record<string, string>
  duplicate: { id: string; label: string; reason: string } | null
  entity_id: string | null
  error: string | null
}

/** What a batch imports: one kind, or `auto`, where the AI works out what each file is. */
export type ImportTarget = ImportKind | 'auto'

/** Whether reading this kind's files uses the AI model; payroll files are parsed by Helvetly itself. */
export const readsWithAI = (kind: ImportTarget) => kind !== 'payroll'

export type ImportBatch = {
  id: string
  kind: ImportTarget
  /** An invoice import for one client: every invoice it reads is that client's. */
  client_id?: string | null
  client_name?: string | null
  status: 'extracting' | 'review'
  created_at: string
  /** An unfinished import is discarded 48 h after its last change. */
  expires_at?: string
  files: ImportFile[]
  records: ImportRecord[]
}

export type ImportSummary = {
  id: string
  kind: ImportTarget
  client_id?: string | null
  status: 'extracting' | 'review'
  created_at: string
  expires_at?: string
  pending: number
}

/** An existing record an imported one collides with (an invoice number already used). */
export type ImportConflict = {
  id: string
  label: string
  reason: string
  can_overwrite: boolean
  /** Why it cannot be overwritten, for the person. */
  why_not: string | null
}

export type Resolution = 'overwrite' | 'skip'

export type CommitResult = {
  id: string
  /** conflict: nothing was created; the person resolves it with a second commit (overwrite or skip). */
  status: 'created' | 'failed' | 'conflict' | 'skipped'
  entity_id: string | null
  error: { code: string; message: string } | null
  conflict: ImportConflict | null
}

/** A titled group of fields in the record editor, laid out like the client form's sections. */
export type ImportSection = {
  title: string
  description: string
  icon: LucideIcon
  fields: string[]
}

/**
 * One column of the review table as two lines: the main value large, smaller details under it (joined with ·).
 * `money` names the currency field that goes with the main value.
 */
export type ImportCell = {
  label: string
  main: string
  sub?: string[]
  money?: string
  align?: 'end'
}

/** One kind of record an import can create: what the review table shows and what can be edited. */
export type ImportKindConfig = {
  /** "Clients", also the option Heidi offers. */
  label: string
  /** The page that lists them, where the import drawer opens. */
  path: string
  /** The field that names a record in the review (default `name`, e.g. `title` for engagements). */
  labelKey?: string
  /** Every shown field's label. */
  fields: Record<string, string>
  columns: string[]
  editable: string[]
  /** Records belong to an existing client: `client_id` (in `editable`) is picked with the client search, which also
   * sets `client_name`. */
  pickClient?: boolean
  /** Date fields ("2026-11-05"), edited with the calendar. */
  dates?: string[]
  /** Money fields, each with the currency field of the same record that goes with it. */
  amounts?: Record<string, string>
  /** Yes/no fields, edited with a checkbox and sent as booleans. */
  toggles?: string[]
  /** Help behind a (?) next to a field's label in the editor. */
  tips?: Record<string, string>
  /** One record ("Invoice"), for the editor's header. */
  noun?: string
  /** Fuller labels for the editor, where the table's short ones would be unclear. */
  labels?: Record<string, string>
  /** Fields a record cannot be imported without, given its current values: marked * in the editor. */
  required?: (values: Record<string, string>) => string[]
  /** The review table's columns as two-line cells; without them, one plain column per `columns` field. */
  cells?: ImportCell[]
  /** Yes/no fields shown as a badge in the review's Notes when yes, e.g. Already issued. */
  badges?: string[]
  /** The editor's sections in order; editable fields in none of them go in a last one. */
  sections?: ImportSection[]
  /** Query key prefix of the page's lists, refetched after a commit. */
  listKey: readonly string[]
  entityHref: (id: string) => string
}

export const IMPORT_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.csv,.txt,.xlsx,.docx,.zip'
export const MAX_IMPORT_FILES = 25
/** Files one ZIP may hold, and one import may read in all (the API's maxEntries and maxBatchFiles). */
export const MAX_ZIP_ENTRIES = 250
export const MAX_IMPORT_FILE_BYTES = MAX_FILE_BYTES

/** The registered kinds (docs/imports-contract.md, "Adding a kind"): one entry per kind the Go API registers. */
export const IMPORT_KINDS = {
  clients: {
    label: translate('clients'),
    path: '/clients',
    fields: {
      name: translate('name'),
      email: translate('email'),
      phone: translate('phone'),
      street: translate('street'),
      street_number: translate('no'),
      zip: translate('postcode'),
      city: translate('city'),
      country: translate('importFieldCountry'),
      vat_number: translate('vatNumber'),
      registration_number: translate('registrationNumber'),
    },
    columns: ['name', 'email', 'city', 'country', 'vat_number'],
    editable: [
      'name',
      'email',
      'phone',
      'street',
      'street_number',
      'zip',
      'city',
      'country',
      'vat_number',
      'registration_number',
    ],
    listKey: ['clients'],
    entityHref: (id) => `/clients?id=${encodeURIComponent(id)}`,
  },
  products: {
    label: translate('productsServices'),
    path: '/products',
    fields: {
      type: translate('importFieldType'),
      name: translate('name'),
      description: translate('description'),
      sku: translate('importFieldSKU'),
      unit: translate('unit'),
      unit_price: translate('price2'),
      currency: translate('importFieldCurrency'),
      vat_rate: translate('vatRate'),
    },
    columns: ['type', 'name', 'sku', 'unit', 'unit_price', 'currency'],
    editable: ['type', 'name', 'description', 'sku', 'unit', 'unit_price', 'currency', 'vat_rate'],
    amounts: { unit_price: 'currency' },
    listKey: ['products'],
    entityHref: (id) => `/products?id=${encodeURIComponent(id)}`,
  },
  engagements: {
    label: translate('engagements'),
    path: '/engagements',
    fields: {
      client_id: translate('client'),
      client_name: translate('client'),
      title: translate('title'),
      description: translate('description'),
      quantity: translate('quantity'),
      unit: translate('unit'),
      unit_price: translate('price2'),
      currency: translate('importFieldCurrency'),
      vat_rate: translate('vatRate'),
      billing: translate('billing'),
      recurrence: translate('repeats'),
      interval: translate('every'),
      start_date: translate('start'),
      end_date: translate('end'),
      reference: translate('reference'),
    },
    columns: ['client_name', 'title', 'quantity', 'unit', 'unit_price', 'recurrence', 'start_date'],
    cells: [
      { label: translate('importCellEngagement'), main: 'title', sub: ['client_name'] },
      {
        label: translate('importCellPrice'),
        main: 'unit_price',
        money: 'currency',
        sub: ['quantity', 'unit'],
        align: 'end',
      },
      {
        label: translate('importCellSchedule'),
        main: 'recurrence',
        sub: ['start_date', 'end_date'],
      },
    ],
    editable: [
      'client_id',
      'title',
      'description',
      'quantity',
      'unit',
      'unit_price',
      'currency',
      'vat_rate',
      'billing',
      'recurrence',
      'interval',
      'start_date',
      'end_date',
      'reference',
    ],
    dates: ['start_date', 'end_date'],
    amounts: { unit_price: 'currency' },
    pickClient: true,
    labelKey: 'title',
    listKey: ['engagements'],
    entityHref: (id) => `/engagements?id=${encodeURIComponent(id)}`,
  },
  invoices: {
    label: translate('invoices'),
    path: '/invoices',
    labelKey: 'number',
    fields: {
      client_id: translate('client'),
      client_name: translate('billedTo'),
      number: translate('number'),
      reference: translate('reference'),
      contract_reference: translate('importContractNumber'),
      note: translate('internalNote'),
      issue_date: translate('date'),
      due_date: translate('due'),
      currency: translate('importFieldCurrency'),
      total: translate('total'),
      lines: translate('lines'),
      issued_elsewhere: translate('alreadyIssued'),
      paid_amount: translate('alreadyPaid'),
      paid_on: translate('paidOn'),
      instalments: translate('importInstalments'),
    },
    columns: [
      'number',
      'client_name',
      'issue_date',
      'currency',
      'total',
      'lines',
      'issued_elsewhere',
    ],
    editable: [
      'client_id',
      'number',
      'reference',
      'contract_reference',
      'issue_date',
      'due_date',
      'currency',
      'total',
      'issued_elsewhere',
      'paid_amount',
      'paid_on',
    ],
    dates: ['issue_date', 'due_date', 'paid_on'],
    amounts: { total: 'currency', paid_amount: 'currency' },
    toggles: ['issued_elsewhere'],
    tips: {
      issued_elsewhere: translate('tickedTheInvoiceWasAlreadyIssuedInAnotherSystem'),
      paid_amount: translate('whatTheClientAlreadyPaidOnAnInvoiceIssued'),
      paid_on: translate('importPaidOnTip'),
      number: translate('importNumberTip'),
      reference: translate('importReferenceTip'),
      contract_reference: translate('importContractNumberTip'),
      issue_date: translate('importInvoiceDateTip'),
      due_date: translate('importDueDateTip'),
      total: translate('importTotalTip'),
      service_date: translate('importServiceDateTip'),
      discount_percent: translate('importInvoiceDiscountTip'),
    },
    cells: [
      { label: translate('importNounInvoice'), main: 'number', sub: ['issue_date', 'reference'] },
      { label: translate('client'), main: 'client_name', sub: ['client_city'] },
      {
        label: translate('importTotalAmount'),
        main: 'total',
        money: 'currency',
        sub: ['lines'],
        align: 'end',
      },
    ],
    badges: ['issued_elsewhere'],
    noun: translate('importNounInvoice'),
    labels: {
      number: translate('importInvoiceNumber'),
      reference: translate('importBuyerReference'),
      contract_reference: translate('importContractNumber'),
      issue_date: translate('importInvoiceDate'),
      due_date: translate('importDueDate'),
      total: translate('importTotalAmount'),
      service_date: translate('importServiceDate'),
      service_date_end: translate('importServiceDateEnd'),
      discount_percent: translate('importInvoiceDiscount'),
    },
    required: (values) => [
      'client_id',
      'currency',
      'total',
      ...(values.issued_elsewhere === translate('yes') ? ['number', 'issue_date'] : []),
    ],
    sections: [
      {
        title: translate('client'),
        description: translate('importSectionClientText'),
        icon: UserRound,
        fields: ['client_id'],
      },
      {
        title: translate('importNounInvoice'),
        description: translate('importSectionInvoiceText'),
        icon: FileText,
        fields: ['number', 'reference', 'contract_reference', 'issue_date', 'due_date'],
      },
      {
        title: translate('importSectionAmounts'),
        description: translate('importSectionAmountsText'),
        icon: Banknote,
        fields: ['total', 'issued_elsewhere', 'paid_amount', 'paid_on'],
      },
    ],
    pickClient: true,
    listKey: ['invoices'],
    entityHref: (id) => `/invoices?id=${encodeURIComponent(id)}`,
  },
  quotes: {
    label: translate('quotes'),
    path: '/quotes',
    labelKey: 'number',
    fields: {
      client_id: translate('client'),
      client_name: translate('client'),
      number: translate('number'),
      reference: translate('reference'),
      issue_date: translate('date'),
      valid_until: translate('validUntil3'),
      currency: translate('importFieldCurrency'),
      total: translate('total'),
      lines: translate('lines'),
      status: translate('status'),
    },
    columns: ['number', 'client_name', 'issue_date', 'valid_until', 'currency', 'total', 'status'],
    editable: [
      'client_id',
      'number',
      'reference',
      'issue_date',
      'valid_until',
      'currency',
      'total',
      'status',
    ],
    dates: ['issue_date', 'valid_until'],
    amounts: { total: 'currency' },
    tips: {
      number: translate('importQuoteNumberTip'),
      total: translate('importTotalTip'),
    },
    cells: [
      { label: translate('importNounQuote'), main: 'number', sub: ['issue_date', 'valid_until'] },
      { label: translate('client'), main: 'client_name', sub: ['client_city'] },
      {
        label: translate('importTotalAmount'),
        main: 'total',
        money: 'currency',
        sub: ['lines', 'status'],
        align: 'end',
      },
    ],
    noun: translate('importNounQuote'),
    labels: {
      number: translate('importQuoteNumber'),
      issue_date: translate('importQuoteDate'),
      total: translate('importTotalAmount'),
    },
    required: (values) => [
      'client_id',
      'currency',
      ...(values.status && values.status !== 'draft' ? ['number'] : []),
    ],
    pickClient: true,
    listKey: ['quotes'],
    entityHref: (id) => `/quotes?id=${encodeURIComponent(id)}`,
  },
  expenses: {
    label: translate('expenses'),
    labelKey: 'supplier_name',
    path: '/expenses',
    fields: {
      supplier_name: translate('supplier'),
      supplier_vat_number: translate('supplierVATNumber'),
      supplier_country: translate('supplierCountry'),
      reference: translate('reference'),
      description: translate('description'),
      category: translate('category'),
      document_date: translate('date'),
      due_date: translate('dueDate'),
      currency: translate('importFieldCurrency'),
      amount: translate('amount'),
      vat_rate: translate('vatRate'),
      amount_2: translate('amountAt2ndRate'),
      vat_rate_2: translate('message2ndVATRate'),
      reverse_charge: translate('reverseCharge'),
      charged_amount: translate('amountPaid'),
      charged_currency: translate('importFieldChargedCurrency'),
      private_deduction: translate('privateDeduction'),
      deduction_category: translate('deductionCategory'),
    },
    columns: [
      'supplier_name',
      'document_date',
      'category',
      'amount',
      'currency',
      'vat_rate',
      'reference',
    ],
    editable: [
      'supplier_name',
      'supplier_vat_number',
      'supplier_country',
      'reference',
      'description',
      'category',
      'document_date',
      'due_date',
      'currency',
      'amount',
      'vat_rate',
      'amount_2',
      'vat_rate_2',
      'reverse_charge',
      'charged_amount',
      'charged_currency',
      'private_deduction',
      'deduction_category',
    ],
    dates: ['document_date', 'due_date'],
    amounts: { amount: 'currency', amount_2: 'currency', charged_amount: 'charged_currency' },
    toggles: ['reverse_charge', 'private_deduction'],
    listKey: ['expenses'],
    entityHref: (id) => `/expenses?id=${encodeURIComponent(id)}`,
  },
  payroll: {
    label: 'Payroll',
    path: '/employees/payroll',
    labelKey: 'employee_number',
    fields: {
      employee_number: 'Employee number',
      email: 'Email',
      period_start: 'Period start',
      period_end: 'Period end',
      currency: 'Currency',
      gross: 'Gross',
      deductions: 'Deductions',
      net: 'Net',
      employer_costs: 'Employer costs',
      pay_date: 'Pay date',
      source_ref: 'Source reference',
      note: 'Note',
    },
    columns: ['employee_number', 'period_start', 'period_end', 'currency', 'gross', 'net'],
    editable: [
      'employee_number',
      'email',
      'period_start',
      'period_end',
      'currency',
      'gross',
      'deductions',
      'net',
      'employer_costs',
      'pay_date',
      'source_ref',
      'note',
    ],
    dates: ['period_start', 'period_end', 'pay_date'],
    amounts: {
      gross: 'currency',
      deductions: 'currency',
      net: 'currency',
      employer_costs: 'currency',
    },
    listKey: ['payroll'],
    entityHref: (id) => `/employees/payroll?entry=${encodeURIComponent(id)}`,
  },
} satisfies Record<string, ImportKindConfig>

export type ImportKind = keyof typeof IMPORT_KINDS

export const isImportKind = (value: string): value is ImportKind => value in IMPORT_KINDS

/** The kind whose label is `label` ("Products & services" → products), as Heidi's form offers them. */
export function importKindByLabel(label: string): ImportKind | null {
  // The API sends these stable English labels even when the picker uses the interface language.
  const wire = label === 'Products & services' ? 'products' : label.toLowerCase()
  if (isImportKind(wire)) return wire
  for (const kind of Object.keys(IMPORT_KINDS))
    if (isImportKind(kind) && IMPORT_KINDS[kind].label === label) return kind
  return null
}

// Responses are checked by hand: their records carry what a model read out of a file.

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isString = (value: unknown): value is string => typeof value === 'string'
const isNullableString = (value: unknown) => value === null || isString(value)
const isBatchStatus = (value: unknown) => value === 'extracting' || value === 'review'
const isKind = (value: unknown): value is ImportKind => isString(value) && isImportKind(value)
const isTarget = (value: unknown): value is ImportTarget => value === 'auto' || isKind(value)
const isDocumentType = (value: unknown) =>
  value === null || value === undefined || (isString(value) && value in DOCUMENT_TYPES)

function isFile(value: unknown): value is ImportFile {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.name) &&
    typeof value.size === 'number' &&
    isString(value.content_type) &&
    ['queued', 'extracting', 'done', 'failed'].includes(String(value.status)) &&
    isNullableString(value.error) &&
    typeof value.chunks_done === 'number' &&
    (value.chunks_total === null || typeof value.chunks_total === 'number') &&
    typeof value.reused === 'boolean' &&
    isDocumentType(value.document_type)
  )
}

const isScalar = (value: unknown) => ['string', 'number', 'boolean'].includes(typeof value)
const isLine = (value: unknown): value is ImportLine =>
  isObject(value) && Object.values(value).every(isScalar)
const isValue = (value: unknown): value is ImportValue =>
  isScalar(value) || (Array.isArray(value) && value.every(isLine))

function isDuplicate(value: unknown) {
  return (
    value === null ||
    (isObject(value) && isString(value.id) && isString(value.label) && isString(value.reason))
  )
}

export function isImportRecord(value: unknown): value is ImportRecord {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.file_id) &&
    isKind(value.kind) &&
    ['pending', 'created', 'failed', 'skipped'].includes(String(value.status)) &&
    isObject(value.data) &&
    Object.values(value.data).every(isValue) &&
    isObject(value.issues) &&
    Object.values(value.issues).every(isString) &&
    isDuplicate(value.duplicate) &&
    isNullableString(value.entity_id) &&
    isNullableString(value.error)
  )
}

export function isImportBatch(value: unknown): value is ImportBatch {
  return (
    isObject(value) &&
    isString(value.id) &&
    isTarget(value.kind) &&
    isBatchStatus(value.status) &&
    isString(value.created_at) &&
    isOptionalText(value.expires_at) &&
    isOptionalText(value.client_id) &&
    isOptionalText(value.client_name) &&
    Array.isArray(value.files) &&
    value.files.every(isFile) &&
    Array.isArray(value.records) &&
    value.records.every(isImportRecord)
  )
}

function isSummary(value: unknown): value is ImportSummary {
  return (
    isObject(value) &&
    isString(value.id) &&
    isTarget(value.kind) &&
    isBatchStatus(value.status) &&
    isString(value.created_at) &&
    isOptionalText(value.expires_at) &&
    isOptionalText(value.client_id) &&
    typeof value.pending === 'number'
  )
}

const isOptionalText = (value: unknown) => value == null || isString(value)

function isConflict(value: unknown): value is ImportConflict {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.label) &&
    isString(value.reason) &&
    typeof value.can_overwrite === 'boolean' &&
    isNullableString(value.why_not)
  )
}

function isCommitResult(value: unknown): value is CommitResult {
  return (
    isObject(value) &&
    isString(value.id) &&
    ['created', 'failed', 'conflict', 'skipped'].includes(String(value.status)) &&
    isNullableString(value.entity_id) &&
    (value.error === null ||
      (isObject(value.error) && isString(value.error.code) && isString(value.error.message))) &&
    (value.conflict === null || isConflict(value.conflict))
  )
}

/** `body.data` when it passes `guard`; anything else is a broken answer, not data to show. */
function dataOf<T>(body: unknown, guard: (value: unknown) => value is T): T {
  if (isObject(body) && guard(body.data)) return body.data
  throw new ApiError(0, 'invalid_response', translate('helvetlySentAnAnswerThePageCannotReadTry'))
}

const isSummaries = (value: unknown): value is ImportSummary[] =>
  Array.isArray(value) && value.every(isSummary)
const isCommit = (value: unknown): value is { results: CommitResult[]; batch: ImportBatch } =>
  isObject(value) &&
  Array.isArray(value.results) &&
  value.results.every(isCommitResult) &&
  isImportBatch(value.batch)

const path = (id: string) => `/imports/${encodeURIComponent(id)}`

/** A record field's new value: a scalar, or the rows of a list field (lines, instalments). */
export type RecordChanges = Record<
  string,
  string | number | boolean | null | Record<string, string | boolean | null>[]
>

export type CommitInput = { recordIds: string[]; resolutions?: Record<string, Resolution> }

export const importsApi = {
  upload: async (kind: ImportTarget, files: File[], clientId?: string) => {
    const form = new FormData()
    form.append('kind', kind)
    if (clientId) form.append('client_id', clientId)
    for (const file of files) form.append('files[]', file)
    return dataOf(await request<unknown>('/imports', { method: 'POST', form }), isImportBatch)
  },
  /** An `auto` import of files already in Documents: nothing is uploaded or stored again. */
  fromDocuments: async (documentIds: string[]) =>
    dataOf(
      await request<unknown>('/imports/documents', {
        method: 'POST',
        json: { document_ids: documentIds },
      }),
      isImportBatch,
    ),
  /** The batches of one entry point: a kind's page, or with `clientId` that client's drawer. */
  list: async (kind: ImportTarget, clientId?: string) =>
    dataOf(
      await request<unknown>(
        `/imports?${new URLSearchParams(clientId ? { kind, client_id: clientId } : { kind })}`,
      ),
      isSummaries,
    ),
  get: async (id: string) => dataOf(await request<unknown>(path(id)), isImportBatch),
  patchRecord: async (id: string, recordId: string, data: RecordChanges) =>
    dataOf(
      await request<unknown>(`${path(id)}/records/${encodeURIComponent(recordId)}`, {
        method: 'PATCH',
        json: { data },
      }),
      isImportRecord,
    ),
  commit: async (id: string, { recordIds, resolutions = {} }: CommitInput) =>
    dataOf(
      await request<unknown>(`${path(id)}/commit`, {
        method: 'POST',
        json: { record_ids: recordIds, resolutions },
      }),
      isCommit,
    ),
  discard: (id: string) => request<void>(path(id), { method: 'DELETE' }),
}

/** The file's bytes, inline (a ZIP entry's own), for viewing it beside its records. */
export const importFileUrl = (batchId: string, fileId: string) =>
  `/api/v1${path(batchId)}/files/${encodeURIComponent(fileId)}/content`

export const importKeys = {
  /** Without `clientId` it also prefixes every client's list of `kind`, for invalidation. */
  list: (kind: ImportTarget, clientId?: string) =>
    clientId
      ? (['imports', 'list', kind, clientId] as const)
      : (['imports', 'list', kind] as const),
  batch: (id: string) => ['imports', 'batch', id] as const,
}

/** Polls every 2 s while the files are still being read. */
export const pollInterval = (batch: ImportBatch | undefined) =>
  batch?.status === 'extracting' ? 2000 : false

export function useImportBatches(kind: ImportTarget, clientId?: string) {
  return useQuery({
    queryKey: importKeys.list(kind, clientId),
    queryFn: () => importsApi.list(kind, clientId),
    staleTime: 0,
  })
}

export function useImportBatch(id: string | null) {
  return useQuery({
    queryKey: importKeys.batch(id ?? ''),
    queryFn: () => importsApi.get(id ?? ''),
    enabled: id !== null,
    staleTime: 0,
    refetchInterval: (query) => pollInterval(query.state.data),
  })
}

export function useUploadImport(kind: ImportTarget, clientId?: string) {
  const queryClient = useQueryClient()
  return useMutation<ImportBatch, ApiError, File[]>({
    mutationFn: (files) => importsApi.upload(kind, files, clientId),
    onSuccess: (batch) => {
      queryClient.setQueryData(importKeys.batch(batch.id), batch)
      void queryClient.invalidateQueries({ queryKey: importKeys.list(kind) })
    },
  })
}

export function useImportDocuments() {
  const queryClient = useQueryClient()
  return useMutation<ImportBatch, ApiError, string[]>({
    mutationFn: importsApi.fromDocuments,
    onSuccess: (batch) => {
      queryClient.setQueryData(importKeys.batch(batch.id), batch)
      void queryClient.invalidateQueries({ queryKey: importKeys.list('auto') })
    },
  })
}

export function usePatchImportRecord(batchId: string) {
  const queryClient = useQueryClient()
  return useMutation<ImportRecord, ApiError, { recordId: string; data: RecordChanges }>({
    mutationFn: ({ recordId, data }) => importsApi.patchRecord(batchId, recordId, data),
    onSuccess: (record) =>
      queryClient.setQueryData<ImportBatch>(
        importKeys.batch(batchId),
        (batch) =>
          batch && {
            ...batch,
            records: batch.records.map((entry) => (entry.id === record.id ? record : entry)),
          },
      ),
  })
}

export function useCommitImport(kind: ImportTarget, batchId: string) {
  const queryClient = useQueryClient()
  return useMutation<{ results: CommitResult[]; batch: ImportBatch }, ApiError, CommitInput>({
    mutationFn: (input) => importsApi.commit(batchId, input),
    onSuccess: ({ batch }) => {
      queryClient.setQueryData(importKeys.batch(batch.id), batch)
      void queryClient.invalidateQueries({ queryKey: importKeys.list(kind) })
      for (const target of kind === 'auto' ? Object.values(IMPORT_KINDS) : [IMPORT_KINDS[kind]])
        void queryClient.invalidateQueries({ queryKey: target.listKey })
    },
  })
}

export function useDiscardImport(kind: ImportTarget) {
  const queryClient = useQueryClient()
  return useMutation<void, ApiError, string>({
    mutationFn: importsApi.discard,
    onSuccess: (_, id) => {
      queryClient.removeQueries({ queryKey: importKeys.batch(id) })
      void queryClient.invalidateQueries({ queryKey: importKeys.list(kind) })
    },
  })
}

// Pure helpers for the drawer.

/** Created or skipped: nothing left to choose for it (an edit takes a skipped record up again). */
export const isSettled = (record: ImportRecord) =>
  record.status === 'created' || record.status === 'skipped'

export const isClean = (record: ImportRecord) =>
  !isSettled(record) && !record.duplicate && Object.keys(record.issues).length === 0

/** Matches a record already in Helvetly (not one of the same import), and is not created by this import. */
export const isExisting = (record: ImportRecord) =>
  Boolean(record.duplicate?.id) && record.status !== 'created'

const MATCH_REASONS: ReadonlyMap<string, Parameters<typeof translate>[0]> = new Map([
  ['same name', 'importReasonSameName'],
  ['same VAT number', 'importReasonSameVat'],
  ['same email', 'importReasonSameEmail'],
  ['same SKU', 'importReasonSameSku'],
  ['same document number', 'importReasonSameNumber'],
  ['same date and total', 'importReasonSameDateTotal'],
  ['number already used', 'importReasonNumberUsed'],
  ['same name in this import', 'importReasonSameNameInImport'],
] as const)

/** Why the API matched a record (its English rule), in the reader's language; an unknown rule as sent. */
export const matchReason = (reason: string) => {
  const key = MATCH_REASONS.get(reason)
  return key ? translate(key) : reason
}

/** Rows ticked when the review opens: clean ones; duplicates and rows with issues wait for a look. */
export const defaultSelection = (records: ImportRecord[]) =>
  new Set(records.filter(isClean).map((record) => record.id))

/** How long until an unfinished import is discarded: whole hours, or "soon" under two. */
export function expiryText(expiresAt: string, now = Date.now()) {
  const hours = (Date.parse(expiresAt) - now) / 3_600_000
  return hours < 2
    ? translate('importExpiresSoon')
    : translate('importExpiresIn', { hours: Math.floor(hours) })
}

/** The newest batch worth reopening: still being read, or with records not created yet. */
/** The unfinished batch to offer: of the same client when the import is for one, else of none. */
export const resumable = (batches: ImportSummary[], clientId: string | null = null) =>
  batches.find(
    (batch) =>
      (batch.client_id ?? null) === clientId &&
      (batch.pending > 0 || batch.status === 'extracting'),
  ) ?? null

/** The records of an `auto` import by kind, in the order the review shows them (and a commit creates them). */
export function recordsByKind(records: ImportRecord[]) {
  const order: ImportKind[] = [
    'clients',
    'products',
    'invoices',
    'quotes',
    'engagements',
    'expenses',
  ]
  return order
    .map((kind) => ({ kind, records: records.filter((record) => record.kind === kind) }))
    .filter((group) => group.records.length > 0)
}

/** "5 invoices, 5 clients and 1 engagement": what an `auto` import found, for a summary line. */
export function foundSummary(records: ImportRecord[]) {
  const parts = recordsByKind(records).map(({ kind, records: list }) =>
    translate(importCountMessages[kind], { count: list.length }),
  )
  return new Intl.ListFormat(languageTag, { style: 'long', type: 'conjunction' }).format(parts)
}

const importCountMessages = {
  clients: 'importClientCount',
  products: 'importProductCount',
  invoices: 'importInvoiceCount',
  quotes: 'importQuoteCount',
  engagements: 'importEngagementCount',
  expenses: 'importExpenseCount',
  payroll: 'importPayrollCount',
} as const

/** A summary of committed rows, including those still needing attention. */
export function commitSummary(results: CommitResult[]) {
  const count = (status: CommitResult['status']) =>
    results.filter((result) => result.status === status).length
  const created = count('created')
  const skipped = count('skipped')
  const open = results.length - created - skipped
  const parts = [translate('importCreatedCount', { count: created })]
  if (skipped) parts.push(translate('importSkippedCount', { count: skipped }))
  if (open) parts.push(translate('importAttentionCount', { count: open }))
  return parts.join(', ')
}

/** The records a commit could not create because they collide with existing ones. */
export const conflictsOf = (results: CommitResult[]) =>
  results.flatMap((result) =>
    result.status === 'conflict' && result.conflict
      ? [{ ...result, conflict: result.conflict }]
      : [],
  )

/** Every record's choice when "apply to all" is used: overwrite only where it is allowed. */
export function applyToAll(
  conflicts: { id: string; conflict: ImportConflict }[],
  resolution: Resolution,
): Record<string, Resolution> {
  return Object.fromEntries(
    conflicts.map(({ id, conflict }) => [
      id,
      resolution === 'overwrite' && conflict.can_overwrite ? 'overwrite' : 'skip',
    ]),
  )
}

/** The changed fields as a PATCH body: trimmed, an emptied field cleared with null, a toggle ("Yes"/"No") as a boolean. */
export function recordChanges(
  data: Record<string, ImportValue>,
  values: Record<string, string>,
  toggles: readonly string[] = [],
): RecordChanges {
  const changes: RecordChanges = {}
  for (const [field, raw] of Object.entries(values)) {
    const value = raw.trim()
    if (value === displayValue(data[field])) continue
    if (toggles.includes(field)) changes[field] = value === translate('yes')
    else changes[field] = value === '' ? null : value
  }
  return changes
}

export function displayValue(value: ImportValue | undefined) {
  if (value === undefined) return ''
  if (typeof value === 'boolean') return value ? translate('yes') : translate('no4')
  if (Array.isArray(value)) return translate('importLineCount', { count: value.length })
  return String(value)
}

export type ImportProblem = {
  kind: 'consent' | 'not_configured' | 'plan' | 'file' | 'retry'
  title: string
  message: string
}

/** What went wrong with an upload or a read, for someone who has never heard of an API. */
export function importProblem(error: unknown): ImportProblem {
  // A proxy may refuse a big upload with its own 413 page instead of the API's JSON error.
  if (error instanceof ApiError && error.status === 413 && error.code !== 'payload_too_large')
    return {
      kind: 'file',
      title: translate('theseFilesCannotBeRead'),
      message: translate('theUploadIsTooLargeUpTo25Files'),
    }
  const code = error instanceof ApiError ? error.code : ''
  const message = error instanceof Error ? error.message : ''
  switch (code) {
    case 'ai_consent_required':
      return {
        kind: 'consent',
        title: translate('aiConsentRequiredTitle'),
        message: translate('aiConsentRequiredMessage'),
      }
    case 'ai_unavailable':
      return { kind: 'not_configured', title: translate('aiIsNotAvailableRightNow'), message }
    case 'ai_not_configured':
      return {
        kind: 'not_configured',
        title: translate('noAIModelIsSetUp'),
        message: translate('thisHelvetlyServerHasNoAIModelConfiguredSo'),
      }
    case 'limit_reached':
    case 'plan_required':
    case 'feature_not_in_plan':
      return { kind: 'plan', title: translate('yourPlanDoesNotAllowThis'), message }
    case 'unsupported_file':
    case 'duplicate_file':
    case 'payload_too_large':
    case 'invalid_request':
      return { kind: 'file', title: translate('theseFilesCannotBeRead'), message }
    default:
      return {
        kind: 'retry',
        title: translate('somethingWentWrong'),
        message: message || translate('somethingWentWrongTryAgain'),
      }
  }
}

/** The API's English reasons for a failed file that this app words in the reader's language; others as sent. */
const FILE_ERRORS: Record<string, () => string> = {
  "The AI couldn't read this file, even after a second try. Upload it again to try again.": () =>
    translate('importAiNoAnswer'),
}

/** Why a file failed, in the reader's language when the app knows the reason. */
export function fileErrorText(error: string): string {
  return FILE_ERRORS[error]?.() ?? error
}

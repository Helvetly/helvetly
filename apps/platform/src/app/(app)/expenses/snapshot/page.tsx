'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest, supportsPrivateInvoices } from '@helvetly/ui/lib/private-file-request'
import { useEffect, useState, type FormEvent } from 'react'

import { PrivateExpenseCSV } from '@/components/expenses/private-expense-csv'
import { PrivateKeyBackup } from '@/components/invoices/private-key-backup'
import { PrivateDevicePanel } from '@/components/private-device-panel'
import { PrivateRevisionShare } from '@/components/private-revision-share'
import { PrivateWorkspaceRecipient } from '@/components/private-workspace-recipient'
import { getCsrfToken } from '@/lib/api'
import { deductionCategoryOptions } from '@/lib/deduction-categories'
import { RATE_SOURCES } from '@/lib/expenses'
import { translate } from '@/lib/i18n'
import { PAYMENT_METHODS } from '@/lib/invoices'
import { useCan } from '@/lib/permissions'
import { privateFileUploads, savePrivateFile } from '@/lib/private-file'
import { privateInvoicePreview } from '@/lib/private-invoice-preview'
import { useLoadedSession } from '@/lib/queries'
import { todayIn } from '@/lib/timezone'

export default function Page() {
  const session = useLoadedSession()
  const canRead = useCan('read:expenses')
  if (!privateFileUploads || !session || !canRead) return null
  return (
    <PrivateExpenses
      key={JSON.stringify([session.workspace.id, session.user.id])}
      workspace={session.workspace.id}
      user={session.user.id}
    />
  )
}

type ExpenseAccess = { workspace: string; user: string; deviceKey?: File }

function PrivateExpenses({ workspace, user }: ExpenseAccess) {
  const [fragment, setFragment] = useState('')
  const [deviceKey, setDeviceKey] = useState<File>()
  const [supported, setSupported] = useState<boolean>()
  useEffect(() => {
    const changed = () => setFragment(location.hash)
    changed()
    window.addEventListener('hashchange', changed)
    void supportsPrivateInvoices().then(setSupported)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  if (supported === undefined) return null
  if (!supported) return <p role="alert">{translate('privateInvoiceCryptoUnavailable')}</p>
  return (
    <>
      <PrivateDevicePanel user={user} onUnlock={setDeviceKey} />
      <Draft key={fragment} workspace={workspace} user={user} deviceKey={deviceKey} />
    </>
  )
}

type Revision = { record: string; revision: string }
const migrationMessages = {
  copy: 'expenseMigrationCopy',
  pending: 'expenseMigrationPending',
  complete: 'expenseMigrationComplete',
  unknown: 'expenseMigrationUnknown',
} as const
type ExpenseEntry = Revision & { label: string; deductionYear: string | null }

function ExpenseDirectory({ workspace, user, deviceKey }: ExpenseAccess) {
  const [taxYear, setTaxYear] = useState('')
  const [items, setItems] = useState<ExpenseEntry[]>()
  const [after, setAfter] = useState<Revision | null>(null)
  const [key, setKey] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function load(file: File, cursor: Revision | null) {
    setBusy(true)
    setFailed(false)
    if (!cursor) {
      setItems(undefined)
      setAfter(null)
    }
    try {
      const result = (await privateFileRequest(file, {
        operation: 'listExpenseSnapshotPage',
        user,
        context: { workspace },
        after: cursor,
      })) as { items: ExpenseEntry[]; after: Revision | null }
      setItems((current) => [...(cursor && current ? current : []), ...result.items])
      setAfter(result.after)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const visible = taxYear ? items?.filter((item) => item.deductionYear === taxYear) : items
  return (
    <details>
      <summary>{translate('privateExpenseDirectory')}</summary>
      {deviceKey && key !== deviceKey && (
        <Button
          type="button"
          disabled={busy}
          onClick={() => {
            setKey(deviceKey)
            void load(deviceKey, null)
          }}
        >
          {translate('open')}
        </Button>
      )}
      <label>
        {translate('unlockFile')}
        <Input
          type="file"
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            setKey(file)
            if (file) void load(file, null)
          }}
        />
      </label>
      {items && (
        <label>
          {translate('privateDeduction')} · {translate('taxYear')}
          <Input
            type="number"
            min="2000"
            max="2100"
            value={taxYear}
            onChange={(event) => setTaxYear(event.target.value)}
          />
        </label>
      )}
      {key && /^20\d\d$|^2100$/.test(taxYear) && (
        <Button
          type="button"
          disabled={busy}
          onClick={async (event) => {
            const button = event.currentTarget
            setBusy(true)
            setFailed(false)
            try {
              const archive = await privateFileRequest(key, {
                operation: 'exportDeductionYear',
                user,
                context: { workspace },
                year: taxYear,
              })
              if (button.isConnected) savePrivateFile(archive)
            } catch {
              setFailed(true)
            } finally {
              setBusy(false)
            }
          }}
        >
          {translate('export')} ZIP
        </Button>
      )}
      {visible?.length === 0 && !after && <p>{translate('noExpensesYet')}</p>}
      {visible && (
        <ul>
          {visible.map(({ record, revision, label }) => (
            <li key={record + revision}>
              <a href={'#' + new URLSearchParams({ record, revision })}>
                {label} · {revision}
              </a>
            </li>
          ))}
        </ul>
      )}
      {(after || failed) && key && (
        <Button type="button" disabled={busy} onClick={() => void load(key, after)}>
          {translate(failed ? 'retry' : 'next')}
        </Button>
      )}
      {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
    </details>
  )
}

function Draft({ workspace, user, deviceKey }: ExpenseAccess) {
  const canWrite = useCan('write:expenses')
  const [lineIds, setLineIds] = useState(() => [crypto.randomUUID()])
  const [deduction, setDeduction] = useState(false)
  const [receiptDate, setReceiptDate] = useState('')
  const [hasPaymentDate, setHasPaymentDate] = useState(false)
  const [draftAddress] = useState(() => ({
    record: crypto.randomUUID(),
    revision: crypto.randomUUID(),
  }))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attachments, setAttachments] = useState<{ url: string; name: string }[]>([])
  useEffect(
    () => () => {
      for (const file of attachments) URL.revokeObjectURL(file.url)
    },
    [attachments],
  )
  const [ownRevision, setOwnRevision] = useState<{
    workspace: string
    record: string
    revision: string
  }>()
  const [saved, setSaved] = useState('')
  const [migrationStatus, setMigrationStatus] = useState<keyof typeof migrationMessages>()
  const [approvalTrail, setApprovalTrail] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const selected = values.get('key')
    const key = selected instanceof File && selected.size ? selected : deviceKey
    if (!key?.size) return
    setBusy(true)
    setFailed(false)
    setOwnRevision(undefined)
    setSaved('')
    setMigrationStatus(undefined)
    setApprovalTrail('')
    setAttachments([])
    try {
      const address = new URLSearchParams(window.location.hash.slice(1))
      const record = address.get('record') ?? draftAddress.record
      const revision = address.get('revision') ?? draftAddress.revision
      const context = { workspace, record, revision }
      if (!address.has('record')) {
        if (!canWrite) throw new Error()
        const receipts = values
          .getAll('receipt')
          .filter((file): file is File => file instanceof File && file.name !== '')
        const mode = values.get('amountMode') === 'net' ? 'net' : 'gross'
        const descriptions = values.getAll('description')
        const rates = values.getAll('rate')
        const lines = values.getAll('amount').map((amount, index) => ({
          amount: String(amount),
          description: String(descriptions[index]).trim() || null,
          vat_rate: deduction ? '0' : String(rates[index]),
        }))
        const currency = String(values.get('currency'))
        const baseCurrency = String(values.get('baseCurrency'))
        const paid =
          currency === baseCurrency
            ? undefined
            : String(values.get('paidBaseTotal') || '') || undefined
        const documentDate = values.get('documentDate') || null
        const paidOn = values.get('paidOn') || null
        const rateDate = values.get('rateDate') || (paid ? paidOn || documentDate : null)
        const exchangeRate = currency === baseCurrency ? '1' : String(values.get('exchangeRate'))
        const percent = deduction ? '0' : String(values.get('deductible'))
        const totals = await privateInvoicePreview(
          {
            currency,
            vat_mode: mode === 'net' ? 'exclusive' : 'inclusive',
            discount_percent: '0',
            lines: lines.map(({ description, amount, vat_rate: rate }) => ({
              description: description ?? '',
              quantity: '1',
              unit_price: amount,
              unit: null,
              discount_percent: '0',
              vat_category: Number(rate) > 0 ? 'S' : 'O',
              vat_rate: rate,
              vat_exemption_code: null,
              vat_exemption_reason: null,
            })),
          },
          new AbortController().signal,
          percent,
          exchangeRate,
          paid,
        )
        if (!form.isConnected) return
        const expense = {
          id: record,
          status: 'draft',
          kind: deduction ? 'private' : 'business',
          deduction_category: deduction ? values.get('deductionCategory') : null,
          supplier_name: String(values.get('supplier')).trim() || null,
          currency,
          description: String(values.get('expenseDescription') ?? '').trim() || null,
          reference: String(values.get('reference') ?? '').trim() || null,
          note: String(values.get('note') ?? '').trim() || null,
          due_date: values.get('dueDate') || null,
          document_date: documentDate,
          paid_on: paidOn,
          payment_status: paidOn ? 'paid' : 'unpaid',
          payment_method: paidOn ? values.get('paymentMethod') || null : null,
          exchange_rate_source:
            currency === baseCurrency ? null : paid ? 'paid_amount' : values.get('rateSource'),
          exchange_rate_date: currency === baseCurrency ? null : rateDate,
          exchange_rate: totals.exchange_rate,
          paid_base_total: paid ?? null,
          base: { ...totals.base, currency: baseCurrency },
          amount_mode: mode,
          lines,
          net_total: totals.net_total,
          vat_total: totals.vat_total,
          total: totals.total,
          deductible_percent: percent,
          deductible_vat: totals.deductible_vat,
          input_tax: Number(percent) === 0 ? 'none' : Number(percent) === 100 ? 'full' : 'partial',
          vat_breakdown: totals.vat_breakdown.map(
            ({ rate, taxable_amount, vat_amount }, index) => ({
              rate,
              taxable_amount,
              vat_amount,
              deductible_amount: totals.deductible_amounts?.[index],
            }),
          ),
          receipts_count: receipts.length,
        }
        const remember = () => {
          if (form.isConnected)
            window.history.replaceState(null, '', '#' + new URLSearchParams({ record, revision }))
        }
        try {
          await privateFileRequest(key, {
            operation: 'createExpenseDraft',
            user,
            context,
            expense,
            receipts,
            csrfToken: getCsrfToken(),
          })
        } catch (error) {
          if (await privateFileRequest(key, { operation: 'pendingExpenseDraft', user, context }))
            remember()
          throw error
        }
        remember()
      } else if (
        !address.has('author') &&
        (await privateFileRequest(key, { operation: 'pendingExpenseDraft', user, context }))
      ) {
        if (!form.isConnected) return
        await privateFileRequest(key, {
          operation: 'resumePush',
          user,
          context,
          csrfToken: getCsrfToken(),
        })
      }
      if (!form.isConnected) return
      const author = address.get('author')
      const fingerprint = String(values.get('fingerprint') ?? '').trim()
      if (
        address.has('author') &&
        (!author || address.get('workspace') !== workspace || !/^[a-f0-9]{64}$/i.test(fingerprint))
      )
        throw new Error()
      const result = (await privateFileRequest(key, {
        operation: author ? 'readGrantedExpense' : 'readExpenseSnapshot',
        user,
        context,
        expenseId: record,
        includeFiles: true,
        includeMigrationStatus: !author,
        author,
        expectedFingerprint: author
          ? Uint8Array.from(fingerprint.match(/../g)!, (pair) => parseInt(pair, 16))
          : undefined,
      })) as {
        expense: unknown
        files: File[]
        approvalTrail?: unknown[]
        migrationStatus?: keyof typeof migrationMessages
      }
      if (!form.isConnected) return
      setAttachments(
        result.files.map((file) => ({ url: URL.createObjectURL(file), name: file.name })),
      )
      if (!author) setOwnRevision(context)
      if (result.approvalTrail?.length)
        setApprovalTrail(JSON.stringify(result.approvalTrail, null, 2))
      setSaved(JSON.stringify(result.expense, null, 2))
      setMigrationStatus(result.migrationStatus)
      form.reset()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const existing = new URLSearchParams(window.location.hash.slice(1)).has('record')
  const recipient = (
    <>
      <ExpenseDirectory workspace={workspace} user={user} deviceKey={deviceKey} />
      <PrivateWorkspaceRecipient workspace={workspace} user={user} />
      <PrivateKeyBackup workspace={workspace} user={user} scanInvoices={false} />
    </>
  )
  if (!existing && canWrite && new URLSearchParams(location.search).get('import') === '1')
    return (
      <section>
        <h1>{translate('privateExpenses')}</h1>
        <PrivateExpenseCSV workspace={workspace} user={user} deviceKey={deviceKey} />
      </section>
    )
  if (!existing && !canWrite)
    return (
      <section>
        <h1>{translate('privateExpenses')}</h1>
        <p>{translate('openPrivateExpenseLink')}</p>
        {recipient}
      </section>
    )
  return (
    <>
      <form onSubmit={submit}>
        <h1>{translate('privateExpenses')}</h1>
        <fieldset disabled={busy}>
          {!existing && (
            <>
              <label>
                {translate('expenseKind')}
                <select
                  value={deduction ? 'private' : 'business'}
                  onChange={(event) => setDeduction(event.target.value === 'private')}
                >
                  <option value="business">{translate('kindBusiness')}</option>
                  <option value="private">{translate('privateDeduction')}</option>
                </select>
              </label>
              {deduction && (
                <label>
                  {translate('deductionCategory')}
                  <select name="deductionCategory" defaultValue="" required>
                    <option value="">—</option>
                    {deductionCategoryOptions(undefined).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                {translate('receipt')} (Σ ≤ 750 kB)
                <Input name="receipt" type="file" multiple />
              </label>
              <label>
                {translate('paidOn')}
                <Input
                  name="paidOn"
                  type="date"
                  max={todayIn()}
                  onChange={(event) => setHasPaymentDate(Boolean(event.target.value))}
                />
              </label>
              <label>
                {translate('howItWasPaid')}
                <select name="paymentMethod" disabled={!hasPaymentDate} defaultValue="">
                  <option value="">—</option>
                  {PAYMENT_METHODS.map((method) => (
                    <option key={method.value} value={method.value}>
                      {method.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {translate('receiptDate')}
                <Input
                  name="documentDate"
                  type="date"
                  onChange={(event) => setReceiptDate(event.target.value)}
                />
              </label>
              <label>
                {translate('dueDate')}
                <Input
                  name="dueDate"
                  disabled={deduction}
                  type="date"
                  min={receiptDate || undefined}
                />
              </label>
              <label>
                {translate('description')}
                <Input name="expenseDescription" maxLength={500} />
              </label>
              <label>
                {translate('reference')}
                <Input name="reference" maxLength={100} />
              </label>
              <label>
                {translate('note')}
                <textarea name="note" maxLength={1000} />
              </label>
              <label>
                {translate('supplier')}
                <Input name="supplier" maxLength={200} required />
              </label>
              <label>
                {translate('amount')}
                <select name="amountMode" defaultValue="gross">
                  <option value="gross">{translate('gross')}</option>
                  <option value="net">{translate('net2')}</option>
                </select>
              </label>
              {lineIds.map((id, index) => (
                <div key={id}>
                  <label>
                    {translate('lineDescription', { value1: String(index + 1) })}
                    <Input name="description" maxLength={200} />
                  </label>
                  <label>
                    {translate('amount')}
                    <Input
                      name="amount"
                      required
                      inputMode="decimal"
                      pattern="[0-9]+([.][0-9]{1,2})?"
                    />
                  </label>
                  <label>
                    {translate('vatRate')} (%)
                    <Input
                      name="rate"
                      disabled={deduction}
                      defaultValue="0"
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      required
                    />
                  </label>
                  <Button
                    type="button"
                    disabled={lineIds.length === 1}
                    onClick={() => setLineIds((ids) => ids.filter((value) => value !== id))}
                  >
                    {translate('removeLine', { value1: String(index + 1) })}
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                disabled={lineIds.length >= 20}
                onClick={() => setLineIds((ids) => [...ids, crypto.randomUUID()])}
              >
                {translate('addLine')}
              </Button>
              <label>
                {translate('deductibleShareInPercent')}
                <Input
                  name="deductible"
                  disabled={deduction}
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  defaultValue="0"
                  required
                />
              </label>
              <label>
                {translate('currency')}
                <Input name="currency" required pattern="[A-Z]{3}" defaultValue="CHF" />
              </label>
              <label>
                {translate('expenseBaseCurrency')}
                <Input name="baseCurrency" required pattern="[A-Z]{3}" defaultValue="CHF" />
              </label>
              <label>
                {translate('exchangeRate')}
                <Input
                  name="exchangeRate"
                  required
                  pattern="[0-9]+([.][0-9]{1,6})?"
                  defaultValue="1"
                />
              </label>
              <label>
                {translate('rateDate')}
                <Input name="rateDate" type="date" />
              </label>
              <label>
                {translate('source')}
                <select name="rateSource" defaultValue="manual">
                  {RATE_SOURCES.map((source) => (
                    <option key={source.value} value={source.value}>
                      {source.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {translate('amountPaidBaseCurrency')}
                <Input name="paidBaseTotal" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" />
              </label>
            </>
          )}
          {new URLSearchParams(window.location.hash.slice(1)).has('author') && (
            <label>
              {translate('verifiedSenderFingerprint')}
              <Input name="fingerprint" required pattern="[a-fA-F0-9]{64}" />
            </label>
          )}
          <label>
            {translate(deviceKey ? 'unlockFile' : 'draftCopyUnlock')}
            <Input name="key" type="file" required={!deviceKey} />
          </label>
          <Button type="submit">{translate(existing ? 'details' : 'saveDraft')}</Button>
        </fieldset>
        {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
        {attachments.map((file) => (
          <a key={file.url} href={file.url} download={file.name}>
            {file.name}
          </a>
        ))}
        <output className="block">
          {migrationStatus && translate(migrationMessages[migrationStatus])}
        </output>
        {saved && <pre>{saved}</pre>}
        {approvalTrail && (
          <details>
            <summary>{translate('approvalTrail')}</summary>
            <code className="whitespace-pre-wrap">{approvalTrail}</code>
          </details>
        )}
      </form>
      {ownRevision && canWrite && (
        <PrivateRevisionShare workspace={workspace} user={user} expense={ownRevision} />
      )}
      {recipient}
    </>
  )
}

'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState, type FormEvent } from 'react'

import { CURRENCIES } from '@/components/clients/client-form-model'
import { getCsrfToken } from '@/lib/api'
import { isDeductionCategory } from '@/lib/deduction-categories'
import { translate } from '@/lib/i18n'
import { runPrivateFileBatch } from '@/lib/private-file'
import { privateInvoicePreview } from '@/lib/private-invoice-preview'

type Row = { row: number; values: Record<string, string>; errors: string[] }
type Inventory = { source: string; rows: Row[] }
type Address = { record: string; revision: string; exists: boolean }

const currencies = new Set(CURRENCIES.map(({ code }) => code))

function checkRow({ values: v, errors }: Row, base: string) {
  const currency = v.currency || base
  const country = v.supplier_country
  const deduction = v.private_deduction === 'true'
  const localVAT = country === 'CH' || country === 'LI'
  const rates =
    v.document_date && v.document_date < '2024-01-01' ? [0, 2.5, 3.7, 7.7] : [0, 2.6, 3.8, 8.1]
  return [
    ...errors,
    ...(!currencies.has(currency) ? ['currency'] : []),
    ...(v.charged_currency && !currencies.has(v.charged_currency) ? ['charged_currency'] : []),
    ...(currency !== base && v.charged_currency !== base && !v.exchange_rate
      ? ['exchange_rate']
      : []),
    ...(deduction && !isDeductionCategory(v.deduction_category ?? '')
      ? ['deduction_category']
      : []),
    ...(v.reverse_charge === 'true' && (!country || localVAT || deduction)
      ? ['reverse_charge']
      : []),
    ...(localVAT && !rates.includes(Number(v.vat_rate || '0')) ? ['vat_rate'] : []),
    ...(localVAT && !rates.includes(Number(v.vat_rate_2 || '0')) ? ['vat_rate_2'] : []),
  ]
}

async function prepareExpense(v: Row['values'], base: string) {
  const currency = v.currency || base
  const deduction = v.private_deduction === 'true'
  const deductible = deduction ? '0' : '100'
  const paidBaseTotal =
    currency !== base && v.charged_currency === base ? v.charged_amount : undefined
  const lines = [
    { amount: v.amount!, vat_rate: deduction ? '0' : v.vat_rate || '0' },
    ...(v.amount_2
      ? [{ amount: v.amount_2, vat_rate: deduction ? '0' : v.vat_rate_2 || '0' }]
      : []),
  ]
  const totals = await privateInvoicePreview(
    {
      currency,
      vat_mode: 'inclusive',
      discount_percent: '0',
      lines: lines.map(({ amount, vat_rate }) => ({
        description: '',
        quantity: '1',
        unit: null,
        unit_price: amount,
        discount_percent: '0',
        vat_category: Number(vat_rate) > 0 ? 'S' : 'O',
        vat_rate,
        vat_exemption_code: null,
        vat_exemption_reason: null,
      })),
    },
    new AbortController().signal,
    deductible,
    currency === base || paidBaseTotal ? '1' : v.exchange_rate,
    paidBaseTotal,
  )
  if (!totals.base) throw new Error('Invalid expense totals')
  return {
    status: 'draft',
    source: 'import',
    kind: deduction ? 'private' : 'business',
    deduction_category: v.deduction_category || null,
    supplier_name: v.supplier_name || null,
    supplier_vat_number: v.supplier_vat_number || null,
    supplier_country: v.supplier_country || null,
    reference: v.reference || null,
    description: v.description || null,
    note: v.note || null,
    category_name: deduction ? null : v.category || null,
    charged_amount: v.charged_amount || null,
    charged_currency: v.charged_currency || null,
    reverse_charge: v.reverse_charge === 'true',
    currency,
    amount_mode: 'gross',
    document_date: v.document_date || null,
    due_date: v.due_date || null,
    payment_status: 'unpaid',
    exchange_rate_source: currency === base ? null : paidBaseTotal ? 'paid_amount' : 'manual',
    exchange_rate_date: currency === base ? null : v.document_date || null,
    exchange_rate: totals.exchange_rate,
    base: { ...totals.base, currency: base },
    net_total: totals.net_total,
    vat_total: totals.vat_total,
    total: totals.total,
    deductible_vat: totals.deductible_vat,
    input_tax: deduction ? 'none' : 'full',
    deductible_percent: deductible,
    lines: lines.map((line, index) => ({
      ...line,
      description: null,
      deductible_amount: totals.deductible_amounts?.[index],
    })),
    vat_breakdown: totals.vat_breakdown,
    receipts_count: 0,
  }
}

export function PrivateExpenseCSV({
  workspace,
  user,
  deviceKey,
}: {
  workspace: string
  user: string
  deviceKey?: File
}) {
  const [selectedKey, setSelectedKey] = useState<File>()
  const key = selectedKey ?? deviceKey
  const [base, setBase] = useState('CHF')
  const [reviewed, setReviewed] = useState<{ inventory: Inventory; key: File }>()
  const inventory = reviewed && reviewed.key === key ? reviewed.inventory : undefined
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set())
  const [results, setResults] = useState<Record<number, Address | 'failed'>>({})
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const approved =
    inventory?.rows.filter(
      (row) =>
        selected.has(row.row) &&
        !checkRow(row, base).length &&
        (!results[row.row] || results[row.row] === 'failed'),
    ) ?? []

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || key?.size !== 32) return
    const file = new FormData(event.currentTarget).get('csv')
    if (!(file instanceof File) || !file.size) return
    setBusy(true)
    setFailed(false)
    setReviewed(undefined)
    setSelected(new Set())
    setResults({})
    try {
      const parsed = (await privateFileRequest(key, {
        operation: 'readExpenseCSV',
        file,
      })) as Inventory
      setReviewed({ inventory: parsed, key })
      setSelected(
        new Set(parsed.rows.filter((row) => !checkRow(row, base).length).map((row) => row.row)),
      )
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  async function save(button: HTMLButtonElement) {
    if (busy || key?.size !== 32 || !inventory || !currencies.has(base)) return
    setBusy(true)
    try {
      await runPrivateFileBatch(approved, async (row) => {
        if (!button.isConnected) return false
        try {
          const expense = await prepareExpense(row.values, base)
          const result = (await privateFileRequest(key, {
            operation: 'importExpenseCSVRow',
            context: { workspace },
            user,
            source: inventory.source,
            row: row.row,
            expense,
            csrfToken: getCsrfToken(),
          })) as Address
          setResults((previous) => ({ ...previous, [row.row]: result }))
        } catch {
          setResults((previous) => ({ ...previous, [row.row]: 'failed' }))
        }
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <details open>
      <summary>{translate('privateExpenseCSV')}</summary>
      <p>{translate('privateExpenseCSVHelp')}</p>
      <form onSubmit={(event) => void review(event)}>
        <fieldset className="grid gap-2" disabled={busy}>
          <label>
            {translate('unlockFile')}
            <Input
              type="file"
              required={!deviceKey}
              onChange={(event) => {
                setSelectedKey(event.target.files?.[0])
                setReviewed(undefined)
              }}
            />
          </label>
          <label>
            {translate('privateExpenseCSVBaseCurrency')}
            <Input
              name="baseCurrency"
              required
              pattern="[A-Z]{3}"
              value={base}
              onChange={(event) => setBase(event.target.value.toUpperCase())}
            />
          </label>
          <label htmlFor="private-expense-csv-file">
            CSV
            <Input
              id="private-expense-csv-file"
              type="file"
              name="csv"
              required
              onChange={() => setReviewed(undefined)}
              accept=".csv,.tsv,text/csv,text/tab-separated-values"
            />
          </label>
          <Button type="submit" disabled={key?.size !== 32}>
            {translate('privateExpenseCSVReview')}
          </Button>
        </fieldset>
      </form>
      {failed && <p role="alert">{translate('privateExpenseCSVInvalid')}</p>}
      {inventory && (
        <fieldset disabled={busy}>
          <ul>
            {inventory.rows.map((row) => {
              const errors = checkRow(row, base)
              const result = results[row.row]
              return (
                <li key={row.row} className="flex flex-wrap items-start gap-2">
                  <label>
                    <input
                      type="checkbox"
                      className="me-1"
                      checked={selected.has(row.row) && !errors.length}
                      disabled={Boolean(errors.length || (result && result !== 'failed'))}
                      onChange={(event) => {
                        const checked = event.target.checked
                        setSelected((previous) => {
                          const next = new Set(previous)
                          if (checked) next.add(row.row)
                          else next.delete(row.row)
                          return next
                        })
                      }}
                    />
                    {translate('privateExpenseCSVRow', { row: row.row })} ·{' '}
                    {row.values.supplier_name} · {row.values.amount}
                    {row.values.amount_2 ? ' + ' + row.values.amount_2 : ''}{' '}
                    {row.values.currency || base}
                  </label>
                  <details>
                    <summary>{translate('details')}</summary>
                    <dl>
                      {Object.entries(row.values)
                        .filter(([, value]) => value)
                        .map(([field, value]) => (
                          <div key={field} className="flex gap-2">
                            <dt>{field}</dt>
                            <dd className="break-words whitespace-pre-wrap">{value}</dd>
                          </div>
                        ))}
                    </dl>
                  </details>
                  {errors.length > 0 && (
                    <span>
                      {translate('privateExpenseCSVRowError', { fields: errors.join(', ') })}
                    </span>
                  )}
                  {result === 'failed' && <span role="alert">{translate('draftCopyFailed')}</span>}
                  {result && result !== 'failed' && (
                    <a
                      className="underline"
                      href={
                        '#' +
                        new URLSearchParams({ record: result.record, revision: result.revision })
                      }
                    >
                      {translate(
                        result.exists ? 'privateExpenseCSVExisting' : 'privateExpenseCSVSaved',
                      )}
                    </a>
                  )}
                </li>
              )
            })}
          </ul>
          <Button
            type="button"
            disabled={!approved.length || !currencies.has(base)}
            onClick={(event) => void save(event.currentTarget)}
          >
            {translate('privateExpenseCSVSave')}
          </Button>
        </fieldset>
      )}
    </details>
  )
}

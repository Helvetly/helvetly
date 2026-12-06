'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { LanguageSelect } from '@helvetly/ui/components/language-select'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState, type FormEvent } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import {
  DOC_LANGUAGES,
  type DocLanguage,
  type LineInput,
  type Party,
  type VatMode,
} from '@/lib/invoices'
import { useCan } from '@/lib/permissions'
import { privateInvoicePreview } from '@/lib/private-invoice-preview'

import { ServiceField } from './date-fields'
import { VAT_CHOICES } from './editor-model'

export function PrivateNewDraft({
  workspace,
  user,
  deviceKey,
  onCreated,
}: {
  workspace: string
  user: string
  deviceKey?: File
  onCreated: (id: string) => void
}) {
  const canReadSettings = useCan('read:invoice-settings')
  const [lineIds, setLineIds] = useState(() => [crypto.randomUUID()])
  const [vatMode, setVatMode] = useState<VatMode>('exclusive')
  const [language, setLanguage] = useState<DocLanguage>('en')
  const [[serviceStart, serviceEnd], setServiceDates] = useState(['', ''])
  const [issueDate, setIssueDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [context] = useState(() => ({
    workspace,
    record: crypto.randomUUID(),
    revision: crypto.randomUUID(),
  }))

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values = new FormData(event.currentTarget)
    const selected = values.get('key')
    const file = selected instanceof File && selected.size ? selected : deviceKey
    if (!file?.size) return
    setBusy(true)
    setFailed(false)
    try {
      const currency = String(values.get('currency')).toUpperCase()
      const discount = String(values.get('discount'))
      const lines = lineIds.map((id): LineInput => {
        const rate = vatMode === 'none' ? '0' : String(values.get(`rate-${id}`))
        return {
          description: String(values.get(`description-${id}`)),
          quantity: String(values.get(`quantity-${id}`)),
          unit_price: String(values.get(`price-${id}`)),
          unit: null,
          discount_percent: String(values.get(`discount-${id}`)),
          vat_category: vatMode === 'none' ? 'O' : Number(rate) === 0 ? 'Z' : 'S',
          vat_rate: rate,
          vat_exemption_code: null,
          vat_exemption_reason: null,
        }
      })
      const totals = await privateInvoicePreview(
        { lines, discount_percent: discount, currency, vat_mode: vatMode },
        new AbortController().signal,
      )
      function party(side: 'seller' | 'buyer'): Party | null {
        const field = (name: string) => String(values.get(side + '-' + name) ?? '').trim()
        const result = {
          name: field('name'),
          street: field('street'),
          street_number: field('street_number'),
          apt: null,
          zip: field('zip'),
          city: field('city'),
          country: field('country'),
          vat_number: field('vat_number') || null,
          email: field('email') || null,
        }
        return Object.values(result).some(Boolean) ? result : null
      }
      const invoice = {
        ...totals,
        seller: party('seller'),
        buyer: party('buyer'),
        service_date: serviceStart || null,
        service_date_end: serviceEnd || null,
        language,
        issue_date: issueDate,
        due_date: String(values.get('due_date') ?? ''),
        currency,
        id: context.record,
        kind: 'invoice',
        status: 'draft',
        vat_mode: vatMode,
        lines: lines.map((line, i) => ({ ...line, ...totals.lines[i], id: lineIds[i] })),
        prepayments: [],
        discount_percent: discount,
      }
      const saved = canReadSettings
        ? localStorage.getItem(JSON.stringify(['helvetly.private-invoice-text', workspace, user]))
        : null
      await privateFileRequest(file, {
        operation: 'createInvoiceDraft',
        applyPrivateText: canReadSettings,
        checkpoint: saved ? JSON.parse(saved) : null,
        context,
        invoiceId: context.record,
        user,
        invoice,
        csrfToken: getCsrfToken(),
      })
      onCreated(context.record)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details>
      <summary>{translate('newInvoice')}</summary>
      <form onSubmit={save}>
        <fieldset disabled={busy}>
          {(['buyer', 'seller'] as const).map((side) => (
            <fieldset key={side}>
              <legend>{translate(side === 'buyer' ? 'billTo' : 'billedBy')}</legend>
              <label>
                {translate('name')}
                <Input name={side + '-name'} />
              </label>
              <label>
                {translate('street')}
                <Input name={side + '-street'} />
              </label>
              <label>
                {translate('number')}
                <Input name={side + '-street_number'} />
              </label>
              <label>
                {translate('postcode')}
                <Input name={side + '-zip'} />
              </label>
              <label>
                {translate('city')}
                <Input name={side + '-city'} />
              </label>
              <label>
                {translate('country')}
                <Input name={side + '-country'} placeholder="CH" pattern="[A-Z]{2}" />
              </label>
              <label>
                {translate('vatNumber')}
                <Input name={side + '-vat_number'} />
              </label>
              <label>
                {translate('email')}
                <Input name={side + '-email'} type="email" />
              </label>
            </fieldset>
          ))}
          <LanguageSelect
            value={language}
            languages={DOC_LANGUAGES}
            label={translate('documentLanguage')}
            placeholder={translate('documentLanguage')}
            onChange={setLanguage}
          />
          <label>
            {translate('issueDate')}
            <Input
              name="issue_date"
              type="date"
              value={issueDate}
              onChange={(event) => setIssueDate(event.target.value)}
            />
          </label>
          <ServiceField
            id="private-invoice-service"
            start={serviceStart}
            end={serviceEnd}
            onChange={(start, end) => setServiceDates([start, end])}
          />
          <label>
            {translate('dueDate')}
            <Input name="due_date" type="date" min={issueDate || undefined} />
          </label>
          <label>
            {translate('currency')}
            <Input required name="currency" pattern="[A-Z]{3}" defaultValue="CHF" />
          </label>
          <label>
            {translate('vat')}
            <select
              name="vatMode"
              value={vatMode}
              onChange={(event) =>
                setVatMode(VAT_CHOICES.find((option) => option.value === event.target.value)!.value)
              }
            >
              {VAT_CHOICES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {lineIds.map((id, index) => (
            <div key={id}>
              <label>
                {translate('description')}
                <Input required name={`description-${id}`} maxLength={2000} />
              </label>
              <label>
                {translate('quantity')}
                <Input required name={`quantity-${id}`} inputMode="decimal" defaultValue="1" />
              </label>
              <label>
                {translate('discount4')}
                <Input
                  name={`discount-${id}`}
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  defaultValue="0"
                  required
                />
              </label>
              <label>
                {translate('unitPrice')}
                <Input required name={`price-${id}`} inputMode="decimal" />
              </label>
              <label>
                {translate('vatRate')}
                <Input
                  disabled={vatMode === 'none'}
                  required
                  name={`rate-${id}`}
                  inputMode="decimal"
                  defaultValue="0"
                />
              </label>
              <Button
                type="button"
                disabled={lineIds.length === 1}
                onClick={() => setLineIds((ids) => ids.filter((item) => item !== id))}
              >
                {translate('removeLine', { value1: String(index + 1) })}
              </Button>
            </div>
          ))}
          <Button
            type="button"
            disabled={lineIds.length >= 200}
            onClick={() => setLineIds((ids) => [...ids, crypto.randomUUID()])}
          >
            {translate('addLine')}
          </Button>
          <label>
            {translate('importInvoiceDiscount')}
            <Input
              name="discount"
              type="number"
              min="0"
              max="100"
              step="0.01"
              defaultValue="0"
              required
            />
          </label>
          <label>
            {translate(deviceKey ? 'unlockFile' : 'draftCopyUnlock')}
            <Input required={!deviceKey} name="key" type="file" />
          </label>
          <Button type="submit">{translate('saveDraft')}</Button>
        </fieldset>
        {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
      </form>
    </details>
  )
}

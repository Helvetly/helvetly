'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState, type FormEvent } from 'react'

import { getCsrfToken } from '@/lib/api'
import { useCan } from '@/lib/permissions'
import { translate } from '@/lib/i18n'
import type { LineInput, Party } from '@/lib/invoices'
import { privateInvoicePreview } from '@/lib/private-invoice-preview'

export function PrivateNewDraft({ workspace, user, onCreated }: { workspace: string; user: string; onCreated: (id: string) => void }) {
  const canReadSettings = useCan('read:invoice-settings')
  const [lineIds, setLineIds] = useState(() => [crypto.randomUUID()])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [context] = useState(() => ({ workspace, record: crypto.randomUUID(), revision: crypto.randomUUID() }))

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const values = new FormData(event.currentTarget)
    const file = values.get('key')
    if (!(file instanceof File)) return
    setBusy(true)
    setFailed(false)
    try {
      const currency = String(values.get('currency')).toUpperCase()
      const lines = lineIds.map((id): LineInput => {
        const rate = String(values.get(`rate-${id}`))
        return {
          description: String(values.get(`description-${id}`)),
          quantity: String(values.get(`quantity-${id}`)),
          unit_price: String(values.get(`price-${id}`)),
          unit: null, discount_percent: '0',
          vat_category: Number(rate) === 0 ? 'Z' : 'S', vat_rate: rate,
          vat_exemption_code: null, vat_exemption_reason: null,
        }
      })
      const totals = await privateInvoicePreview({ lines, discount_percent: '0', currency, vat_mode: 'exclusive' }, new AbortController().signal)
      const buyerField = (name: string) => String(values.get(name) ?? '').trim()
      const buyer: Party = {
        name: buyerField('buyerName'), street: buyerField('street'), street_number: buyerField('street_number'),
        apt: null, zip: buyerField('zip'), city: buyerField('city'), country: buyerField('country'),
        vat_number: buyerField('vat_number') || null, email: buyerField('email') || null,
      }
      const invoice = {
        ...totals, buyer: Object.values(buyer).some(Boolean) ? buyer : null, currency, id: context.record, kind: 'invoice', status: 'draft', vat_mode: 'exclusive',
        lines: lines.map((line, i) => ({ ...line, ...totals.lines[i], id: lineIds[i] })), prepayments: [], discount_percent: '0',
      }
      const saved = canReadSettings ? localStorage.getItem(JSON.stringify(['helvetly.private-invoice-text', workspace, user])) : null
      await privateFileRequest(file, { operation: 'createInvoiceDraft', applyPrivateText: canReadSettings, checkpoint: saved ? JSON.parse(saved) : null, context, invoiceId: context.record, user, invoice, csrfToken: getCsrfToken() })
      onCreated(context.record)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return <details>
    <summary>{translate('newInvoice')}</summary>
    <form onSubmit={save}>
      <fieldset disabled={busy}>
        <fieldset>
          <legend>{translate('billTo')}</legend>
          <label>{translate('name')}<Input name="buyerName" /></label>
          <label>{translate('street')}<Input name="street" /></label>
          <label>{translate('number')}<Input name="street_number" /></label>
          <label>{translate('postcode')}<Input name="zip" /></label>
          <label>{translate('city')}<Input name="city" /></label>
          <label>{translate('country')}<Input name="country" placeholder="CH" pattern="[A-Z]{2}" /></label>
          <label>{translate('vatNumber')}<Input name="vat_number" /></label>
          <label>{translate('email')}<Input name="email" type="email" /></label>
        </fieldset>
        <label>{translate('currency')}<Input required name="currency" pattern="[A-Z]{3}" defaultValue="CHF" /></label>
        {lineIds.map((id, index) => <div key={id}>
          <label>{translate('description')}<Input required name={`description-${id}`} maxLength={2000} /></label>
          <label>{translate('quantity')}<Input required name={`quantity-${id}`} inputMode="decimal" defaultValue="1" /></label>
          <label>{translate('unitPrice')}<Input required name={`price-${id}`} inputMode="decimal" /></label>
          <label>{translate('vatRate')}<Input required name={`rate-${id}`} inputMode="decimal" defaultValue="0" /></label>
          <Button type="button" disabled={lineIds.length === 1}
            onClick={() => setLineIds((ids) => ids.filter((item) => item !== id))}>{translate('removeLine', { value1: String(index + 1) })}</Button>
        </div>)}
        <Button type="button" disabled={lineIds.length >= 200}
          onClick={() => setLineIds((ids) => [...ids, crypto.randomUUID()])}>{translate('addLine')}</Button>
        <label>{translate('draftCopyUnlock')}<Input required name="key" type="file" /></label>
        <Button type="submit">{translate('saveDraft')}</Button>
      </fieldset>
      {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
    </form>
  </details>
}

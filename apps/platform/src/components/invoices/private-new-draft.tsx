'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { useState, type FormEvent } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import type { LineInput } from '@/lib/invoices'
import { privateInvoicePreview } from '@/lib/private-invoice-preview'

export function PrivateNewDraft({ workspace, user, onCreated }: { workspace: string; user: string; onCreated: (id: string) => void }) {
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
      const line: LineInput = {
        description: String(values.get('description')), quantity: String(values.get('quantity')),
        unit_price: String(values.get('price')), unit: null, discount_percent: '0',
        vat_category: Number(values.get('rate')) === 0 ? 'Z' : 'S', vat_rate: String(values.get('rate')),
        vat_exemption_code: null, vat_exemption_reason: null,
      }
      const totals = await privateInvoicePreview({ lines: [line], discount_percent: '0', currency, vat_mode: 'exclusive' }, new AbortController().signal)
      const invoice = {
        ...totals, currency, id: context.record, kind: 'invoice', status: 'draft', vat_mode: 'exclusive',
        lines: [{ ...line, ...totals.lines[0], id: crypto.randomUUID() }], prepayments: [], discount_percent: '0',
      }
      await privateFileRequest(file, { operation: 'createInvoiceDraft', context, invoiceId: context.record, user, invoice, csrfToken: getCsrfToken() })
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
        <label>{translate('description')}<Input required name="description" maxLength={2000} /></label>
        <label>{translate('quantity')}<Input required name="quantity" inputMode="decimal" defaultValue="1" /></label>
        <label>{translate('unitPrice')}<Input required name="price" inputMode="decimal" /></label>
        <label>{translate('currency')}<Input required name="currency" pattern="[A-Z]{3}" defaultValue="CHF" /></label>
        <label>{translate('vatRate')}<Input required name="rate" inputMode="decimal" defaultValue="0" /></label>
        <label>{translate('draftCopyUnlock')}<Input required name="key" type="file" /></label>
        <Button type="submit">{translate('saveDraft')}</Button>
      </fieldset>
      {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
    </form>
  </details>
}

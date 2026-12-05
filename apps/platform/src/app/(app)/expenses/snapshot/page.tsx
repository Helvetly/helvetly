'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { privateFileRequest, supportsPrivateInvoices } from '@helvetly/ui/lib/private-file-request'
import { useEffect, useState, type FormEvent } from 'react'
import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import { privateInvoicePreview } from '@/lib/private-invoice-preview'
import { privateFileUploads } from '@/lib/private-file'
import { useLoadedSession } from '@/lib/queries'

export default function Page() {
  const session = useLoadedSession()
  const canRead = useCan('read:expenses')
  if (!privateFileUploads || !session || !canRead) return null
  return <Draft key={JSON.stringify([session.workspace.id, session.user.id])} workspace={session.workspace.id} user={session.user.id} />
}

function Draft({ workspace, user }: { workspace: string; user: string }) {
  const canWrite = useCan('write:expenses')
  const [supported, setSupported] = useState<boolean>()
  const [draftAddress] = useState(() => ({ record: crypto.randomUUID(), revision: crypto.randomUUID() }))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attachments, setAttachments] = useState<{ url: string; name: string }[]>([])
  useEffect(() => () => { for (const file of attachments) URL.revokeObjectURL(file.url) }, [attachments])
  const [saved, setSaved] = useState('')
  useEffect(() => { void supportsPrivateInvoices().then(setSupported) }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = new FormData(form)
    const key = values.get('key')
    if (!(key instanceof File) || !key.size) return
    setBusy(true)
    setFailed(false)
    setSaved('')
    setAttachments([])
    try {
      const address = new URLSearchParams(window.location.hash.slice(1))
      const record = address.get('record') ?? draftAddress.record
      const revision = address.get('revision') ?? draftAddress.revision
      const context = { workspace, record, revision }
      if (!address.has('record')) {
        if (!canWrite) throw new Error()
        const receipts = values.getAll('receipt').filter((file): file is File => file instanceof File && file.name !== '')
        const mode = values.get('amountMode') === 'net' ? 'net' : 'gross'
        const amount = String(values.get('amount'))
        const rate = String(values.get('rate'))
        const description = String(values.get('description'))
        const currency = String(values.get('currency'))
        const totals = await privateInvoicePreview({
          currency, vat_mode: mode === 'net' ? 'exclusive' : 'inclusive', discount_percent: '0',
          lines: [{ description, quantity: '1', unit_price: amount, unit: null, discount_percent: '0',
            vat_category: Number(rate) > 0 ? 'S' : 'O', vat_rate: rate,
            vat_exemption_code: null, vat_exemption_reason: null }],
        }, new AbortController().signal)
        const expense = {
          id: record, status: 'draft', supplier_name: values.get('supplier'), currency,
          amount_mode: mode, lines: [{ description, amount, vat_rate: rate }],
          net_total: totals.net_total, vat_total: totals.vat_total, total: totals.total,
          receipts_count: receipts.length,
        }
        const remember = () => window.history.replaceState(null, '', '#' + new URLSearchParams({ record, revision }))
        try {
          await privateFileRequest(key, { operation: 'createExpenseDraft', user, context, expense, receipts, csrfToken: getCsrfToken() })
        } catch (error) {
          if (await privateFileRequest(key, { operation: 'pendingExpenseDraft', user, context })) remember()
          throw error
        }
        remember()
      } else if (await privateFileRequest(key, { operation: 'pendingExpenseDraft', user, context })) {
        await privateFileRequest(key, { operation: 'resumePush', user, context, csrfToken: getCsrfToken() })
      }
      const result = await privateFileRequest(key, {
        operation: 'readExpense', user, context, expenseId: record, includeFiles: true,
      }) as { expense: unknown; files: File[] }
      setAttachments(result.files.map(file => ({ url: URL.createObjectURL(file), name: file.name })))
      setSaved(JSON.stringify(result.expense, null, 2))
      form.reset()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (supported === undefined) return null
  if (!supported) return <p role="alert">{translate('privateInvoiceCryptoUnavailable')}</p>
  const existing = new URLSearchParams(window.location.hash.slice(1)).has('record')
  if (!existing && !canWrite) return null
  return <form onSubmit={submit}>
    <h1>{translate('privateExpenses')}</h1>
    <fieldset disabled={busy}>
      {!existing && <>
        <label>{translate('receipt')} (Σ ≤ 750 kB)<Input name="receipt" type="file" multiple /></label>
        <label>{translate('supplier')}<Input name="supplier" required /></label>
        <label>{translate('description')}<Input name="description" /></label>
        <label>{translate('amount')}<select name="amountMode" defaultValue="gross">
          <option value="gross">{translate('gross')}</option>
          <option value="net">{translate('net2')}</option>
        </select></label>
        <label>{translate('amount')}<Input name="amount" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" /></label>
        <label>{translate('vatRate')} (%)<Input name="rate" defaultValue="0" type="number" min="0" max="100" step="0.01" required /></label>
        <label>{translate('currency')}<Input name="currency" required pattern="[A-Z]{3}" defaultValue="CHF" /></label>
      </>}
      <label>{translate('draftCopyUnlock')}<Input name="key" type="file" required /></label>
      <Button type="submit">{translate(existing ? 'details' : 'saveDraft')}</Button>
    </fieldset>
    {failed && <p role="alert">{translate('draftCopyFailed')}</p>}
    {attachments.map(file => <a key={file.url} href={file.url} download={file.name}>{file.name}</a>)}
    {saved && <pre>{saved}</pre>}
  </form>
}

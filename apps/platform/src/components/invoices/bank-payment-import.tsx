'use client'

import { Button } from '@helvetly/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { Input } from '@helvetly/ui/components/input'
import { useState } from 'react'

import { errorMessage, request } from '@/lib/api'
import { translate } from '@/lib/i18n'

const statusKeys = {
  paid: 'bankPaymentPaid',
  partially_paid: 'bankPaymentPartial',
  overpaid: 'bankPaymentOverpaid',
  duplicate: 'bankPaymentDuplicate',
  unmatched: 'bankPaymentUnmatched',
  ambiguous: 'bankPaymentAmbiguous',
  closed_period: 'bankPaymentClosed',
  future_date: 'bankPaymentFuture',
} as const

type Result = {
  status: keyof typeof statusKeys
  invoice_id?: string
  transaction: {
    amount: string
    currency: string
    booking_date: string
    reference: string
    remittance: string
    bank_id: string
  }
}

export function BankPaymentImport({
  open,
  onClose,
  onImport,
}: {
  open: boolean
  onClose: () => void
  onImport: () => void
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<(Result & { rowKey: string })[] | null>(null)

  async function submit(file: File) {
    setPending(true)
    setError(null)
    setResults(null)
    try {
      const result = await request<{ data: Result[] }>('/invoices/bank-payments', {
        method: 'POST',
        json: { xml: await file.text() },
      })
      setResults(result.data.map((row) => ({ ...row, rowKey: crypto.randomUUID() })))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPending(false)
      onImport()
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose()
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{translate('importBankPayments')}</DialogTitle>
          <DialogDescription>{translate('importBankPaymentsDescription')}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const file = new FormData(event.currentTarget).get('statement')
            if (file instanceof File && file.size > 0 && !pending) void submit(file)
          }}
          className="grid gap-3"
        >
          <Input
            name="statement"
            type="file"
            accept=".xml,application/xml,text/xml"
            required
            aria-label={translate('bankPaymentFile')}
            disabled={pending}
          />
          <Button type="submit" disabled={pending} className="justify-self-end">
            {translate(pending ? 'importing' : 'import')}
          </Button>
        </form>
        {error && (
          <p role="alert" className="text-body-sm text-destructive">
            {error}
          </p>
        )}
        {results &&
          (results.length === 0 ? (
            <output className="text-body-sm">{translate('bankPaymentNoCredits')}</output>
          ) : (
            <ul
              aria-label={translate('bankPaymentResults')}
              className="max-h-60 divide-y overflow-y-auto text-body-sm"
            >
              {results.map(({ status, transaction: t, rowKey }) => (
                <li key={rowKey} className="grid gap-0.5 py-2">
                  <span className="font-medium">
                    {t.currency} {t.amount} · {translate(statusKeys[status])}
                  </span>
                  <span className="break-all text-muted-foreground">
                    {[t.booking_date, t.reference || t.remittance || t.bank_id]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          ))}
      </DialogContent>
    </Dialog>
  )
}

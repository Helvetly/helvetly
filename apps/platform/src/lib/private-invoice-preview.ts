import { fromCents, toCents, type Invoice, type InvoiceInput, type Totals } from './invoices'

type Calculation = {
  ExchangeRate?: string
  Base?: { total: string; vat_total: string; net_total: string; deductible_vat: string }
  Shares?: string[]
  DeductibleVAT?: string
  Amounts: string[]
  Subtotal: string
  DiscountAmount: string
  NetTotal: string
  Breakdown: Totals['vat_breakdown']
  VATTotal: string
  Total: string
  RoundingAmount: string
}

export async function privateInvoicePreview(
  input: Partial<InvoiceInput>,
  signal: AbortSignal,
  deductiblePercent?: string,
  exchangeRate = '1',
  paidBaseTotal?: string,
) {
  signal.throwIfAborted()
  const worker = new Worker('/private-invoice-preview/worker.js')
  const channel = new MessageChannel()
  const listeners = new AbortController()
  const options = { once: true, signal: listeners.signal }
  const result = new Promise<Calculation>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), options)
    worker.addEventListener('error', reject, options)
    channel.port1.addEventListener('messageerror', reject, options)
    channel.port1.addEventListener(
      'message',
      ({ data }) => {
        if (data) resolve(data)
        else reject(new Error('Invalid invoice calculation'))
      },
      options,
    )
    channel.port1.start()
  })
  try {
    worker.postMessage(
      {
        deductible_percent: deductiblePercent,
        exchange_rate: exchangeRate,
        paid_base_total: paidBaseTotal,
        currency: input.currency,
        vat_mode: input.vat_mode,
        discount_percent: input.discount_percent,
        lines: input.lines?.map(
          ({ quantity, unit_price, discount_percent, vat_category, vat_rate }) => ({
            quantity,
            unit_price,
            discount_percent,
            vat_category,
            vat_rate,
          }),
        ),
      },
      [channel.port2],
    )
    const t = await result
    return {
      exchange_rate: t.ExchangeRate,
      base: t.Base,
      deductible_vat: t.DeductibleVAT,
      deductible_amounts: t.Shares,
      subtotal: t.Subtotal,
      discount_amount: t.DiscountAmount,
      net_total: t.NetTotal,
      vat_breakdown: t.Breakdown,
      vat_total: t.VATTotal,
      total: t.Total,
      rounding_amount: t.RoundingAmount,
      payable_total: fromCents(toCents(t.Total) + toCents(t.RoundingAmount)),
      lines: t.Amounts.map((amount, i) => ({ amount, position: i + 1 })),
    }
  } finally {
    listeners.abort()
    channel.port1.close()
    worker.terminate()
  }
}

export async function privateDraftPDF(invoice: Invoice) {
  const worker = new Worker('/private-invoice-preview/worker.js?pdf')
  const channel = new MessageChannel()
  try {
    return await new Promise<File>((resolve, reject) => {
      worker.addEventListener('error', reject, { once: true })
      channel.port1.addEventListener('messageerror', reject, { once: true })
      channel.port1.addEventListener(
        'message',
        ({ data }) => {
          if (data instanceof File) resolve(data)
          else reject(new Error('Invalid draft PDF'))
        },
        { once: true },
      )
      channel.port1.start()
      worker.postMessage(invoice, [channel.port2])
    })
  } finally {
    channel.port1.close()
    worker.terminate()
  }
}

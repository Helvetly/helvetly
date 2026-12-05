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
  const worker = new Worker('/private-invoice-preview/worker.js')
  const channel = new MessageChannel()
  const result = new Promise<Calculation>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    worker.onerror = reject
    channel.port1.onmessageerror = reject
    channel.port1.onmessage = ({ data }) =>
      data ? resolve(data) : reject(new Error('Invalid invoice calculation'))
  })
  try {
    signal.throwIfAborted()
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
    channel.port1.close()
    worker.terminate()
  }
}

export async function privateDraftPDF(invoice: Invoice) {
  const worker = new Worker('/private-invoice-preview/worker.js?pdf')
  const channel = new MessageChannel()
  try {
    return await new Promise<File>((resolve, reject) => {
      worker.onerror = reject
      channel.port1.onmessageerror = reject
      channel.port1.onmessage = ({ data }) =>
        data instanceof File ? resolve(data) : reject(new Error('Invalid draft PDF'))
      worker.postMessage(invoice, [channel.port2])
    })
  } finally {
    channel.port1.close()
    worker.terminate()
  }
}

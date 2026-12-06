import { Zip, ZipPassThrough } from 'fflate'

import categories from '../../../../apps/api/internal/expenses/deductions.json' with { type: 'json' }

const columns = [
  'number',
  'document_date',
  'deduction_category',
  'supplier',
  'description',
  'currency',
  'total',
  'base_currency',
  'base_total',
  'payment_status',
  'paid_on',
  'note',
  'receipt_missing_reason',
  'receipts',
]

function cell(value) {
  let text = String(value ?? '')
  if (/^[=+@\t\r-]/.test(text) && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) text = "'" + text
  return /[",\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

export async function exportDeductionYear(data, run) {
  const year = String(data.year)
  if (!/^20\d\d$|^2100$/.test(year)) throw new Error('Invalid tax year')
  const chunks = []
  const names = new Set()
  let size = 0
  const archive = new Zip((error, bytes) => {
    if (error) throw error
    size += bytes.length
    if (size >= 0xffffffff) throw new Error('Archive exceeds ZIP32 size')
    chunks.push(new Blob([bytes]))
  })
  async function append(path, file) {
    if (names.has(path) || names.size >= 65534 || file.size >= 0xffffffff - size)
      throw new Error('Invalid ZIP32 entry')
    names.add(path)
    const entry = new ZipPassThrough(path)
    archive.add(entry)
    for await (const bytes of file.stream()) entry.push(bytes)
    entry.push(new Uint8Array(), true)
  }
  const rows = []
  const seen = new Set()
  let after = null
  const appendNextPage = async () => {
    const page = await run({ ...data, operation: 'listExpenseSnapshotPage', after })
    await Array.fromAsync(page.items, async (item) => {
      if (item.deductionYear !== year) return
      const { expense: e, files } = await run({
        ...data,
        operation: 'readExpenseSnapshot',
        includeFiles: true,
        context: { ...data.context, record: item.record, revision: item.revision },
      })
      if (seen.has(e.id)) throw new Error('Ambiguous deduction revisions')
      seen.add(e.id)
      const paths = []
      await Array.fromAsync(files.entries(), async ([index, file]) => {
        const safe =
          Array.from(file.name, (char) =>
            char === '/' || char === '\\' || char.charCodeAt(0) < 32 ? '-' : char,
          )
            .join('')
            .replace(/^[. ]+|[. ]+$/g, '') || 'receipt'
        const path = 'receipts/' + (e.number || item.record) + '-' + (index + 1) + '-' + safe
        if (!/^[a-zA-Z0-9_-]+$/.test(String(e.number || item.record)))
          throw new Error('Invalid receipt path')
        await append(path, file)
        paths.push(path)
      })
      rows.push([
        e.number,
        e.document_date,
        categories.find((c) => c.id === e.deduction_category)?.label ?? e.deduction_category,
        e.supplier_name,
        e.description,
        e.currency,
        e.total,
        e.base.currency,
        e.base.total,
        e.payment_status,
        e.paid_on,
        e.note,
        e.receipt_missing_reason,
        paths.join('; '),
      ])
    })
    return page.after
  }
  function* pages() {
    for (;;) yield appendNextPage()
  }
  for await (const next of pages()) {
    after = next
    if (!after) break
  }
  rows.sort((a, b) => a[1].localeCompare(b[1]) || (a[0] ?? 0) - (b[0] ?? 0))
  const name = 'private-deductions-' + year
  await append(
    name + '.csv',
    new Blob([
      '\uFEFF' + [columns, ...rows].map((row) => row.map(cell).join(',')).join('\n') + '\n',
    ]),
  )
  archive.end()
  return new File(chunks, name + '.zip', { type: 'application/zip' })
}

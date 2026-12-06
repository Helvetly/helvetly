const fields = new Set([
  'supplier_name',
  'supplier_vat_number',
  'amount',
  'vat_rate',
  'amount_2',
  'vat_rate_2',
  'currency',
  'document_date',
  'due_date',
  'supplier_country',
  'reference',
  'description',
  'note',
  'category',
  'charged_amount',
  'charged_currency',
  'exchange_rate',
  'reverse_charge',
  'private_deduction',
  'deduction_category',
])

function csvRecords(source, separator) {
  const records = []
  let row = []
  let value = ''
  let quoted = false
  let closed = false

  function takeField() {
    row.push(value.trim())
    value = ''
    closed = false
  }

  function takeRow() {
    takeField()
    records.push(row)
    row = []
    if (records.length > 1001) throw new Error('Too many CSV rows')
  }

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (quoted) {
      if (ch !== '"') value += ch
      else if (source[i + 1] === '"') {
        value += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (ch === separator) takeField()
    else if (ch === '\n' || ch === '\r') {
      takeRow()
      if (ch === '\r' && source[i + 1] === '\n') i++
    } else if (ch === '"' && !value && !closed) quoted = true
    else if (ch === '"' || closed) throw new Error('Invalid CSV quotation')
    else value += ch
  }
  if (quoted) throw new Error('Incomplete CSV quotation')
  if (row.length || value || closed) takeRow()
  return records
}

function decimal(value) {
  return value?.replace(',', '.')
}

function dateIsValid(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

export function readExpenseCSV(text) {
  const source = text.replace(/^\uFEFF/, '')
  if (!source || source.includes('\u0000')) throw new Error('Invalid CSV source')
  const separator = source.split(/\r|\n/, 1)[0].match(/[,;\t]/)?.[0] ?? ','
  const [rawHeader, ...records] = csvRecords(source, separator)
  const header = rawHeader.map((field) => field.toLowerCase())
  if (
    !header.includes('amount') ||
    header.some((field) => !fields.has(field)) ||
    new Set(header).size !== header.length
  )
    throw new Error('Invalid expense CSV columns')

  const result = records.flatMap((cells, index) => {
    if (cells.every((cell) => !cell)) return []
    const values = Object.fromEntries(header.map((field, column) => [field, cells[column] ?? '']))
    const errors = cells.length === header.length ? [] : ['columns']
    for (const field of ['amount', 'amount_2', 'charged_amount']) {
      const value = decimal(values[field])
      if (field === 'amount' || value) {
        if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value ?? '') || Number(value) <= 0) errors.push(field)
        else values[field] = value
      }
    }
    const exchange = decimal(values.exchange_rate)
    if (exchange) {
      if (!/^\d{1,6}(?:\.\d{1,6})?$/.test(exchange) || Number(exchange) <= 0)
        errors.push('exchange_rate')
      else values.exchange_rate = exchange
    }
    for (const field of ['vat_rate', 'vat_rate_2']) {
      const value = decimal(values[field])
      if (value && (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value) || Number(value) > 100))
        errors.push(field)
      else if (value) values[field] = value
    }
    if (!values.amount_2 && values.vat_rate_2) errors.push('amount_2')
    for (const field of ['currency', 'charged_currency', 'supplier_country']) {
      if (!values[field]) continue
      values[field] = values[field].toUpperCase()
      const pattern = field === 'supplier_country' ? /^[A-Z]{2}$/ : /^[A-Z]{3}$/
      if (!pattern.test(values[field])) errors.push(field)
    }
    if (Boolean(values.charged_amount) !== Boolean(values.charged_currency))
      errors.push('charged_currency')
    for (const field of ['document_date', 'due_date']) {
      if (values[field] && !dateIsValid(values[field])) errors.push(field)
    }
    for (const field of ['private_deduction', 'reverse_charge']) {
      const flag = values[field]?.toLowerCase()
      if (['true', 'yes', '1'].includes(flag)) values[field] = 'true'
      else if (['false', 'no', '0'].includes(flag)) values[field] = 'false'
      else if (flag) errors.push(field)
    }
    if ((values.private_deduction === 'true') !== Boolean(values.deduction_category))
      errors.push('deduction_category')
    for (const field of [
      'supplier_name',
      'supplier_vat_number',
      'reference',
      'description',
      'note',
      'category',
      'deduction_category',
    ]) {
      if (values[field]?.length > 2000) errors.push(field)
    }
    return [{ row: index + 2, values, errors: [...new Set(errors)] }]
  })
  if (!result.length) throw new Error('Empty expense CSV')
  return result
}

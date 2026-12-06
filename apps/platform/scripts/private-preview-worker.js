/* global Go, importScripts, helvetlyInvoiceNumber, helvetlyInvoicePreview, helvetlyDraftPDF */
importScripts('./wasm_exec.js')
const pdf = self.location.search === '?pdf'
const ready = (async () => {
  const runtime = new Go()
  const response = await fetch(pdf ? './pdf.wasm' : './calculator.wasm')
  if (!response.ok) throw new Error('Calculator unavailable')
  const { instance } = await WebAssembly.instantiate(
    await response.arrayBuffer(),
    runtime.importObject,
  )
  void runtime.run(instance)
})()
self.addEventListener('message', async ({ data, ports: [reply] }) => {
  if (!reply) return
  try {
    await ready
    if (pdf) {
      const bytes = helvetlyDraftPDF(JSON.stringify(data))
      reply.postMessage(
        bytes ? new File([bytes], 'draft.pdf', { type: 'application/pdf' }) : null,
        [],
      )
      return
    }
    if (data.operation === 'invoiceNumber') {
      reply.postMessage(helvetlyInvoiceNumber(JSON.stringify(data)), [])
      return
    }
    const result = helvetlyInvoicePreview(JSON.stringify(data))
    reply.postMessage(result === null ? null : JSON.parse(result), [])
  } catch {
    reply.postMessage(null, [])
  } finally {
    reply.close()
  }
})

/* global Go, importScripts, helvetlyInvoicePreview */
importScripts('./wasm_exec.js')
const ready = (async () => {
  const runtime = new Go()
  const response = await fetch('./calculator.wasm')
  if (!response.ok) throw new Error('Calculator unavailable')
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), runtime.importObject)
  void runtime.run(instance)
})()
self.onmessage = async ({ data, ports: [reply] }) => {
  try {
    await ready
    const result = helvetlyInvoicePreview(JSON.stringify(data))
    reply.postMessage(result === null ? null : JSON.parse(result))
  } catch {
    reply.postMessage(null)
  } finally {
    reply.close()
  }
}

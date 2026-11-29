import type { PDFDocumentLoadingTask } from 'pdfjs-dist'

type OpenDocument = (data: Uint8Array) => PDFDocumentLoadingTask
let loader: Promise<OpenDocument> | undefined

/** Give each document the same app-owned worker so destroying one task leaves the others running. */
export function pdfLoader() {
  return (loader ??= import('pdfjs-dist')
    .then(({ PDFWorker, getDocument }) => {
      const port = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), {
        type: 'module',
      })
      const worker = PDFWorker.create({ port })
      return (data: Uint8Array) => getDocument({ data, worker })
    })
    .catch((error: unknown) => {
      loader = undefined
      throw error
    }))
}

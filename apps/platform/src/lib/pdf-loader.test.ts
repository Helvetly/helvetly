import { afterEach, expect, test, vi } from 'vitest'

const { worker, create, getDocument } = vi.hoisted(() => {
  const parser = { name: 'shared parser' }
  return {
    worker: parser,
    create: vi.fn<() => typeof parser>(() => parser),
    getDocument: vi.fn<(options: { data: Uint8Array; worker: typeof parser }) => void>(),
  }
})
vi.mock('pdfjs-dist', () => ({ PDFWorker: { create }, getDocument }))

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

test('concurrent consumers pass the same app-owned worker to every document', async () => {
  const ports = vi.fn<() => void>()
  vi.stubGlobal('Worker', ports)
  const { pdfLoader } = await import('./pdf-loader')
  const [openThumbnail, openPreview] = await Promise.all([pdfLoader(), pdfLoader()])
  const thumbnail = new Uint8Array([1])
  const preview = new Uint8Array([2])
  openThumbnail(thumbnail)
  openPreview(preview)
  expect(ports).toHaveBeenCalledTimes(1)
  expect(create).toHaveBeenCalledTimes(1)
  expect(getDocument.mock.calls).toEqual([
    [{ data: thumbnail, worker }],
    [{ data: preview, worker }],
  ])
})

test('a second attempt can start the worker after initialization fails', async () => {
  const ports = vi.fn<() => void>().mockImplementationOnce(function () {
    throw new Error('worker unavailable')
  })
  vi.stubGlobal('Worker', ports)
  const { pdfLoader } = await import('./pdf-loader')
  await expect(pdfLoader()).rejects.toThrow('worker unavailable')
  const open = await pdfLoader()
  open(new Uint8Array([1]))
  expect(ports).toHaveBeenCalledTimes(2)
  expect(getDocument).toHaveBeenCalledOnce()
})

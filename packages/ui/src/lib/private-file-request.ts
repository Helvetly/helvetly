export { readPrivateFile, readPrivateGrant } from './private-response.mjs'

export class PrivateRevisionConflict extends Error {
  constructor(readonly address: { workspace: string; record: string; revision: string }) {
    super('Revision conflict')
  }
}

export async function privateFileRequest(
  keyFile: File,
  data: Record<string, unknown>,
): Promise<unknown> {
  if (keyFile.size !== 32) throw new Error('Invalid unlock file')
  return requestWorker({ ...data, keyFile })
}

export async function supportsPrivateInvoices(): Promise<boolean> {
  try {
    return (await requestWorker({ operation: 'checkInvoiceCrypto' })) === true
  } catch {
    return false
  }
}

export async function openPrivateShareLink(fragment: string, documentId?: string): Promise<File> {
  const file = await requestWorker({ operation: 'openPublicFileLink', fragment, documentId })
  if (!(file instanceof File)) throw new Error('Invalid private file')
  return file
}

async function requestWorker(message: Record<string, unknown>): Promise<unknown> {
  const worker = new Worker(new URL('./private-record.worker.mjs', import.meta.url), {
    type: 'module',
  })
  const channel = new MessageChannel()
  try {
    return await new Promise((resolve, reject) => {
      worker.addEventListener('error', () => reject(new Error('Private file operation failed')), {
        once: true,
      })
      channel.port1.addEventListener(
        'messageerror',
        () => reject(new Error('Invalid private file response')),
        { once: true },
      )
      channel.port1.addEventListener(
        'message',
        ({ data }) => {
          if (data?.error === 'revision_conflict') reject(new PrivateRevisionConflict(data.address))
          else if (data?.error || !data || !Object.hasOwn(data, 'result'))
            reject(new Error('Private file operation failed'))
          else resolve(data.result)
        },
        { once: true },
      )
      channel.port1.start()
      worker.postMessage(message, [channel.port2])
    })
  } finally {
    channel.port1.close()
    worker.terminate()
  }
}

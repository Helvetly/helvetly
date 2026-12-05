import { getCsrfToken } from './api'

export const privateFileUploads = process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS === '1'

async function privateFileRequest(keyFile: File, data: Record<string, unknown>): Promise<unknown> {
  if (keyFile.size !== 32) throw new Error('Invalid unlock file')
  const unlockSecret = new Uint8Array(await keyFile.arrayBuffer())
  const worker = new Worker(new URL('./private-record.worker.mjs', import.meta.url), {
    type: 'module',
  })
  const channel = new MessageChannel()
  try {
    return await new Promise((resolve, reject) => {
      worker.onerror = () => reject(new Error('Private file operation failed'))
      channel.port1.onmessageerror = () => reject(new Error('Invalid private file response'))
      channel.port1.onmessage = ({ data }) => {
        if (data?.error || !data?.result) reject(new Error('Private file operation failed'))
        else resolve(data.result)
      }
      worker.postMessage({ ...data, unlockSecret, csrfToken: getCsrfToken() }, [
        channel.port2,
        unlockSecret.buffer,
      ])
    })
  } finally {
    channel.port1.close()
    worker.terminate()
    if (unlockSecret.byteLength) unlockSecret.fill(0)
  }
}

export async function uploadPrivateFile(
  file: File,
  workspace: string,
  folderId: string | null,
  keyFile: File,
) {
  await privateFileRequest(keyFile, {
    operation: 'uploadFile',
    file,
    folderId,
    context: { workspace, record: crypto.randomUUID(), revision: crypto.randomUUID() },
  })
}

export async function downloadPrivateFile(
  documentId: string,
  name: string,
  workspace: string,
  keyFile: File,
) {
  const match = /^([a-f0-9-]{36})\.([a-f0-9-]{36})\.json$/.exec(name)
  if (!match) throw new Error('Missing private file address')
  const file = await privateFileRequest(keyFile, {
    operation: 'downloadFile',
    documentId,
    context: { workspace, record: match[1], revision: match[2] },
  })
  if (!(file instanceof File)) throw new Error('Invalid private file')
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

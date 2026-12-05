import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'

import { getCsrfToken } from './api'

export const privateFileUploads = process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS === '1'

export async function uploadPrivateFile(
  file: File,
  workspace: string,
  user: string,
  folderId: string | null,
  keyFile: File,
  clientId?: string,
) {
  await privateFileRequest(keyFile, {
    csrfToken: getCsrfToken(),
    operation: 'uploadFile',
    user,
    file,
    folderId,
    clientId,
    context: { workspace, record: crypto.randomUUID(), revision: crypto.randomUUID() },
  })
}

export async function downloadPrivateFile(
  documentId: string,
  name: string,
  workspace: string,
  user: string,
  keyFile: File,
  clientId?: string,
) {
  const match = /^([a-f0-9-]{36})\.([a-f0-9-]{36})\.json$/.exec(name)
  const file = await privateFileRequest(keyFile, {
    csrfToken: getCsrfToken(),
    operation: 'downloadFile',
    user,
    documentId,
    clientId,
    context: { workspace, record: match?.[1], revision: match?.[2] },
  })
  savePrivateFile(file)
}

export function savePrivateFile(file: unknown) {
  if (!(file instanceof File)) throw new Error('Invalid private file')
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export async function resumePrivateRevisions(key: File, workspace: string, user: string) {
  for (;;) {
    const pending = (await privateFileRequest(key, {
      operation: 'pendingPushes',
      context: { workspace },
      user,
    })) as { record: string; revision: string }[]
    for (const address of pending) {
      await privateFileRequest(key, {
        operation: 'resumePush',
        context: { workspace, ...address },
        user,
        csrfToken: getCsrfToken(),
      })
    }
    if (pending.length < 100) return
  }
}

import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'

import { getCsrfToken } from './api'

export const privateFileUploads = process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS === '1'

export function createPrivateRecoveryFile(): File {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  try {
    return new File([secret], 'helvetly-recovery.key', { type: 'application/octet-stream' })
  } finally {
    secret.fill(0)
  }
}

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

export async function runPrivateFileBatch<T>(
  files: readonly T[],
  run: (file: T) => Promise<void | false>,
) {
  let pending: Promise<void | false> = Promise.resolve()
  for (const file of files) {
    pending = pending.then((previous) => (previous === false ? false : run(file)))
  }
  await pending
}

function* repeatPrivateRequest<T>(request: () => Promise<T>) {
  for (;;) yield request()
}

type DraftScanCursor = { record: string; revision: string; digest: string }

export async function scanPrivateInvoiceDrafts(
  key: File,
  workspace: string,
  user: string,
  signal?: AbortSignal,
) {
  let after: DraftScanCursor | null = null
  let count = 0
  const next = async () =>
    (await privateFileRequest(key, {
      context: { workspace },
      user,
      operation: 'classifyInvoiceDraftPage',
      csrfToken: getCsrfToken(),
      after,
    })) as { after: DraftScanCursor | null; classified: number; restart?: boolean }

  for await (const page of repeatPrivateRequest(next)) {
    if (signal?.aborted) return null
    if (page.restart) return { count, restart: true }
    count += page.classified
    after = page.after
    if (!after) return { count, restart: false }
  }
  return null
}

export async function resumePrivateRevisions(key: File, workspace: string, user: string) {
  const resumeNextPage = async () => {
    const pending = (await privateFileRequest(key, {
      operation: 'pendingPushes',
      context: { workspace },
      user,
    })) as { record: string; revision: string }[]
    await runPrivateFileBatch(pending, async (address) => {
      await privateFileRequest(key, {
        operation: 'resumePush',
        context: { workspace, ...address },
        user,
        csrfToken: getCsrfToken(),
      })
    })
    return pending.length
  }
  for await (const count of repeatPrivateRequest(resumeNextPage)) {
    if (count < 100) return
  }
}

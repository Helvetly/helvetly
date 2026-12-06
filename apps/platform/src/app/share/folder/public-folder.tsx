'use client'

import { Button } from '@helvetly/ui/components/button'
import { InlineError } from '@helvetly/ui/components/inline-error'
import { Loader } from '@helvetly/ui/components/loader'
import { formatSize } from '@helvetly/ui/lib/format'
import { openPrivateShareLink } from '@helvetly/ui/lib/private-file-request'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Download } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'

import { FolderMark } from '@/components/documents/folder-art'
import { FileTile, kindOfType } from '@/components/documents/kind'
import type { SystemKind } from '@/lib/documents'
import { translate } from '@/lib/i18n'
import { savePrivateFile } from '@/lib/private-file'
import { folderLabel } from '@/lib/system-folders'

type SharedFolder = {
  id: string
  name: string
  parent_id: string | null
  system_kind: SystemKind | null
}
type SharedFile = {
  id: string
  name: string
  folder_id: string
  size: number
  content_type: string
}
export type SharedTree = { folders: SharedFolder[]; files: SharedFile[] }

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

/** The folder a link opens (null: invalid, expired or revoked), asked with the token in a POST body, never the URL. */
async function openLink(token: string): Promise<SharedTree | null> {
  const response = await fetch('/api/v1/public/folder-share', {
    method: 'POST',
    body: new URLSearchParams({ token }),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Opening the shared folder failed: ${response.status}`)
  return JSON.parse(await response.text())
}

/** The page of a folder's share link: its folders to browse and each file's Download, a form POST with the token. */
export function PublicFolder() {
  const fragment = useSyncExternalStore(
    subscribe,
    () => window.location.hash.slice(1),
    () => '',
  )
  const address = /^([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{43}))?$/.exec(fragment)
  const token = address?.[1] ?? ''
  const valid = Boolean(address)
  const tree = useQuery({
    queryKey: ['public-folder-share', token],
    enabled: valid,
    queryFn: () => openLink(token),
  })
  return (
    <main className="grid min-h-dvh place-items-start bg-muted/30 px-4 py-8 sm:place-items-center sm:p-5">
      <section className="mx-auto grid w-full max-w-2xl min-w-0 gap-4 rounded-xl border bg-card p-5 sm:p-6">
        <h1 className="text-title font-semibold">{translate('sharedFolderPublicTitle')}</h1>
        {!valid ? (
          <p className="text-body-sm text-muted-foreground">{translate('thisLinkIsIncomplete')}</p>
        ) : tree.isPending ? (
          <Loader className="min-h-24" />
        ) : tree.error ? (
          <InlineError>{translate('sharedFolderLoadFailed')}</InlineError>
        ) : tree.data ? (
          <FolderBrowser
            key={token}
            tree={tree.data}
            token={token}
            privateFragment={address?.[2] ? fragment : undefined}
          />
        ) : (
          <p className="text-body-sm text-muted-foreground">
            {translate('sharedFolderUnavailable')}
          </p>
        )}
      </section>
    </main>
  )
}

export function FolderBrowser({
  tree,
  token,
  privateFragment,
}: {
  tree: SharedTree
  token: string
  privateFragment?: string
}) {
  const root = tree.folders.find((folder) => folder.parent_id === null)
  const [openId, setOpenId] = useState(root?.id ?? '')
  const byId = new Map(tree.folders.map((folder) => [folder.id, folder]))
  const trail: SharedFolder[] = []
  for (let at = byId.get(openId); at; at = at.parent_id ? byId.get(at.parent_id) : undefined)
    trail.unshift(at)
  const folders = tree.folders
    .filter((folder) => folder.parent_id === openId)
    .toSorted((a, b) => folderLabel(a).localeCompare(folderLabel(b)))
  const files = tree.files.filter((file) => file.folder_id === openId)
  return (
    <>
      <p className="text-body-sm text-muted-foreground">{translate('sharedFolderPublicHint')}</p>
      <nav aria-label={translate('sharedFolderPath')} className="min-w-0">
        <ol className="flex min-w-0 flex-wrap items-center gap-1 text-body-sm">
          {trail.map((folder, index) => (
            <li key={folder.id} className="flex min-w-0 items-center gap-1">
              {index > 0 && <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />}
              {index === trail.length - 1 ? (
                <span aria-current="page" className="truncate font-medium">
                  {folderLabel(folder)}
                </span>
              ) : (
                <button
                  type="button"
                  className="truncate rounded-sm text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  onClick={() => setOpenId(folder.id)}
                >
                  {folderLabel(folder)}
                </button>
              )}
            </li>
          ))}
        </ol>
      </nav>
      {folders.length === 0 && files.length === 0 ? (
        <p className="rounded-lg bg-muted/50 px-3 py-3 text-center text-body-sm text-muted-foreground">
          {translate('sharedFolderEmpty')}
        </p>
      ) : (
        <ul className="grid rounded-lg border">
          {folders.map((folder) => (
            <li key={folder.id} className="border-t first:border-t-0">
              <button
                type="button"
                className="flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left text-body-sm font-medium hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                onClick={() => setOpenId(folder.id)}
              >
                <span className="flex w-8 shrink-0 justify-center">
                  <FolderMark className="size-6" />
                </span>
                <span className="min-w-0 flex-1 truncate">{folderLabel(folder)}</span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
          {files.map((file) => (
            <li
              key={file.id}
              className="flex min-w-0 items-center gap-3 border-t px-3 py-2.5 first:border-t-0"
            >
              <FileTile file={{ name: file.name, kind: kindOfType(file.content_type) }} />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate text-body-sm font-medium" title={file.name}>
                  {file.name}
                </span>
                <span className="text-caption text-muted-foreground">{formatSize(file.size)}</span>
              </span>
              {privateFragment ? (
                <PrivateDownload file={file} fragment={privateFragment} />
              ) : (
                <form method="post" action="/api/v1/public/folder-share/download">
                  <input type="hidden" name="token" value={token} />
                  <input type="hidden" name="document_id" value={file.id} />
                  <Button
                    type="submit"
                    variant="outline"
                    aria-label={translate('download2', { name: file.name })}
                  >
                    <Download />
                    <span className="max-sm:sr-only">{translate('download')}</span>
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function PrivateDownload({ file, fragment }: { file: SharedFile; fragment: string }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function download() {
    setBusy(true)
    setFailed(false)
    try {
      savePrivateFile(await openPrivateShareLink(fragment, file.id))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-1">
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        aria-label={translate('download2', { name: file.name })}
        onClick={() => void download()}
      >
        <Download />
        <span className="max-sm:sr-only">{translate('download')}</span>
      </Button>
      {failed && <InlineError>{translate('sharedFolderLoadFailed')}</InlineError>}
    </div>
  )
}

'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { Textarea } from '@helvetly/ui/components/textarea'
import { privateFileRequest, PrivateRevisionConflict } from '@helvetly/ui/lib/private-file-request'
import { useEffect, useRef, useState } from 'react'

import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useLoadedSession } from '@/lib/queries'

type Address = { workspace: string; record: string; revision: string }
type Texts = { intro: string; footer: string }
export function PrivateInvoiceText() {
  const session = useLoadedSession()
  return (
    session && (
      <Editor
        key={JSON.stringify([session.workspace.id, session.user.id])}
        workspace={session.workspace.id}
        user={session.user.id}
      />
    )
  )
}
function Editor({ workspace, user }: { workspace: string; user: string }) {
  const storageKey = JSON.stringify(['helvetly.private-invoice-text', workspace, user])
  const [key, setKey] = useState<File>()
  const [address, setAddress] = useState<Address>()
  const [base, setBase] = useState<Texts>()
  const [draft, setDraft] = useState<Texts>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [scanStatus, setScanStatus] = useState('')
  const scan = useRef<AbortController | null>(null)
  useEffect(() => () => scan.current?.abort(), [])
  async function classifyDrafts() {
    if (!key || busy || scan.current) return
    const controller = new AbortController()
    scan.current = controller
    setBusy(true)
    setScanStatus(translate('draftScanRunning'))
    try {
      type Cursor = { record: string; revision: string; digest: string }
      let after: Cursor | null = null
      let classified = 0
      do {
        const page = (await privateFileRequest(key, {
          operation: 'classifyInvoiceDraftPage',
          context: { workspace },
          user,
          csrfToken: getCsrfToken(),
          after,
        })) as { classified: number; after: Cursor | null; restart?: boolean }
        if (controller.signal.aborted) return
        if (page.restart) {
          setScanStatus(translate('draftScanChanged'))
          return
        }
        classified += page.classified
        after = page.after
      } while (after)
      setScanStatus(translate('draftScanDone', { count: classified }))
    } catch {
      if (!controller.signal.aborted) setScanStatus(translate('draftScanFailed'))
    } finally {
      scan.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  async function read(file: File, context: Address, expectedParent?: string): Promise<Texts> {
    if (context.workspace !== workspace) throw new Error()
    return (await privateFileRequest(file, {
      operation: 'readInvoiceText',
      context,
      user,
      expectedParent,
    })) as Texts
  }
  async function unlock(file?: File) {
    setScanStatus('')
    setAddress(undefined)
    setBase(undefined)
    setDraft(undefined)
    setConflict(false)
    setError(false)
    setKey(file)
    if (!file) return
    setBusy(true)
    try {
      await navigator.locks.request(storageKey, async () => {
        const saved = localStorage.getItem(storageKey)
        const existing = (await privateFileRequest(file, {
          operation: 'findInvoiceSettings',
          context: { workspace },
          checkpoint: saved ? JSON.parse(saved) : undefined,
          user,
        })) as Address | null
        const context = existing ?? await privateFileRequest(file, {
          operation: 'initialSettingsAddress', context: { workspace }, user,
        }) as Address
        if (!existing) {
          try {
            await privateFileRequest(file, {
              operation: 'copyInvoiceSettings', context, user, csrfToken: getCsrfToken(),
            })
          } catch (error) {
            if (!(error instanceof PrivateRevisionConflict) ||
                error.address.workspace !== workspace || error.address.record !== context.record ||
                error.address.revision !== context.revision) throw error
          }
        }
        const values = await read(file, context)
        localStorage.setItem(storageKey, JSON.stringify(context))
        setAddress(context)
        setBase(values)
        setDraft(values)
      })
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    if (!key || !address || !draft || !base) return
    const patch = Object.fromEntries(
      Object.entries(draft).filter(([k, v]) => v !== base[k as keyof Texts]),
    )
    if (!Object.keys(patch).length) return
    setBusy(true)
    setError(false)
    try {
      const next = (await privateFileRequest(key, {
        operation: 'updateInvoiceText',
        context: address,
        user,
        patch,
        csrfToken: getCsrfToken(),
      })) as Address
      const values = await read(key, next, address.revision)
      localStorage.setItem(storageKey, JSON.stringify(next))
      setAddress(next)
      setBase(values)
      setDraft(values)
      setConflict(false)
    } catch (e) {
      if (e instanceof PrivateRevisionConflict) {
        try {
          const current = await read(key, e.address, address.revision)
          setBase(current)
          setDraft({ ...current, ...patch })
          setAddress(e.address)
          setConflict(true)
        } catch {
          setError(true)
        }
      } else setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="grid max-w-xl gap-4 p-4">
      <label>
        {translate('privateInvoiceTextUnlock')}
        <Input type="file" disabled={busy} onChange={(e) => void unlock(e.target.files?.[0])} />
      </label>
      {draft && (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {(['intro', 'footer'] as const).map((k) => (
            <label key={k}>
              {translate(k)}
              <Textarea
                aria-label={translate(k)}
                disabled={busy}
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
          {conflict && base && (
            <div role="status">
              <p>{translate('privateInvoiceTextConflict')}</p>
              <dl>
                {(['intro', 'footer'] as const).map((k) => (
                  <div key={k}>
                    <dt>{translate(k)}</dt>
                    <dd className="whitespace-pre-wrap">{base[k]}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          <Button
            type="submit"
            disabled={busy || (base?.intro === draft.intro && base?.footer === draft.footer)}
          >
            {translate('save')}
          </Button>
        </form>
      )}
      {key && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void classifyDrafts()}
        >
          {translate('draftScanAction')}
        </Button>
      )}
      <div role="status">{scanStatus}</div>
      {error && <p role="alert">{translate('privateInvoiceTextError')}</p>}
    </section>
  )
}

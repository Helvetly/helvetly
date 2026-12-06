'use client'

import { Button } from '@helvetly/ui/components/button'
import { Input } from '@helvetly/ui/components/input'
import { Textarea } from '@helvetly/ui/components/textarea'
import { privateFileRequest, PrivateRevisionConflict } from '@helvetly/ui/lib/private-file-request'
import Image from 'next/image'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { PrivateRevisionShare } from '@/components/private-revision-share'
import { PrivateWorkspaceRecipient } from '@/components/private-workspace-recipient'
import { getCsrfToken } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import { useLoadedSession } from '@/lib/queries'

type Address = { workspace: string; record: string; revision: string }
type Texts = { intro: string; footer: string }
export function PrivateInvoiceText({ shared = false }: { shared?: boolean }) {
  const session = useLoadedSession()
  const canWrite = useCan('write:invoice-settings')
  if (!session) return null
  const { workspace, user } = session
  const identity = JSON.stringify([workspace.id, user.id])
  return (
    <div key={identity}>
      <PrivateWorkspaceRecipient workspace={workspace.id} user={user.id} includeReviewFingerprint />
      {shared ? (
        <SharedSettings workspace={workspace.id} user={user.id} />
      ) : (
        <Editor
          workspace={workspace.id}
          user={user.id}
          canWrite={canWrite}
          owner={session.role === 'owner'}
        />
      )}
    </div>
  )
}
function SharedSettings({ workspace, user }: { workspace: string; user: string }) {
  const [settings, setSettings] = useState<string>()
  const [failed, setFailed] = useState(false)
  const attempt = useRef(0)
  const reset = useCallback(() => {
    attempt.current++
    setSettings(undefined)
    setFailed(false)
  }, [])
  useEffect(() => {
    window.addEventListener('hashchange', reset)
    return () => window.removeEventListener('hashchange', reset)
  }, [reset])
  return (
    <form
      onChange={reset}
      onSubmit={async (event) => {
        event.preventDefault()
        const form = event.currentTarget
        const fields = new FormData(form)
        const fragment = location.hash
        const grant = new URLSearchParams(fragment.slice(1))
        reset()
        const current = attempt.current
        const active = () =>
          current === attempt.current && form.isConnected && fragment === location.hash
        try {
          const key = fields.get('key')
          const fingerprint = String(fields.get('fingerprint')).trim()
          if (
            !(key instanceof File) ||
            !/^[a-f0-9]{64}$/i.test(fingerprint) ||
            grant.get('workspace') !== workspace
          )
            throw new Error()
          const numbering = grant.get('purpose') === 'invoice-numbering'
          const bytes = await privateFileRequest(key, {
            operation: numbering ? 'openGrantedNumberTag' : 'openGrantedSettingsRevision',
            number: 'key verification',
            user,
            author: grant.get('author'),
            context: { workspace, record: grant.get('record'), revision: grant.get('revision') },
            expectedFingerprint: Uint8Array.from(fingerprint.match(/../g)!, (byte) =>
              parseInt(byte, 16),
            ),
          })
          if (numbering) {
            if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw new Error()
            if (active()) setSettings(translate('privateNumberingReady'))
            return
          }
          if (!(bytes instanceof ArrayBuffer)) throw new Error()
          const manifest = JSON.parse(new TextDecoder().decode(bytes))
          if (
            manifest.type !== 'invoice-settings' ||
            ![1, 2].includes(manifest.version) ||
            !manifest.settings ||
            typeof manifest.settings !== 'object'
          )
            throw new Error()
          if (active()) setSettings(JSON.stringify(manifest.settings, null, 2))
        } catch {
          if (active()) setFailed(true)
        }
      }}
    >
      <label>
        {translate('verifiedSenderFingerprint')}
        <Input required name="fingerprint" pattern="[A-Fa-f0-9]{64}" />
      </label>
      <label>
        {translate('unlockFile')}
        <Input required type="file" name="key" />
      </label>
      <Button type="submit">{translate('open')}</Button>
      {failed && <p role="alert">{translate('privateInvoiceTextError')}</p>}
      {settings && <pre>{settings}</pre>}
    </form>
  )
}

function Editor({
  workspace,
  user,
  canWrite,
  owner,
}: {
  workspace: string
  user: string
  canWrite: boolean
  owner: boolean
}) {
  const storageKey = JSON.stringify(['helvetly.private-invoice-text', workspace, user])
  const [startEmpty, setStartEmpty] = useState(false)
  const [key, setKey] = useState<File>()
  const [address, setAddress] = useState<Address>()
  const [logo, setLogo] = useState<string | null>(null)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (logo) return () => URL.revokeObjectURL(logo)
  }, [logo])
  const [base, setBase] = useState<Texts>()
  const [draft, setDraft] = useState<Texts>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [scanStatus, setScanStatus] = useState('')
  const scan = useRef<AbortController | null>(null)
  useEffect(() => () => scan.current?.abort(), [])
  const [numberingAddress, setNumberingAddress] = useState<Address>()
  const [reservedCount, setReservedCount] = useState<number>()
  async function reserveNumbers() {
    if (!key || !numberingAddress || busy) return
    setBusy(true)
    setError(false)
    setReservedCount(undefined)
    try {
      const result = (await privateFileRequest(key, {
        operation: 'reserveLegacyInvoiceNumbers',
        context: numberingAddress,
        user,
        csrfToken: getCsrfToken(),
      })) as { count: number }
      setReservedCount(result.count)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  async function openNumbering() {
    if (!key || busy) return
    setBusy(true)
    setError(false)
    const find = () =>
      privateFileRequest(key, { operation: 'findInvoiceNumbering', context: { workspace }, user })
    try {
      let root = (await find()) as Address | null
      if (!root) {
        const context = { workspace, record: crypto.randomUUID(), revision: crypto.randomUUID() }
        try {
          await privateFileRequest(key, {
            operation: 'initializeInvoiceNumbering',
            context,
            user,
            csrfToken: getCsrfToken(),
          })
        } catch (numberingError) {
          if (!(numberingError instanceof PrivateRevisionConflict)) throw numberingError
        }
        root = (await find()) as Address | null
        if (!root) throw new Error('Private numbering unavailable')
      }
      setNumberingAddress(root)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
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
    const snapshot = (await privateFileRequest(file, {
      operation: 'readInvoiceSettings',
      allowLegacyText: true,
      context,
      user,
      expectedParent,
    })) as { settings: Partial<Texts>; logo: Blob | null }
    if (mounted.current) setLogo(snapshot.logo && URL.createObjectURL(snapshot.logo))
    return { intro: snapshot.settings.intro ?? '', footer: snapshot.settings.footer ?? '' }
  }
  async function unlock(file?: File) {
    setScanStatus('')
    setLogo(null)
    setAddress(undefined)
    setBase(undefined)
    setDraft(undefined)
    setConflict(false)
    setError(false)
    setReservedCount(undefined)
    setNumberingAddress(undefined)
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
        if (!existing && !canWrite) throw new Error()
        const context =
          existing ??
          ((await privateFileRequest(file, {
            operation: 'initialSettingsAddress',
            context: { workspace },
            user,
          })) as Address)
        if (!existing) {
          try {
            await privateFileRequest(file, {
              operation: 'copyInvoiceSettings',
              context,
              user,
              startEmpty,
              csrfToken: getCsrfToken(),
            })
          } catch (copyError) {
            if (
              !(copyError instanceof PrivateRevisionConflict) ||
              copyError.address.workspace !== workspace ||
              copyError.address.record !== context.record ||
              copyError.address.revision !== context.revision
            )
              throw copyError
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
    if (!canWrite || !key || !address || !draft || !base) return
    const patch = Object.fromEntries(
      Object.entries(draft).filter(([k, v]) => v !== base[k as keyof Texts]),
    )
    if (!Object.keys(patch).length) return
    const parent = address
    async function remember(next: Address) {
      await navigator.locks.request(storageKey, () => {
        const saved = localStorage.getItem(storageKey)
        const checkpoint: Address | null = saved ? JSON.parse(saved) : null
        if (
          !checkpoint ||
          (checkpoint.workspace === workspace &&
            checkpoint.record === parent.record &&
            checkpoint.revision === parent.revision)
        )
          localStorage.setItem(storageKey, JSON.stringify(next))
      })
    }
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
      await remember(next)
      setAddress(next)
      setBase(values)
      setDraft(values)
      setConflict(false)
    } catch (e) {
      if (e instanceof PrivateRevisionConflict) {
        try {
          const current = await read(key, e.address, address.revision)
          await remember(e.address)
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
      {canWrite && !address && (
        <label>
          <input
            type="checkbox"
            checked={startEmpty}
            disabled={busy}
            onChange={(e) => setStartEmpty(e.target.checked)}
          />
          {translate('startEmptyPrivateInvoiceSettings')}
        </label>
      )}
      <label>
        {translate('privateInvoiceTextUnlock')}
        <Input type="file" disabled={busy} onChange={(e) => void unlock(e.target.files?.[0])} />
      </label>
      {logo && (
        <Image
          src={logo}
          unoptimized
          alt={translate('documentLogo')}
          width={360}
          height={96}
          className="h-auto max-h-24 w-auto max-w-full object-contain"
        />
      )}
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
                readOnly={!canWrite}
                disabled={busy}
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
          {conflict && base && (
            <div>
              <output className="block">{translate('privateInvoiceTextConflict')}</output>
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
            disabled={
              !canWrite || busy || (base?.intro === draft.intro && base?.footer === draft.footer)
            }
          >
            {translate('save')}
          </Button>
        </form>
      )}
      {owner && key && draft && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={busy || !!numberingAddress}
            onClick={() => void openNumbering()}
          >
            {translate('openPrivateNumbering')}
          </Button>
          {numberingAddress && (
            <>
              <output className="block">{translate('privateNumberingReady')}</output>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void reserveNumbers()}
              >
                {translate('reserveHistoricalNumbers')}
              </Button>
              {reservedCount !== undefined && (
                <output className="block">
                  {translate('historicalNumbersProcessed', { count: reservedCount })}
                </output>
              )}
              <PrivateRevisionShare
                workspace={workspace}
                user={user}
                numbering={numberingAddress}
              />
            </>
          )}
        </div>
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
      <output className="block">{scanStatus}</output>
      {canWrite && address && draft && (
        <PrivateRevisionShare
          key={address.revision}
          workspace={workspace}
          user={user}
          settings={address}
        />
      )}
      {error && <p role="alert">{translate('privateInvoiceTextError')}</p>}
    </section>
  )
}

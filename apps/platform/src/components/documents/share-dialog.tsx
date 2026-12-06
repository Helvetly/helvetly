'use client'
import { dateLocale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { Combobox } from '@helvetly/ui/components/combobox'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { InlineError } from '@helvetly/ui/components/inline-error'
import { Input } from '@helvetly/ui/components/input'
import { Segmented } from '@helvetly/ui/components/segmented'
import { Switch } from '@helvetly/ui/components/switch'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@helvetly/ui/components/tooltip'
import { formatSize } from '@helvetly/ui/lib/format'
import { privateFileRequest } from '@helvetly/ui/lib/private-file-request'
import { cn } from '@helvetly/ui/lib/utils'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  CalendarClock,
  CircleHelp,
  Copy,
  Eye,
  Link2,
  Lock,
  Share2,
  SquareArrowOutUpRight,
  Trash2,
  X,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { toastError } from '@/components/billing/upgrade-prompt'
import { Initials } from '@/components/initials'
import { PrivateRevisionShare } from '@/components/private-revision-share'
import { PrivateWorkspaceRecipient } from '@/components/private-workspace-recipient'
import { RecordLink } from '@/components/record-link'
import { ApiError, errorMessage, getCsrfToken } from '@/lib/api'
import { peopleWith, useStartPortalPreview } from '@/lib/clients'
import {
  createShareLink,
  folderShareId,
  revokeShareLink,
  shareDocument,
  shareLinkKeys,
  shareWithParticipant,
  useParticipantShares,
  useShareClients,
  useShareLinks,
  useShareMutation,
  useShareOwners,
  useShares,
  type DocFile,
  type DocumentShareLink,
  type Folder,
} from '@/lib/documents'
import { translate } from '@/lib/i18n'
import { privateFileUploads, savePrivateFile } from '@/lib/private-file'
import { useLoadedSession } from '@/lib/queries'
import { folderLabel } from '@/lib/system-folders'

import { FolderMark } from './folder-art'
import { KindIcon } from './kind'
import {
  accessKey,
  ExpiryMenu,
  expiryChoices,
  expiryText,
  useShareActions,
  type Access,
} from './share-access'

const linkDate = new Intl.DateTimeFormat(dateLocale, { dateStyle: 'medium', timeStyle: 'short' })

type ShareFile = Pick<DocFile, 'id' | 'name' | 'kind' | 'links'> & {
  size?: number
  uploaded_by?: { id: string } | null
}
type ShareFolder = Pick<Folder, 'id' | 'name' | 'system_kind'>

/** The same share dialog serves cards, menus, previews and client files, and whole folders (every file in them and
 *  their subfolders, as they are when the client or the link opens them). */
export function ShareDialog(
  props: ({ file: ShareFile } | { folder: ShareFolder }) & { onClose: () => void },
) {
  const { onClose } = props
  const session = useLoadedSession()
  const privateShare =
    !('folder' in props) &&
    ((session?.workspace.require_private_document_uploads ?? privateFileUploads) ||
      (privateFileUploads && /^[a-f0-9-]{36}\.[a-f0-9-]{36}\.json$/.test(props.file.name)))
  const folder = 'folder' in props ? props.folder : null
  const file = 'file' in props ? props.file : null
  const portalUpload = file && !file.uploaded_by && /^doc_[a-f0-9-]{36}$/.test(file.id)
  const sender = file?.uploaded_by?.id ?? (portalUpload ? 'portal' : undefined)
  const subject: Subject = folder
    ? { id: folderShareId(folder.id), folder: true, links: [] }
    : { id: file?.id ?? '', folder: false, links: file?.links ?? [] }
  const [mode, setMode] = useState<'client' | 'link'>('client')
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-4 sm:max-w-[560px]">
        <TooltipProvider>
          <DialogHeader className="gap-2">
            <div className="flex items-center gap-1.5">
              <DialogTitle>
                {translate(folder ? 'documentShareFolderTitle' : 'documentShareTitle')}
              </DialogTitle>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={translate('documentShareAbout')}
                    className="inline-flex rounded-full text-muted-foreground/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <CircleHelp className="size-4 stroke-[1.75]" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-72 text-pretty">
                  {translate(folder ? 'documentShareFolderExplained' : 'documentShareExplained')}
                </TooltipContent>
              </Tooltip>
            </div>
            <DialogDescription asChild>
              <div className="flex min-w-0 items-center gap-2 self-start rounded-lg bg-muted/60 py-1 pr-2.5 pl-1 text-body-sm text-foreground max-sm:self-stretch">
                {folder ? (
                  <span className="flex size-6 shrink-0 items-center justify-center">
                    <FolderMark className="size-5" />
                  </span>
                ) : (
                  file && (
                    <KindIcon kind={file.kind} className="size-6 rounded-md [&_svg]:size-3.5" />
                  )
                )}
                <span
                  className="min-w-0 truncate"
                  title={folder ? folderLabel(folder) : file?.name}
                >
                  {folder ? folderLabel(folder) : file?.name}
                </span>
                {file?.size !== undefined && (
                  <span className="shrink-0 text-caption text-muted-foreground">
                    {formatSize(file.size)}
                  </span>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          {privateShare && session && file?.uploaded_by?.id === session.user.id && (
            <PrivateRevisionShare
              key={file.id + session.user.id}
              workspace={session.workspace.id}
              user={session.user.id}
              documentId={file.id}
            />
          )}
          {privateShare && session && file && sender && sender !== session.user.id && (
            <MemberDownload
              key={file.id + session.user.id}
              workspace={session.workspace.id}
              user={session.user.id}
              documentId={file.id}
              author={sender}
            />
          )}
          {(!privateShare ||
            (privateFileUploads && session && file?.uploaded_by?.id === session.user.id)) && (
            <Segmented
              label={translate('documentShareTitle')}
              value={mode}
              fill
              options={[
                { value: 'client', label: translate('clientPortal') },
                { value: 'link', label: translate('documentShareLinkMode') },
              ]}
              onChange={setMode}
            />
          )}
          {mode === 'client' ? (
            <ClientMode subject={subject} onClose={onClose} privateShare={privateShare} />
          ) : (
            <LinkMode key={subject.id} subject={subject} privateShare={privateShare} />
          )}
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  )
}

/** The server answers 404 for a file that cannot be shared (an HR file, or one outside the member's access). */
const unshareable = (error: unknown) => error instanceof ApiError && error.status === 404

function Unshareable() {
  return (
    <Callout tone="neutral" icon={Lock} title={translate('documentShareUnavailable')}>
      <p>{translate('documentShareUnavailableReason')}</p>
    </Callout>
  )
}

/** What is shared: a file, or a whole folder (`folderShareId`). */
type Subject = { id: string; folder: boolean; links: DocFile['links'] }

function MemberDownload({
  workspace,
  user,
  documentId,
  author,
}: {
  workspace: string
  user: string
  documentId: string
  author: string
}) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <details>
      <summary>{translate('member')}</summary>
      <PrivateWorkspaceRecipient workspace={workspace} user={user} />
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (busy) return
          const fields = new FormData(event.currentTarget)
          const key = fields.get('key')
          const pin = String(fields.get('fingerprint')).trim()
          setFailed(false)
          setBusy(true)
          try {
            if (!(key instanceof File) || !/^[a-f0-9]{64}$/i.test(pin)) throw new Error()
            savePrivateFile(
              await privateFileRequest(key, {
                operation: 'openGrantedMemberDocument',
                context: { workspace },
                documentId,
                author,
                user,
                expectedFingerprint: Uint8Array.from(pin.match(/../g)!, (byte) =>
                  parseInt(byte, 16),
                ),
              }),
            )
          } catch {
            setFailed(true)
          } finally {
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy}>
          <label>
            {translate('verifiedSenderFingerprint')}
            <Input name="fingerprint" required pattern="[a-fA-F0-9]{64}" />
          </label>
          <label>
            {translate('unlockFile')}
            <Input type="file" name="key" required />
          </label>
          <Button type="submit">{translate('download')}</Button>
        </fieldset>
      </form>
      {failed && <p role="alert">{translate('privateRecipientCredentials')}</p>}
    </details>
  )
}

function ClientMode({
  subject,
  onClose,
  privateShare,
}: {
  subject: Subject
  onClose: () => void
  privateShare: boolean
}) {
  const shares = useShares(subject.id)
  const participantShares = useParticipantShares(subject.id)
  const owners = useShareOwners(subject.id).data ?? []
  const clients = useShareClients()
  const actions = useShareActions(subject.id)
  const [chosen, setChosen] = useState<string | null>(null)
  const [participant, setParticipant] = useState('')
  const [expiry, setExpiry] = useState('never')
  // Sharing with a client other than the one it belongs to waits for a yes.
  const [confirming, setConfirming] = useState<{ client: string; owner: string } | null>(null)
  // With a participant chosen, the file goes to that person of the company only (never expiring).
  const session = useLoadedSession()
  const workspace = session?.workspace.id
  const [unlock, setUnlock] = useState<File>()
  const [publicKey, setPublicKey] = useState('')
  const [fingerprint, setFingerprint] = useState('')
  const [sender, setSender] = useState('')
  function resetRecipient() {
    setPublicKey('')
    setFingerprint('')
  }
  const add = useShareMutation(subject.id, async (clientId: string) => {
    let grant: { envelope: string; sender: string; digest: string } | undefined
    let signer = ''
    if (privateShare) {
      if (
        !session ||
        !workspace ||
        !unlock ||
        !/^[0-9a-f]{64}$/i.test(fingerprint) ||
        publicKey.length !== 1608
      )
        throw new Error(translate('privateRecipientCredentials'))
      const result = (await privateFileRequest(unlock, {
        operation: 'grantFile',
        user: session.user.id,
        documentId: subject.id,
        context: { workspace },
        publicKey: Uint8Array.from(atob(publicKey), (c) => c.charCodeAt(0)),
        expectedFingerprint: Uint8Array.from(fingerprint.match(/../g)!, (pair) =>
          parseInt(pair, 16),
        ),
      })) as { privateGrant: string; senderFingerprint: ArrayBuffer; objectDigest: string }
      grant = {
        envelope: result.privateGrant,
        sender: session.user.id,
        digest: result.objectDigest,
      }
      signer = Array.from(new Uint8Array(result.senderFingerprint), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
    }
    if (participant) await shareWithParticipant(subject.id, clientId, participant, grant)
    else
      await shareDocument(
        subject.id,
        clientId,
        expiryChoices().find((choice) => choice.value === expiry)?.seconds ?? undefined,
        grant,
      )
    setSender(signer)
    resetRecipient()
  })
  const blocked = unshareable(shares.error)
  const owned = new Set(owners.map((owner) => owner.client_id))
  const linked = new Set(subject.links.filter((link) => link.type === 'client').map((l) => l.id))
  const shared = new Set(shares.data?.map((share) => share.client_id))
  // Its own clients first, in the owners' order (its record's, its folder's, linked ones): the likely audience.
  const rank = (id: string) => {
    const at = owners.findIndex((owner) => owner.client_id === id)
    return at >= 0 ? at : linked.has(id) ? owners.length : owners.length + 1
  }
  const options = (clients.data ?? [])
    .filter((client) => !shared.has(client.id) || peopleWith(client, 'participant').length > 0)
    .toSorted((a, b) => rank(a.id) - rank(b.id))
    .map((client) => ({
      value: client.id,
      label: client.name,
      hint: owned.has(client.id)
        ? translate('documentShareOwnerHint')
        : linked.has(client.id)
          ? translate('documentShareLinkedHint')
          : (client.city ?? undefined),
      adornment: <Initials name={client.name} className="size-5 text-micro" />,
    }))
  const preselected = options.find((option) => rank(option.value) <= owners.length)?.value ?? ''
  const value = chosen ?? (blocked ? '' : preselected)
  const chosenClient = clients.data?.find((client) => client.id === value)
  const participantOptions = chosenClient?.is_company
    ? peopleWith(chosenClient, 'participant').map((person) => ({
        value: person.id,
        label: person.name,
      }))
    : []
  const access: Access[] = [
    ...(shares.data ?? []).map((share) => ({
      client_id: share.client_id,
      name: share.client_name,
      expires_at: share.expires_at,
    })),
    ...(participantShares.data ?? []).map((share) => ({
      client_id: share.client_id,
      participant_id: share.participant_id,
      name: `${share.participant_name} · ${share.client_name}`,
    })),
  ]
  const error = add.error ?? (blocked ? null : (shares.error ?? clients.error))
  const disabled = blocked || add.isPending
  const submit = (clientId: string) =>
    add.mutate(clientId, {
      onSuccess: () => {
        resetRecipient()
        setChosen(null)
        setParticipant('')
      },
    })

  return (
    <>
      {blocked && <Unshareable />}
      <form
        aria-label={translate('documentShareAddClient')}
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!value || disabled) return
          const owner = owners[0]
          if (owner && !owned.has(value)) {
            const name = clients.data?.find((client) => client.id === value)?.name ?? ''
            setConfirming({ client: name, owner: owner.client_name })
          } else submit(value)
        }}
      >
        <span className="text-body-sm font-medium">{translate('documentShareAddClient')}</span>
        {privateShare && (
          <>
            <label>
              {translate('privateUnlockFile')}
              <Input
                type="file"
                required
                disabled={disabled}
                onChange={(e) => setUnlock(e.target.files?.[0])}
              />
            </label>
            <label>
              {translate('privateRecipientPublicKey')}
              <Input
                required
                value={publicKey}
                disabled={disabled}
                onChange={(e) => setPublicKey(e.target.value.trim())}
              />
            </label>
            <label>
              {translate('privateRecipientFingerprint')}
              <Input
                required
                value={fingerprint}
                disabled={disabled}
                onChange={(e) => setFingerprint(e.target.value.trim())}
              />
            </label>
          </>
        )}
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9.5rem_auto]">
          <Combobox
            label={translate('client')}
            value={value}
            options={options}
            searchable
            disabled={options.length === 0 || disabled}
            placeholder={
              options.length === 0 ? translate('noClientsToShareWith') : translate('chooseAClient')
            }
            onChange={(next) => {
              resetRecipient()
              setChosen(next)
              setParticipant('')
            }}
          />
          <ExpiryPicker
            value={participant ? 'never' : expiry}
            onChange={setExpiry}
            disabled={disabled || participant !== ''}
          />
          <Button type="submit" size="lg" disabled={disabled || !value}>
            <Share2 />
            {translate(add.isPending ? 'sharing' : 'share')}
          </Button>
        </div>
        {participantOptions.length > 0 && (
          <Combobox
            label={translate('schedParticipant')}
            value={participant}
            options={participantOptions}
            onChange={(next) => {
              resetRecipient()
              setParticipant(next)
            }}
            onClear={() => {
              resetRecipient()
              setParticipant('')
            }}
            clearLabel={translate('shareWithWholeCompany')}
            placeholder={translate('shareWithWholeCompany')}
            disabled={disabled}
          />
        )}
      </form>
      {privateShare && sender && (
        <p>
          {translate('privateSenderFingerprint')} <code className="break-all">{sender}</code>
        </p>
      )}
      {confirming && (
        <ConfirmDialog
          tone="default"
          title={translate('documentShareOtherClientTitle', { client: confirming.client })}
          body={translate(
            subject.folder ? 'documentShareOtherClientFolder' : 'documentShareOtherClientFile',
            { owner: confirming.owner },
          )}
          confirmLabel={translate('share')}
          onDecide={(approved) => {
            setConfirming(null)
            if (approved) submit(value)
          }}
        />
      )}
      {error && <InlineError>{errorMessage(error)}</InlineError>}
      {!blocked && (
        <section className="grid gap-2" aria-label={translate('documentShareWithAccess')}>
          <h3 className="text-body-sm font-medium">{translate('documentShareWithAccess')}</h3>
          {shares.isSuccess && access.length === 0 ? (
            <p className="rounded-lg bg-muted/50 px-3 py-3 text-center text-body-sm text-muted-foreground">
              {translate(
                subject.folder ? 'documentShareFolderNobodyYet' : 'documentShareNobodyYet',
              )}
            </p>
          ) : (
            <ul className="grid max-h-64 overflow-y-auto rounded-lg border">
              {access.map((entry) => (
                <AccessRow
                  key={accessKey(entry)}
                  access={entry}
                  busy={actions.busy(accessKey(entry))}
                  onExpiry={(seconds) => actions.setExpiry(entry.client_id, seconds)}
                  onStop={() => actions.stop(entry)}
                  onOpenClient={onClose}
                />
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  )
}

function ExpiryPicker({
  value,
  onChange,
  disabled,
  withHour,
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  withHour?: boolean
}) {
  return (
    <Combobox
      label={translate('documentShareVisibleFor')}
      value={value}
      options={expiryChoices(withHour).map((choice) => ({
        value: choice.value,
        label: choice.label,
      }))}
      disabled={disabled}
      placeholder={translate('documentShareVisibleFor')}
      renderValue={(option) => (
        <span className="flex min-w-0 items-center gap-1.5">
          <CalendarClock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{option.label}</span>
        </span>
      )}
      onChange={onChange}
    />
  )
}

function AccessRow({
  access,
  busy,
  onExpiry,
  onStop,
  onOpenClient,
}: {
  access: Access
  busy: boolean
  onExpiry: (seconds: number | null) => void
  onStop: () => void
  onOpenClient: () => void
}) {
  return (
    <li className="flex min-w-0 items-center gap-3 border-t px-3 py-2.5 first:border-t-0">
      <Initials name={access.name} className="size-8" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        {/* The drawer opens in place of the dialog, which would otherwise cover it. */}
        <RecordLink
          href={`/clients?id=${encodeURIComponent(access.client_id)}`}
          title={access.name}
          onClick={onOpenClient}
          className="truncate text-body-sm font-medium underline underline-offset-2 hover:no-underline"
        >
          {access.name}
        </RecordLink>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-muted-foreground">
          <span className="inline-flex items-center gap-1 text-success">
            <Eye aria-hidden className="size-3.5" />
            {translate('documentShareVisibleInPortal')}
          </span>
          {access.participant_id ? (
            <span>{expiryText(null)}</span>
          ) : (
            <ExpiryMenu
              name={access.name}
              expiresAt={access.expires_at}
              disabled={busy}
              onChange={onExpiry}
            />
          )}
        </span>
      </span>
      {!access.participant_id && <ViewAsClientButton clientId={access.client_id} />}
      <Tip label={translate('documentShareStopFor', { name: access.name })}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={translate('documentShareStopFor', { name: access.name })}
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          disabled={busy}
          onClick={onStop}
        >
          <X />
        </Button>
      </Tip>
    </li>
  )
}

function LinkMode({ subject, privateShare }: { subject: Subject; privateShare: boolean }) {
  const fileId = subject.id
  const queryClient = useQueryClient()
  const links = useShareLinks(fileId, true)
  const [privateFolder, setPrivateFolder] = useState(false)
  const encrypted = privateShare || privateFolder
  const [singleUse, setSingleUse] = useState(false)
  const [expiry, setExpiry] = useState('7d')
  const session = useLoadedSession()
  const [unlock, setUnlock] = useState<File>()
  const [created, setCreated] = useState<{ id: string; url: string } | null>(null)
  const refreshLinks = () => queryClient.invalidateQueries({ queryKey: shareLinkKeys(fileId) })
  const review = useMutation({
    gcTime: 0,
    mutationFn: async ({ key, workspace, user }: { key: File; workspace: string; user: string }) =>
      (await privateFileRequest(key, {
        operation: 'reviewPublicFolderLink',
        folderId: fileId.slice('folder:'.length),
        context: { workspace },
        user,
      })) as { id: string; digest: string; name: string; size: number }[],
  })
  const reviewedFiles =
    review.variables?.key === unlock &&
    review.variables?.workspace === session?.workspace.id &&
    review.variables?.user === session?.user.id
      ? review.data
      : undefined
  const makeLink = useMutation({
    gcTime: 0,
    mutationFn: async (restoreId?: string) => {
      const seconds = expiryChoices(true).find((choice) => choice.value === expiry)?.seconds
      if (privateFolder) {
        if (!unlock || !session || !reviewedFiles?.length)
          throw new Error(translate('privateRecipientCredentials'))
        const link = (await privateFileRequest(unlock, {
          operation: 'createPublicFolderLink',
          folderId: fileId.slice('folder:'.length),
          context: { workspace: session.workspace.id },
          user: session.user.id,
          csrfToken: getCsrfToken(),
          expiresInSeconds: seconds ?? undefined,
          reviewedFiles: reviewedFiles.map(({ id, digest }) => ({ id, digest })),
        })) as { id: string; fragment: string }
        return {
          id: link.id,
          url: new URL(`/share/folder#${link.fragment}`, window.location.origin).href,
        }
      }
      if (privateShare) {
        if (!unlock || !session) throw new Error(translate('privateRecipientCredentials'))
        if (restoreId) {
          const fragment = (await privateFileRequest(unlock, {
            operation: 'restoreReceiptLink',
            context: { workspace: session.workspace.id },
            user: session.user.id,
            documentId: fileId,
            linkId: restoreId,
          })) as string
          return { id: restoreId, url: new URL(`/share#${fragment}`, window.location.origin).href }
        }
        const link = (await privateFileRequest(unlock, {
          operation: 'createPublicFileLink',
          context: { workspace: session.workspace.id },
          user: session.user.id,
          documentId: fileId,
          csrfToken: getCsrfToken(),
          singleUse,
          expiresInSeconds: seconds ?? undefined,
        })) as { id: string; fragment: string }
        return { id: link.id, url: new URL(`/share#${link.fragment}`, window.location.origin).href }
      }
      const link = await createShareLink(fileId, singleUse && !subject.folder, seconds ?? undefined)
      const page = subject.folder ? '/share/folder' : '/share'
      return { id: link.id, url: new URL(`${page}#${link.token}`, window.location.origin).href }
    },
    onSuccess: (link) => {
      review.reset()
      setCreated(link)
      void refreshLinks()
    },
    onError: () => {
      if (privateFolder) review.reset()
    },
  })
  const revoke = useMutation({
    mutationFn: (id: string) => revokeShareLink(fileId, id),
    onError: toastError,
    onSuccess: (_, id) => {
      if (created?.id === id) setCreated(null)
      toast.success(translate('documentShareLinkRevoked'))
      void refreshLinks()
    },
  })
  const blocked = unshareable(links.error)
  const disabled = blocked || makeLink.isPending || review.isPending
  const canCreate =
    !disabled && (!encrypted || unlock?.size === 32) && (!privateFolder || !!reviewedFiles?.length)
  const error = makeLink.error ?? review.error ?? (blocked ? null : links.error)
  return (
    <>
      {blocked && <Unshareable />}
      <form
        aria-label={translate('documentShareCreateLink')}
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (canCreate) makeLink.mutate()
        }}
      >
        <span className="text-body-sm font-medium">{translate('documentShareNewLink')}</span>
        {subject.folder && privateFileUploads && session && (
          <label className="flex min-h-11 items-center gap-2 text-body-sm">
            <input
              type="checkbox"
              checked={privateFolder}
              disabled={disabled}
              onChange={(event) => {
                review.reset()
                makeLink.reset()
                setPrivateFolder(event.currentTarget.checked)
              }}
            />
            {translate('documentSharePrivateFolderLink')}
          </label>
        )}
        {encrypted && (
          <label>
            {translate('unlockFile')}
            <Input
              type="file"
              disabled={disabled}
              onChange={(event) => {
                review.reset()
                makeLink.reset()
                setUnlock(event.currentTarget.files?.[0])
              }}
            />
          </label>
        )}
        {privateFolder && unlock?.size === 32 && session && !reviewedFiles && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            aria-busy={review.isPending}
            onClick={() => {
              makeLink.reset()
              review.mutate({ key: unlock, workspace: session.workspace.id, user: session.user.id })
            }}
          >
            {translate(review.isPending ? 'loading' : 'documentShareReviewFiles')}
          </Button>
        )}
        {privateFolder && reviewedFiles && (
          <div className="grid gap-1">
            <h3 className="text-body-sm font-medium">{translate('documentShareReviewedFiles')}</h3>
            <ul
              aria-label={translate('documentShareReviewedFiles')}
              className="max-h-56 overflow-y-auto rounded-lg border p-2"
            >
              {reviewedFiles.map((file) => (
                <li key={file.id} className="flex justify-between gap-2 text-body-sm">
                  <bdi className="min-w-0 break-all">{file.name}</bdi>
                  <span className="shrink-0 text-muted-foreground">{formatSize(file.size)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
          <ExpiryPicker value={expiry} onChange={setExpiry} disabled={disabled} withHour />
          {/* A folder's link opens many files, so it is never one-time. */}
          {!subject.folder && (
            <label className="flex h-9 cursor-pointer items-center gap-2 px-1 text-body-sm has-disabled:cursor-not-allowed has-disabled:opacity-50">
              <Switch checked={singleUse} onCheckedChange={setSingleUse} disabled={disabled} />
              {translate('documentShareSingleUse')}
            </label>
          )}
          <Button type="submit" size="lg" disabled={!canCreate}>
            <Link2 />
            {translate('documentShareCreateLink')}
          </Button>
        </div>
        <p className="text-caption text-muted-foreground">
          {translate(
            subject.folder
              ? privateFolder
                ? 'documentSharePrivateFolderLinkHint'
                : 'documentShareFolderLinkHint'
              : singleUse
                ? 'documentShareSingleUseHint'
                : 'documentShareLinkHint',
          )}
        </p>
      </form>
      {error && <InlineError>{errorMessage(error)}</InlineError>}
      {created && (
        <div className="grid gap-1.5 rounded-lg bg-success-surface p-3">
          <div className="flex gap-2">
            <Input
              aria-label={translate('documentShareLinkMode')}
              value={created.url}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button variant="outline" size="lg" type="button" onClick={() => copy(created.url)}>
              <Copy />
              {translate('copyLink')}
            </Button>
          </div>
          <p className="text-caption text-muted-foreground">{translate('documentShareSaveLink')}</p>
        </div>
      )}
      {links.data && links.data.length > 0 && (
        <section className="grid gap-2" aria-label={translate('documentShareLinks')}>
          <h3 className="text-body-sm font-medium">{translate('documentShareLinks')}</h3>
          <ul className="grid max-h-56 overflow-y-auto rounded-lg border">
            {links.data.map((link) => (
              <ShareLinkRow
                key={link.id}
                link={link}
                url={created?.id === link.id ? created.url : undefined}
                pending={revoke.isPending && revoke.variables === link.id}
                onRevoke={() => revoke.mutate(link.id)}
                onRestore={
                  privateShare && link.recoverable && canCreate
                    ? () => makeLink.mutate(link.id)
                    : undefined
                }
              />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

const copy = (url: string) =>
  void navigator.clipboard.writeText(url).then(
    () => toast.success(translate('linkCopied')),
    () => toast.error(translate('documentShareCopyFailed')),
  )

function ShareLinkRow({
  link,
  url,
  pending,
  onRevoke,
  onRestore,
}: {
  link: DocumentShareLink
  /** Known only right after the link was made: the server keeps a hash of its token. */
  url?: string
  pending: boolean
  onRevoke: () => void
  onRestore?: () => void
}) {
  const [openedAt] = useState(() => Date.now())
  const expired = link.expires_at && new Date(link.expires_at).getTime() <= openedAt
  const done = Boolean(link.used_at) || Boolean(expired)
  const status = link.used_at
    ? translate('documentShareLinkUsed')
    : expired
      ? translate('documentShareLinkExpired')
      : link.expires_at
        ? translate('documentShareUntil', { date: linkDate.format(new Date(link.expires_at)) })
        : translate('documentShareNoExpiry')
  const title = translate(link.single_use ? 'documentShareOneTimeLink' : 'documentShareLinkTitle')
  return (
    <li className="flex min-w-0 items-center gap-3 border-t px-3 py-2.5 first:border-t-0">
      <span
        aria-hidden
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground',
          !done && 'bg-brand-surface text-brand',
        )}
      >
        <Link2 className="size-4" />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-body-sm font-medium">{title}</span>
        <span className="text-caption text-pretty text-muted-foreground">
          {translate('documentShareLinkCreatedAt', {
            date: linkDate.format(new Date(link.created_at)),
          })}{' '}
          · {status}
        </span>
      </span>
      {url && (
        <Tip label={translate('copyLink').trim()}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={translate('copyLink').trim()}
            onClick={() => copy(url)}
          >
            <Copy />
          </Button>
        </Tip>
      )}
      {!url && onRestore && !done && (
        <Button type="button" variant="ghost" onClick={onRestore}>
          {translate('restore')}
        </Button>
      )}
      <Tip label={translate('documentShareRevokeLink')}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={translate('documentShareRevokeLink')}
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          disabled={pending}
          onClick={onRevoke}
        >
          <Trash2 />
        </Button>
      </Tip>
    </li>
  )
}

/** A small tooltip for an icon-only button. */
function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The client's portal, read-only in a new tab (the preview of the client's page). */
function ViewAsClientButton({ clientId }: { clientId: string }) {
  const start = useStartPortalPreview()
  return (
    <Tip label={translate('viewAsClient')}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={translate('viewAsClient')}
        className="text-muted-foreground"
        disabled={start.isPending}
        onClick={() => {
          // The tab opens at the click, so no popup blocker stops it; the link follows once the API made it.
          const tab = window.open('', '_blank')
          if (tab) tab.opener = null
          start.mutate(clientId, {
            onSuccess: (url) => {
              if (tab) tab.location.href = url
              else window.open(url, '_blank', 'noopener')
            },
            onError: (failure) => {
              tab?.close()
              toastError(failure)
            },
          })
        }}
      >
        <SquareArrowOutUpRight />
      </Button>
    </Tip>
  )
}

export const isShared = (file: Pick<DocFile, 'shared_with'>) => (file.shared_with?.length ?? 0) > 0

/** The one "Share with client" icon button (list row, grid card and preview), labelled by a tooltip; filled while the
 *  file is shared, naming with whom. */
export function ShareButton({
  file,
  onOpen,
}: {
  file: Pick<DocFile, 'name' | 'shared_with'>
  onOpen: () => void
}) {
  const shared = file.shared_with ?? []
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            data-shared={shared.length > 0 || undefined}
            aria-label={translate('documentShareAction', { name: file.name })}
            aria-pressed={shared.length > 0}
            onClick={(event) => {
              event.stopPropagation()
              onOpen()
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            className="relative z-[1] text-foreground/75 hover:text-foreground data-shared:bg-brand-surface data-shared:text-brand"
          >
            <Share2 className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {shared.length
            ? translate('sharedWithClient', {
                client: shared.map((share) => share.client_name).join(', '),
              })
            : translate('documentShareTitle')}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

'use client'
import { dateLocale } from '@helvetly/i18n'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@helvetly/ui/components/dropdown-menu'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, ChevronDown } from 'lucide-react'
import { toast } from 'sonner'

import { toastError } from '@/components/billing/upgrade-prompt'
import {
  changeShareExpiry,
  refreshDocuments,
  shareDocument,
  shareKeys,
  shareWithParticipant,
  unshareDocument,
  unshareWithParticipant,
} from '@/lib/documents'
import { translate } from '@/lib/i18n'

const HOUR = 3600
const DAY = 24 * HOUR

/** How long a share or link stays open: a few presets read faster than a number and a unit. */
export const expiryChoices = (withHour = false) => [
  { value: 'never', seconds: null, label: translate('documentShareNoExpiry') },
  ...(withHour
    ? [{ value: '1h', seconds: HOUR, label: translate('documentShareForHours', { count: 1 }) }]
    : []),
  ...[1, 7, 30, 90].map((days) => ({
    value: `${days}d`,
    seconds: days * DAY,
    label: translate('documentShareForDays', { count: days }),
  })),
]

const untilFormat = new Intl.DateTimeFormat(dateLocale, { dateStyle: 'medium' })

/** "Until 31 Jan 2027", or "No expiry". */
export const expiryText = (at?: string | null) =>
  at
    ? translate('documentShareUntil', { date: untilFormat.format(new Date(at)) })
    : translate('documentShareNoExpiry')

/** Seconds from `now` to `at` (at least one), so an undo gives the share back its own end. */
export const secondsLeft = (at: string | null | undefined, now = Date.now()) =>
  at ? Math.max(1, Math.round((Date.parse(at) - now) / 1000)) : undefined

/** Someone who sees the file in the portal: a client, or one participant of a company client. */
export type Access = {
  client_id: string
  name: string
  expires_at?: string | null
  participant_id?: string
}

export const accessKey = (access: Pick<Access, 'client_id' | 'participant_id'>) =>
  access.participant_id ?? access.client_id

/** Share, stop sharing (with Undo) and change the expiry of one file's portal shares; failures are toasts. */
export function useShareActions(fileId: string) {
  const queryClient = useQueryClient()
  const run = useMutation<void, unknown, { key: string; call: () => Promise<void> }>({
    mutationFn: ({ call }) => call(),
    onError: toastError,
    onSettled: () => {
      // The file's `shared_with` (cards, preview) changes with it.
      refreshDocuments(queryClient)
      return queryClient.invalidateQueries({ queryKey: shareKeys(fileId) })
    },
  })
  const restore = (access: Access) =>
    access.participant_id
      ? shareWithParticipant(fileId, access.client_id, access.participant_id)
      : shareDocument(fileId, access.client_id, secondsLeft(access.expires_at))
  return {
    busy: (key: string) => run.isPending && run.variables?.key === key,
    share: (clientId: string, seconds?: number | null) =>
      run.mutate({
        key: clientId,
        call: () => shareDocument(fileId, clientId, seconds ?? undefined),
      }),
    stop: (access: Access) =>
      run.mutate(
        {
          key: accessKey(access),
          call: () =>
            access.participant_id
              ? unshareWithParticipant(fileId, access.participant_id)
              : unshareDocument(fileId, access.client_id),
        },
        {
          onSuccess: () =>
            toast.success(translate('documentShareStopped', { name: access.name }), {
              action: {
                label: translate('undo'),
                onClick: () => run.mutate({ key: accessKey(access), call: () => restore(access) }),
              },
            }),
        },
      ),
    setExpiry: (clientId: string, seconds: number | null) =>
      run.mutate({ key: clientId, call: () => changeShareExpiry(fileId, clientId, seconds) }),
  }
}

/** The share's end as small text that opens a menu of new ends. */
export function ExpiryMenu({
  name,
  expiresAt,
  disabled,
  onChange,
}: {
  name: string
  expiresAt?: string | null
  disabled?: boolean
  onChange: (seconds: number | null) => void
}) {
  const text = expiryText(expiresAt)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={translate('documentShareExpiryFor', { name, expiry: text })}
          className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-sm text-caption text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-[state=open]:text-foreground"
        >
          <CalendarClock aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{text}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        <DropdownMenuLabel>{translate('documentShareVisibleFor')}</DropdownMenuLabel>
        {expiryChoices().map((choice) => (
          <DropdownMenuItem key={choice.value} onSelect={() => onChange(choice.seconds)}>
            {choice.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

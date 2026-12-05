'use client'
import { ActionMenuContent } from '@helvetly/ui/components/action-menu'
import { badgeVariants } from '@helvetly/ui/components/badge'
import { DropdownMenu, DropdownMenuTrigger } from '@helvetly/ui/components/dropdown-menu'
import { STATUS_TONES } from '@helvetly/ui/lib/status-tones'
import { cn } from '@helvetly/ui/lib/utils'
import { Ban, CircleCheck, ChevronDown, RotateCcw } from 'lucide-react'

import { cancellationAction, type Engagement } from '@/lib/engagements'
import { translate } from '@/lib/i18n'

import { EngagementStatusBadge, STATUS_LABELS, Tip } from './engagement-bits'

export type StatusChange = 'complete' | 'reopen' | 'cancel' | 'resume'

/**
 * The status chip, opening the status changes the engagement allows: done (or reopen) for anyone who may edit it,
 * cancel and resume for owners and admins. Without any, it stays a plain chip.
 */
export function EngagementStatusMenu({
  engagement,
  privileged,
  pending,
  onChange,
}: {
  engagement: Pick<Engagement, 'number' | 'status' | 'client' | 'cancelled_on'>
  privileged: boolean
  pending: boolean
  onChange: (change: StatusChange) => void
}) {
  const { status } = engagement
  const cancellation = cancellationAction(engagement)
  const actions = [
    (status === 'active' || status === 'ended') && {
      id: 'complete',
      group: 'status' as const,
      tone: 'success' as const,
      icon: <CircleCheck />,
      label: translate('markAsDone'),
      disabled: pending,
      onSelect: () => onChange('complete'),
    },
    status === 'done' && {
      id: 'reopen',
      group: 'status' as const,
      icon: <RotateCcw />,
      label: translate('reopenEngagement'),
      disabled: pending,
      onSelect: () => onChange('reopen'),
    },
    privileged &&
      cancellation !== null && {
        id: cancellation,
        group: 'status' as const,
        tone: cancellation === 'cancel' ? ('destructive' as const) : ('success' as const),
        icon: cancellation === 'cancel' ? <Ban /> : <RotateCcw />,
        label: cancellation === 'cancel' ? translate('cancelEngagement') : translate('resume'),
        disabled: pending,
        onSelect: () => onChange(cancellation),
      },
  ].filter((action) => action !== false)
  if (actions.length === 0) return <EngagementStatusBadge status={status} />

  return (
    <DropdownMenu>
      <Tip label={translate('changeStatus')}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${translate('changeStatus')}: ${STATUS_LABELS[status]}`}
            data-tone={STATUS_TONES.engagement[status]}
            className={cn(
              badgeVariants({ tone: STATUS_TONES.engagement[status] }),
              'cursor-pointer gap-1 pr-1.5 transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none',
            )}
          >
            {STATUS_LABELS[status]}
            <ChevronDown aria-hidden className="opacity-70" />
          </button>
        </DropdownMenuTrigger>
      </Tip>
      <ActionMenuContent
        kind="dropdown"
        align="start"
        menu={{ header: `#${engagement.number} · ${engagement.client.name}`, actions }}
      />
    </DropdownMenu>
  )
}

'use client'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { useState } from 'react'

import type { Engagement } from '@/lib/engagements'
import { translate } from '@/lib/i18n'

import { QuickLog } from './entry-log'

/** The "Log delivery" form, from the engagement's Entries card or a list row; it closes once logged. */
export function LogDeliveryDialog({
  engagement,
  onClose,
}: {
  engagement: Engagement
  onClose: () => void
}) {
  // Opened from state, not a DialogTrigger, so Radix has no trigger to give focus back to on close.
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="w-[min(520px,calc(100vw-2rem))] max-w-none! gap-0 rounded-2xl p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener?.focus()
        }}
      >
        <div className="grid gap-1 px-6 pt-6">
          <DialogTitle className="text-title-sm font-medium">
            {translate('logDelivery')}
          </DialogTitle>
          <DialogDescription className="truncate">
            {engagement.title} · #{engagement.number} · {engagement.client.name}
          </DialogDescription>
        </div>
        <div className="px-6 pt-5 pb-6">
          <QuickLog
            engagement={engagement}
            current={engagement.current_period}
            onLogged={onClose}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}

'use client'
import { Button } from '@helvetly/ui/components/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { FileUp, X } from 'lucide-react'
import { useState } from 'react'

import { offerUpgrade, useFeatureLock } from '@/components/billing/feature-lock'
import { PlanChip } from '@/components/billing/upgrade'
import { ImportDrawer } from '@/components/import/import-drawer'
import { useAI } from '@/lib/ai'
import { translate } from '@/lib/i18n'
import { useSession } from '@/lib/queries'

import { DashboardCard } from './dashboard-card'

const dismissedKey = (workspaceId: string, userId: string) =>
  `helvetly.dashboard.import-dismissed:${JSON.stringify([workspaceId, userId])}`

/**
 * Getting started: bring existing invoices and documents in through the AI import, which the welcome no longer asks
 * about. Shown until the person dismisses it or imports something (this browser); a plan without the AI import shows
 * the plan that has it, and the drawer explains the rest.
 */
export function ImportCard({ className }: { className?: string }) {
  const session = useSession().data
  const ai = useAI()
  const lock = useFeatureLock('ai_import')
  const key = session ? dismissedKey(session.workspace.id, session.user.id) : null
  const [dismissed, setDismissed] = useState(() => (key ? readFlag(key) : false))
  const [open, setOpen] = useState(false)
  const [created, setCreated] = useState(false)
  if (!key || !ai.available || dismissed) return null
  const dismiss = () => {
    setDismissed(true)
    writeFlag(key)
  }
  return (
    <DashboardCard
      title={translate('dashboardImportTitle')}
      icon={FileUp}
      tone="violet"
      className={className}
      actions={
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={translate('dismiss')}
              className="text-muted-foreground"
              onClick={dismiss}
            >
              <X />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{translate('dismiss')}</TooltipContent>
        </Tooltip>
      }
    >
      <div className="grid flex-1 content-between gap-4 px-4 pb-4">
        <p className="text-body-sm text-pretty text-muted-foreground">
          {translate('bringYourDataIntro')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => (lock ? offerUpgrade(lock) : setOpen(true))}
          >
            {translate('importDocuments')}
          </Button>
          {lock && <PlanChip feature={lock.feature} plan={lock.plan} />}
        </div>
      </div>
      {open && (
        <ImportDrawer
          kind="auto"
          onCreated={() => setCreated(true)}
          onClose={() => {
            setOpen(false)
            // Done once something came in; it leaves when its drawer closes, not under it.
            if (created) dismiss()
          }}
        />
      )}
    </DashboardCard>
  )
}

function readFlag(key: string) {
  try {
    return window.localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeFlag(key: string) {
  try {
    window.localStorage.setItem(key, '1')
  } catch {
    // Hidden for now; it comes back on the next visit when storage is unavailable.
  }
}

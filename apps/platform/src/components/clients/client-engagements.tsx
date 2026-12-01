'use client'
import { Badge } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { Loader } from '@helvetly/ui/components/loader'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'

import { EngagementStatusBadge, ProgressBar } from '@/components/engagements/engagement-bits'
import { EngagementForm } from '@/components/engagements/engagement-form'
import { RecordLink } from '@/components/record-link'
import { errorMessage } from '@/lib/api'
import {
  ALL_STATUSES,
  clientEngagementOrder,
  listEngagements,
  periodLabel,
} from '@/lib/engagements'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import { queryKeys } from '@/lib/queries'

/**
 * Every engagement of the client, running ones before finished ones (`clientEngagementOrder`), each with its number,
 * status and period (the first one, upcoming, before it starts), with a "New engagement" start.
 */
export function ClientEngagements({ clientId }: { clientId: string }) {
  const [creating, setCreating] = useState(false)
  const canWrite = useCan('write:engagements')
  const list = useQuery({
    queryKey: [...queryKeys.engagements, 'client', clientId],
    queryFn: () => listEngagements({ client_id: clientId, status: ALL_STATUSES, page_size: 50 }),
  })
  const rows = (list.data?.data ?? []).toSorted(clientEngagementOrder)

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[14px] font-medium">{translate('engagements')}</h2>
        {canWrite && (
          <Button onClick={() => setCreating(true)}>
            <Plus />
            {translate('newEngagement')}
          </Button>
        )}
      </div>
      {list.error ? (
        <p className="px-1 py-8 text-center text-sm text-muted-foreground">
          {errorMessage(list.error)}
        </p>
      ) : !list.data ? (
        <Loader className="min-h-32" />
      ) : rows.length === 0 ? (
        <p className="rounded-xl bg-card px-6 py-12 text-center text-[13px] text-muted-foreground shadow-elevation-1">
          {translate('noRunningEngagementsForThisClient')}
        </p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-xl bg-card shadow-elevation-1">
          {rows.map((e) => {
            const period = e.current_period ?? e.next_period
            return (
              <li key={e.id}>
                <RecordLink
                  href={`/engagements?id=${encodeURIComponent(e.id)}`}
                  className="grid w-full gap-1.5 px-4 py-3 text-left transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-muted/40"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Badge size="sm" className="font-code">
                      #{e.number}
                    </Badge>
                    <span className="min-w-0 truncate text-[14px]">{e.title}</span>
                    <span className="ml-auto shrink-0">
                      <EngagementStatusBadge status={e.status} />
                    </span>
                  </span>
                  {period && (
                    <>
                      <span className="text-[12.5px] text-muted-foreground">
                        {periodLabel(period)}
                        {!e.current_period &&
                          ` · ${translate('periodStartsOn', {
                            date: periodLabel({
                              starts_on: period.starts_on,
                              ends_on: period.starts_on,
                            }),
                          })}`}
                      </span>
                      <ProgressBar period={period} unit={e.unit} nested />
                    </>
                  )}
                </RecordLink>
              </li>
            )
          })}
        </ul>
      )}
      <EngagementForm open={creating} onOpenChange={setCreating} clientId={clientId} />
    </div>
  )
}

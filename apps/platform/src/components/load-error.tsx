import { Button } from '@helvetly/ui/components/button'
import { CloudOff, RotateCw } from 'lucide-react'

import { ApiError, errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'

/** A part of a page that could not be loaded: what failed, in words, and a way to try again. */
export function LoadError({
  what,
  error,
  onRetry,
}: {
  what: string
  error: unknown
  onRetry: () => void
}) {
  // A 404 here means the server does not offer this yet, not that something broke.
  const missing = error instanceof ApiError && error.status === 404
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-lg border border-dashed px-4 py-3.5 text-[13px]"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground [&_svg]:size-4">
        <CloudOff aria-hidden />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-medium">
          {translate('couldnTLoad2')}
          {what}
        </span>
        <span className="text-muted-foreground">
          {missing ? translate('thisIsnTAvailableOnThisServerYet') : errorMessage(error)}
        </span>
      </span>
      <Button variant="outline" size="sm" className="gap-1.5" onClick={onRetry}>
        <RotateCw className="size-3.5" aria-hidden />
        {translate('tryAgain2')}
      </Button>
    </div>
  )
}

/** A remote picker's read is pending or failed. Its other sources and local actions stay usable. */
export function LookupStatus({
  query,
  what,
}: {
  query: { isPending: boolean; error: Error | null; refetch: () => Promise<unknown> }
  what: string
}) {
  if (query.error)
    return <LoadError what={what} error={query.error} onRetry={() => void query.refetch()} />
  if (query.isPending)
    return (
      <output className="block py-3 text-center text-sm text-muted-foreground">
        {translate('searching')}
      </output>
    )
  return null
}

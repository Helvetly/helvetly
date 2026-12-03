'use client'
import { Button } from '@helvetly/ui/components/button'
import { ButtonGroup, ButtonGroupSeparator } from '@helvetly/ui/components/button-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { Paperclip, Send } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { ApiError } from '@/lib/api'
import { translate } from '@/lib/i18n'

/** A send the main part makes at once: the dialog's defaults, ready to post. */
export type QuickSend<Input> = { input: Input; post: (input: Input) => Promise<string> }

/**
 * Sends at once with what the dialog would prefill; `prepare` answers null when the dialog has something to ask (no
 * address, no draft), and a refused send (approval, mail not set up, a field) opens the dialog too. Only a send
 * whose outcome is unknown stays here, as the dialog would say it, since sending again could send twice.
 */
export function useQuickSend<Input>({
  prepare,
  onCompose,
  refresh,
}: {
  prepare: () => Promise<QuickSend<Input> | null>
  onCompose: () => void
  /** What to reload after an unknown outcome. */
  refresh: QueryKey
}) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const sendNow = async () => {
    if (pending) return
    setPending(true)
    try {
      const ready = await prepare().catch(() => null)
      if (!ready) return onCompose()
      try {
        toast.success(await ready.post(ready.input))
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'delivery_uncertain')) return onCompose()
        toast.error(translate('reminderDeliveryUnconfirmed'))
        void queryClient.invalidateQueries({ queryKey: refresh })
      }
    } finally {
      setPending(false)
    }
  }
  return { pending, sendNow: () => void sendNow() }
}

/**
 * A document's Send as one split control: the main part sends the email at once (`useQuickSend`), the icon part
 * opens it with its text and attachments to edit.
 */
export function SendSplitButton({
  label,
  tip,
  disabled,
  onSend,
  onCompose,
}: {
  label: string
  /** What the main part does. */
  tip?: string
  disabled?: boolean
  onSend: () => void
  onCompose: () => void
}) {
  const main = (
    <Button className="gap-1.5" disabled={disabled} onClick={onSend}>
      <Send /> {label}
    </Button>
  )
  return (
    <ButtonGroup aria-label={label}>
      {tip ? <Hint tip={tip}>{main}</Hint> : main}
      <ButtonGroupSeparator />
      <Hint tip={translate('editEmailAndAttachments')}>
        <Button
          size="icon"
          disabled={disabled}
          aria-label={translate('editEmailAndAttachments')}
          onClick={onCompose}
        >
          <Paperclip />
        </Button>
      </Hint>
    </ButtonGroup>
  )
}

function Hint({ tip, children }: { tip: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="max-w-64">{tip}</TooltipContent>
    </Tooltip>
  )
}

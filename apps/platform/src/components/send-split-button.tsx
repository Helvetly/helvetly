'use client'
import { Button } from '@helvetly/ui/components/button'
import { ButtonGroup, ButtonGroupSeparator } from '@helvetly/ui/components/button-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { Paperclip, Send } from 'lucide-react'
import type { ReactNode } from 'react'

import { translate } from '@/lib/i18n'

/**
 * A document's Send as one split control: the main part does what Send always did, the icon part opens the email
 * with its text and attachments to edit.
 */
export function SendSplitButton({
  label,
  tip,
  disabled,
  onSend,
  onCompose,
}: {
  label: string
  /** What the main part does, when its label alone could worry. */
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

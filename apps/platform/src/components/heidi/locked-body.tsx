'use client'
import { Button } from '@helvetly/ui/components/button'
import { HeidiSparkle } from '@helvetly/ui/components/heidi-mark'
import { PanelRightClose } from 'lucide-react'

import { UpgradeCard } from '@/components/billing/upgrade'
import { translate } from '@/lib/i18n'

import { useHeidi } from './heidi-provider'

/** A made-up exchange, only to show what Heidi does behind the offer; never sent anywhere. */
const EXAMPLE = [
  { role: 'user', text: translate('heidiExampleQuestion') },
  { role: 'assistant', text: translate('heidiExampleAnswer') },
  { role: 'user', text: translate('heidiExampleFollowUp') },
  { role: 'assistant', text: translate('heidiExampleDraft') },
] as const

/**
 * Heidi's panel on a plan without her: the usual header, an example conversation blurred and inert behind, and the
 * upgrade card on top. Nothing here talks to Heidi's API.
 */
export function LockedBody() {
  const heidi = useHeidi()
  return (
    <div data-slot="heidi-locked" className="relative flex h-full min-h-0 flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-1 border-b border-border/60 px-3">
        <HeidiSparkle className="mr-1.5 size-5" />
        <div className="mr-auto flex min-w-0 items-baseline gap-2">
          <h2 className="text-[15px] font-medium">{translate('heidi')}</h2>
          <span className="truncate text-[13px] text-muted-foreground">
            {translate('yourAIAssistant')}
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={translate('collapse')}
          onClick={() => heidi?.setOpen(false)}
          className="text-muted-foreground [&_svg]:stroke-[1.5]"
        >
          <PanelRightClose />
        </Button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <ol
          inert
          aria-hidden
          className="pointer-events-none grid gap-5 p-5 opacity-60 blur-[3px] select-none"
        >
          {EXAMPLE.map((message) => (
            <li
              key={message.text}
              className={
                message.role === 'user'
                  ? 'max-w-[80%] justify-self-end rounded-2xl bg-muted px-3.5 py-2 text-body-sm'
                  : 'text-body-sm text-pretty'
              }
            >
              {message.text}
            </li>
          ))}
          <li className="mt-2 h-24 rounded-2xl border bg-card" />
        </ol>
        <div className="absolute inset-0 grid place-items-center overflow-y-auto bg-linear-to-b from-card/30 to-card/80 p-4">
          <div className="w-full max-w-md rounded-xl bg-card shadow-elevation-1">
            <UpgradeCard feature="heidi" />
          </div>
        </div>
      </div>
    </div>
  )
}

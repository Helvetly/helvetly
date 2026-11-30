'use client'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import {
  Banknote,
  CalendarX,
  FileText,
  Hash,
  LogOut,
  Mail,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'

import type { HeidiConfirmation, HeidiEffect } from '@/lib/heidi'
import { translate } from '@/lib/i18n'

const effectIcons: Record<HeidiEffect['kind'], LucideIcon> = {
  delete: Trash2,
  email: Mail,
  number: Hash,
  pdf: FileText,
  financial: Banknote,
  irreversible: TriangleAlert,
  portal_sign_out: LogOut,
  sessions_cancelled: CalendarX,
}

function effectText({ kind, detail }: HeidiEffect): string {
  switch (kind) {
    case 'delete':
      return detail
        ? translate('heidiEffectDelete', { detail })
        : translate('heidiEffectDeleteRecord')
    case 'email':
      return detail
        ? translate('heidiEffectEmail', { detail })
        : translate('heidiEffectEmailClient')
    case 'number':
      return translate('heidiEffectNumber')
    case 'pdf':
      return translate('heidiEffectPdf')
    case 'financial':
      return translate('heidiEffectFinancial')
    case 'irreversible':
      return translate('heidiEffectIrreversible')
    case 'portal_sign_out':
      return translate('heidiEffectPortalSignOut')
    case 'sessions_cancelled':
      return translate('heidiEffectSessionsCancelled')
  }
}

/** A field's API name as words: due_date → Due date. */
const fieldLabel = (field: string) => {
  const words = field.replaceAll('_', ' ').replaceAll('.', ' · ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Heidi's write, shown before it runs: the record, every value it sets and what follows from it. */
export function HeidiConfirmCard({
  confirmation,
  onDecide,
}: {
  confirmation: HeidiConfirmation
  onDecide: (approved: boolean) => void
}) {
  const { target, changes = [], effects = [] } = confirmation
  return (
    <ConfirmDialog
      title={translate('heidiWillTitle', { action: confirmation.title })}
      body={confirmation.body}
      confirmLabel={confirmation.confirm_label}
      cancelLabel={translate('cancel')}
      tone={confirmation.tone}
      confirmIcon={
        effects.some((effect) => effect.kind === 'delete') ? undefined : <TriangleAlert />
      }
      onDecide={onDecide}
    >
      {(target || changes.length > 0 || effects.length > 0) && (
        <div className="mt-4 space-y-3 rounded-lg bg-muted/60 p-3 text-left text-body-sm">
          {target && (
            <p>
              <span className="text-muted-foreground">{translate('heidiConfirmTarget')}: </span>
              <span className="font-medium break-words">{target}</span>
            </p>
          )}
          {changes.length > 0 && (
            <ul aria-label={translate('heidiConfirmChanges')} className="space-y-1">
              {changes.map((change) => (
                <li key={change.field} className="break-words">
                  <span className="text-muted-foreground">{fieldLabel(change.field)}: </span>
                  {change.from !== undefined && (
                    <>
                      <del className="text-muted-foreground">{change.from}</del>
                      {' → '}
                    </>
                  )}
                  <span className="font-medium">{change.to}</span>
                </li>
              ))}
            </ul>
          )}
          {effects.length > 0 && (
            <ul aria-label={translate('heidiConfirmEffects')} className="space-y-1">
              {effects.map((effect) => {
                const Icon = effectIcons[effect.kind]
                return (
                  <li key={effect.kind} className="flex gap-2">
                    <Icon aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground" />
                    <span className="break-words">{effectText(effect)}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </ConfirmDialog>
  )
}

'use client'

import { languageTag } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { formatDate } from '@helvetly/ui/lib/format'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldOff, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { toastError } from '@/components/billing/upgrade-prompt'
import { ActionRow, SettingsSection } from '@/components/settings/layout'
import { useAI } from '@/lib/ai'
import { heidiApi, usageKey, type HeidiUsage } from '@/lib/heidi'
import { translate } from '@/lib/i18n'

const languageName = (code: string) =>
  new Intl.DisplayNames([languageTag], { type: 'language' }).of(code) ?? code

/**
 * The person's own approval, in this workspace, to send content to the AI model, and the way to withdraw it. Approving
 * stays where AI is first used (the AI approval dialog); after a withdrawal every AI entry point asks again.
 */
export function AIApprovalSettings() {
  const available = useAI('heidi').available
  const client = useQueryClient()
  const usage = useQuery({ queryKey: usageKey, queryFn: heidiApi.usage, enabled: available })
  const [confirming, setConfirming] = useState(false)
  const withdraw = useMutation({
    // A withdrawal names no notice version; only an approval does.
    mutationFn: () => heidiApi.setConsent({ granted: false, method: 'settings' }),
    onSuccess: ({ data }) => {
      client.setQueryData<HeidiUsage>(
        usageKey,
        (current) => current && { ...current, consent: data },
      )
      void client.invalidateQueries({ queryKey: usageKey })
      toast.success(translate('aiApprovalWithdrawn'))
    },
    onError: toastError,
  })
  if (!available || !usage.data?.provider_available) return null
  const consent = usage.data.consent
  const granted = consent?.granted === true
  return (
    <SettingsSection
      id="ai-approval"
      icon={Sparkles}
      title={translate('aiApprovalSettings')}
      description={translate('aiApprovalSettingsDescription')}
    >
      <ActionRow
        title={translate(granted ? 'aiApprovalGranted' : 'aiApprovalNotGranted')}
        description={
          granted && consent.changed_at
            ? [
                translate('aiApprovalGrantedOn', { date: formatDate(consent.changed_at) }),
                // Approvals from before the method and language were recorded say nothing about them.
                consent.method === 'checkbox' &&
                  consent.language &&
                  translate('aiApprovalRecordCheckbox', {
                    language: languageName(consent.language),
                  }),
              ]
                .filter(Boolean)
                .join(' ')
            : translate('aiApprovalAskedOnUse')
        }
      >
        {granted && (
          <Button
            variant="outline"
            size="sm"
            disabled={withdraw.isPending}
            onClick={() => setConfirming(true)}
          >
            <ShieldOff />
            {translate('aiApprovalWithdraw')}
          </Button>
        )}
      </ActionRow>
      {confirming && (
        <ConfirmDialog
          tone="destructive"
          confirmIcon={<ShieldOff />}
          title={translate('aiApprovalWithdrawTitle')}
          body={translate('aiApprovalWithdrawBody')}
          confirmLabel={translate('aiApprovalWithdraw')}
          onDecide={(approved) => {
            setConfirming(false)
            if (approved) withdraw.mutate()
          }}
        />
      )}
    </SettingsSection>
  )
}

'use client'
import { Loader } from '@helvetly/ui/components/loader'
import { FileSignature } from 'lucide-react'

import { ContractSignatureEditor } from '@/components/quotes/contract-signature'
import { DocumentDefaultsPage } from '@/components/settings/invoice-settings'
import { SettingsPage, SettingsSection } from '@/components/settings/layout'
import { SettingsHeader } from '@/components/settings/settings-tabs'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import { useSession } from '@/lib/queries'

export function DocumentSettingsPage() {
  const canReadSettings = useCan('read:invoice-settings')
  const canReadInvoices = useCan('read:invoices')
  const signature = canReadInvoices ? <ContractSignatureSettings /> : null
  if (canReadSettings) return <DocumentDefaultsPage signature={signature} />

  return (
    <>
      <SettingsHeader />
      <SettingsPage
        title={translate('documents')}
        description={translate('personalDocumentSettingsDescription')}
      >
        {signature}
      </SettingsPage>
    </>
  )
}

function ContractSignatureSettings() {
  const user = useSession().data?.user
  return (
    <SettingsSection
      id="contract-signature"
      data-section="contract-signature"
      icon={FileSignature}
      title={translate('yourSignatureForContracts')}
      description={translate('yourSignatureForContractsText')}
    >
      {user ? (
        <ContractSignatureEditor name={user.name || user.email} />
      ) : (
        <Loader className="min-h-40" />
      )}
    </SettingsSection>
  )
}

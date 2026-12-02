'use client'
import { locales } from '@helvetly/i18n'
import { FormField } from '@helvetly/ui/components/form-field'
import { useLanguage } from '@helvetly/ui/components/language-provider'
import { LanguageSelect } from '@helvetly/ui/components/language-select'
import { switchLanguage } from '@helvetly/ui/components/language-switcher'
import { Loader } from '@helvetly/ui/components/loader'
import { errorMessage } from '@helvetly/ui/lib/http'
import { cn } from '@helvetly/ui/lib/utils'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { translate } from '@/lib/i18n'
import {
  getPortalPreferences,
  portalKeys,
  savePortalPreferences,
  type PortalPreferences,
} from '@/lib/portal'

import { cardClass, RetryAlert } from './portal-bits'
import { SettingsRow } from './portal-settings-row'
import { useIsPreview } from './portal-shell'

const PORTAL_LANGUAGES = Object.keys(locales)
/** Client emails and documents are written in these. */
const EMAIL_LANGUAGES = ['en', 'de', 'fr', 'it']

/**
 * The login's languages, saved at once (no approval): the portal's, which follows the person to every device and
 * reloads the page in it, and the client's language of emails and new documents. They are chosen apart: emails come
 * in fewer languages than the portal, and the people reading them may not be the person in the portal.
 */
export function PortalLanguageSettings() {
  const queryClient = useQueryClient()
  const current = useLanguage()
  const preview = useIsPreview()
  const query = useQuery({ queryKey: portalKeys.preferences, queryFn: getPortalPreferences })
  const save = useMutation({
    mutationFn: savePortalPreferences,
    onSuccess: (saved, sent) => {
      queryClient.setQueryData(portalKeys.preferences, saved)
      if (sent.portal_language) switchLanguage(sent.portal_language)
      else toast.success(translate('emailLanguageSaved'))
    },
    onError: (error) => toast.error(errorMessage(error)),
  })

  return (
    <SettingsRow
      id="profile-language"
      title={translate('profileLanguage')}
      help={translate('profileLanguageHelp')}
    >
      <fieldset
        aria-labelledby="profile-language"
        disabled={preview || save.isPending}
        className={cn(cardClass, 'grid min-w-0 gap-5 p-5 sm:p-6')}
      >
        {query.isPending ? (
          <Loader className="min-h-16" />
        ) : query.error ? (
          <RetryAlert what={translate('profileLanguage')} onRetry={() => void query.refetch()} />
        ) : (
          <Fields
            preferences={query.data}
            current={current}
            onSave={(change) => save.mutate(change)}
          />
        )}
      </fieldset>
    </SettingsRow>
  )
}

function Fields({
  preferences,
  current,
  onSave,
}: {
  preferences: PortalPreferences
  current: string
  onSave: (change: Partial<PortalPreferences>) => void
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField
        id="portal-language"
        label={translate('portalLanguage')}
        tip={translate('portalLanguageTip')}
      >
        <LanguageSelect
          id="portal-language"
          value={current}
          languages={PORTAL_LANGUAGES}
          placeholder={translate('chooseALanguage')}
          onChange={(language) => {
            if (language !== current) onSave({ portal_language: language })
          }}
        />
      </FormField>
      {preferences.email_language !== null && (
        <FormField
          id="email-language"
          label={translate('emailLanguage')}
          tip={translate('emailLanguageTip')}
        >
          <LanguageSelect
            id="email-language"
            value={preferences.email_language}
            languages={EMAIL_LANGUAGES}
            placeholder={translate('chooseALanguage')}
            onChange={(language) => {
              if (language !== preferences.email_language) onSave({ email_language: language })
            }}
          />
        </FormField>
      )}
    </div>
  )
}

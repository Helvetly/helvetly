import { defaultLocale, languageHref, type Locale } from '@helvetly/i18n'

export const PLATFORM_URL = process.env.NEXT_PUBLIC_PLATFORM_URL ?? 'http://localhost:8000'
export const SUPPORT_EMAIL = 'support@helvetly.com'

export const signInUrl = (language: Locale) =>
  `${PLATFORM_URL}${language === defaultLocale ? '/login/' : languageHref('/login/', language)}`

'use client'
import { createTranslator, type Locale } from '@helvetly/i18n'
import { createContext, type ReactNode, use, useMemo } from 'react'

import { type MessageKey, translatorFor, type Translate } from '@/lib/i18n'

const WebMessagesContext = createContext<Translate | null>(null)

/** The static layout gives interactive controls the current page's wording. */
export function WebMessages({
  language,
  messages,
  children,
}: {
  language: Locale
  messages?: Record<MessageKey, string>
  children: ReactNode
}) {
  const translate = useMemo(
    () => (messages ? createTranslator(messages, language) : translatorFor(language)),
    [language, messages],
  )
  return <WebMessagesContext value={translate}>{children}</WebMessagesContext>
}

export function useWebTranslate(language: Locale) {
  return use(WebMessagesContext) ?? translatorFor(language)
}

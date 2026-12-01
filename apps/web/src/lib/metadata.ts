import { type Locale, localeDetails, locales } from '@helvetly/i18n'
import type { Metadata } from 'next'

import { translatorFor } from '@/lib/i18n'
import { publicAlternates } from '@/lib/public-paths'

export const SITE_URL = 'https://www.helvetly.com'
export const TITLE_TEMPLATE = '%s · Helvetly'
/** What search results show of a title and of a description (the lower bound keeps a snippet informative). */
export const MAX_TITLE = 60
export const DESCRIPTION_LENGTH = { min: 110, max: 160 }
const IMAGE = { url: '/og.png', width: 1200, height: 630, alt: 'Helvetly' }

/** Open Graph wants `en_GB`, not the `en-GB` of hreflang. */
const ogLocale = (languageTag: string) => languageTag.replace('-', '_')

/**
 * A page's title and description, its canonical and language links, and the same words for link previews.
 * Next merges `openGraph` and `twitter` shallowly, so every page sets them whole rather than inheriting the layout's.
 */
export function pageMetadata(
  lang: Locale,
  path: string,
  title: string | { absolute: string },
  description: string,
): Metadata {
  const branded = typeof title === 'string' ? TITLE_TEMPLATE.replace('%s', title) : title.absolute
  // Search results cut titles after about 60 characters: a long title goes without the brand.
  const fullTitle = branded.length > MAX_TITLE && typeof title === 'string' ? title : branded
  const alternates = publicAlternates(path, lang)
  return {
    alternates,
    title: fullTitle === branded ? title : { absolute: fullTitle },
    description,
    openGraph: {
      type: 'website',
      siteName: 'Helvetly',
      title: fullTitle,
      description,
      url: alternates.canonical,
      locale: ogLocale(localeDetails(lang).languageTag),
      alternateLocale: Object.entries(locales)
        .filter(([code]) => code !== lang && code in alternates.languages)
        .map(([, { languageTag }]) => ogLocale(languageTag)),
      images: [IMAGE],
    },
    twitter: { card: 'summary_large_image', title: fullTitle, description, images: [IMAGE] },
  }
}

export function notFoundMetadata(lang: Locale): Metadata {
  const translate = translatorFor(lang)
  return {
    title: { absolute: `404 · ${translate('lostInThe')}${translate('alps')} · Helvetly` },
    description: translate('thisPageDoesNotExistOrItMovedThe'),
    robots: { index: false },
    alternates: null,
    openGraph: null,
    twitter: null,
  }
}

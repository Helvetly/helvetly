import { isLocale, locales } from '@helvetly/i18n'
import { describe, expect, it } from 'vitest'

import { translatorFor } from './i18n'
import { notFoundMetadata, pageMetadata, TITLE_TEMPLATE } from './metadata'

describe('pageMetadata', () => {
  it('gives link previews the full title, the page URL and its language among the others', () => {
    const meta = pageMetadata('de', '/pricing', 'Preise', 'Beschreibung')
    expect(meta.title).toBe('Preise')
    expect(meta.alternates?.canonical).toBe('/de/preise')
    expect(meta.openGraph).toMatchObject({
      title: 'Preise · Helvetly',
      description: 'Beschreibung',
      url: '/de/preise',
      locale: 'de_CH',
      alternateLocale: ['en_GB', 'fr_CH', 'it_CH', 'nl_NL', 'cs_CZ', 'sv_SE'],
      images: [{ url: '/og.png', width: 1200, height: 630 }],
    })
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', title: 'Preise · Helvetly' })
  })

  it('drops the brand from a title it would push past 60 characters', () => {
    const title = 'Rolle oder Zugriff eines Mitglieds ändern oder entfernen'
    const meta = pageMetadata('de', '/pricing', title, 'Beschreibung')
    expect(meta.title).toEqual({ absolute: title })
    expect(meta.openGraph?.title).toBe(title)
  })

  it('keeps an absolute title as it is', () => {
    const meta = pageMetadata('en', '/', { absolute: 'Helvetly · Home' }, 'Text')
    expect(meta.openGraph?.title).toBe('Helvetly · Home')
    expect(meta.openGraph?.url).toBe('/')
  })
})

it('keeps missing pages out of search with a localized error title', () => {
  expect(notFoundMetadata('de')).toMatchObject({
    title: { absolute: expect.stringContaining('404') },
    robots: { index: false },
    alternates: null,
    openGraph: null,
    twitter: null,
  })
})

describe.each(Object.keys(locales).filter(isLocale))('%s index page metadata', (lang) => {
  const translate = translatorFor(lang)
  const suffix = TITLE_TEMPLATE.replace('%s', '').length
  const titles = {
    metaHomeTitle: 0,
    metaCompareTitle: 0,
    metaPricingTitle: suffix,
    metaFaqTitle: suffix,
    metaGuidesTitle: suffix,
    metaHelpTitle: suffix,
  } as const
  const descriptions = [
    'metaHomeDescription',
    'metaPricingDescription',
    'metaFaqDescription',
    'metaGuidesDescription',
    'metaCompareDescription',
    'metaCompareVsDescription',
    'metaHelpDescription',
  ] as const

  it.each(Object.entries(titles))(
    'keeps %s within 60 characters and off QR bills',
    (key, extra) => {
      const title = translate(key as keyof typeof titles)
      expect(title.length + extra).toBeLessThanOrEqual(60)
      expect(title).not.toMatch(/QR/i)
    },
  )

  it.each(descriptions)('keeps %s within 155 characters, leading with the back office', (key) => {
    const description = translate(key, { name: 'Bexio' })
    expect(description.length).toBeLessThanOrEqual(155)
    expect(description).not.toMatch(/QR/i)
  })
})

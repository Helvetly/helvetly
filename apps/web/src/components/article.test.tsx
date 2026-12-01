import { publicHref } from '@helvetly/i18n/public-href'
import { describe, expect, it } from 'vitest'

import { articleSchema } from '@/components/article'
import { readArticle } from '@/lib/content'
import { SITE_URL } from '@/lib/metadata'

describe('articleSchema', () => {
  it.each([
    ['guides', 'swiss-vat'],
    ['help', 'void-an-invoice'],
  ] as const)('describes a German %s article at its German address', (collection, slug) => {
    const article = readArticle(collection, slug, 'de')
    if (!article) throw new Error(`no German ${collection}/${slug}`)
    const data = articleSchema('de', `/${collection}/${slug}`, article)
    expect(data).toMatchObject({
      '@type': 'Article',
      headline: article.title,
      description: article.description,
      inLanguage: 'de-CH',
      dateModified: article.updated,
      mainEntityOfPage: SITE_URL + publicHref(`/${collection}/${slug}`, 'de'),
      publisher: { '@id': `${SITE_URL}/#organization` },
    })
  })
})

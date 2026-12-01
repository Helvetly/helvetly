import { type Locale, localeDetails } from '@helvetly/i18n'
import { publicHref } from '@helvetly/i18n/public-href'
import { isValidElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { Cta } from '@/components/cta'
import { Container } from '@/components/section'
import type { Article } from '@/lib/content'
import { formatDay } from '@/lib/content'
import { perLanguage, translatorFor } from '@/lib/i18n'
import { slugify } from '@/lib/legal'
import { SITE_URL } from '@/lib/metadata'
import { publicAlternates } from '@/lib/public-paths'
import { siteIn } from '@/lib/site'

function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return text(node.props.children)
  return ''
}

// Section headings get ids for "On this page"; links to other sites open in place, marked as external.
const markdownIn = perLanguage((translate, language): Components => ({
  table: ({ children }) => (
    <section aria-label={translate('table')} tabIndex={0} className="legal-table">
      <table>{children}</table>
    </section>
  ),
  h2: ({ children }) => <h2 id={slugify(text(children))}>{children}</h2>,
  a: ({ href = '', children }) =>
    href.startsWith('http') ? (
      <a href={href} rel="noopener">
        {children}
      </a>
    ) : (
      <a href={publicHref(href, language)}>{children}</a>
    ),
}))

const helvetly = {
  '@type': 'Organization',
  '@id': `${SITE_URL}/#organization`,
  name: 'Helvetly',
  url: SITE_URL,
  logo: `${SITE_URL}/apple-icon.png`,
}

/** Schema.org Article for search engines; the canonical URL is the language's own. */
export function articleSchema(lang: Locale, path: string, article: Article) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.description,
    inLanguage: localeDetails(lang).languageTag,
    dateModified: article.updated,
    image: `${SITE_URL}/og.png`,
    mainEntityOfPage: SITE_URL + publicAlternates(path, lang).canonical,
    author: helvetly,
    publisher: helvetly,
  }
}

/** A guide or help article: its section list beside the text, then a call to try Helvetly. */
export function ArticleView({
  lang,
  path,
  article,
  kicker,
  aside,
}: {
  lang: Locale
  /** The article's English path, such as `/guides/swiss-vat`. */
  path: string
  article: Article
  kicker: ReactNode
  aside?: ReactNode
}) {
  const translate = translatorFor(lang)
  return (
    <main className="pt-32 pb-24 sm:pt-40">
      <script
        type="application/ld+json"
        // JSON.stringify output is safe in a script once no "<", ">" or "&" is left as markup.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(articleSchema(lang, path, article)).replace(
            /[<>&]/g,
            (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
          ),
        }}
      />
      <Container className="grid gap-12 lg:grid-cols-[240px_1fr]">
        <aside className="hidden lg:block">
          <nav
            aria-label={translate('onThisPage')}
            className="sticky top-28 flex flex-col gap-1 text-body-sm"
          >
            {aside}
            {article.headings.length > 0 && (
              <>
                <p className="mt-6 px-3 text-caption font-medium text-muted-foreground uppercase first:mt-0">
                  {translate('onThisPage')}
                </p>
                {article.headings.map((h) => (
                  <a
                    key={h.id}
                    href={`#${h.id}`}
                    className="px-3 py-1 leading-snug text-muted-foreground hover:text-foreground"
                  >
                    {h.text}
                  </a>
                ))}
              </>
            )}
          </nav>
        </aside>
        <article className="min-w-0">
          <div className="text-body-sm text-muted-foreground">{kicker}</div>
          <h1 className="text-subhero mt-3 max-w-3xl font-semibold text-balance wrap-anywhere">
            {article.title}
          </h1>
          <p className="text-lead mt-4 max-w-4xl text-balance text-muted-foreground">
            {article.description}
          </p>
          <p className="mt-4 text-body-sm text-muted-foreground">
            {translate('updated')}
            {formatDay(article.updated, lang)}
            {article.readingMinutes
              ? translate('minRead2', { readingMinutes: article.readingMinutes })
              : ''}
          </p>
          <div className="prose-legal mt-8">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownIn(lang)}>
              {article.markdown}
            </ReactMarkdown>
          </div>
          <div className="night dark mt-14 flex max-w-3xl flex-col items-start gap-4 overflow-hidden rounded-3xl p-7 text-white sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-title-sm font-semibold">{translate('letHelvetlyDoTheBusywork')}</p>
              <p className="mt-1 text-body-sm text-white/70">
                {translate('qrInvoicesRemindersAndTheVATReturnInOne')}
              </p>
            </div>
            <Cta href={siteIn(lang).START_URL} className="shrink-0">
              {translate('startYourFreeTrial')}
            </Cta>
          </div>
        </article>
      </Container>
    </main>
  )
}

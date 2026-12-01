import { locales } from '@helvetly/i18n'
import { publicHref } from '@helvetly/i18n/public-href'

import { FaqSection } from '@/components/faq'
import { About } from '@/components/home/about'
import { Features } from '@/components/home/features'
import { HeidiSection } from '@/components/home/heidi-section'
import { Hero } from '@/components/home/hero'
import { Standards } from '@/components/home/standards'
import { Steps } from '@/components/home/steps'
import { Trust } from '@/components/home/trust'
import { PricingProvider } from '@/components/offer-provider'
import { PricingCards } from '@/components/pricing-cards'
import { Container, SectionHeading } from '@/components/section'
import { languageOf, translatorFor } from '@/lib/i18n'
import { SITE_URL } from '@/lib/metadata'
import { YEARLY_DISCOUNT_PERCENT } from '@/lib/plans'

type Props = { params: Promise<{ lang?: string }> }

export default async function HomePage({ params }: Props) {
  const lang = await languageOf(params)
  const translate = translatorFor(lang)
  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${SITE_URL}/#organization`,
        name: 'Helvetly',
        url: SITE_URL,
        logo: `${SITE_URL}/apple-icon.png`,
        // No SoftwareApplication node: Google's Software App result needs ratings or reviews, which we do not have.
        description: translate('whatIsHelvetlyAnswer'),
        sameAs: ['https://github.com/Helvetly/helvetly'],
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        name: 'Helvetly',
        url: SITE_URL,
        inLanguage: Object.values(locales).map(({ languageTag }) => languageTag),
        publisher: { '@id': `${SITE_URL}/#organization` },
      },
    ],
  }
  return (
    <main>
      <script
        type="application/ld+json"
        // JSON.stringify output is safe in a script once "<" cannot close it.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replaceAll('<', '\\u003c'),
        }}
      />
      <Hero lang={lang} />
      <Standards lang={lang} />
      <About lang={lang} />
      <Features lang={lang} />
      <HeidiSection lang={lang} />
      <Steps lang={lang} />
      <Trust lang={lang} />
      <section id="pricing" className="py-12 sm:py-16">
        <Container>
          <SectionHeading
            className="lg:max-w-5xl [&>h2]:max-w-2xl"
            eyebrow={translate('pricing')}
            title={
              <>
                {translate('knowYourBill')}
                <span className="accent ink-gradient">{translate('beforeItArrives')}</span>
                {translate('pricingHeadingEnd')}
              </>
            }
            lead={translate('startFreeThenGrowPricingLead', {
              YEARLY_DISCOUNT_PERCENT: YEARLY_DISCOUNT_PERCENT,
            })}
          />
          <div className="mt-12">
            <PricingProvider>
              <PricingCards />
            </PricingProvider>
          </div>
        </Container>
      </section>
      <FaqSection
        lang={lang}
        id="faq"
        eyebrow={translate('questions')}
        title={
          <>
            {translate('goodTo')}
            <span className="accent ink-gradient">{translate('know')}</span>
          </>
        }
        lead={translate('whatPeopleAskBeforeTheyMoveTheirBooksTo')}
        card={{
          title: translate('heidiAnswersTheRest'),
          body: translate('insideHelvetlyPressJOnAnyPageAndAsk'),
          href: publicHref('/security', lang),
          link: translate('howHeidiTreatsYourData'),
        }}
        teaser="home"
      />
    </main>
  )
}

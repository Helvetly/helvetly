import type { Metadata } from 'next'

import { FaqSection } from '@/components/faq'
import { PricingProvider } from '@/components/offer-provider'
import { PageHero } from '@/components/page-hero'
import { PlanTable } from '@/components/plan-table'
import { PricingCards } from '@/components/pricing-cards'
import { Container, SectionHeading } from '@/components/section'
import { languageOf, translatorFor } from '@/lib/i18n'
import { pageMetadata } from '@/lib/metadata'
import { TRIAL } from '@/lib/plans'
import { siteIn } from '@/lib/site'

type Props = { params: Promise<{ lang?: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const lang = await languageOf(params)
  const translate = translatorFor(lang)
  return pageMetadata(
    lang,
    '/pricing',
    translate('metaPricingTitle'),
    translate('metaPricingDescription'),
  )
}

export default async function PricingPage({ params }: Props) {
  const lang = await languageOf(params)
  const translate = translatorFor(lang)
  return (
    <main>
      <PageHero
        eyebrow={translate('pricing')}
        title={
          <>
            {translate('clearPrices')}
            <span className="accent">{translate('perPerson2')}</span>
          </>
        }
        lead={translate('everyTeamMemberIsBilledAtThePlanS')}
      />
      <PricingProvider>
        <section className="pb-8">
          <Container>
            <PricingCards />
          </Container>
        </section>
        <section id="compare-plans" className="scroll-mt-24 pt-16 pb-24">
          <Container>
            <SectionHeading
              eyebrow={translate('comparePlans')}
              title={translate('whatEachPlanIncludes')}
              lead={translate('seeWhatIsIncludedAndWhatIsNotBefore')}
            />
            <div data-reveal className="mt-12">
              <PlanTable />
            </div>
          </Container>
        </section>
      </PricingProvider>
      <FaqSection
        lang={lang}
        eyebrow={translate('billingQuestions')}
        title={
          <>
            {translate('beforeYou')}
            <span className="accent">{translate('choose')}</span>
          </>
        }
        lead={translate('trialsVATLimitsAndChangingPlansInShortAnswers')}
        card={{
          title: translate('tryProForDays', { days: TRIAL.days }),
          body: translate('upToPeopleWithSmallerTrialAllowancesThenPick', {
            members: TRIAL.members,
          }),
          href: siteIn(lang).START_URL,
          link: translate('startYourFreeTrial'),
        }}
        teaser="pricing"
      />
    </main>
  )
}

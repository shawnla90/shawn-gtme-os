import type { Metadata } from 'next'
import { setRequestLocale } from 'next-intl/server'
import { BreadcrumbSchema } from '@shawnos/shared/components'
import { hreflang } from '../../../i18n/hreflang'
import { WrappedView } from './WrappedView'
import { SHAWN, money, share, short, totals } from './wrappedData'
import './wrapped.css'

const SITE_URL = 'https://shawnos.ai'

type Props = { params: Promise<{ locale: string }> }

export function generateMetadata(): Metadata {
  const t = totals(SHAWN)
  const title = `AI Wrapped ${SHAWN.year}: ${short(t.tokens)} tokens`
  const description = `${short(t.tokens)} tokens across ${t.tools.map((x) => x.name).join(', ')}. ${share(t.kinds[2], t.tokens)} read from cache, ${money(
    t.usd,
  )} at API list price. Make your own card from the logs on your computer.`
  const image = { url: '/wrapped/shawn-2026.png', width: 1200, height: 630 }
  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}/wrapped`, languages: hreflang('/wrapped') },
    openGraph: { title, description, url: `${SITE_URL}/wrapped`, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  }
}

export default async function WrappedPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)
  return (
    <main className="wr-shell">
      <BreadcrumbSchema items={[{ name: 'AI Wrapped', url: `${SITE_URL}/wrapped` }]} />
      <WrappedView>
        <section className="wr-section">
          <h2>How I counted</h2>
          <p>
            Add up the raw logs and you get about 41 billion. Claude Code writes one line per piece of a reply and repeats the token count on every line,
            so a plain sum counts the same reply about 2.4 times. Codex helpers start with a copy of their parent&apos;s total. Take both out and the year is{' '}
            {short(totals(SHAWN).tokens)}.
          </p>
          <p>
            About {short(SHAWN.estimated)} of that is an estimate. Claude Code deletes its logs after 30 days and I only started keeping them in July, so
            February to June comes from its own summary with the repeats divided out. That puts the year between 30.0B and 33.2B. For Cursor in October
            and November and for Codex in June, the totals are measured and the split between input, output and cache is not.
          </p>
          <p>
            Missing: April 22 to May 14 and July 1 to 14. I typed over a thousand prompts in those weeks, but Claude Code had already deleted the logs.
            January, everything I ran on my MacBook Neo, and Cursor before October are missing too. The real number is higher. Counted through
            midday on December 31.
          </p>
          <p>
            API value is what the same tokens would cost at list price. I mainly run on flat monthly plans, so treat it as a yardstick.
          </p>
        </section>
      </WrappedView>
    </main>
  )
}

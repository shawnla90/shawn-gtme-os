import type { Metadata } from 'next'
import { setRequestLocale } from 'next-intl/server'
import { BreadcrumbSchema } from '@shawnos/shared/components'
import { hreflang } from '../../../i18n/hreflang'
import Breadcrumbs from '../../../components/Breadcrumbs'
import MagneticButton from '../../../components/smoothui/magnetic-button'

const SITE_URL = 'https://shawnos.ai'
const PAGE_PATH = '/gtm-hiring-kit'
const FILE_NAME = 'gtm-engineer-hiring-kit_2026-11-29.xlsx'
const FILE_HREF = `/downloads/${FILE_NAME}`

const title = 'GTM engineer hiring kit | shawnos.ai'
const description =
  '39 open GTM engineer roles at 25 companies, pulled November 29, 2026. Download the workbook. Pay columns are posted ranges.'

type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata(): Promise<Metadata> {
  return {
    title,
    description,
    alternates: {
      canonical: `${SITE_URL}${PAGE_PATH}`,
      languages: hreflang(PAGE_PATH),
    },
    openGraph: {
      title,
      description,
      url: `${SITE_URL}${PAGE_PATH}`,
      images: [
        {
          url: '/og?title=GTM+engineer+hiring+kit&subtitle=39+open+roles+%C2%B7+Nov+29%2C+2026',
          width: 1200,
          height: 630,
        },
      ],
    },
    twitter: {
      title,
      description,
      images: ['/og?title=GTM+engineer+hiring+kit&subtitle=39+open+roles+%C2%B7+Nov+29%2C+2026'],
    },
  }
}

const STEPS = [
  'Filter to your archetype and pick 3 to 5 roles where you already match most of the requirements.',
  'Apply through the link first.',
  'Message the person in Who to reach with proof: a short video, a live link, or a repo doing the job.',
  'Name the posting and one line from it you already do. Three or four sentences.',
  'Low confidence or not found? Ask who owns the role instead of pitching. Follow up once, a week later, with something new.',
]

export default async function GtmHiringKitPage({ params }: Props) {
  const { locale } = await params
  setRequestLocale(locale)

  const docSchema = {
    '@context': 'https://schema.org',
    '@type': 'DigitalDocument',
    name: 'GTM engineer hiring kit',
    encodingFormat: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    url: `${SITE_URL}${FILE_HREF}`,
    dateModified: '2026-11-29',
    description,
  }

  return (
    <>
      <BreadcrumbSchema items={[{ name: 'GTM engineer hiring kit', url: `${SITE_URL}${PAGE_PATH}` }]} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(docSchema) }} />
      <style>{`
        .kit-page { max-width: 760px; margin: 0 auto; padding: 48px 0 96px; }
        .kit-kicker { font-family: var(--font-mono); font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--text-muted); margin: 0 0 14px; }
        .kit-h1 { font-size: clamp(32px, 5vw, 52px); font-weight: 700; line-height: 1.05; letter-spacing: -0.03em; color: var(--text-primary); margin: 0 0 16px; }
        .kit-lead { font-size: 17px; color: var(--text-secondary); line-height: 1.65; max-width: 640px; margin: 0 0 28px; }
        .kit-file { font-family: var(--font-mono); font-size: 12px; color: var(--text-muted); margin: 14px 0 0; }
        .kit-file a { color: var(--text-secondary); }
        .kit-h2 { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; color: var(--text-primary); margin: 40px 0 12px; }
        .kit-copy { font-size: 15px; line-height: 1.65; color: var(--text-secondary); margin: 0 0 14px; }
        .kit-steps { margin: 0; padding-left: 1.25em; list-style: decimal; color: var(--text-secondary); }
        .kit-steps li { font-size: 15px; line-height: 1.6; margin: 0 0 10px; }
        .kit-steps li::marker { color: var(--text-muted); font-variant-numeric: tabular-nums; }
        .kit-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; padding: 0; list-style: none; }
        .kit-tabs li { font-family: var(--font-mono); font-size: 12px; color: var(--text-secondary); background: var(--canvas-subtle); border: 1px solid var(--canvas-border); border-radius: var(--radius-pill); padding: 4px 10px; }
      `}</style>

      <article className="kit-page">
        <Breadcrumbs items={[{ label: 'gtm hiring kit' }]} />
        <p className="kit-kicker">// hiring kit · Nov 29, 2026</p>
        <h1 className="kit-h1">GTM engineer hiring kit</h1>
        <p className="kit-lead">
          39 open GTM engineer, forward deployed, applied AI, and growth engineer roles at 25 companies.
          Pulled November 29, 2026 from company Ashby and Greenhouse feeds.
        </p>
        <MagneticButton asChild>
          <a href={FILE_HREF} download={FILE_NAME}>
            Download the workbook
          </a>
        </MagneticButton>
        <p className="kit-file">
          <a href={FILE_HREF}>{FILE_NAME}</a>
        </p>

        <h2 className="kit-h2">What is in the sheet</h2>
        <ul className="kit-tabs">
          <li>START HERE</li>
          <li>Open roles (Nov 29)</li>
          <li>New since Nov 23</li>
          <li>Closed since Nov 23</li>
          <li>Closed Oct 24 to Nov 16</li>
          <li>Archetypes + scores</li>
        </ul>
        <p className="kit-copy">
          Each open role has the apply link on the company&apos;s own job board, the posted pay range and midpoint,
          minimum years asked, key requirements, and 1 to 5 scores for coding, customer-facing, GTM, AI, and data.
          Pay figures are posted ranges, not what anyone was paid.
        </p>
        <p className="kit-copy">
          The sheet includes who to reach for each role, with a confidence level, from public sources.
          That is an estimate, not confirmed by the company. No emails or phone numbers.
          Who to reach covers 38 of 39 open roles (4 high, 22 medium, 12 low, 1 not found).
        </p>

        <h2 className="kit-h2">Run it in one sitting</h2>
        <ol className="kit-steps">
          {STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </article>
    </>
  )
}

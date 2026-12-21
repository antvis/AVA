import { getTranslator, type Locale } from '../lib/i18n';
import { getLatestPost, postHref } from '../lib/blog';
import Link from './LocaleLink';
import Header from './Header';
import Banner from './Banner';
import Footer from './Footer';
import PageShell from './PageShell';
import DemoChat from '../ai/ui/demo/DemoChat';
import Integrate from './landing/Integrate';
import FeatureCards from './landing/FeatureCards';
import AnalysisStrategies from './landing/AnalysisStrategies';
import { getSkillStrategies } from '../lib/analysis-skill';
import Ecosystem from './landing/Ecosystem';
import TrustedAnalytics from './landing/TrustedAnalytics';
import styles from '../app/home.module.css';

const SOURCES = [
  ['CSV', 'csv.svg', '/documentation/data/files/#csv'],
  ['JSON', 'json.svg', '/documentation/data/files/#json'],
  ['Excel', 'excel.svg', '/documentation/data/files/#excel'],
  ['Parquet', 'parquet.svg', '/documentation/data/files/#parquet'],
  ['Text', 'text.svg', '/documentation/data/files/#text'],
  ['SQLite', 'sqlite.svg', '/documentation/data/databases/#sqlite'],
  ['MySQL', 'mysql.svg', '/documentation/data/databases/#mysql'],
  ['seekdb', 'seekdb.png', '/documentation/data/databases/#seekdb'],
  ['PostgreSQL', 'postgresql.svg', '/documentation/data/databases/#postgresql'],
  ['MongoDB', 'mongodb.svg', '/documentation/data/databases/#mongodb'],
  ['SQL Server', 'sqlserver.svg', '/documentation/data/databases/#sql-server'],
  ['Supabase', 'supabase.svg', '/documentation/data/databases/#supabase'],
  ['ClickHouse', 'clickhouse.svg', '/documentation/data/databases/#clickhouse'],
  ['Snowflake', 'snowflake.svg', '/documentation/data/databases/#snowflake'],
  ['StarRocks', 'starrocks.svg', '/documentation/data/databases/#starrocks'],
  ['Feishu Bitable', 'feishu-bitable.svg', '/documentation/data/online-services/feishu-bitable/', 'feishu'],
  [
    'Tencent Docs Smartsheet',
    'tencent-docs.png',
    '/documentation/data/online-services/tencent-smartsheet/',
    'tencentSmartsheet',
  ],
  ['GitHub', 'github.svg', '/documentation/data/online-services/github/'],
  ['Langfuse Cloud', 'langfuse.svg', '/documentation/data/online-services/langfuse/'],
] as const;

function Arrow() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path d="M5 12h14m-6-6 6 6-6 6" />
    </svg>
  );
}

export default function Home({ locale }: { locale: Locale }) {
  const t = getTranslator(locale, 'Home');
  const latestPost = getLatestPost();

  return (
    <PageShell>
      <div className={styles.home}>
        <a className={styles.skipLink} href="#analytics">
          {t('skipToFeatures')}
        </a>
        <Header />
        <div className={styles.hero}>
          <div className={styles.heroIntro}>
            <Banner latestPost={latestPost && { title: latestPost.title[locale], href: postHref(latestPost, locale) }} />
          </div>
          <div className={styles.demo} aria-label={t('interactiveDemoUsingSampleData')}>
            <DemoChat />
          </div>
          <aside className={styles.campaign} aria-labelledby="campaign-title">
            <span className={styles.campaignIcon} aria-hidden="true">
              🎟️
            </span>
            <div className={styles.campaignCopy}>
              <strong id="campaign-title">{t('campaignTitle')}</strong>
              <p>{t('campaignDescription')}</p>
            </div>
            <a
              href="https://github.com/antvis/AVA/issues/1035"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.campaignLink}
            >
              {t('campaignAction')}
              <Arrow />
            </a>
          </aside>
        </div>

        <section id="analytics" className={styles.features} aria-labelledby="features-title">
          <div className={styles.sectionHeading}>
            <h2 id="features-title">
              {t('fromRawDataTo')}
              <br />
              {t('answersYouCanInspect')}
            </h2>
          </div>
          <FeatureCards />
        </section>

        <AnalysisStrategies strategies={getSkillStrategies(locale)} />

        <section id="data" className={styles.dataSection} aria-labelledby="data-title">
          <div className={styles.dataCopy}>
            <h2 id="data-title">
              {t('connectYourData')}
              <br />
              {t('joinAcrossSources')}
            </h2>
            <Link href="/documentation/data/sources/#connect-multiple-sources" className={styles.textLink}>
              {t('connectMultipleSources')}
              <Arrow />
            </Link>
          </div>
          <div className={styles.sourcePanel}>
            <div className={styles.sourceWindow}>
              <div className={styles.sourceGrid}>
                {SOURCES.map(([label, logo, href, translation]) => (
                  <Link key={label} href={href}>
                    <span className={styles.sourceIcon}>
                      <img src={`/logos/${logo}`} alt="" width="32" height="32" loading="lazy" />
                    </span>
                    <span>{translation ? t(translation) : label}</span>
                    {['CSV', 'JSON'].includes(label) && <small>{t('sourceDetail')}</small>}
                  </Link>
                ))}
              </div>
              <div className={styles.sourceHub} aria-hidden="true">
                <span />
                <div>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 5v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V5M12 12v7" />
                    <circle cx="5" cy="4" r="2" />
                    <circle cx="19" cy="4" r="2" />
                    <circle cx="12" cy="21" r="2" />
                  </svg>
                  AVA
                </div>
                <span />
              </div>
            </div>
          </div>
        </section>

        <div className={styles.benchmarks}>
          <TrustedAnalytics />
        </div>
        <div className={styles.integration}>
          <Integrate />
        </div>

        <div className={styles.ecosystem}>
          <Ecosystem />
        </div>

        <section className={styles.faq} aria-labelledby="faq-title">
          <div className={styles.sectionHeading}>
            <h2 id="faq-title">
              {t('howAVAWorks')}
              <br />
              {t('whatYouNeedToStart')}
            </h2>
          </div>
          <div className={styles.faqList}>
            {['what', 'start', 'sources', 'key', 'open'].map((key) => (
              <details key={key}>
                <summary>
                  {t(`${key}Question`)}
                  <span aria-hidden="true">+</span>
                </summary>
                <div>
                  {t.rich(`${key}Answer`, {
                    playground: (chunks) => <Link href="/ai/">{chunks}</Link>,
                    skill: (chunks) => <Link href="/documentation/agent-skill/">{chunks}</Link>,
                    sdk: (chunks) => <Link href="/documentation/quickstart/">{chunks}</Link>,
                  })}
                </div>
              </details>
            ))}
          </div>
        </section>
        <section className={styles.closing} aria-labelledby="closing-title">
          <h2 id="closing-title">
            {t('yourAgentSNextSkill')}
            <br />
            <span>{t('understandingYourData')}</span>
          </h2>
          <p>{t('connectAnalyzeAndVisualizeWithTheTools')}</p>
          <div className={styles.actions}>
            <Link href="/documentation/quickstart/" className={styles.primaryButton}>
              {t('getStarted')}
              <Arrow />
            </Link>
            <a
              href="https://github.com/antvis/AVA"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.secondaryButton}
            >
              {t('exploreGitHub')}
              <Arrow />
            </a>
          </div>
          <div className={styles.closingSignature} aria-hidden="true">
            a<span>v</span>a.
          </div>
        </section>
        <Footer />
      </div>
    </PageShell>
  );
}

import type { Locale } from '../../lib/i18n';

type AnalysisMethod = {
  name: string;
  description: string;
  scenario: string;
  tag: string;
  href?: string;
  illustration?: string;
};

type Props = {
  methods: readonly AnalysisMethod[];
  locale?: Locale;
};

export default function AnalysisMethodGrid({ methods, locale = 'en' }: Props) {
  const comingSoon = locale === 'zh' ? '即将上线' : 'Coming soon';
  const illustrationLabel = locale === 'zh' ? '示例图' : 'example chart';

  return (
    <ul className="docs-method-grid" role="list">
      {methods.map(({ name, description, scenario, tag, href, illustration }) => (
        <li className="docs-method-card" key={name}>
          <div className="docs-method-name">
            <strong>{href ? <a href={href}>{name}</a> : name}</strong>
            {!href && <span className="docs-method-status">{comingSoon}</span>}
            <span className="docs-method-tag">{tag}</span>
          </div>
          <p className="docs-method-description">{description}</p>
          <p className="docs-method-scenario">
            <span className="docs-method-quote" aria-hidden="true">“</span>
            <span>{scenario}</span>
            <span className="docs-method-quote" aria-hidden="true">”</span>
          </p>
          {illustration ? (
            <a className="docs-method-illustration" href={illustration} target="_blank" rel="noreferrer">
              <img src={illustration} alt={`${name} ${illustrationLabel}`} loading="lazy" decoding="async" />
            </a>
          ) : (
            <div className="docs-method-illustration" aria-hidden="true" />
          )}
        </li>
      ))}
    </ul>
  );
}

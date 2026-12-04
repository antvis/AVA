import type { Locale } from '../../lib/i18n';

type AnalysisMethod = {
  name: string;
  description: string;
  scenario: string;
  tag: string;
  href?: string;
};

type Props = {
  methods: readonly AnalysisMethod[];
  locale?: Locale;
};

export default function AnalysisMethodGrid({ methods, locale = 'en' }: Props) {
  const comingSoon = locale === 'zh' ? '【即将上线】' : 'Coming soon';

  return (
    <ul className="docs-method-grid" role="list">
      {methods.map(({ name, description, scenario, tag, href }) => (
        <li className="docs-method-card" key={name}>
          <strong className="docs-method-name">{href ? <a href={href}>{name}</a> : name}</strong>
          <p className="docs-method-description">{description}</p>
          <p className="docs-method-scenario">{scenario}</p>
          <div className="docs-method-tags">
            <span>{tag}</span>
            {!href && <span className="docs-method-status">{comingSoon}</span>}
          </div>
          <div className="docs-method-illustration" aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}

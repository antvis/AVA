import { Heading } from '../../mdx-components';
import { sourceGroups } from '../../lib/sources';
import { localeHref, type Locale } from '../../lib/i18n';

export default function SourceCatalog({ locale }: { locale: Locale }) {
  return sourceGroups(locale).map(({ id, title, sources }) => (
    <section key={id} className="docs-source-group" aria-labelledby={id}>
      <Heading as="h2" id={id}>
        {title}
      </Heading>
      <ul role="list">
        {sources.map(({ name, logo, href, description }) => (
          <li key={name}>
            <a href={localeHref(href, locale)}>
              <img src={logo} alt="" width="28" height="28" />
              <span>
                <strong>{name}</strong>
                <small>{description}</small>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  ));
}

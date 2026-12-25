'use client';

import { useEffect } from 'react';
import { docs, docHref } from '../../lib/docs';
import type { Locale } from '../../lib/i18n';

const servicePages = new Map(
  docs.filter(({ slug }) => slug.startsWith('data/online-services/')).map(({ slug }) => [slug.split('/').pop(), slug])
);
servicePages.set('tencent-docs-smartsheet', 'data/online-services/tencent-smartsheet');

const movedAnchors = {
  files: new Set([
    'files',
    'csv',
    'inline-csv',
    'csv-files',
    'csv-reader-options',
    'json',
    'inline-json',
    'json-files',
    'json-reader-options',
    'parquet',
    'excel',
    'source-options',
    'sheet-selection-and-reader-options',
    'engine-behavior',
    'text',
  ]),
  databases: new Set([
    'databases',
    'sqlite',
    'mysql',
    'postgresql',
    'ssh-options',
    'mongodb',
    'sql-server',
    'supabase',
    'clickhouse',
    'connection-fields',
    'forwarded-client-fields',
    'nested-client-options',
    'bigquery',
    'seekdb',
    'starrocks',
    'snowflake',
    'permissions',
    'connection-fields-1',
    'query-execution',
    'snowflake-permissions',
    'snowflake-connection-fields',
    'snowflake-query-execution',
  ]),
};

export default function SourceAnchorRedirect({ locale }: { locale: Locale }) {
  useEffect(() => {
    function redirectMovedAnchor() {
      const { hash, search } = window.location;
      const anchor = hash.slice(1);
      const servicePage = servicePages.get(anchor);
      if (servicePage) {
        window.location.replace(`${docHref(servicePage, locale)}${search}`);
        return;
      }
      const entry = Object.entries(movedAnchors).find(([, anchors]) => anchors.has(anchor));
      if (entry) {
        const [page] = entry;
        window.location.replace(`${docHref(`data/${page}`, locale)}${search}${anchor === page ? '' : hash}`);
      }
    }

    redirectMovedAnchor();
    window.addEventListener('hashchange', redirectMovedAnchor);
    return () => window.removeEventListener('hashchange', redirectMovedAnchor);
  }, [locale]);

  return null;
}

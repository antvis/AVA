import type { MDXContent } from 'mdx/types';
import type { Locale } from '../../lib/i18n';

type ContentLoader = () => Promise<{ default: MDXContent }>;

export const content: Record<Locale, Record<string, ContentLoader | undefined>> = {
  zh: {
    'ava-skill-evaluation': () => import('./zh/ava-skill-evaluation.mdx'),
    'ava-rubric-1.0': () => import('./zh/ava-rubric-1.0.mdx'),
    'data-analysis-methods': () => import('./zh/data-analysis-methods.mdx'),
    'osi-semantic-layer': () => import('./zh/osi-semantic-layer.mdx'),
    'mini-data-agent': () => import('./zh/mini-data-agent.mdx'),
    'ava-4-release': () => import('./zh/ava-4-release.mdx'),
  },
  en: {
    'ava-skill-evaluation': () => import('./en/ava-skill-evaluation.mdx'),
    'ava-rubric-1.0': () => import('./en/ava-rubric-1.0.mdx'),
    'data-analysis-methods': () => import('./en/data-analysis-methods.mdx'),
    'osi-semantic-layer': () => import('./en/osi-semantic-layer.mdx'),
    'mini-data-agent': () => import('./en/mini-data-agent.mdx'),
    'ava-4-release': () => import('./en/ava-4-release.mdx'),
  },
};

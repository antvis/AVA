import type { Locale } from './i18n';

export type BlogPost = {
  slug: string;
  title: Record<Locale, string>;
  description: Record<Locale, string>;
  category: Record<Locale, string>;
  cover: { src: string; width: number; height: number };
  date: string;
  author: { name: string; avatar: string };
};

// SVG covers use standard filter primitives: Huamei lowercases feDropShadow, hiding filtered artwork.
export const posts: readonly BlogPost[] = [
  {
    slug: 'ava-skill-evaluation',
    title: {
      zh: '实测 AVA Skill 对三大旗舰模型的数据分析提升',
      en: 'Testing Three Flagship Models with AVA Skill for Data Analysis',
    },
    description: {
      zh: 'GLM-5.3、Kimi-K3 和 DeepSeek V4.1 Flash 同做 6 道数据分析题。GPT-6.3 Astra High 按五个维度盲评 36 份报告，使用 AVA Skill 的一组均分高出 16.61 分。',
      en: 'GLM-5.3, Kimi-K3 and DeepSeek V4.1 Flash ran six tasks with and without AVA Skill. GPT-6.3 Astra High scored 36 reports blind across five dimensions. The mean difference was +16.61 points out of 100.',
    },
    category: { zh: '效果评测', en: 'Evaluation' },
    cover: { src: '/blog/images/ava-skill-cover.webp', width: 1200, height: 600 },
    date: '2026-12-16',
    author: {
      name: 'yvonneyx',
      avatar: 'https://avatars.githubusercontent.com/u/55794321?s=64&v=4',
    },
  },
  {
    slug: 'ava-rubric-1.0',
    title: { zh: 'AVA Rubric 1.0：数据分析报告质量评估标准', en: 'AVA Rubric 1.0: A Quality Evaluation Framework for Data Analysis Reports' },
    description: { zh: '从一份销售分析报告出发，逐项核对数据、方法、洞察、叙事和图表。用 20 项指标算出百分制得分，举例说明哪些错误会限制总分。', en: 'A sales report illustrates how to check data, methods, insights, narrative and charts, combine 20 criteria into a score out of 100, and apply caps for critical errors.' },
    category: { zh: '分析方法', en: 'Analysis Methods' },
    cover: { src: '/blog/images/ava-rubric-cover.webp', width: 1200, height: 600 },
    date: '2026-12-09',
    author: {
      name: 'yvonneyx',
      avatar: 'https://avatars.githubusercontent.com/u/55794321?s=64&v=4',
    },
  },
  {
    slug: 'data-analysis-methods',
    title: {
      zh: '数据分析方法体系',
      en: 'A Framework for Data Analysis Methods',
    },
    description: {
      zh: '梳理数据分析的四个阶段和 20 类方法，用销售额下降的例子说明怎样搭配不同方法。',
      en: 'Understand what methods and evidence different analytical tasks call for, from exploring data to forecasting and making decisions.',
    },
    category: { zh: '分析方法', en: 'Analysis Methods' },
    cover: { src: '/blog/images/data-analysis-methods.webp', width: 1200, height: 600 },
    date: '2026-12-04',
    author: {
      name: 'yvonneyx',
      avatar: 'https://avatars.githubusercontent.com/u/55794321?s=64&v=4',
    },
  },
  {
    slug: 'osi-semantic-layer',
    title: {
      zh: '看板和 AI Agent 算不出同一个数？AVA 如何用 OSI 建起可信业务语义层',
      en: 'How AVA Uses OSI to Align Dashboard and AI Agent Metrics',
    },
    description: {
      zh: '用咖啡零售的订单和退款案例，把成交额、客单价和退款率写成共享的业务定义，再用 SQL 复核结果。',
      en: 'Use a coffee retailer’s orders and refunds to define shared business metrics and verify the results in SQL.',
    },
    category: { zh: '实践教程', en: 'Tutorial' },
    cover: { src: '/blog/images/osi-semantic-layer.webp', width: 1200, height: 600 },
    date: '2026-11-30',
    author: {
      name: 'yvonneyx',
      avatar: 'https://avatars.githubusercontent.com/u/55794321?s=64&v=4',
    },
  },
  {
    slug: 'mini-data-agent',
    title: {
      zh: '用 AVA 构建 Mini Data Agent',
      en: 'Build a Mini Data Agent with AVA',
    },
    description: {
      zh: '从一份销售数据开始，让 Agent 分析销售额变化、核对结果，并交付结论和图表。',
      en: 'Start with sales data, then build an agent that investigates changes, verifies its results, and delivers findings with charts.',
    },
    category: { zh: '实践教程', en: 'Tutorial' },
    cover: {
      src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*cX7PSZA7tGsAAAAAQFAAAAgAegfkAQ/original',
      width: 1200,
      height: 600,
    },
    date: '2026-11-05',
    author: {
      name: 'yvonneyx',
      avatar: 'https://avatars.githubusercontent.com/u/55794321?s=64&v=4',
    },
  },
  {
    slug: 'ava-4-release',
    title: { zh: 'AVA 4.0 发布', en: 'AVA 4.0 Release' },
    description: {
      zh: 'AVA 4.0 面向 AI Agent，打通数据接入、分析执行与可视化，让分析结论有据可查。',
      en: 'AVA 4.0 connects data access, analysis, and visualization for AI agents, grounding conclusions in verifiable results.',
    },
    category: { zh: '版本发布', en: 'Release' },
    cover: {
      src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*q-9kR7gdwi4AAAAAQFAAAAgAegfkAQ/original',
      width: 1200,
      height: 600,
    },
    date: '2026-11-04',
    author: {
      name: 'yvonneyx',
      avatar: 'https://avatars.githubusercontent.com/u/55794321?s=64&v=4',
    },
  },
];

export function getLatestPost(entries: readonly BlogPost[] = posts): BlogPost | undefined {
  return entries.reduce<BlogPost | undefined>(
    (latest, post) => (post.date && (!latest || post.date > latest.date) ? post : latest),
    undefined,
  );
}

export function postHref(post: BlogPost, locale: 'en' | 'zh') {
  return `${locale === 'zh' ? '/zh' : ''}/blog/${post.slug}/`;
}

import { messages, type Locale } from './i18n';

const serviceGroups = [
  {
    id: 'online-services',
    title: { en: 'Collaboration and design', zh: '协作与设计' },
    services: [
      ['feishu-bitable', 'feishu-bitable.svg'],
      ['tencent-smartsheet', 'tencent-docs.png'],
      ['dingtalk-aitable', 'dingtalk.svg'],
      ['notion', 'notion.svg'],
      ['figma', 'figma.svg'],
    ],
  },
  {
    id: 'developer-tools',
    title: { en: 'Development, AI and IoT', zh: '开发、AI 与物联网' },
    services: [
      ['github', 'github.svg'],
      ['gitlab', 'gitlab.svg'],
      ['huggingface', 'huggingface.svg'],
      ['langfuse', 'langfuse.svg'],
      ['thingspeak', 'thingspeak.png'],
    ],
  },
] as const;

export const serviceDocs = serviceGroups.flatMap(({ services }) =>
  services.map(([slug]) => ({
    slug: `data/online-services/${slug}` as const,
    group: 'Connect to data',
    ...messages.en.chapters[`data_online-services_${slug}`],
  }))
);

export function sourceGroups(locale: Locale) {
  const zh = locale === 'zh';
  const source = (name: string, logo: string, path: string, description: string) => ({
    name,
    logo: '/logos/' + logo,
    href: '/documentation/data/' + path,
    description,
  });

  return [
    {
      id: 'source-files',
      title: zh ? '文件与文本' : 'Files and text',
      sources: [
        source('CSV', 'csv.svg', 'files/#csv', zh ? '按地区汇总销售额' : 'Compare sales by region'),
        source('JSON', 'json.svg', 'files/#json', zh ? '找出最常见的用户操作' : 'Find common user actions'),
        source('Excel', 'excel.svg', 'files/#excel', zh ? '核对不同工作表的收支' : 'Reconcile totals across sheets'),
        source('Parquet', 'parquet.svg', 'files/#parquet', zh ? '追踪每日订单量' : 'Track daily order volume'),
        source(
          zh ? '文本' : 'Text',
          'text.svg',
          'files/#text',
          zh ? '从反馈中提取产品和问题' : 'Extract product issues from feedback'
        ),
      ],
    },
    {
      id: 'source-databases',
      title: zh ? '业务数据库' : 'Databases',
      sources: [
        source('SQLite', 'sqlite.svg', 'databases/#sqlite', zh ? '查看本地应用使用情况' : 'Explore local app activity'),
        source('MySQL', 'mysql.svg', 'databases/#mysql', zh ? '统计客户复购率' : 'Measure repeat purchases'),
        source('seekdb', 'seekdb.png', 'databases/#seekdb', zh ? '找出热门搜索词' : 'Find popular search terms'),
        source(
          'PostgreSQL',
          'postgresql.svg',
          'databases/#postgresql',
          zh ? '比较不同渠道的转化率' : 'Compare conversion by channel'
        ),
        source('MongoDB', 'mongodb.svg', 'databases/#mongodb', zh ? '查看各类商品的库存' : 'Check stock by category'),
        source(
          'SQL Server',
          'sqlserver.svg',
          'databases/#sql-server',
          zh ? '按门店核对收入' : 'Reconcile revenue by store'
        ),
      ],
    },
    {
      id: 'analytics',
      title: zh ? '云平台与数仓' : 'Cloud and analytics',
      sources: [
        source('Supabase', 'supabase.svg', 'databases/#supabase', zh ? '跟踪新用户留存' : 'Track new user retention'),
        source('ClickHouse', 'clickhouse.svg', 'databases/#clickhouse', zh ? '找出访问高峰' : 'Identify traffic peaks'),
        source(
          'StarRocks',
          'starrocks.svg',
          'databases/#starrocks',
          zh ? '查看各渠道销售趋势' : 'Track sales by channel'
        ),
        source(
          'Snowflake',
          'snowflake.svg',
          'databases/#snowflake',
          zh ? '比较各市场的增长' : 'Compare growth by market'
        ),
        source(
          'BigQuery',
          'bigquery.svg',
          'databases/#bigquery',
          zh ? '分析广告花费与订单转化' : 'Compare ad spend and conversions'
        ),
      ],
    },
    ...serviceGroups.map(({ id, title, services }) => ({
      id,
      title: title[locale],
      sources: services.map(([slug, logo]) => {
        const chapter = messages[locale].chapters[`data_online-services_${slug}`];
        return source(chapter.title, logo, `online-services/${slug}/`, chapter.description);
      }),
    })),
  ];
}

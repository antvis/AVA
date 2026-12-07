import type { Locale } from './i18n';

type Caption = [question: string, finding: string];
type Artwork = { src: string } & Record<Locale, Caption>;

// The method path joins each Skill workflow to its illustrated card in the methods guide.
const catalog: Record<string, Artwork> = {
  'trend/significant-change': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*5oPZRJcTeQAAAAAAQGAAAAgAegfkAQ/original',
    en: [
      'Which region warrants a closer look?',
      'Across the same stores, sales fell ¥38,800 overall. East China alone was down ¥184,800.',
    ],
    zh: ['哪个地区的销售变化值得先查？', '同店销售额净减 3.88 万元，华东一个地区就少了 18.48 万元。'],
  },
  'trend/sustained-trend': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*9PUxS6kXvI8AAAAAQ5AAAAgAegfkAQ/original',
    en: [
      'How long did the rise in activity last?',
      'Starting November 16, the latest seven-day average exceeded the preceding seven-day average for 15 consecutive days.',
    ],
    zh: ['活跃人数的增长持续了多久？', '从 11 月 16 日起，最近 7 天的日均活跃人数连续 15 天高于此前 7 天。'],
  },
  'trend/trend-divergence': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*-PHVSaJTU4QAAAAAQ2AAAAgAegfkAQ/original',
    en: [
      'Did every region share in order growth?',
      'From a common starting index of 100, orders rose to 129 overall but fell to 75.2 in East China.',
    ],
    zh: ['整体订单上涨，是否每个地区都在增长？', '以首日为 100，整体订单指数升至 129，华东却降至 75.2。'],
  },
  'trend/change-point': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*UH8uSbwGW7gAAAAARDAAAAgAegfkAQ/original',
    en: [
      'When did picking times shift?',
      'November 8 is a candidate change point. Mean picking time fell from 43.1 to 28.8 minutes across the two 14-day windows.',
    ],
    zh: [
      '拣货耗时从哪一天开始缩短？',
      '11 月 8 日是候选变化点，前后两个 14 天窗口的平均耗时从 43.1 分钟降到 28.8 分钟。',
    ],
  },
  'contribution/change-contribution': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*g3QVR4iwWMkAAAAAQyAAAAgAegfkAQ/original',
    en: [
      'Which regions offset the sales decline?',
      'South and West China added ¥219,800 combined, bringing the net decline across regions to ¥38,800.',
    ],
    zh: ['哪些地区抵消了销售下滑？', '华南和西部合计增加 21.98 万元，抵消部分降幅后，整体净减 3.88 万元。'],
  },
  'contribution/multidimensional-contribution': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*ZCMbTJ4cl5QAAAAAQzAAAAgAegfkAQ/original',
    en: [
      'Which region and channel lost the most sales?',
      'The East China online store lost ¥148,100, the largest decline of any region–channel pair.',
    ],
    zh: ['哪个地区和渠道组合的降幅最大？', '华东线上商城销售额少了 14.81 万元，是地区与渠道交叉后降幅最大的一格。'],
  },
  'contribution/recursive-drilldown': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*xVBcR64wXhoAAAAAQIAAAAgAegfkAQ/original',
    en: [
      'Which channel drove the decline in East China?',
      'East China lost ¥184,800 across three channels. Its online store accounted for ¥148,100 of that decline.',
    ],
    zh: ['华东的销售缺口来自哪个渠道？', '华东三个渠道合计减少 18.48 万元，其中线上商城减少 14.81 万元。'],
  },
  'contribution/factor-decomposition': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*eQwsSo1Gaw0AAAAAQzAAAAgAegfkAQ/original',
    en: [
      'Did volume or price drive the smartwatch revenue decline?',
      'Revenue fell ¥121,100. Lower unit volume accounted for ¥111,400 of the loss.',
    ],
    zh: ['智能手表收入减少，主要是销量还是价格？', '销售额减少 12.11 万元，其中销量变化贡献了 11.14 万元的降幅。'],
  },
  'contribution/structural-effect': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*T61_R4UbkyEAAAAAQwAAAAgAegfkAQ/original',
    en: [
      'Why did overall conversion fall when both groups improved?',
      'Returning visitors fell from 80% to 30% of traffic. Overall conversion dropped from 28.0% to 19.3%.',
    ],
    zh: [
      '两组用户都更容易转化，为什么整体转化率还会跌？',
      '复访用户的流量占比从 80% 降到 30%，整体转化率从 28.0% 降到 19.3%。',
    ],
  },
  'contribution/entry-exit-decomposition': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*Ky__Q6Wesq0AAAAAQHAAAAgAegfkAQ/original',
    en: [
      'Did new customers replace lost revenue?',
      'New customers added ¥350,000, churn cost ¥240,000 and continuing customers added ¥110,000. Net growth was ¥220,000.',
    ],
    zh: [
      '新增客户带来的收入补回了多少流失？',
      '新增客户带来 35 万元，流失客户减少 24 万元，存量客户再增加 11 万元，最终净增 22 万元。',
    ],
  },
  'distribution/pareto': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*bcMBQob-BoMAAAAAQNAAAAgAegfkAQ/original',
    en: [
      'How many products cover 80% of sales?',
      'Ranked by sales, the top 11 of 24 products account for 82%, the first point above the 80% target.',
    ],
    zh: ['覆盖八成销售额，需要抓住多少款商品？', '24 款商品按销售额排序，前 11 款累计占 82%，首次越过 80% 门槛。'],
  },
  'distribution/concentration': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*kpbeTL4tABAAAAAAQHAAAAgAegfkAQ/original',
    en: [
      'Has revenue become more concentrated?',
      'Among the same 15 customers, the top three increased their share of sales from 42% to 57%.',
    ],
    zh: ['本季度收入是否更依赖头部客户？', '同一批 15 位客户中，前三位的销售额占比从上季度的 42% 升至 57%。'],
  },
  'distribution/long-tail': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*S8fKS4tJ5VEAAAAAQIAAAAgAegfkAQ/original',
    en: [
      'How much revenue comes from the long tail?',
      'After the leading products cross 80% of cumulative sales, the remaining 13 still contribute 18%.',
    ],
    zh: [
      '越过头部商品后，长尾还贡献了多少收入？',
      '按累计销售额达到 80% 划分头部，剩余 13 款商品仍贡献总销售额的 18%。',
    ],
  },
  'distribution/distribution-pattern': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*6a9_Tp19A04AAAAAQKAAAAgAegfkAQ/original',
    en: [
      'Does one average describe response time?',
      'Of 800 responses, 12% were recorded as zero. Positive times have two peaks, and the 99th percentile reaches 539 ms.',
    ],
    zh: ['一个平均数能代表接口的响应耗时吗？', '800 次响应中有 12% 记为零，正耗时出现双峰，P99 达到 539 毫秒。'],
  },
  'anomaly/dynamic-baseline': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*BJ4tTpFfpsUAAAAAQJAAAAgAegfkAQ/original',
    en: [
      'Was Monday outside its usual order range?',
      'The preceding eight Mondays set a lower bound of 876 orders. September 28 recorded 811, or 65 below it.',
    ],
    zh: [
      '这个周一的订单量超出了正常波动吗？',
      '用过去 8 个周一作基线，9 月 28 日实际为 811 单，比下限 876 单少 65 单。',
    ],
  },
  'anomaly/persistent-anomaly': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*mYsmT5aDg7oAAAAAQLAAAAgAegfkAQ/original',
    en: [
      'Was the order shortfall isolated or persistent?',
      'November 9 was an isolated low. From November 16, orders fell below their daily lower bounds for five consecutive days.',
    ],
    zh: [
      '订单偏低是一天的波动，还是持续异常？',
      '11 月 9 日只出现一次低点。11 月 16 日起，订单连续 5 天低于各自的历史下限。',
    ],
  },
  'anomaly/multidimensional-anomaly': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*W7TNTKjktngAAAAAQHAAAAgAegfkAQ/original',
    en: [
      'Where was the largest gap, and where was it most unusual?',
      'East China online was short 112 orders, the largest absolute gap. North China partners deviated most relative to their usual variation.',
    ],
    zh: [
      '缺单最多和偏离历史最远的是同一组吗？',
      '华东线上少了 112 单，绝对缺口最大。按各组历史波动衡量，华北合作渠道偏离最深。',
    ],
  },
  'anomaly/anomaly-impact': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*_ydnRqnLrK4AAAAAQGAAAAgAegfkAQ/original',
    en: [
      'How much did above-baseline groups offset the shortfall?',
      'Across November 12–14, groups below baseline lost 745 orders and others added 270. The net shortfall was 475.',
    ],
    zh: [
      '其他分组的增长抵消了多少订单缺口？',
      '11 月 12–14 日，短缺分组少了 745 单，超出基线的分组多了 270 单，净缺口为 475 单。',
    ],
  },
  'opportunity/quadrant-analysis': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*-D3PTJUqznAAAAAAQIAAAAgAegfkAQ/original',
    en: [
      'Which high-value groups have low coverage?',
      'High-potential existing customers and dormant high spenders each contribute at least ¥600 per customer, with coverage below 40%.',
    ],
    zh: ['哪些高价值客群还没有得到充分覆盖？', '高潜老客和沉睡高额客群的人均净贡献均达到 600 元，覆盖率却都低于 40%。'],
  },
  'opportunity/benchmark-gap': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*zEJRQaPT_D8AAAAARCAAAAgAegfkAQ/original',
    en: [
      'How many more activations would put Chengdu on target?',
      'Chengdu is 8 percentage points below target. Closing that gap at the current population size would add about 112 activations.',
    ],
    zh: ['成都达到激活率目标，还差多少人？', '成都距目标差 8 个百分点，按当前人群规模估算，达标约多激活 112 人。'],
  },
  'opportunity/input-output-efficiency': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*aqkpT7pAYiwAAAAAQIAAAAgAegfkAQ/original',
    en: [
      'Which channel delivered the most attributed revenue per yuan spent?',
      'On-site recommendations returned ¥4.62 per yuan spent, compared with ¥2.95 across the full channel portfolio.',
    ],
    zh: ['同样花一元，哪个渠道带来的归因收入最高？', '站内推荐每元投放带来 4.62 元归因收入，所有渠道合计为 2.95 元。'],
  },
  'opportunity/funnel-bottleneck': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*2lpyTLO6zkkAAAAAQyAAAAgAegfkAQ/original',
    en: [
      'Would improving the largest drop-off produce the most purchases?',
      'The visit-to-registration step lost 380 people. For equal percentage-point lifts, improving registration-to-purchase would add more purchases.',
    ],
    zh: [
      '流失人数最多的步骤，也是最该优先改善的吗？',
      '访问到注册流失了 380 人。若各步转化率提高相同的百分点，改善注册到购买能带来更多最终购买。',
    ],
  },
  'segment/subgroup-discovery': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*Bm8nT6IvOU4AAAAAQHAAAAgAegfkAQ/original',
    en: [
      'Which subgroup differences recur in an independent sample?',
      'Among 1,800 validation users, East China app users remained above their peers and North China web users remained below.',
    ],
    zh: [
      '在另一批用户中，哪些群体差异还能复现？',
      '在 1,800 人的独立样本里，华东 App 用户仍高于其余人群，华北网页用户仍偏低。',
    ],
  },
  'segment/segment-lift': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*om0HRZjJu10AAAAAQ0AAAAgAegfkAQ/original',
    en: [
      'How large is the renewal lift for frequent members?',
      'Frequent members renewed at 72.0%, or 1.57 times the renewal rate of the remaining members.',
    ],
    zh: ['高频会员的续订优势有多大？', '高频会员续订率为 72.0%，是其余会员的 1.57 倍。'],
  },
  'segment/segment-stability': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*xs3NTJvbqAsAAAAAQ9AAAAgAegfkAQ/original',
    en: [
      'Does the renewal advantage persist across months?',
      'Frequent members led their peers for six consecutive months. The gap for newly registered members changed direction.',
    ],
    zh: ['高频会员的优势能跨月份保持吗？', '高频会员连续 6 个月领先其余会员，新注册会员与其余会员的差异则出现过反转。'],
  },
  'association/correlation-matrix': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*mPH5R5g6j_8AAAAAQLAAAAgAegfkAQ/original',
    en: [
      'Which variable tracks order value most closely?',
      'Across 250 orders, item count had the strongest linear association with order value, with a correlation of +0.70.',
    ],
    zh: ['哪些变量与客单价的线性关系最强？', '在 250 笔订单中，商品件数与客单价的线性相关最强，相关系数为 +0.70。'],
  },
  'association/nonlinear-association': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*UIeCRYxSozQAAAAAQ1AAAAgAegfkAQ/original',
    en: [
      'Do deeper discounts continue to track higher sales?',
      'Across 315 product-day observations, median sales differed by only one unit between bins at discounts of 24% and above.',
    ],
    zh: ['折扣越深，销量还会继续增加吗？', '在 315 个商品日观测中，折扣达到 24% 后，各分箱销量中位数仅相差 1 件。'],
  },
  'association/stratified-association': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*a0-CSq5qrewAAAAAQrAAAAgAegfkAQ/original',
    en: [
      'Does the overall relationship hold within regions?',
      'Discount and sales are positively correlated in each region. Pooling the regions reverses the correlation to −0.81.',
    ],
    zh: ['总体相关方向在各地区内部也成立吗？', '每个地区内，折扣与销量均正相关。合并样本后的相关系数却为 −0.81。'],
  },
  'association/simpsons-paradox': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*rJoDTb9OuGAAAAAAQ1AAAAgAegfkAQ/original',
    en: [
      'Why does B win within every segment but lose overall?',
      'High-intent users account for 90% of A’s traffic and 10% of B’s. B converts better in each segment yet trails by 40.2 percentage points overall.',
    ],
    zh: [
      '为什么 B 在各层都领先，汇总后却落后？',
      '高意向流量占 A 的 90%、B 的 10%。B 在各意向层转化更高，汇总转化率却低 40.2 个百分点。',
    ],
  },
  'scenario/opportunity-impact': {
    src: 'https://mdn.alipayobjects.com/huamei_aphk1k/afts/img/A*mgGtQq9GjigAAAAAQGAAAAgAegfkAQ/original',
    en: [
      'What would the Chengdu opportunity be worth after costs?',
      'With 1,600 reachable people, 70% adoption and conversion rising from 28% to 36%, estimated net benefit is ¥24,800.',
    ],
    zh: [
      '扣除触达与固定成本，成都的机会还值多少？',
      '在 1,600 人可触达、70% 采用、转化率从 28% 升至 36% 的情景下，预计净收益为 2.48 万元。',
    ],
  },
};

export function getMethodArtwork(path: string, locale: Locale) {
  const key = path.match(/(?:^|\/)references\/analysis\/methods\/([\w/-]+)\.md$/)?.[1];
  if (!key || !catalog[key]) return undefined;
  const {
    src,
    [locale]: [question, finding],
  } = catalog[key];
  return { src, question, finding, anchor: 'method-' + key.replaceAll('/', '-') };
}

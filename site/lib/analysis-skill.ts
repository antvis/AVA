import type { Locale } from './i18n';

type Method = { id: string; name: string; href: string };

export type SkillStrategy = {
  id: string;
  name: string;
  href: string;
  stages: { heading: string; key: string; methods: Method[] }[];
};

const sourceUrl = 'https://github.com/antvis/AVA/blob/ai/skills/ava/references/';

// These IDs connect the homepage examples to their charts and translations.
const methods = {
  M01: ['trend/significant-change', 'Significant Change / 显著变化分析'],
  M02: ['trend/sustained-trend', 'Sustained Trend / 持续趋势分析'],
  M03: ['trend/trend-divergence', 'Trend Divergence / 趋势分化分析'],
  M04: ['trend/change-point', 'Change-point Analysis / 变化点分析'],
  M05: ['contribution/change-contribution', 'Change Contribution / 变动贡献分析'],
  M06: ['contribution/multidimensional-contribution', 'Multidimensional Contribution / 多维贡献分析'],
  M07: ['contribution/recursive-drilldown', 'Recursive Drill-down / 递归下钻分析'],
  M08: ['contribution/factor-decomposition', 'Factor Decomposition / 指标因素拆解'],
  M09: ['contribution/structural-effect', 'Structural Effect / 结构效应分析'],
  M10: ['contribution/entry-exit-decomposition', 'Entry/Exit Decomposition / 新增流失存量分解'],
  M11: ['distribution/pareto', 'Pareto Analysis / 帕累托分析'],
  M12: ['distribution/concentration', 'Concentration / 集中度分析'],
  M13: ['distribution/long-tail', 'Long-tail Value / 长尾价值分析'],
  M14: ['distribution/distribution-pattern', 'Distribution Patterns / 特殊分布分析'],
  M15: ['anomaly/dynamic-baseline', 'Dynamic Baseline / 动态基线异常检测'],
  M16: ['anomaly/persistent-anomaly', 'Persistent Anomaly / 持续异常分析'],
  M17: ['anomaly/multidimensional-anomaly', 'Multidimensional Anomaly / 多维异常定位'],
  M18: ['anomaly/anomaly-impact', 'Anomaly Impact / 异常影响量分析'],
  M19: ['opportunity/quadrant-analysis', 'Quadrant Analysis / 四象限机会分析'],
  M20: ['opportunity/benchmark-gap', 'Benchmark Gap / 基准差距分析'],
  M21: ['opportunity/input-output-efficiency', 'Input/Output Efficiency / 投入产出效率分析'],
  M22: ['opportunity/funnel-bottleneck', 'Funnel Bottleneck / 漏斗瓶颈分析'],
  M23: ['segment/subgroup-discovery', 'Subgroup Discovery / 特殊子群体发现'],
  M24: ['segment/segment-lift', 'Segment Lift / 群体 Lift 分析'],
  M25: ['segment/segment-stability', 'Segment Stability / 群体稳定性分析'],
  M26: ['association/correlation-matrix', 'Correlation Matrix / 多变量相关分析'],
  M27: ['association/nonlinear-association', 'Nonlinear Association / 非线性关联分析'],
  M28: ['association/stratified-association', 'Stratified Association / 分层关联分析'],
  M29: ['association/simpsons-paradox', 'Simpson’s Paradox / 辛普森悖论检查'],
  M30: ['scenario/opportunity-impact', 'Opportunity Impact / 机会影响量估算'],
};

const playbooks: { id: string; title: string; stages: Record<string, (keyof typeof methods)[]> }[] = [
  {
    id: 'insight-discovery',
    title: 'Insight Discovery / 主动洞察',
    stages: {
      'establish-scope-and-coverage': [],
      'search-the-patterns-the-data-can-support': ['M01', 'M02', 'M03', 'M04', 'M11', 'M12', 'M13', 'M14'],
      'explain-and-prioritize-supported-findings': ['M05'],
    },
  },
  {
    id: 'change-attribution',
    title: 'Change Attribution / 变化归因',
    stages: {
      'establish-the-change': ['M01', 'M02', 'M04'],
      'find-where-the-change-is-concentrated': ['M05', 'M06', 'M07'],
      'choose-the-explanation-that-matches-the-metric': ['M08', 'M09', 'M10'],
      'reconcile-and-interpret': [],
    },
  },
  {
    id: 'anomaly-diagnosis',
    title: 'Anomaly Diagnosis / 异常诊断',
    stages: {
      'check-whether-the-observation-is-comparable': ['M02'],
      'screen-departures-and-identify-episodes': ['M15', 'M16'],
      'localize-material-deviations': ['M17', 'M07'],
      'quantify-impact-within-verified-coverage': ['M18'],
    },
  },
  {
    id: 'opportunity-discovery',
    title: 'Opportunity Discovery / 机会发现',
    stages: {
      'find-candidates-with-meaningful-scale': ['M19', 'M11', 'M13'],
      'confirm-a-relevant-comparison': ['M20', 'M21', 'M22'],
      'estimate-a-plausible-scenario-and-decide-what-to-verify': ['M30'],
    },
  },
  {
    id: 'segment-discovery',
    title: 'Segment Discovery / 群体发现',
    stages: {
      'define-the-population-and-outcome': ['M14'],
      'search-a-bounded-set-of-group-definitions': ['M23'],
      'quantify-the-gap-and-validate-its-stability': ['M24', 'M25'],
      'connect-the-finding-to-the-next-decision': [],
    },
  },
  {
    id: 'driver-analysis',
    title: 'Driver Analysis / 驱动因素',
    stages: {
      'establish-the-meaning-and-grain-of-the-relationship': ['M08'],
      'screen-and-inspect-candidate-relationships': ['M26', 'M27'],
      'check-whether-the-relationship-holds-within-relevant-groups': ['M28', 'M29', 'M09'],
      'confirm-what-the-evidence-supports': [],
    },
  },
];

function localizedTitle(title: string, locale: Locale) {
  const [en, zh] = title.split(' / ');
  return locale === 'zh' ? zh : en;
}

export function getSkillStrategies(locale: Locale): SkillStrategy[] {
  return playbooks.map(({ id, title, stages }) => ({
    id,
    name: localizedTitle(title, locale),
    href: sourceUrl + `playbooks/${id}.md`,
    stages: Object.entries(stages).map(([key, ids]) => ({
      heading: key[0].toUpperCase() + key.slice(1).replace(/-/g, ' '),
      key,
      methods: ids.map((methodId) => {
        const [path, name] = methods[methodId];
        return { id: methodId, name: localizedTitle(name, locale), href: sourceUrl + `methods/${path}.md` };
      }),
    })),
  }));
}

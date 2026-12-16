import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { messages, type Locale } from './i18n';

const references = resolve(process.cwd(), '../skills/ava/references');

export function skillHref(file: string) {
  if (!existsSync(resolve(references, file))) throw new Error(`Missing AVA skill reference: ${file}`);
  return `https://github.com/antvis/AVA/blob/ai/skills/ava/references/${file}`;
}

// The IDs identify chart examples on the site. Pareto and long-tail analysis share one guide.
export const methodLinks = {
  M01: skillHref('methods/trend/significant-change.md'),
  M02: skillHref('methods/trend/sustained-trend.md'),
  M03: skillHref('methods/trend/trend-divergence.md'),
  M04: skillHref('methods/trend/change-point.md'),
  M05: skillHref('methods/contribution/change-contribution.md'),
  M06: skillHref('methods/contribution/multidimensional-contribution.md'),
  M07: skillHref('methods/contribution/recursive-drilldown.md'),
  M08: skillHref('methods/contribution/factor-decomposition.md'),
  M09: skillHref('methods/contribution/structural-effect.md'),
  M10: skillHref('methods/contribution/entry-exit-decomposition.md'),
  M11: skillHref('methods/distribution/pareto.md'),
  M12: skillHref('methods/distribution/concentration.md'),
  M13: skillHref('methods/distribution/pareto.md'),
  M14: skillHref('methods/distribution/distribution-pattern.md'),
  M15: skillHref('methods/anomaly/dynamic-baseline.md'),
  M16: skillHref('methods/anomaly/persistent-anomaly.md'),
  M17: skillHref('methods/anomaly/multidimensional-anomaly.md'),
  M18: skillHref('methods/anomaly/anomaly-impact.md'),
  M19: skillHref('methods/opportunity/quadrant-analysis.md'),
  M20: skillHref('methods/opportunity/benchmark-gap.md'),
  M21: skillHref('methods/opportunity/input-output-efficiency.md'),
  M22: skillHref('methods/opportunity/funnel-bottleneck.md'),
  M23: skillHref('methods/segment/subgroup-discovery.md'),
  M24: skillHref('methods/segment/segment-lift.md'),
  M25: skillHref('methods/segment/segment-stability.md'),
  M26: skillHref('methods/association/correlation-matrix.md'),
  M27: skillHref('methods/association/nonlinear-association.md'),
  M28: skillHref('methods/association/stratified-association.md'),
  M29: skillHref('methods/association/simpsons-paradox.md'),
  M30: skillHref('methods/scenario/opportunity-impact.md'),
};

// The skill no longer defines numbered stages. Keep the carousel sequence with its examples.
const workflows = [
  {
    id: 'insight-discovery',
    stages: [
      { key: 'establish-scope-and-coverage', methods: [] },
      { key: 'search-the-patterns-the-data-can-support', methods: ['M01', 'M02', 'M03', 'M04', 'M11', 'M12', 'M13', 'M14'] },
      { key: 'explain-and-prioritize-supported-findings', methods: ['M05'] },
    ],
  },
  {
    id: 'change-attribution',
    stages: [
      { key: 'establish-the-change', methods: ['M01', 'M02', 'M04'] },
      { key: 'find-where-the-change-is-concentrated', methods: ['M05', 'M06', 'M07'] },
      { key: 'choose-the-explanation-that-matches-the-metric', methods: ['M08', 'M09', 'M10'] },
      { key: 'reconcile-and-interpret', methods: [] },
    ],
  },
  {
    id: 'anomaly-diagnosis',
    stages: [
      { key: 'check-whether-the-observation-is-comparable', methods: ['M02'] },
      { key: 'screen-departures-and-identify-episodes', methods: ['M15', 'M16'] },
      { key: 'localize-material-deviations', methods: ['M17', 'M07'] },
      { key: 'quantify-impact-within-verified-coverage', methods: ['M18'] },
    ],
  },
  {
    id: 'opportunity-discovery',
    stages: [
      { key: 'find-candidates-with-meaningful-scale', methods: ['M19', 'M11', 'M13'] },
      { key: 'confirm-a-relevant-comparison', methods: ['M20', 'M21', 'M22'] },
      { key: 'estimate-a-plausible-scenario-and-decide-what-to-verify', methods: ['M30'] },
    ],
  },
  {
    id: 'segment-discovery',
    stages: [
      { key: 'define-the-population-and-outcome', methods: ['M14'] },
      { key: 'search-a-bounded-set-of-group-definitions', methods: ['M23'] },
      { key: 'quantify-the-gap-and-validate-its-stability', methods: ['M24', 'M25'] },
      { key: 'connect-the-finding-to-the-next-decision', methods: [] },
    ],
  },
  {
    id: 'driver-analysis',
    stages: [
      { key: 'establish-the-meaning-and-grain-of-the-relationship', methods: ['M08'] },
      { key: 'screen-and-inspect-candidate-relationships', methods: ['M26', 'M27'] },
      { key: 'check-whether-the-relationship-holds-within-relevant-groups', methods: ['M28', 'M29', 'M09'] },
      { key: 'confirm-what-the-evidence-supports', methods: [] },
    ],
  },
] as const;

export function getSkillStrategies(locale: Locale) {
  const copy = messages[locale].AnalysisStrategies;
  return workflows.map(({ id, stages }) => ({
    id,
    name: copy.strategies[id].name,
    href: skillHref(`playbooks/${id}.md`),
    stages: stages.map(({ key, methods }) => ({
      key,
      heading: copy.stages[key].title,
      methods: methods.map((method) => ({
        id: method,
        name: copy.methods[method].name,
        href: methodLinks[method],
      })),
    })),
  }));
}

export type SkillStrategy = ReturnType<typeof getSkillStrategies>[number];

/** Check chart types, annotations and evidence selectors against the evaluation criteria. */
// Normalize typography only for evaluation. GPT-Vis still needs a verbatim, unique selection.
function compact(text) {
  return text
    .trim()
    .replace(/[！-～]/gu, (char) => char.normalize('NFKC'))
    .replace(/[ \t\u00a0\u3000]+/gu, ' ')
    .replace(/(?<!\d) | (?!\d)/gu, '');
}

// Keep the metric, signed values, units and order. A contradictory verb cannot become an arrow.
function canonicalChange(text) {
  return text.replace(
    /(?:从|由)?([+-]?\d+(?:\.\d+)?%?)(上升至|升至|增至|增长至|下降至|降至|减至|至|到|→|->)([+-]?\d+(?:\.\d+)?%?)/gu,
    (raw, before, verb, after) => {
      const delta = Number.parseFloat(after) - Number.parseFloat(before);
      if ((/[升增]/u.test(verb) && delta <= 0) || (/[降减]/u.test(verb) && delta >= 0)) return raw;
      return before + '→' + after;
    }
  );
}

function summaryMatch(text, expected) {
  if (text === expected) return 'exact';
  const target = compact(expected);
  if (!target) return 'unmatched';
  const selected = compact(text);
  if (selected === target) return 'normalized';
  // Accept an entire clause with context, not a substring of another metric or number.
  const clauses = selected.split(/[,;:。!?()]/u);
  if (clauses.includes(target)) return 'clause';
  const change = canonicalChange(target);
  if (change.includes('→') && clauses.some((clause) => canonicalChange(clause) === change)) return 'equivalent';
  return 'unmatched';
}

function matchReason(chartType, annotations, selector, visibleText) {
  if (!selector) return 'not-required';
  const targets = annotations.flatMap(({ data }) => (Array.isArray(data) ? data : [data]));
  const summary = chartType === 'summary' && typeof selector.text === 'string';
  if (summary) {
    for (const item of targets) {
      const text = item?.text;
      if (typeof text !== 'string' || !text.trim() || typeof visibleText !== 'string') return 'missing-text';
      const start = visibleText.indexOf(text);
      if (start === -1) return 'missing-text';
      if (visibleText.indexOf(text, start + 1) !== -1) return 'ambiguous-text';
    }
  }
  for (const item of targets) {
    if (!item || typeof item !== 'object') continue;
    if (!Object.entries(selector).every(([key, value]) => (summary && key === 'text') || item[key] === value)) continue;
    const match = summary ? summaryMatch(item.text, selector.text) : 'exact';
    if (match !== 'unmatched') return match;
  }
  return 'unmatched';
}

// Pass rendered text when replaying a browser capture. The CLI can only preflight the source.
export function evaluateVisualization({ chartType, config }, expected, visibleText = config?.text) {
  const annotations = Array.isArray(config?.annotations) ? config.annotations : [];
  const relevant = expected.annotationsAnyOf
    ? annotations.filter(({ type }) => expected.annotationsAnyOf.includes(type))
    : annotations;
  const selectorMatch = matchReason(chartType, relevant, expected.selector, visibleText);
  return {
    annotationTypes: annotations.map(({ type }) => type),
    selectorMatch,
    checks: {
      chartType: expected.chartTypes.includes(chartType),
      requiredAnnotation: !expected.annotationsAnyOf || relevant.length > 0,
      forbiddenAnnotation: !annotations.some(({ type }) => expected.forbiddenAnnotations?.includes(type)),
      selector: ['not-required', 'exact', 'normalized', 'clause', 'equivalent'].includes(selectorMatch),
    },
  };
}

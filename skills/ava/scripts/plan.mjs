// Schema suggests checks, never an unverified business definition.
import { requireValue as check } from './analyze.mjs';
import { profile } from './profile.mjs';

// Assess the possible grain and operations only. The caller owns intent and priority.
export function plan(schema) {
  check(Array.isArray(schema?.models) && schema.models.length, 'Expected ava schema JSON with models.');
  return schema.models.map(({ name, columns, sampleRows, samples }) => {
    const checks = [];
    const { roles, period, dates, nested, measures, dims, group, ambiguous, positive, counts, sample } = profile(
      columns,
      sampleRows ?? samples,
      checks
    );
    const value = measures.length === 1 ? measures[0] : undefined;
    const marked = [...roles.values()].some((role) => role === 'numerator' || role === 'denominator');
    const candidates = (role, alias) =>
      measures.filter((k) => (marked ? roles.get(k) === role : !roles.get(k) && alias.test(k)));
    const numerators = candidates('numerator', /^(success(es)?|conversions?|numerator|成功数|分子)$/i);
    const denominators = candidates('denominator', /^(eligible|trials|denominator|exposure|合格数|分母)$/i);
    const numerator = numerators[0],
      denominator = denominators[0];
    const rate = numerators.length === 1 && denominators.length === 1;
    const unresolved = !rate && (marked || (numerators.length > 0 && denominators.length > 0));
    if (unresolved) checks.push('分子与分母未能唯一配对，先核对字段角色和度量类型。');
    let scene, mapping;
    if (dates.length > 1) scene = 'lifecycle';
    else if (rate) {
      scene = 'rate';
      if (period || group) mapping = { mode: 'rate', period, group, numerator, denominator };
    } else if ([...roles.values()].includes('cohort')) {
      scene = 'cohort';
    } else if (period && measures.length >= 2 && !dims.length && !ambiguous) {
      scene = 'trajectories';
      if (positive) mapping = { mode: scene, period, measures };
      else checks.push('样本不能支持正水平序列比较。核实解析和缺失，必要时比较绝对变化。');
    } else if (period) {
      scene = dims.length ? 'panel' : 'series';
      if (value && (!dims.length || group)) mapping = { mode: 'level', period, group, value };
    } else {
      scene = measures.length >= 2 && group && counts && !ambiguous ? 'matrix' : 'snapshot';
      if (scene === 'matrix') mapping = { mode: scene, group, measures };
      if (group && value) mapping = { mode: 'level', group, value };
    }
    if (scene === 'rate') {
      checks.push('核对分子属于合格分母，分别汇总后求率。分母为零时不参与率差分解。');
      if (sample) {
        const rows = (sampleRows ?? samples).slice(0, 100).filter((r) => r && typeof r === 'object');
        sample.unsupportedRates = rows.filter(
          (r) =>
            !Number.isFinite(r[numerator]) ||
            !Number.isFinite(r[denominator]) ||
            r[numerator] < 0 ||
            r[denominator] <= 0 ||
            r[numerator] > r[denominator]
        ).length;
        if (sample.unsupportedRates) mapping = undefined;
      }
    }
    if (ambiguous || unresolved) mapping = undefined;
    if (scene === 'matrix') checks.push('用数据字典确认每列是同单位、互斥、可相加的计数。编码或混合度量应分别计算。');
    if (schema.models.length > 1 || nested.length)
      checks.push('查主键和嵌套基数，展开或连接前后对账。空列表和未匹配保留未知。');
    if (period) checks.push('核实时区、周期和首尾截断。');
    if (scene === 'panel') checks.push('核对编码与名称的对应关系、分组可加性和独立总体，排除重叠分区。');
    if (scene === 'trajectories' && positive) checks.push('先核实各列是同频正水平值。不同量纲或不能做比值时分别查询。');
    return {
      table: name,
      scene,
      period,
      group,
      dates,
      dimensions: dims,
      measures,
      nested: nested.map((c) => c.name),
      sample,
      checks,
      mapping,
    };
  });
}

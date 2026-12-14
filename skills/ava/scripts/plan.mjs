// Schema suggests checks, never an unverified business definition.
import { requireValue as check } from './analyze.mjs';
import { profile } from './profile.mjs';

// Assess the possible grain and operations only. The caller owns intent and priority.
export function plan(schema) {
  check(Array.isArray(schema?.models) && schema.models.length, 'Expected ava schema JSON with models.');
  return schema.models.map(({ name, columns, sampleRows, samples }) => {
    const checks = [];
    const { fields, names, period, dates, nested, measures, dims, group, ambiguous, positive, counts, sample } =
      profile(columns, sampleRows ?? samples, checks);
    const find = (pattern) => names.find((f) => pattern.test(f));
    const value = measures.length === 1 ? measures[0] : undefined;
    const numerator = find(/^(success(es)?|conversions?|numerator|成功数|分子)$/i);
    const denominator = find(/^(eligible|trials|denominator|exposure|合格数|分母)$/i);
    let scene, mapping;
    if (find(/cohort|treatment|experiment|^pair(ed)?$|入组|配对|留存|实验组/i)) scene = 'cohort';
    else if (dates.length > 1) scene = 'lifecycle';
    else if (numerator && denominator) {
      scene = 'rate';
      if (period || group) mapping = { mode: 'rate', period, group, numerator, denominator };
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
    if (ambiguous) mapping = undefined;
    if (scene === 'matrix') checks.push('用数据字典确认每列是同单位、互斥、可相加的计数。编码或混合度量应分别计算。');
    if (schema.models.length > 1 || nested.length)
      checks.push('查主键和嵌套基数，展开或连接前后对账。空列表和未匹配保留未知。');
    if (period) checks.push('核实时区、周期和首尾截断。');
    if (scene === 'panel') checks.push('核对编码与名称的对应关系、分组可加性和独立总体，排除重叠分区。');
    if (scene === 'trajectories' && positive) checks.push('先核实各列是同频正水平值。不同量纲或不能做比值时分别查询。');
    if (
      fields.some(
        (c) => /varchar|string|text/i.test(c.type) && /price|value|amount|cost|total|金额|价格|费用/i.test(c.name)
      )
    )
      checks.push('先核实文本金额的币种、小数点、千位符和量纲。报告解析覆盖、异常规模和阈值敏感性。');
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

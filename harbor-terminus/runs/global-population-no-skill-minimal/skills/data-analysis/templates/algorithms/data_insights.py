#!/usr/bin/env python3
"""
小虎数据洞察提取工具 — 统计结果升级为结构化洞察（自动档 + 场景档 + 预测档）
XiaoHu Data Insights — extract structured insights from raw records.

位置：<Base directory>/templates/algorithms/data_insights.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

洞察分三个执行档位（第二步规划时按场景选择，禁止无差别全开）：
  - core（自动档，默认）：21 个 subtype，一次调用全部检测，成本低
      point:    dominance, top2, outlier, temporal_outlier
      shape:    trend, skewness, kurtosis, evenness, bimodality, calendar_pattern
      compound: correlation, temporal_correlation, spearman_gap,
                group_diff, cross_cell
      change:   changepoint, period_compare, streak, rank_shift,
                distribution_shift, pareto
  - business（交易明细场景）：contribution, root_cause, simpson,
      rfm_segment, funnel, cohort_retention
  - finance（OHLC/价格序列场景）：drawdown, volatility_regime, risk_ratio
  - hr（员工名册场景）：survival, stratified_benchmark（同层级组间对标）
  - eval（评测/benchmark 场景）：model_gap, version_regression,
      dimension_weakness, hard_case, rater_disagreement, unstable_case,
      cost_quality, rare_class
  - forecast（预测档，用户要求或时序足够长）：forecast, lead_lag

统一 score = significance × (0.5 + 0.5 × impact)：
  significance = 统计显著性（检验 p 值 / 效应量 / 结构变化幅度，归一 0~1）
  impact       = 洞察主体覆盖的数据量或金额占比（0~1）
  两者明细保留在 evidence.significance / evidence.impact，跨 subtype 可比。

统计严谨性（stats_util.py，纯标准库）：
  - group_diff 按指标形态选检验：0/1 → 两比例 z；偏态 → Mann-Whitney；其余 → Welch t
  - 组间差、同比 / 环比、占比带 95% 区间（bootstrap），区间含 0 或变化在历史 ±2σ 内时降分
  - 带 p 值的洞察按本次实际检验总数做 Benjamini–Hochberg 校正（evidence.q_value），
    输出顶层 multiple_testing 记录检验次数
  - 每条洞察带 evidence_strength（强 / 中 / 弱）与 strength_reasons
  - core 模块输出顶层 red_flags：相邻期 >50% 跳变、连续多期数值相同、整千总量、
    分组比率恰为 0% / 100%、多个分组明细雷同——写结论前先排查
  - 输出顶层 notes：派生重复列对（原值 vs 清洗值等，不出相关洞察，derived_duplicates
    给明细）、截面模式说明（cross_section）、RFM / cohort 因无可信用户 ID 跳过的原因
  - 截面宽表 melt 出的长表自动识别（或 --cross-section / --wide-file）：抑制混合各类别的
    分布 / 离群 / 组间差异，改在宽表上算规模分布、计数相关（规模效应降权）、规模 × 构成
  - calendar_pattern 识别工作日效应（周末几乎没有记录）：降权并在 summary 标注

输出统一 schema（按 score 降序）：
  {
    "id": "i_003", "type": "point|shape|compound|change|scene|forecast",
    "subtype": "dominance | ... | contribution | drawdown | forecast",
    "score": 0.82,
    "scope": { "value_col": "revenue", "group_col": "region", ... },
    "summary": "华东贡献了本月增长的 82%",
    "evidence": { ...真实数值, significance, impact },
    "viz_hint": { "chart": "waterfall", ... }
  }

CLI 用法：
  # 自动档（默认 core）
  python3 data_insights.py sales.csv --top 10

  # 显式指定关键列加速（与第二步规划一致）
  python3 data_insights.py sales.csv --value-col revenue --group-col region \
    --date-col date --top 10

  # 按规划附加场景档 / 预测档模块
  python3 data_insights.py orders.csv --modules core,business \
    --value-col amount --group-col region --date-col date --id-col user_id
  python3 data_insights.py stock.csv --modules core,finance --value-col close \
    --date-col date --bench-col benchmark
  python3 data_insights.py roster.csv --modules core,hr \
    --group-col department --level-col level \
    --start-col start_date --end-col end_date
    # 对标的指标列自动推断，也可用 --value-col 显式指定
  python3 data_insights.py sales.csv --modules core,forecast \
    --date-col date --value-col amount
  # 评测场景（benchmark：model×case×score；宽表建议 --value-col 指定总分列，
  # 避免 core 在大量维度分/过程指标列上产出过多相关性噪声）
  python3 data_insights.py critic.json --modules core,eval \
    --model-col engine --case-col task --value-col overall \
    --pass-col gatingPass --cost-col tokensOut
  # 评测场景（打标表：label+confidence+note，稀有类与置信度分层自动触发）
  python3 data_insights.py results.jsonl --modules eval
  # 版本回归需显式给两个版本值
  python3 data_insights.py runs.csv --modules eval --model-col version \
    --case-col task --pass-col passed --baseline v1 --target v2

  # 过滤子类型与最小分数
  python3 data_insights.py file.csv --subtypes trend,dominance --min-score 0.5

模块导入：
  from data_insights import extract_insights
  insights = extract_insights(records, value_col='revenue',
                              group_col='region', modules={'core', 'business'})

⚠️ business 模块含明细级原语（cohort/funnel/rfm），上游禁止均匀抽样（--sample）。
"""

import json
import math
import os
import re
import sys
from collections import defaultdict
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from data_import import get_schema, load_data, detect_scene, _name_hits, \
    _SCENE_WORDS, is_year_col, is_id_col, detect_structure, _panel_shape  # noqa: E402
from data_timeseries import _year_only, infer_period, coerce_year_period  # noqa: E402


# ─── 数值/日期工具（纯标准库） ─────────────────────────────────────

def _to_float(v: Any) -> Optional[float]:
    if v is None:
        return None
    try:
        f = float(str(v).replace(',', ''))
        if math.isnan(f) or math.isinf(f):
            return None
        return f
    except (ValueError, TypeError):
        # 账单/支付数据的金额常带 ¥ / 括号负数 / 万 单位，退回金额归一解析
        from data_import import parse_money
        return parse_money(v)


def _numeric_values(records: list, col: str) -> List[float]:
    out: List[float] = []
    for r in records:
        v = _to_float(r.get(col))
        if v is not None:
            out.append(v)
    return out


def _mean(xs: List[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def _std(xs: List[float]) -> float:
    """总体标准差（n 除数）。用于 z-score、skewness 等矩计算。"""
    if len(xs) < 2:
        return 0.0
    m = _mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / len(xs))


def _pearson(xs: List[float], ys: List[float]) -> Optional[float]:
    n = len(xs)
    if n < 2 or len(ys) != n:
        return None
    mx, my = _mean(xs), _mean(ys)
    sx = math.sqrt(sum((x - mx) ** 2 for x in xs) / n)
    sy = math.sqrt(sum((y - my) ** 2 for y in ys) / n)
    if sx == 0 or sy == 0:
        return None
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / n
    return cov / (sx * sy)


_DATE_RES = [
    (re.compile(r'^(\d{4})[-/](\d{1,2})[-/](\d{1,2})'),
     lambda m: (int(m.group(1)), int(m.group(2)), int(m.group(3)))),
    (re.compile(r'^(\d{4})(\d{2})(\d{2})$'),
     lambda m: (int(m.group(1)), int(m.group(2)), int(m.group(3)))),
    # 纯年份（面板数据的整数 Year 列），1800–2100 之外不认
    (re.compile(r'^(\d{4})(?:\.0+)?$'),
     lambda m: (_year_only(int(m.group(1))), 1, 1)),
]


def _parse_date(s: Any, order: Optional[str] = None) -> Optional[date]:
    """单值日期解析；a-b-yyyy（dd-mm / mm-dd）交给 data_timeseries.parse_date 按 order 定日月顺序，
    记录里的列值用 _parse_col_date 按整列判定。"""
    if s is None:
        return None
    txt = str(s).strip()
    if not txt:
        return None
    for regex, extract in _DATE_RES:
        m = regex.match(txt)
        if m:
            try:
                y, mo, d = extract(m)
                return date(y, mo, d)
            except ValueError:
                return None
    # YYYY-MM / YYYY年M月 / YYYY.M.D 等：与 data_timeseries 共用一套解析，
    # 否则月度表的趋势 / 变点 / 预测类检测会静默跳过
    from data_timeseries import parse_date as _ts_parse
    return _ts_parse(txt, order)


def _parse_col_date(records: list, col: Optional[str], v: Any) -> Optional[date]:
    """按 col 整列的 dd-mm / mm-dd 写法解析一个值（规则与 data_timeseries.col_date_order 一致）。"""
    from data_timeseries import col_date_order
    return _parse_date(v, col_date_order(records, col))


def _period_key(d: date, period: str) -> str:
    p = period.upper()
    if p == 'Y':
        return f'{d.year:04d}'
    if p == 'Q':
        q = (d.month - 1) // 3 + 1
        return f'{d.year:04d}-Q{q}'
    if p == 'M':
        return f'{d.year:04d}-{d.month:02d}'
    if p == 'W':
        iso_y, iso_w, _ = d.isocalendar()
        return f'{iso_y:04d}-W{iso_w:02d}'
    return d.isoformat()


def _aggregate_timeseries(records: list, date_col: str, value_col: str,
                          period: str = 'M', agg: str = 'sum'
                          ) -> List[Tuple[str, float]]:
    """按 period 聚合 value_col，返回 [(period_key, value), ...] 按时间升序。
    不完整的首 / 末期（如数据截至 15 号的当月）按 sum/count 聚合会伪造骤降，
    剔除并记入 warnings；中间缺期只提示。"""
    from data_timeseries import series_quality
    buckets: Dict[str, List[float]] = defaultdict(list)
    dates: List[date] = []
    for r in records:
        d = _parse_col_date(records, date_col, r.get(date_col))
        if d is None:
            continue
        v = _to_float(r.get(value_col))
        if v is None:
            continue
        dates.append(d)
        buckets[_period_key(d, period)].append(v)

    q = series_quality(dates, period, agg)
    if q['partial_periods'] and len(buckets) > 4:
        for pp in q['partial_periods']:
            buckets.pop(pp['period'], None)
        _warn_once(
            f"{date_col} 按 {period} 聚合时，"
            + '、'.join(f"{pp['period']}（只覆盖 {pp['coverage']:.0%}，数据边界 "
                       f"{pp['data_edge']}）" for pp in q['partial_periods'])
            + ' 不完整，已从时序洞察中剔除，避免把没过完的周期误判为下滑')
    if q['n_missing_periods']:
        _warn_once(
            f"{date_col} 按 {period} 聚合有 {q['n_missing_periods']} 期无任何记录"
            f"（{'、'.join(q['missing_periods'][:5])}"
            f"{'…' if q['n_missing_periods'] > 5 else ''}），时序中这些期被跳过，"
            '相邻期的跳变需结合缺期解读')
    if q.get('n_future_dates'):
        _warn_once(f"{date_col} 有 {q['n_future_dates']} 条记录日期晚于今天，"
                   '疑似录入错误，相关时段的洞察需先核实')

    result: List[Tuple[str, float]] = []
    for k in sorted(buckets.keys()):
        vs = buckets[k]
        if agg == 'sum':
            result.append((k, sum(vs)))
        elif agg == 'mean':
            result.append((k, sum(vs) / len(vs)))
        elif agg == 'count':
            result.append((k, float(len(vs))))
        elif agg == 'max':
            result.append((k, max(vs)))
        elif agg == 'min':
            result.append((k, min(vs)))
        else:
            result.append((k, sum(vs)))
    return result


def _classify_cols(records: list, schema: dict
                   ) -> Tuple[List[str], List[str], List[str]]:
    """根据 schema 把列分为 (numeric, categorical, date)。
    date 列基于 sample 是否能解析为日期判断。"""
    numeric, categorical, date_cols = [], [], []
    sample_size = min(len(records), 20)
    for col_info in schema['columns']:
        name = col_info['name']
        if col_info['type'] == 'numeric':
            vals = [r.get(name) for r in records[:2000]]
            # 整数年份列是时间轴，不是指标：否则对 Year 算偏度 / 峰度，也跑不出时序
            if is_year_col(name, vals):
                date_cols.append(name)
            # 数值型 id / 编号 / 序号是标识不是指标：进了相关矩阵、偏度、离群值
            # 只会产出"订单号与金额相关"这类噪声；归到分类列，仍可被识别为实体 id
            elif is_id_col(name, vals):
                categorical.append(name)
            else:
                numeric.append(name)
            continue
        parsed = 0
        for r in records[:sample_size]:
            if _parse_col_date(records, name, r.get(name)) is not None:
                parsed += 1
        if sample_size > 0 and parsed / sample_size >= 0.6:
            date_cols.append(name)
        else:
            categorical.append(name)
    return numeric, categorical, date_cols


_PERIOD_LEN = {'D': 7, 'W': 52, 'M': 12, 'Q': 4, 'Y': 1}

# 多重比较：每个带 p 值的检测器每做一次检验（无论是否过门槛）记一次，
# extract_insights 结束时用总检验数做 Benjamini–Hochberg 校正
_TEST_COUNTS: Dict[str, int] = defaultdict(int)
# 多重比较、红旗等运行级结果，供 CLI 写进输出顶层
_RUN_META: Dict[str, Any] = {}


def _count_test(subtype: str, k: int = 1):
    _TEST_COUNTS[subtype] += k


def _fmt_p(p: float) -> str:
    """p 值展示：极小值写成 <0.0001，避免 p=0 / p=0.0000。"""
    return '<0.0001' if p < 1e-4 else f'{p:.4f}' if p < 0.01 else f'{p:.3f}'


def _pearson_p_lazy(r: float, n: int) -> float:
    from stats_util import pearson_p
    return pearson_p(r, n)


def _score(significance: float, impact: float) -> float:
    """统一评分：score = significance × (0.5 + 0.5 × impact)。"""
    sig = max(0.0, min(1.0, significance))
    imp = max(0.0, min(1.0, impact))
    return round(sig * (0.5 + 0.5 * imp), 4)


def _mk(type_: str, subtype: str, significance: float, impact: float,
        scope: Dict, summary: str, evidence: Dict, viz_hint: Dict) -> Dict:
    evidence = dict(evidence)
    evidence['significance'] = round(max(0.0, min(1.0, significance)), 4)
    evidence['impact'] = round(max(0.0, min(1.0, impact)), 4)
    return {
        'type': type_, 'subtype': subtype,
        'score': _score(significance, impact),
        'scope': scope, 'summary': summary,
        'evidence': evidence, 'viz_hint': viz_hint,
    }


# ─── Point Insights ───────────────────────────────────────────────

def detect_dominance(records: list, value_col: str, group_col: str
                     ) -> Optional[Dict]:
    """某分组在 value_col 上占总量明显高于均匀分布。
    significance = (max_share - 1/n) / (1 - 1/n)，threshold 0.3；impact = share。"""
    sums: Dict[str, float] = defaultdict(float)
    for r in records:
        v = _to_float(r.get(value_col))
        if v is None or v < 0:  # 负值会让占比无意义
            continue
        sums[str(r.get(group_col, ''))] += v
    sums = {k: v for k, v in sums.items() if k and v > 0}
    if len(sums) < 3:
        return None

    items = sorted(sums.items(), key=lambda x: -x[1])
    total = sum(v for _, v in items)
    if total <= 0:
        return None
    top_name, top_val = items[0]
    share = top_val / total
    n = len(items)
    uniform = 1 / n
    sig = (share - uniform) / (1 - uniform) if uniform < 1 else 0.0
    if sig < 0.3:
        return None
    # 占比区间：明细行足够多（≥30 且多数分组不止一行）时对行重抽
    share_ci = None
    pairs = [(str(r.get(group_col, '')), _to_float(r.get(value_col)))
             for r in records]
    pairs = [(g, v) for g, v in pairs if g in sums and v is not None and v >= 0]
    if len(pairs) >= 30 and len(pairs) >= 2 * n:
        from stats_util import bootstrap_ci
        share_ci = bootstrap_ci(
            lambda ps: (sum(v for g, v in ps if g == top_name)
                        / sum(v for _, v in ps)), [pairs], b=500)
    ci_txt = (f'，95% 区间 {share_ci[0] * 100:.1f}%~{share_ci[1] * 100:.1f}%'
              if share_ci else '')
    # 一个取值占 ≥ 95%：这列没有区分度（如程序类型 100% 是公开招标），不是"X 占主导"的发现，
    # 更不该画饼 / 做结构分析；报告只写一句"几乎全部是 X"
    degenerate = share >= 0.95
    summary = (f'{group_col} 几乎只有一个取值：{top_name} 占 {share * 100:.1f}%（共 {n} 个取值）——'
               '这列没有区分度，不做结构 / 占比分析，不画饼图，报告只写一句'
               if degenerate else
               f'{top_name} 在 {value_col} 上占主导：占总量 {share * 100:.1f}%{ci_txt}（共 {n} 个 {group_col}）')
    return _mk(
        'point', 'dominance', sig, share,
        {'value_col': value_col, 'group_col': group_col, 'entity': top_name},
        summary,
        {
            'degenerate': degenerate,
            'share': round(share, 4),
            'share_ci95': ([round(share_ci[0], 4), round(share_ci[1], 4)]
                           if share_ci else None),
            'value': round(top_val, 4),
            'total': round(total, 4),
            'n_groups': n,
            'top3': [{'name': k, 'value': round(v, 4),
                      'share': round(v / total, 4)} for k, v in items[:3]],
        },
        {'chart': 'none', 'note': '无区分度，不画图'} if degenerate else {'chart': 'pie', 'highlight': [top_name]})


def detect_top2(records: list, value_col: str, group_col: str
                ) -> Optional[Dict]:
    """前两名合计占比明显超过均匀情况，且 top2 与 top3 有 gap。
    significance 同原公式（threshold 0.4 且 gap ≥ 30%）；impact = top2_share。"""
    sums: Dict[str, float] = defaultdict(float)
    for r in records:
        v = _to_float(r.get(value_col))
        if v is None or v < 0:
            continue
        sums[str(r.get(group_col, ''))] += v
    sums = {k: v for k, v in sums.items() if k and v > 0}
    if len(sums) < 4:
        return None

    items = sorted(sums.items(), key=lambda x: -x[1])
    total = sum(v for _, v in items)
    if total <= 0:
        return None
    n = len(items)
    top2_share = (items[0][1] + items[1][1]) / total
    uniform = 2 / n
    sig = (top2_share - uniform) / (1 - uniform) if uniform < 1 else 0.0
    gap = ((items[1][1] - items[2][1]) / items[2][1]
           if items[2][1] > 0 else float('inf'))
    if sig < 0.4 or gap < 0.3:
        return None
    return _mk(
        'point', 'top2', min(sig, 1.0), top2_share,
        {'value_col': value_col, 'group_col': group_col,
         'entities': [items[0][0], items[1][0]]},
        (f'{items[0][0]}、{items[1][0]} 在 {value_col} 上'
         f'明显领先：合计占 {top2_share * 100:.1f}%，'
         f'与第三名差距 {gap * 100:.0f}%'),
        {
            'top2_share': round(top2_share, 4),
            'top1': {'name': items[0][0], 'value': round(items[0][1], 4)},
            'top2': {'name': items[1][0], 'value': round(items[1][1], 4)},
            'top3': {'name': items[2][0], 'value': round(items[2][1], 4)},
            'gap_top2_top3': round(gap, 4),
            'n_groups': n,
        },
        {'chart': 'bar', 'highlight': [items[0][0], items[1][0]]})


def detect_outlier(records: list, value_col: str) -> Optional[Dict]:
    """截面异常：双口径 Z-score (>3) + IQR (1.5×)。
    significance = min(max|z|/6, 1)；impact = 异常条数占比。"""
    vals = _numeric_values(records, value_col)
    if len(vals) < 10:
        return None
    m = _mean(vals)
    sd = _std(vals)
    if sd == 0:
        return None

    z_outliers = [(v, (v - m) / sd) for v in vals if abs((v - m) / sd) > 3]
    sorted_vals = sorted(vals)
    n = len(sorted_vals)
    q1 = sorted_vals[n // 4]
    q3 = sorted_vals[3 * n // 4]
    iqr = q3 - q1
    lo, hi = q1 - 1.5 * iqr, q3 + 1.5 * iqr
    iqr_count = sum(1 for v in vals if v < lo or v > hi)

    if not z_outliers:
        return None
    max_z = max(abs(z) for _, z in z_outliers)
    top = sorted(z_outliers, key=lambda x: -abs(x[1]))[:5]
    return _mk(
        'point', 'outlier', min(max_z / 6, 1.0), len(z_outliers) / len(vals),
        {'value_col': value_col},
        (f'{value_col} 存在 {len(z_outliers)} 个 Z-score 异常值，'
         f'最大偏离 {max_z:.1f} 倍标准差'),
        {
            'n_total': len(vals),
            'n_z_outliers': len(z_outliers),
            'n_iqr_outliers': iqr_count,
            'mean': round(m, 4),
            'std': round(sd, 4),
            'max_z': round(max_z, 4),
            'iqr_range': [round(lo, 4), round(hi, 4)],
            'top_outliers': [{'value': round(v, 4), 'z': round(z, 4)}
                             for v, z in top],
        },
        {'chart': 'scatter', 'highlight_outliers': True,
         'mark_band': [round(lo, 4), round(hi, 4)]})


def detect_temporal_outlier(records: list, date_col: str, value_col: str,
                            period: str = 'M') -> Optional[Dict]:
    """时序异常：季节调整 + 滚动中位数去趋势后对残差稳健 z 检验
    （data_timeseries.stl_anomalies）。有周期数据不再把周期低谷误报为异常。"""
    from data_timeseries import stl_anomalies
    series = _aggregate_timeseries(records, date_col, value_col, period)
    if len(series) < 12:
        return None
    keys = [k for k, _ in series]
    vals = [v for _, v in series]
    res = stl_anomalies(vals, _PERIOD_LEN.get(period.upper(), 12))
    if res is None:
        return None
    outs = [{'period': keys[a['index']], 'value': a['value'],
             'residual_z': a['residual_z']} for a in res['anomalies']]
    max_z = res['max_z']
    return _mk(
        'point', 'temporal_outlier',
        min(max_z / 6, 1.0), res['n_anomalies'] / len(series),
        {'date_col': date_col, 'value_col': value_col, 'period': period},
        (f'{value_col} 在 {res["n_anomalies"]} 个时段出现异常波动'
         f'（季节调整后残差 |z|>3），最大偏离 {max_z:.1f}σ'),
        {
            'method': res['method'],
            'n_periods': len(series),
            'n_outliers': res['n_anomalies'],
            'max_z': max_z,
            'outliers': outs[:5],
            'series_range': [keys[0], keys[-1]],
        },
        {'chart': 'line', 'mark_points': [o['period'] for o in outs]})


# ─── Shape Insights ───────────────────────────────────────────────

def detect_trend(records: list, date_col: str, value_col: str,
                 period: str = 'M') -> Optional[Dict]:
    """趋势：Theil-Sen 稳健斜率（异常点不带歪结论）+ OLS R² 评拟合度。
    significance = |normalized_slope| × R²（threshold：R² ≥ 0.3 且 sig ≥ 0.25）。"""
    from data_analyze import theil_sen
    series = _aggregate_timeseries(records, date_col, value_col, period)
    if len(series) < 6:
        return None
    ys = [v for _, v in series]
    xs = list(range(len(ys)))
    n = len(xs)
    ts = theil_sen(ys)
    slope = ts['slope']
    intercept = ts['intercept']

    my = _mean(ys)
    ss_tot = sum((y - my) ** 2 for y in ys)
    ss_res = sum((y - (slope * x + intercept)) ** 2 for x, y in zip(xs, ys))
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else 0.0

    vrange = max(ys) - min(ys)
    if vrange == 0 or slope == 0:
        return None
    norm_slope = slope * (n - 1) / vrange  # 总体涨跌占振幅的倍数
    sig = min(abs(norm_slope) * max(r2, 0), 1.0)
    if r2 < 0.3 or sig < 0.25:
        return None

    direction = 'up' if slope > 0 else 'down'
    pct_change = (ys[-1] - ys[0]) / ys[0] * 100 if ys[0] != 0 else 0.0
    # impact = 区间实际变动幅度（涨跌幅或斜率占振幅比例取大者），不再硬编码 1.0
    impact = min(max(abs(pct_change) / 100.0, abs(norm_slope)), 1.0)
    return _mk(
        'shape', 'trend', sig, impact,
        {'date_col': date_col, 'value_col': value_col, 'period': period},
        (f'{value_col} 呈现持续'
         f'{"上升" if direction == "up" else "下降"}趋势，'
         f'区间累计 {pct_change:+.1f}%（Theil-Sen 斜率，R²={r2:.2f}）'),
        {
            'direction': direction,
            'slope': round(slope, 6),
            'slope_method': 'theil_sen',
            'intercept': round(intercept, 4),
            'r_squared': round(r2, 4),
            'start_period': series[0][0],
            'start_value': round(ys[0], 4),
            'end_period': series[-1][0],
            'end_value': round(ys[-1], 4),
            'pct_change': round(pct_change, 2),
            'n_periods': n,
        },
        {'chart': 'line', 'mark_trend_line': True, 'mark_endpoints': True})


def detect_skewness(records: list, value_col: str) -> Optional[Dict]:
    """偏度（三阶标准矩）。significance = min(|skew|/2, 1)，threshold 0.4。"""
    vals = _numeric_values(records, value_col)
    if len(vals) < 20:
        return None
    from stats_util import is_binary
    if is_binary(vals):  # 0/1 指标的"偏度"只是比例的另一种写法
        return None
    m = _mean(vals)
    sd = _std(vals)
    if sd == 0:
        return None
    n = len(vals)
    skew = sum(((v - m) / sd) ** 3 for v in vals) / n
    sig = min(abs(skew) / 2, 1.0)
    if sig < 0.4:  # |skew| < 0.8 不显著
        return None

    direction = '右偏（长尾在大值方向）' if skew > 0 else '左偏（长尾在小值方向）'
    from stats_util import percentile
    sv = sorted(vals)
    median = percentile(sv, 0.5)
    pct = {f'p{int(q * 100)}': round(percentile(sv, q), 4)
           for q in (0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99)}
    # 分位叙事：中位数 + 头部 10% 门槛与贡献（非负列才算贡献）
    tail_txt, top10_share = '', None
    if skew > 0 and sv[0] >= 0 and sum(sv) > 0:
        k10 = max(1, n // 10)
        top10_share = sum(sv[-k10:]) / sum(sv)
        gap = (m - median) / abs(median) * 100 if median else None
        tail_txt = (f'；中位数 {_fmt_num(median)}，头部 10% 门槛 {_fmt_num(pct["p90"])}、'
                    f'合计占总量 {top10_share * 100:.1f}%'
                    + (f'，均值 {_fmt_num(m)} 被长尾拉高 {gap:.0f}%' if gap else '')
                    + '，描述"典型水平"用中位数')
    # impact = 尾部（|z|>2）样本占比：分布形态是描述性发现，
    # 硬编码 1.0 会让金额类列（天然对数正态）恒得满分、霸占报告主线
    tail_share = sum(1 for v in vals if abs((v - m) / sd) > 2) / n
    return _mk(
        'shape', 'skewness', sig, min(tail_share * 4, 1.0),
        {'value_col': value_col},
        (f'{value_col} 分布{direction}，'
         f'偏度 {skew:+.2f}（均值 {m:.2f}，中位数 {median:.2f}）{tail_txt}'),
        {
            'skewness': round(skew, 4),
            'percentiles': pct,
            'top10_share': round(top10_share, 4) if top10_share is not None else None,
            'mean': round(m, 4),
            'median': round(median, 4),
            'std': round(sd, 4),
            'n': n,
            'mean_median_diff': round(m - median, 4),
        },
        {'chart': 'bar', 'show_distribution': True})


def detect_kurtosis(records: list, value_col: str) -> Optional[Dict]:
    """超额峰度（四阶标准矩 − 3）。significance = min(|kurt|/5, 1)，threshold 0.4。"""
    vals = _numeric_values(records, value_col)
    if len(vals) < 30:
        return None
    m = _mean(vals)
    sd = _std(vals)
    if sd == 0:
        return None
    n = len(vals)
    kurt = sum(((v - m) / sd) ** 4 for v in vals) / n - 3
    sig = min(abs(kurt) / 5, 1.0)
    if sig < 0.4:  # |excess kurtosis| < 2 不显著
        return None

    if kurt > 0:
        desc = '尖峰厚尾（极端值出现概率显著高于正态）'
    else:
        desc = '平峰薄尾（数据集中在中间区域且无明显极端值）'
    # impact = 极端尾部（|z|>3）样本占比，理由同 skewness：避免描述性形态洞察恒满分
    tail_share = sum(1 for v in vals if abs((v - m) / sd) > 3) / n
    return _mk(
        'shape', 'kurtosis', sig, min(tail_share * 8, 1.0),
        {'value_col': value_col},
        f'{value_col} 分布{desc}，超额峰度 {kurt:+.2f}',
        {
            'excess_kurtosis': round(kurt, 4),
            'mean': round(m, 4),
            'std': round(sd, 4),
            'n': n,
        },
        {'chart': 'bar', 'show_distribution': True})


def detect_evenness(records: list, value_col: str, group_col: str
                    ) -> Optional[Dict]:
    """均匀度：归一化 Shannon entropy。
    只在 evenness ≥ 0.9 时输出"分布高度均匀"洞察，避免与 dominance 重复。"""
    sums: Dict[str, float] = defaultdict(float)
    for r in records:
        v = _to_float(r.get(value_col))
        if v is None or v <= 0:
            continue
        sums[str(r.get(group_col, ''))] += v
    sums = {k: v for k, v in sums.items() if k and v > 0}
    if len(sums) < 4:
        return None

    total = sum(sums.values())
    probs = [v / total for v in sums.values()]
    H = -sum(p * math.log(p) for p in probs)
    H_max = math.log(len(probs))
    evenness = H / H_max if H_max > 0 else 0.0
    if evenness < 0.9:
        return None
    # sig 用超出 0.9 阈值的程度归一——evenness 本身天然接近 1，直接作 sig 会霸榜；
    # impact 固定 0.3："高度均匀 / 无主导项"是否定性发现，行动价值有限，不应与实证洞察争主线
    return _mk(
        'shape', 'evenness', (evenness - 0.9) / 0.1, 0.3,
        {'value_col': value_col, 'group_col': group_col},
        (f'{value_col} 在 {len(sums)} 个 {group_col} 间高度均匀分布'
         f'（Evenness {evenness:.2f}，无主导项）'),
        {
            'evenness': round(evenness, 4),
            'shannon_entropy': round(H, 4),
            'max_entropy': round(H_max, 4),
            'n_groups': len(sums),
            'min_share': round(min(probs), 4),
            'max_share': round(max(probs), 4),
        },
        {'chart': 'bar', 'note': 'no_dominant'})


# ─── Compound Insights ────────────────────────────────────────────

def _share_based_pearson(records: list, col_a: str, col_b: str,
                         scale_cols: List[str]) -> Optional[Dict]:
    """占比口径相关：每行先把 scale_cols 求和作为该实体的"规模"，再算
    a/规模 与 b/规模 的 Pearson。截面宽表（区域 × 各类计数）里"大实体各项都多"
    会让任意两列都高度正相关，占比口径能剥掉这层规模效应。
    只对"同一口径的非负计数 / 金额列"有意义：比率列（rate / pct / 占比）不进规模，
    任一列出现负值直接放弃；规模列少于 3 个时 a/(a+b) 与 b/(a+b) 恒为 -1，也放弃。
    另算 share_of_scale_ab = a、b 两列合计占规模的平均比例：两列合计就占了大头时，
    占比此消彼长（构成闭合效应），占比口径的负相关不说明任何联动。"""
    scale_cols = [c for c in dict.fromkeys(scale_cols) if c]
    scale_cols = [c for c in scale_cols
                  if not _looks_like_rate(c, _numeric_values(records, c))]
    if len(scale_cols) < 3:
        return None
    xs, ys, ab_share = [], [], []
    for r in records:
        a, b = _to_float(r.get(col_a)), _to_float(r.get(col_b))
        if a is None or b is None:
            continue
        parts = [_to_float(r.get(c)) for c in scale_cols]
        parts = [v for v in parts if v is not None]
        if any(v < 0 for v in parts):  # 有负值的列不是"规模"的一部分
            return None
        total = sum(parts)
        if not parts or total <= 0:  # 行和 ≤0 没有占比可言
            continue
        xs.append(a / total)
        ys.append(b / total)
        ab_share.append((a + b) / total)
    if len(xs) < 10:
        return None
    # 某一列平均占了规模 90% 以上：所谓"规模"其实就是那一列（多半是不同单位的列
    # 被硬加在一起，如 x 与 exp(x)），占比口径退化，放弃
    col_share = defaultdict(list)
    for r in records:
        parts = {c: _to_float(r.get(c)) for c in scale_cols}
        total = sum(v for v in parts.values() if v is not None)
        if total > 0:
            for c, v in parts.items():
                if v is not None:
                    col_share[c].append(v / total)
    if col_share and max(_mean(v) for v in col_share.values()) > 0.9:
        return None
    sr = _pearson(xs, ys)
    if sr is None:
        return None
    return {'share_based_r': round(sr, 4), 'n_share_pairs': len(xs),
            'share_of_scale_ab': round(_mean(ab_share), 4),
            'scale_cols': scale_cols}


def detect_correlation(records: list, col_a: str, col_b: str,
                       scale_cols: Optional[List[str]] = None
                       ) -> Optional[Dict]:
    """线性相关：Pearson。significance = |r|，threshold 0.5。

    scale_cols：同一实体的全部数值列（截面宽表）。给了就另算占比口径的
    `share_based_r`（见 _share_based_pearson），summary 末尾注明规模效应是否成立。"""
    pairs: List[Tuple[float, float]] = []
    for r in records:
        a = _to_float(r.get(col_a))
        b = _to_float(r.get(col_b))
        if a is not None and b is not None:
            pairs.append((a, b))
    if len(pairs) < 10:
        return None
    xs = [p[0] for p in pairs]
    ys = [p[1] for p in pairs]
    r = _pearson(xs, ys)
    if r is None:
        return None
    _count_test('correlation')
    if abs(r) < 0.5:
        return None
    from stats_util import pearson_p
    p_val = pearson_p(r, len(pairs))
    direction = '正相关' if r > 0 else '负相关'
    strength = '强' if abs(r) > 0.8 else '中等'
    summary = (f'{col_a} 与 {col_b} 呈{strength}{direction}'
               f'（Pearson r={r:+.3f}，n={len(pairs)}，'
               f'p{"" if p_val < 1e-4 else "="}{_fmt_p(p_val)}）')
    evidence: Dict[str, Any] = {
        'pearson_r': round(r, 4),
        'p_value': p_val,
        'n_pairs': len(pairs),
        'mean_a': round(_mean(xs), 4),
        'mean_b': round(_mean(ys), 4),
    }
    # 规模效应：占比口径重算一遍，让"两类高度联动"这类结论先过一道
    # "是不是只因为大区域各类都多"的检查
    share = (_share_based_pearson(records, col_a, col_b, scale_cols)
             if scale_cols else None)
    if share:
        sr, ab = share['share_based_r'], share['share_of_scale_ab']
        evidence.update(share)
        tail = f'；按占比口径 r={sr:+.3f}'
        if sr < 0 and r > 0 and ab > 0.5:
            # 两列合计占规模一半以上：占比必然此消彼长，占比口径对这对列不可判
            tail += (f'（两列合计占规模 {ab * 100:.0f}%，占比此消彼长属闭合效应，'
                     '不说明负向联动；同高仍主要是规模效应）')
            evidence['scale_effect'] = 'closure'
        elif abs(sr) < 0.3 and r > 0.7:
            tail += '，两者同高主要是规模效应（大实体各项都多）'
            evidence['scale_effect'] = 'dominant'
        elif abs(sr) > 0.5 and sr * r > 0:
            tail += '，排除规模效应后仍相关'
            evidence['scale_effect'] = 'minor'
        else:
            evidence['scale_effect'] = 'partial'
        summary += tail
    # impact = r²（解释方差占比），r=0.85 时 impact≈0.72，不再硬编码 1.0
    return _mk(
        'compound', 'correlation', abs(r), r * r,
        {'col_a': col_a, 'col_b': col_b},
        summary, evidence,
        {'chart': 'scatter', 'cols': [col_a, col_b]})


def detect_temporal_correlation(records: list, date_col: str,
                                value_cols: List[str], period: str = 'M'
                                ) -> Optional[Dict]:
    """时序相关：按 period 对齐后两两计算 Pearson，返回最强的一对。
    threshold |r| ≥ 0.6。"""
    if len(value_cols) < 2:
        return None
    serieses: Dict[str, Dict[str, float]] = {}
    for vc in value_cols:
        s = _aggregate_timeseries(records, date_col, vc, period, agg='mean')
        if s:
            serieses[vc] = dict(s)
    if len(serieses) < 2:
        return None

    cols = list(serieses.keys())
    common = set(serieses[cols[0]].keys())
    for c in cols[1:]:
        common &= set(serieses[c].keys())
    periods = sorted(common)
    if len(periods) < 6:
        return None

    best: Optional[Dict[str, Any]] = None
    for i in range(len(cols)):
        for j in range(i + 1, len(cols)):
            xs = [serieses[cols[i]][p] for p in periods]
            ys = [serieses[cols[j]][p] for p in periods]
            r = _pearson(xs, ys)
            if r is None:
                continue
            _count_test('temporal_correlation')
            if best is None or abs(r) > abs(best['r']):
                best = {'a': cols[i], 'b': cols[j], 'r': r}
    if best is None or abs(best['r']) < 0.6:
        return None

    direction = '同向变动' if best['r'] > 0 else '反向变动'
    strength = '强' if abs(best['r']) > 0.8 else '中等'
    # impact = r²，理由同 correlation
    return _mk(
        'compound', 'temporal_correlation', abs(best['r']),
        best['r'] * best['r'],
        {'date_col': date_col, 'value_cols': [best['a'], best['b']],
         'period': period},
        (f'{best["a"]} 与 {best["b"]} 在时序上呈{strength}{direction}'
         f'（r={best["r"]:+.3f}，{len(periods)} 个 {period} 周期）'),
        {
            'pearson_r': round(best['r'], 4),
            'p_value': _pearson_p_lazy(best['r'], len(periods)),
            'caveat': '两条序列都有趋势时相关会被趋势放大，结论前看差分后是否仍相关',
            'n_periods': len(periods),
            'period_range': [periods[0], periods[-1]],
        },
        {'chart': 'line', 'multi_series': [best['a'], best['b']]})


def detect_bimodality(records: list, value_col: str,
                      dim_cols: Optional[List[str]] = None) -> Optional[Dict]:
    """双峰：双峰系数 BC > 0.555 且核密度有两个分得开的峰（stats_util.bimodality）。
    双峰通常意味着数据里混着两类群体，均值落在两峰之间的"谷底"、谁都不代表。
    再在分类列里找最能把两峰分开的维度（各取值落在同一峰的加权纯度 ≥ 0.75）。
    significance = min((BC − 0.555)/0.3 + 0.4, 1)；impact = 小峰占比 × 2（封顶 1）。"""
    from stats_util import bimodality
    vals = _numeric_values(records, value_col)
    # 0/1 与少量离散取值（评分档、星级）天然多峰，不是"混着两群"
    if len(set(vals)) <= 10:
        return None
    res = bimodality(vals)
    if not res or not res['is_bimodal']:
        return None
    valley = res['valley']
    best = None
    for dc in dim_cols or []:
        cnt: Dict[str, List[int]] = defaultdict(lambda: [0, 0])
        for r in records:
            v = _to_float(r.get(value_col))
            g = str(r.get(dc, '')).strip()
            if v is None or not g:
                continue
            cnt[g][0 if v <= valley else 1] += 1
        if not 2 <= len(cnt) <= 30:
            continue
        tot = sum(a + b for a, b in cnt.values())
        purity = sum(max(a, b) for a, b in cnt.values()) / tot if tot else 0
        if best is None or purity > best[1]:
            low_side = [g for g, (a, b) in cnt.items() if a > b]
            best = (dc, purity, low_side[:5])
    minor = min(res['mode_shares'])
    split = None
    if best and best[1] >= 0.75:
        split = {'dim': best[0], 'purity': round(best[1], 4),
                 'low_mode_values': best[2]}
    m = _mean(vals)
    split_txt = (f'；按 {split["dim"]} 拆分能基本分开两群（纯度 {split["purity"]:.0%}），'
                 '建议分群分别分析' if split else '；建议找出区分两群的维度后分群分析')
    return _mk(
        'shape', 'bimodality',
        min((res['bimodality_coef'] - 0.555) / 0.3 + 0.4, 1.0),
        min(minor * 2, 1.0),
        {'value_col': value_col},
        (f'{value_col} 呈双峰分布：两个峰在 {res["modes"][0]:.2f} 和 '
         f'{res["modes"][1]:.2f} 附近，各占 {res["mode_shares"][0]:.0%} / '
         f'{res["mode_shares"][1]:.0%}，均值 {m:.2f} 落在两峰之间、不代表任何一群'
         f'{split_txt}'),
        {**res, 'mean': round(m, 4), 'split_by': split},
        {'chart': 'line', 'note': 'KDE 密度曲线（chart_examples §12），markLine 标两峰与谷底'})


def _weekend_share(records: list, date_col: str, limit: int = 5000) -> Optional[float]:
    """该日期列落在周六 / 周日的记录占比（均匀分布约 28.6%）。"""
    n = wk = 0
    not_first = False
    for r in records[:limit]:
        d = _parse_col_date(records, date_col, r.get(date_col))
        if d is None:
            continue
        n += 1
        wk += d.weekday() >= 5
        not_first = not_first or d.day != 1
    # 年份 / 年月列解析成每月 1 日，星期没有意义
    return wk / n if n >= 28 and not_first else None


def _workday_only_test(records: list, date_col: str,
                       value_col: Optional[str]) -> Optional[Dict]:
    """只看周一到周五：按天汇总后 Kruskal-Wallis，判断工作日之间是否还有差异。"""
    from stats_util import kruskal
    from datetime import timedelta
    daily: Dict[date, float] = defaultdict(float)
    for r in records:
        d = _parse_col_date(records, date_col, r.get(date_col))
        if d is None or d.weekday() >= 5:
            continue
        if value_col:
            v = _to_float(r.get(value_col))
            if v is None:
                continue
        else:
            v = 1.0
        daily[d] += v
    if len(daily) < 20:
        return None
    first, last = min(daily), max(daily)
    workdays = sum(1 for i in range((last - first).days + 1)
                   if (first + timedelta(days=i)).weekday() < 5)
    if workdays and len(daily) / workdays >= 0.6:
        cur = first
        while cur <= last:
            if cur.weekday() < 5:
                daily.setdefault(cur, 0.0)
            cur += timedelta(days=1)
    groups: Dict[int, List[float]] = defaultdict(list)
    for d, v in daily.items():
        groups[d.weekday()].append(v)
    gs = {k: v for k, v in groups.items() if len(v) >= 3}
    if len(gs) < 2:
        return None
    res = kruskal(list(gs.values()))
    if res is None:
        return None
    names = ['周一', '周二', '周三', '周四', '周五']
    means = {k: _mean(v) for k, v in gs.items()}
    hi = max(means, key=means.get)
    lo = min(means, key=means.get)
    ratio = means[hi] / means[lo] if means[lo] > 0 else None
    return {'p_value': res['p'], 'epsilon_sq': round(res['epsilon_sq'], 4),
            'peak': names[hi], 'trough': names[lo],
            'peak_ratio': round(ratio, 3) if ratio else None,
            'significant': res['p'] < 0.05 and (ratio is None or ratio >= 1.15)}


def detect_calendar_pattern(records: list, date_col: str,
                            value_col: Optional[str] = None,
                            all_date_cols: Optional[List[str]] = None
                            ) -> Optional[Dict]:
    """日历效应：星期几 / 上中下旬 / 小时（data_timeseries.calendar_effects）。
    取最强的一个显著维度出洞察；significance = min(ε² × 4 + 0.3, 1)，
    impact = min((峰值比 − 1), 1)。需日级明细 ≥ 28 天。

    工作日效应（行政 / 业务日历的必然结果，不是发现）：星期维度显著、峰值不在周末，
    且周末日均 < 工作日的 25% 或周末记录占比 < 8%（均匀约 28.6%）时，视为"周末基本
    不发生"——合同登记、审批、股票交易日都是这样。
    这时：有别的显著维度（旬 / 小时）就改用它当主维度；否则只在工作日内部再检验
    一次，summary 标"可能只是工作日效应"，significance ≤ 0.3、impact ≤ 0.2（score
    ≤ 0.18），evidence.calendar_artifact = 'workday_effect'。数据里其他日期列
    周末占比也都 < 10% 时记 all_date_cols_workday（多列同模式，几乎可以确定是日历伪影）。
    零售这类周末高峰（周末 / 工作日 > 1）不受影响。"""
    from data_timeseries import calendar_effects
    res = calendar_effects(records, date_col, value_col)
    if not res:
        return None
    names = {'weekday': '星期', 'month_part': '月内时段', 'hour': '小时'}
    tested = [k for k in names if k in res]
    _count_test('calendar_pattern', len(tested))
    sig_dims = [k for k in tested if res[k]['significant']]
    if not sig_dims:
        return None
    wk = res.get('weekday') or {}
    ratio_we = wk.get('weekend_vs_weekday')
    artifact = None
    own_share = _weekend_share(records, date_col, limit=len(records))
    if ('weekday' in sig_dims and wk.get('peak') not in ('周六', '周日')
            and ((ratio_we is not None and ratio_we < 0.25)
                 or (own_share is not None and own_share < 0.08))):
        shares = {}
        for c in dict.fromkeys([date_col] + list(all_date_cols or [])):
            sh = own_share if c == date_col else _weekend_share(records, c)
            if sh is not None:
                shares[c] = round(sh, 4)
        artifact = {'kind': 'workday_effect', 'weekend_vs_weekday': ratio_we,
                    'weekend_record_share': round(own_share, 4) if own_share is not None else None,
                    'weekend_share_by_date_col': shares,
                    'all_date_cols_workday': (len(shares) >= 2
                                              and all(v < 0.10 for v in shares.values()))}
    cands = [k for k in sig_dims if not (artifact and k == 'weekday')] or sig_dims
    k = max(cands, key=lambda x: res[x]['epsilon_sq'])
    t = res[k]
    vname = value_col or '记录数'
    sig = min(t['epsilon_sq'] * 4 + 0.3, 1.0)
    imp = min((t['peak_ratio'] or 2) - 1, 1.0)
    workday = None
    if k == 'weekday':
        extra = (f'，周末日均是工作日的 {t["weekend_vs_weekday"]:.2f} 倍'
                 if t.get('weekend_vs_weekday') is not None else '')
        head = f'{vname} 有明显的星期规律：{t["peak"]}最高、{t["trough"]}最低'
        ratio_txt = (f'（日均相差 {t["peak_ratio"]:.2f} 倍{extra}）'
                     if t['peak_ratio'] else f'（{extra.lstrip("，")}）')
        if artifact:
            workday = _workday_only_test(records, date_col, value_col)
            multi = ('，数据里其他日期列也几乎都落在工作日' if artifact['all_date_cols_workday']
                     else '')
            we_txt = (f'周末记录只占 {own_share * 100:.1f}%（均匀分布约 28.6%）'
                      if own_share is not None and own_share < 0.08
                      else f'周末日均是工作日的 {ratio_we:.2f} 倍')
            head = (f'{vname} 集中在工作日、周末几乎没有（{we_txt}{multi}）——'
                    '可能只是工作日效应（行政 / 业务日历使然），不是业务规律')
            if workday and workday['significant']:
                ratio_txt = (f'；只看工作日：{workday["peak"]}最高、{workday["trough"]}最低'
                             f'（日均相差 {workday["peak_ratio"]:.2f} 倍，Kruskal-Wallis '
                             f'p={_fmt_p(workday["p_value"])}），这部分才可能是真实规律')
            else:
                ratio_txt = '；工作日之间没有显著差异'
            sig, imp = min(sig, 0.3), min(imp, 0.2)
    elif k == 'hour':
        head = f'{vname} 集中在 {"、".join(t["peak_hours"])}'
        ratio_txt = f'（峰值时段是小时均值的 {t["peak_ratio"]:.2f} 倍）'
    else:
        head = f'{vname} 有月内规律：{t["peak"]}最高、{t["trough"]}最低'
        ratio_txt = (f'（日均相差 {t["peak_ratio"]:.2f} 倍）' if t['peak_ratio'] else '')
    others = [names[x] for x in sig_dims if x != k]
    tail = ''
    if artifact and k != 'weekday':
        tail = '；星期维度的差异只是周末几乎没有记录，可能只是工作日效应'
        others = [o for o in others if o != '星期']
    p_txt = ('' if k == 'weekday' and artifact else
             f'，Kruskal-Wallis p{"" if t["p_value"] < 1e-4 else "="}{_fmt_p(t["p_value"])}')
    ev = {**res, 'p_value': t['p_value'], 'primary': k}
    if artifact:
        ev['calendar_artifact'] = artifact['kind']
        ev['artifact_detail'] = artifact
        if workday:
            ev['workday_only'] = workday
    return _mk(
        'shape', 'calendar_pattern', sig, imp,
        {'date_col': date_col, 'value_col': vname, 'dimension': k},
        (head + ratio_txt + p_txt
         + (f'；{"、".join(others)}维度也显著' if others else '') + tail
         + '。比较不同时期时要对齐星期 / 时段，避免把日历差异读成趋势'),
        ev,
        {'chart': 'bar', 'note': '按星期 / 旬 / 小时的日均柱状图，高亮峰谷；'
                                 '小时 × 星期可画热力图'})


def detect_spearman_gap(records: list, col_a: str, col_b: str,
                        label_col: Optional[str] = None
                        ) -> Optional[Dict]:
    """Pearson/Spearman 分歧：|ρ| ≥ 0.5 且 |ρ|−|r| ≥ 0.15。

    分歧的来源要分开说，evidence.explanation 三选一：
    - outliers：少数极端实体压低了 Pearson。候选 = a 或 b 任一 |z| > 3 的行，按 |z|
      从大到小逐个试剔，只保留能抬高 |r| 的（落在直线上的高杠杆点不算"压低"），
      最多剔 max(2, 5% 行) 个；剔除后 |ρ|−|r'| < 0.15 → 关系基本是线性的；
    - mixed：剔除后分歧没消失但至少缩小了 1/3 → 一部分来自离群点，剩余差距多半是
      计数 / 金额类数据的右偏与异方差，非线性证据不足；
    - nonlinear：剔除离群点后分歧基本不变 → 可能存在单调非线性关系。
    label_col 给实体名列（区域 / 国家），离群名单按实体名列出；没有就给行号和取值。"""
    from data_analyze import spearman
    pairs = []
    for i, r in enumerate(records):
        a, b = _to_float(r.get(col_a)), _to_float(r.get(col_b))
        if a is not None and b is not None:
            pairs.append({'a': a, 'b': b, 'row': i,
                          'entity': (str(r.get(label_col, ''))
                                     if label_col else None)})
    if len(pairs) < 15:
        return None
    rho = spearman(pairs, 'a', 'b')
    xs, ys = [p['a'] for p in pairs], [p['b'] for p in pairs]
    pr = _pearson(xs, ys) or 0.0
    _count_test('spearman_gap')
    if abs(rho) < 0.5 or abs(rho) - abs(pr) < 0.15:
        return None
    from stats_util import pearson_p

    # 稳健性：按 a、b 各自的 z 分数找极端实体，贪心剔除后重算 Pearson
    ma, sa, mb, sb = _mean(xs), _std(xs), _mean(ys), _std(ys)
    scored = []
    for p in pairs:
        za = (p['a'] - ma) / sa if sa > 0 else 0.0
        zb = (p['b'] - mb) / sb if sb > 0 else 0.0
        if abs(za) > 3 or abs(zb) > 3:
            scored.append((max(abs(za), abs(zb)), za, zb, p))
    scored.sort(key=lambda x: -x[0])
    max_remove = max(2, int(len(pairs) * 0.05))
    removed, removed_rows = [], set()
    best_r, pr2 = abs(pr), None
    for cand in scored:
        if len(removed) >= max_remove:
            break
        trial = removed_rows | {cand[3]['row']}
        kept = [p for p in pairs if p['row'] not in trial]
        r_try = _pearson([p['a'] for p in kept], [p['b'] for p in kept])
        # 只剔真正压低 r 的点；高杠杆但落在直线上的点剔了反而降 r，跳过
        if r_try is None or abs(r_try) <= best_r:
            continue
        removed.append(cand)
        removed_rows = trial
        best_r = abs(r_try)
        pr2 = r_try
    gap = abs(rho) - abs(pr)
    gap_after = (abs(rho) - abs(pr2)) if pr2 is not None else None
    if gap_after is not None and gap_after < 0.15:
        explanation = 'outliers'
    elif gap_after is not None and gap_after <= gap * 2 / 3:
        explanation = 'mixed'
    else:
        explanation = 'nonlinear'
    outlier_list = []
    for _, za, zb, p in removed:
        item: Dict[str, Any] = {'row': p['row']}
        if label_col:
            item['entity'] = p['entity']
        item.update({'value_a': round(p['a'], 4), 'value_b': round(p['b'], 4),
                     'z_a': round(za, 2), 'z_b': round(zb, 2)})
        outlier_list.append(item)
    names = '、'.join(str(o.get('entity', o['row'])) for o in outlier_list)

    if explanation == 'outliers':
        summary = (f'{col_a} 与 {col_b} 的线性相关（r={pr:+.3f}）被 {len(removed)} 个'
                   f'离群点（{names}）压低，剔除后 r={pr2:+.3f}，'
                   f'接近等级相关 ρ={rho:+.3f}：关系基本是线性的，分歧来自少数极端实体')
    elif explanation == 'mixed':
        summary = (f'{col_a} 与 {col_b} 的 Pearson r={pr:+.3f} 与 Spearman ρ={rho:+.3f} '
                   f'的分歧部分来自 {len(removed)} 个离群点（{names}）：剔除后 r={pr2:+.3f}，'
                   f'剩余差距多半是分布右偏 / 异方差所致，非线性证据不足，不要写成"非线性关系"')
    else:
        extra = (f'；剔除 {len(removed)} 个离群点（{names}）后 r={pr2:+.3f}，分歧仍在'
                 if pr2 is not None else '；未发现压低 r 的离群点')
        summary = (f'{col_a} 与 {col_b} 可能存在单调非线性关系：'
                   f'Spearman ρ={rho:+.3f} 明显强于 Pearson r={pr:+.3f}'
                   f'（线性相关会低估这层关系{extra}）')
    # impact = 分歧幅度归一（gap 0.4 及以上视为满影响）；分歧来自离群点时
    # "非线性"这层发现不成立，impact 减半；mixed 减四分之一
    impact = min(gap / 0.4, 1.0)
    if explanation == 'outliers':
        impact *= 0.5
    elif explanation == 'mixed':
        impact *= 0.75
    return _mk(
        'compound', 'spearman_gap', abs(rho), impact,
        {'col_a': col_a, 'col_b': col_b},
        summary,
        {'spearman_rho': round(rho, 4), 'pearson_r': round(pr, 4),
         'p_value': pearson_p(rho, len(pairs)),
         'gap': round(gap, 4), 'n_pairs': len(pairs),
         'explanation': explanation,
         'pearson_r_without_outliers': (round(pr2, 4) if pr2 is not None
                                        else None),
         'gap_without_outliers': (round(gap_after, 4) if gap_after is not None
                                  else None),
         'n_removed': len(removed),
         'outliers_removed': outlier_list,
         'label_col': label_col},
        {'chart': 'scatter', 'cols': [col_a, col_b],
         'highlight': [o.get('entity') for o in outlier_list
                       if o.get('entity')]})


def detect_group_diff(records: list, value_col: str, group_col: str
                      ) -> Optional[Dict]:
    """组间显著差异：按指标形态自动选检验，比较最高 vs 最低组。

    - 二值指标（0/1，转化 / 通过 / 流失）：两比例 z 检验 + Cohen's h，
      significance = min(|h|/0.8, 1)，|h| < 0.2 放弃
    - 偏态指标（全体 |偏度| ≥ 1，金额 / 时长类长尾）：按中位数排组，
      Mann-Whitney U + 秩二列相关 r_rb，significance = min(|r_rb|/0.6, 1)，|r_rb| < 0.28 放弃
    - 其余：Welch t（t 分布自由度）+ Cohen's d，significance = min(|d|/1.2, 1)，|d| < 0.5 放弃
    p ≥ 0.05 一律放弃；差值附 bootstrap 95% 区间，区间含 0 时 significance × 0.6。"""
    from stats_util import (welch_t, mann_whitney, two_prop_z, bootstrap_ci,
                            skewness, is_binary, median)
    groups: Dict[str, List[float]] = defaultdict(list)
    for r in records:
        v = _to_float(r.get(value_col))
        g = str(r.get(group_col, '')).strip()
        if v is not None and g:
            groups[g].append(v)
    groups = {g: v for g, v in groups.items() if len(v) >= 5}
    if len(groups) < 2:
        return None
    all_vals = [x for v in groups.values() for x in v]
    n_total = len(all_vals)
    _count_test('group_diff')

    if is_binary(all_vals):
        kind, center = 'proportion', _mean
    elif abs(skewness(all_vals)) >= 1:
        kind, center = 'rank', median
    else:
        kind, center = 'mean', _mean
    ranked = sorted(((g, center(v)) for g, v in groups.items()),
                    key=lambda x: -x[1])
    hi, lo = ranked[0][0], ranked[-1][0]
    va, vb = groups[hi], groups[lo]
    if kind == 'proportion':
        res = two_prop_z(sum(va), len(va), sum(vb), len(vb))
        if res is None:
            return None
        p, effect, effect_name = res['p'], res['cohens_h'], "Cohen's h"
        sig = min(abs(effect) / 0.8, 1.0)
        ok = abs(effect) >= 0.2
        diff, ci = res['diff'], res['ci95']
        test, unit = 'two_proportion_z', 'pp'
    elif kind == 'rank':
        res = mann_whitney(va, vb)
        if res is None:
            return None
        p, effect, effect_name = res['p'], res['rank_biserial'], '秩二列相关 r'
        sig = min(abs(effect) / 0.6, 1.0)
        ok = abs(effect) >= 0.28
        diff = median(va) - median(vb)
        ci = bootstrap_ci(lambda a, b: median(a) - median(b), [va, vb])
        test, unit = 'mann_whitney_u', 'median'
    else:
        res = welch_t(va, vb)
        if res is None:
            return None
        p = res['p']

        def _v(v):
            m = _mean(v)
            return sum((x - m) ** 2 for x in v) / max(len(v) - 1, 1)
        pooled = math.sqrt(((len(va) - 1) * _v(va) + (len(vb) - 1) * _v(vb))
                           / max(len(va) + len(vb) - 2, 1))
        effect = (_mean(va) - _mean(vb)) / pooled if pooled > 0 else 0.0
        effect_name = "Cohen's d"
        sig = min(abs(effect) / 1.2, 1.0)
        ok = abs(effect) >= 0.5
        diff = _mean(va) - _mean(vb)
        ci = bootstrap_ci(lambda a, b: _mean(a) - _mean(b), [va, vb])
        test, unit = 'welch_t', 'mean'
    if p >= 0.05 or not ok:
        return None
    crosses = bool(ci) and ci[0] <= 0 <= ci[1]
    if crosses:
        sig *= 0.6
    if kind == 'proportion':
        head = (f'{hi} {ranked[0][1] * 100:.1f}% vs {lo} '
                f'{ranked[-1][1] * 100:.1f}%（差 {diff * 100:+.1f} 个百分点，'
                f'95% 区间 {ci[0] * 100:+.1f}~{ci[1] * 100:+.1f}）')
    else:
        lab = '中位数' if kind == 'rank' else '均值'
        ci_txt = (f'，差值 95% 区间 {ci[0]:.2f}~{ci[1]:.2f}' if ci else '')
        head = (f'{hi} {lab} {ranked[0][1]:.2f} vs {lo} {ranked[-1][1]:.2f}'
                f'{ci_txt}')
    caveat = None
    if (kind != 'proportion' and _looks_like_rate(value_col, all_vals)):
        caveat = ('该列是比率，组均值是未加权的"平均的平均"；'
                  '有分子 / 分母列时应改用 Σ分子/Σ分母')
    return _mk(
        'compound', 'group_diff', sig,
        (len(va) + len(vb)) / n_total,
        {'value_col': value_col, 'group_col': group_col,
         'high': hi, 'low': lo},
        (f'{group_col} 各组的 {value_col} 差异显著：{head}'
         f'（{effect_name}={effect:.2f}，p{"" if p < 1e-4 else "="}{_fmt_p(p)}）'
         + ('；区间含 0，可能是波动' if crosses else '')),
        {
            'test': test, 'effect_name': effect_name,
            'effect': round(effect, 4),
            **({'cohens_d': round(effect, 3)} if test == 'welch_t' else {}),
            'p_value': round(p, 8), 'diff': round(diff, 6), 'diff_unit': unit,
            'ci95': [round(ci[0], 6), round(ci[1], 6)] if ci else None,
            'ci_crosses_zero': crosses,
            'n_groups': len(groups),
            'n_pair': [len(va), len(vb)],
            'group_centers': [{'group': g, 'value': round(m, 4),
                               'n': len(groups[g])} for g, m in ranked[:8]],
            **({'caveat': caveat} if caveat else {}),
        },
        {'chart': 'bar', 'highlight': [hi, lo]})


_RATE_NAME = re.compile(r'(rate|ratio|pct|percent|share|率|占比|比例|百分比)', re.I)


def _looks_like_rate(col: str, vals: List[float]) -> bool:
    """列名像比率且取值落在 [0,1] 或 [0,100]。"""
    if not vals or not _RATE_NAME.search(str(col)):
        return False
    lo, hi = min(vals), max(vals)
    return lo >= 0 and (hi <= 1 or hi <= 100)


def detect_cross_cell(records: list, dim_a: str, dim_b: str,
                      max_cats: int = 12) -> Optional[Dict]:
    """双维交叉卡方 + 调整残差：找显著偏离独立期望的格子。
    significance = min(max|resid|/4, 1)，卡方 p ≥ 0.05 放弃。"""
    from data_analyze import _norm_sf
    counts: Dict[Tuple[str, str], int] = defaultdict(int)
    ca: Dict[str, int] = defaultdict(int)
    cb: Dict[str, int] = defaultdict(int)
    a_to_b: Dict[str, set] = defaultdict(set)
    b_to_a: Dict[str, set] = defaultdict(set)
    for r in records:
        a = str(r.get(dim_a, '')).strip()
        b = str(r.get(dim_b, '')).strip()
        if a and b:
            counts[(a, b)] += 1
            ca[a] += 1
            cb[b] += 1
            a_to_b[a].add(b)
            b_to_a[b].add(a)
    # 一列决定另一列（国家名 ↔ 代码、城市 → 省份）：交叉结构是定义上的，
    # 卡方必然"极显著"，却不是洞察
    if (all(len(s) == 1 for s in a_to_b.values())
            or all(len(s) == 1 for s in b_to_a.values())):
        return None
    rows = [k for k, _ in sorted(ca.items(), key=lambda x: -x[1])[:max_cats]]
    cols = [k for k, _ in sorted(cb.items(), key=lambda x: -x[1])[:max_cats]]
    if len(rows) < 2 or len(cols) < 2:
        return None
    # 边际必须在截断后的子表内重算：直接用全量边际会使期望值偏大，
    # 且任一维度取值数超过 max_cats 时 ca[a] > total，残差分母开根号为负直接崩溃
    sub_ra = {a: sum(counts.get((a, b), 0) for b in cols) for a in rows}
    sub_cb = {b: sum(counts.get((a, b), 0) for a in rows) for b in cols}
    total = sum(sub_ra.values())
    if total < 50:
        return None
    chi2, cells = 0.0, []
    for a in rows:
        for b in cols:
            o = counts.get((a, b), 0)
            e = sub_ra[a] * sub_cb[b] / total
            if e <= 0:
                continue
            chi2 += (o - e) ** 2 / e
            denom_sq = e * (1 - sub_ra[a] / total) * (1 - sub_cb[b] / total)
            denom = math.sqrt(denom_sq) if denom_sq > 0 else 0.0
            resid = (o - e) / denom if denom > 0 else 0.0
            if abs(resid) >= 2:
                cells.append({dim_a: a, dim_b: b, 'observed': o,
                              'expected': round(e, 1),
                              'adj_residual': round(resid, 2)})
    _count_test('cross_cell')
    if not cells:
        return None
    dof = (len(rows) - 1) * (len(cols) - 1)
    x = chi2 / dof
    z = ((x ** (1 / 3)) - (1 - 2 / (9 * dof))) / math.sqrt(2 / (9 * dof))
    p = _norm_sf(z)
    if p >= 0.05:
        return None
    cells.sort(key=lambda c: -abs(c['adj_residual']))
    top = cells[0]
    max_resid = abs(top['adj_residual'])
    obs_share = sum(c['observed'] for c in cells) / total
    return _mk(
        'compound', 'cross_cell', min(max_resid / 4, 1.0), obs_share,
        {'dim_a': dim_a, 'dim_b': dim_b},
        (f'{dim_a} × {dim_b} 存在显著交叉结构：'
         f'{top[dim_a]} × {top[dim_b]} 观测 {top["observed"]} '
         f'{"高于" if top["adj_residual"] > 0 else "低于"}期望 '
         f'{top["expected"]}（调整残差 {top["adj_residual"]:+.1f}）'),
        {'chi2': round(chi2, 2), 'dof': dof, 'p_value': round(p, 6),
         'p_method': 'wilson_hilferty_approx',
         'significant_cells': cells[:6]},
        {'chart': 'heatmap', 'highlight_cells': [
            [top[dim_a], top[dim_b]]]})


# ─── Change Insights（时序结构） ───────────────────────────────────

def detect_changepoint(records: list, date_col: str, value_col: str,
                       period: str = 'M') -> Optional[Dict]:
    """结构变点：二分分割。significance = 分段 SSE 下降比例（threshold 0.3）。"""
    from data_timeseries import changepoints
    series = _aggregate_timeseries(records, date_col, value_col, period)
    if len(series) < 12:
        return None
    keys = [k for k, _ in series]
    vals = [v for _, v in series]
    res = changepoints(vals)
    if res is None or res['gain_ratio'] < 0.3:
        return None
    segs = res['segments']
    for s in segs:
        s['start_period'] = keys[s['start']]
        s['end_period'] = keys[s['end']]
    bp_periods = [keys[i] for i in res['breakpoints']]
    first_bp = bp_periods[0]
    before, after = segs[0], segs[1]
    chg = ((after['mean'] - before['mean']) / abs(before['mean']) * 100
           if before['mean'] != 0 else 0.0)
    return _mk(
        'change', 'changepoint', res['gain_ratio'], 1.0,
        {'date_col': date_col, 'value_col': value_col, 'period': period},
        (f'{value_col} 在 {first_bp} 出现结构变化：'
         f'均值从 {before["mean"]:.2f} 变为 {after["mean"]:.2f}'
         f'（{chg:+.1f}%，共 {len(bp_periods)} 个变点）'),
        {
            'breakpoints': bp_periods,
            'segments': segs,
            'gain_ratio': res['gain_ratio'],
        },
        {'chart': 'line', 'mark_lines': bp_periods,
         'segment_means': [s['mean'] for s in segs]})


def detect_period_compare(records: list, date_col: str, value_col: str,
                          period: str = 'M') -> Optional[Dict]:
    """同比/环比：最新期 YoY（缺同比数据时用 MoM），拐点（同比转正/转负）加分。
    significance = min(|pct|/50, 1)，threshold |pct| ≥ 5% 或存在拐点。"""
    from data_timeseries import period_compare
    res = period_compare(records, date_col, value_col, period)
    if res is None:
        return None
    summary = res['summary']
    latest = summary.get('latest', {})
    yoy = latest.get('yoy_pct')
    mom = latest.get('mom_pct')
    flips = summary.get('yoy_sign_flips', [])
    headline_pct = yoy if yoy is not None else mom
    headline_kind = '同比' if yoy is not None else '环比'
    if headline_pct is None:
        return None
    sig = min(abs(headline_pct) / 50, 1.0)
    if flips:
        sig = min(sig + 0.2, 1.0)
    if abs(headline_pct) < 5 and not flips:
        return None
    flip_txt = ''
    if flips:
        f0 = flips[-1]
        flip_txt = (f'；同比在 {f0["period"]} '
                    f'{"转负" if f0["to"] == "negative" else "转正"}')
    unc = _change_uncertainty(records, date_col, value_col, period, res,
                              'yoy_pct' if yoy is not None else 'mom_pct',
                              headline_pct)
    unc_txt = ''
    if unc.get('ci95_pct'):
        lo_, hi_ = unc['ci95_pct']
        unc_txt = f'，95% 区间 {lo_:+.1f}%~{hi_:+.1f}%'
    if unc.get('within_normal_range'):
        sig *= 0.6
        unc_txt += (f'；仍在历史常见波动范围内（±2σ：'
                    f'{unc["normal_range_pct"][0]:+.1f}%~{unc["normal_range_pct"][1]:+.1f}%）')
    elif unc.get('ci_crosses_zero'):
        sig *= 0.6
        unc_txt += '；区间含 0，可能是波动'
    return _mk(
        'change', 'period_compare', sig, 1.0,
        {'date_col': date_col, 'value_col': value_col, 'period': period},
        (f'{value_col} 最新期（{latest.get("period")}）{headline_kind} '
         f'{headline_pct:+.1f}%{unc_txt}{flip_txt}'),
        {
            'uncertainty': unc,
            'latest': latest,
            'yoy_best': summary.get('yoy_best'),
            'yoy_worst': summary.get('yoy_worst'),
            'mom_best': summary.get('mom_best'),
            'mom_worst': summary.get('mom_worst'),
            'yoy_sign_flips': flips,
            'series_tail': res['series'][-13:],
        },
        {'chart': 'bar', 'series': 'yoy_pct',
         'note': 'series_tail 里 value/mom_pct/yoy_pct 可组合成双轴图'})


def _change_uncertainty(records: list, date_col: str, value_col: str,
                        period: str, res: Dict, field: str,
                        headline: float) -> Dict:
    """最新期变化的不确定性：
    - 两期各 ≥10 条明细：对两期明细分别有放回重抽，给变化率的 bootstrap 95% 区间；
    - 历史同口径变化率 ≥6 个：给 均值 ±2σ 常见波动范围，判断最新期是否超出。"""
    from stats_util import bootstrap_ci
    from data_timeseries import _shift_period_key
    out: Dict[str, Any] = {}
    rows = res['series']
    latest = rows[-1]['period']
    if field == 'yoy_pct':
        base = _shift_period_key(latest, period, 1)
    else:
        base = rows[-2]['period'] if len(rows) >= 2 else None
    if base:
        cur, prev = [], []
        for r in records:
            d = _parse_col_date(records, date_col, r.get(date_col))
            v = _to_float(r.get(value_col))
            if d is None or v is None:
                continue
            k = _period_key(d, period)
            if k == latest:
                cur.append(v)
            elif k == base:
                prev.append(v)
        if len(cur) >= 10 and len(prev) >= 10:
            ci = bootstrap_ci(
                lambda a, b: (sum(a) - sum(b)) / abs(sum(b)) * 100, [cur, prev])
            if ci:
                out['ci95_pct'] = [round(ci[0], 2), round(ci[1], 2)]
                out['ci_crosses_zero'] = ci[0] <= 0 <= ci[1]
                out['ci_method'] = 'bootstrap_records'
    hist = [r[field] for r in rows[:-1] if r.get(field) is not None]
    if len(hist) >= 6:
        m = _mean(hist)
        sd = math.sqrt(sum((x - m) ** 2 for x in hist) / (len(hist) - 1))
        lo, hi = m - 2 * sd, m + 2 * sd
        out['normal_range_pct'] = [round(lo, 2), round(hi, 2)]
        out['n_history'] = len(hist)
        # 历史增速本身大起大落（±2σ 跨度超过 100 个百分点）时，"仍在正常范围内"是空话：
        # 任何变化都落在里面，包括序列里最大的一次下跌。这种情况不下判断，并明确说明原因
        if hi - lo > 100:
            out['within_normal_range'] = None
            out['normal_range_note'] = (f'历史逐期变化幅度太大（±2σ 为 {lo:+.0f}%~{hi:+.0f}%），'
                                        '"是否在正常波动范围内"无法判断，报告不写"仍在正常范围"；'
                                        '改为和历史最大 / 最小变化直接比较')
            ranked = sorted(hist)
            out['rank_in_history'] = (f'本期 {headline:+.1f}% 在 {len(hist)} 个历史变化里排第 '
                                      f'{1 + sum(1 for x in hist if x < headline)} 小 / 第 '
                                      f'{1 + sum(1 for x in hist if x > headline)} 大'
                                      f'（历史最小 {ranked[0]:+.1f}%，最大 {ranked[-1]:+.1f}%）')
        else:
            out['within_normal_range'] = lo <= headline <= hi
    return out


def detect_streak(records: list, date_col: str, value_col: str,
                  period: str = 'M') -> Optional[Dict]:
    """连涨连跌：最长/当前连续段 vs 随机游走期望。
    threshold：significance ≥ 0.2 或当前 streak ≥ 5。"""
    from data_timeseries import streaks
    series = _aggregate_timeseries(records, date_col, value_col, period)
    if len(series) < 8:
        return None
    keys = [k for k, _ in series]
    vals = [v for _, v in series]
    res = streaks(vals)
    if res is None:
        return None
    longest = res['longest']
    current = res.get('current')
    sig = res['significance']
    cur_len = current['length'] if current else 0
    if sig < 0.2 and cur_len < 5:
        return None
    if current and cur_len >= 3:
        head = (f'{value_col} 已连续 {cur_len} 期'
                f'{"上涨" if current["direction"] == "up" else "下跌"}')
    else:
        head = (f'{value_col} 曾连续 {longest["length"]} 期'
                f'{"上涨" if longest["direction"] == "up" else "下跌"}'
                f'（{keys[longest["start_index"]]} ~ '
                f'{keys[longest["end_index"]]}）')
    return _mk(
        'change', 'streak', max(sig, min(cur_len / 10, 0.8)),
        longest['length'] / max(len(vals) - 1, 1),
        {'date_col': date_col, 'value_col': value_col, 'period': period},
        head + f'，随机情况下期望最长约 {res["expected_random_run"]:.0f} 期',
        {
            'longest': {**longest,
                        'start_period': keys[longest['start_index']],
                        'end_period': keys[longest['end_index']]},
            'current': current,
            'expected_random_run': res['expected_random_run'],
        },
        {'chart': 'line',
         'mark_area': [keys[longest['start_index']],
                       keys[longest['end_index']]]})


def detect_pareto(records: list, value_col: str, group_col: str
                  ) -> Optional[Dict]:
    """集中度：80/20 + Gini/HHI。significance = Gini（threshold 0.5），
    impact = 0.8（描述的是 80% 的量）。"""
    from data_business import pareto
    res = pareto(records, value_col, group_col)
    if res is None or res['gini'] is None or res['gini'] < 0.5:
        return None
    return _mk(
        'change', 'pareto', res['gini'], 0.8,
        {'value_col': value_col, 'group_col': group_col},
        (f'{value_col} 高度集中：前 {res["top_pct_for_80pct"]:.0f}% 的 '
         f'{group_col}（{res["top_n_for_80pct"]} 个）贡献了 80%'
         f'（Gini {res["gini"]:.2f}，CR4 {res["cr4"] * 100:.0f}%）'),
        {
            'n_entities': res['n_entities'],
            'top_n_for_80pct': res['top_n_for_80pct'],
            'top_pct_for_80pct': res['top_pct_for_80pct'],
            'top1_share': res['top1_share'],
            'cr4': res['cr4'], 'hhi': res['hhi'], 'gini': res['gini'],
            'curve': res['curve'],
        },
        {'chart': 'bar', 'note': 'curve 为帕累托累计占比曲线（双轴柱线图）'})


def detect_rank_shift(records: list, value_col: str, group_col: str,
                      date_col: str, period: str = 'M') -> Optional[Dict]:
    """排名变动：首末期分组排名对比。
    significance = max|Δrank|/(n-1)（threshold：|Δrank| ≥ 2 且比例 ≥ 0.3）。"""
    from data_business import rank_shift
    res = rank_shift(records, value_col, group_col, date_col, period)
    if res is None or not res['movers']:
        return None
    top = res['movers'][0]
    # 分母必须用截断前的实体总数：movers 已被 top=10 截断，
    # 30 个分组时按 len(movers) 算显著性会虚高 3 倍
    n_groups = res.get('n_entities') or len(res['movers'])
    if abs(top['rank_delta']) < 2 or n_groups < 4:
        return None
    sig = min(abs(top['rank_delta']) / max(n_groups - 1, 1), 1.0)
    if sig < 0.3:
        return None
    impact = (top['value_last'] / res['total_value_last']
              if res.get('total_value_last') else 0.5)
    direction = '上升' if top['rank_delta'] > 0 else '下滑'
    return _mk(
        'change', 'rank_shift', sig, impact,
        {'value_col': value_col, 'group_col': group_col,
         'entity': top['name']},
        (f'{top["name"]} 的 {value_col} 排名从第 {top["rank_first"]} '
         f'{direction}至第 {top["rank_last"]}'
         f'（{res["period_first"]} → {res["period_last"]}）'),
        {
            'movers': res['movers'][:5],
            'periods': res['periods'],
            'bump': res['bump'],
        },
        {'chart': 'line', 'note': 'bump 排名折线（chart_examples §18），y 轴反转'})


def detect_distribution_shift(records: list, value_col: str,
                              date_col: str = None, group_col: str = None
                              ) -> Optional[Dict]:
    """分布漂移：两样本 KS（时间前后半段 或 top-2 分组）。
    significance = min(KS_D × 3, 1)，p ≥ 0.05 放弃。"""
    from data_analyze import _ks_p_value
    import bisect
    if date_col:
        dated = []
        for r in records:
            d = _parse_col_date(records, date_col, r.get(date_col))
            v = _to_float(r.get(value_col))
            if d is not None and v is not None:
                dated.append((d, v))
        if len(dated) < 40:
            return None
        dated.sort()
        mid = len(dated) // 2
        a = [v for _, v in dated[:mid]]
        b = [v for _, v in dated[mid:]]
        labels = [f'前半段(~{dated[mid - 1][0].isoformat()})',
                  f'后半段({dated[mid][0].isoformat()}~)']
        basis = 'time_split'
    elif group_col:
        by_g: Dict[str, List[float]] = defaultdict(list)
        for r in records:
            v = _to_float(r.get(value_col))
            g = str(r.get(group_col, '')).strip()
            if v is not None and g:
                by_g[g].append(v)
        tops = sorted(by_g.items(), key=lambda x: -len(x[1]))[:2]
        if len(tops) < 2 or len(tops[1][1]) < 20:
            return None
        (la, a), (lb, b) = tops
        labels = [la, lb]
        basis = f'group:{group_col}'
    else:
        return None
    sa, sb = sorted(a), sorted(b)
    d_stat = 0.0
    for v in sorted(set(sa[::max(1, len(sa) // 500)])
                    | set(sb[::max(1, len(sb) // 500)])):
        fa = bisect.bisect_right(sa, v) / len(sa)
        fb = bisect.bisect_right(sb, v) / len(sb)
        d_stat = max(d_stat, abs(fa - fb))
    p = _ks_p_value(d_stat, len(a), len(b))
    _count_test('distribution_shift')
    if p >= 0.05 or d_stat < 0.08:
        return None
    med_a, med_b = sa[len(sa) // 2], sb[len(sb) // 2]
    shift = ((med_b - med_a) / abs(med_a) * 100) if med_a != 0 else None
    return _mk(
        'change', 'distribution_shift', min(d_stat * 3, 1.0), 1.0,
        {'value_col': value_col, 'basis': basis, 'samples': labels},
        (f'{value_col} 的分布发生显著变化（{labels[0]} vs {labels[1]}，'
         f'KS D={d_stat:.3f}，p={p:.4f}）'
         + (f'，中位数偏移 {shift:+.1f}%' if shift is not None else '')),
        {
            'ks_d': round(d_stat, 4), 'p_value': round(p, 6),
            'n': [len(a), len(b)],
            'median': [round(med_a, 4), round(med_b, 4)],
            'median_shift_pct': round(shift, 2) if shift is not None else None,
            'mean': [round(_mean(a), 4), round(_mean(b), 4)],
        },
        {'chart': 'line', 'note': '双样本 KDE 密度曲线对比（chart_examples §12）'})


# ─── 场景档：business ─────────────────────────────────────────────

def detect_contribution(records: list, value_col: str, group_col: str,
                        date_col: str, period: str = 'M',
                        full_span: bool = False) -> Optional[Dict]:
    """贡献分解：significance = |两期增速|/20；impact = top1 贡献占比。

    full_span=True 比首期 vs 末期（各取一期，存量 / 流量指标都成立）：
    只比最后两期时，年度数据的相邻两期往往差不到 3%，"谁贡献了长期增长"就没人回答。"""
    from data_business import contribution
    pair = None
    if full_span:
        keys = sorted({_period_key(d, period) for d in
                       (_parse_col_date(records, date_col, r.get(date_col)) for r in records) if d})
        if len(keys) < 3:
            return None
        pair = (keys[0], keys[-1])
    res = contribution(records, value_col, group_col, date_col, period, pair=pair)
    if res is None or res['total_growth_pct'] is None:
        return None
    if abs(res['total_growth_pct']) < 3:
        return None
    top = res['contributors'][0]
    if top['contrib_share'] is None:
        return None
    direction = '增长' if res['total_delta'] > 0 else '下降'
    return _mk(
        'scene', 'contribution',
        min(abs(res['total_growth_pct']) / 20, 1.0),
        min(abs(top['contrib_share']), 1.0),
        {'value_col': value_col, 'group_col': group_col,
         'period_before': res['period_before'],
         'period_after': res['period_after']},
        (f'{value_col} 从 {res["period_before"]} 到 {res["period_after"]} '
         f'{direction} {abs(res["total_growth_pct"]):.1f}%，'
         f'其中 {top["name"]} 贡献了 {top["contrib_share"] * 100:.0f}%'),
        res,
        {'chart': 'bar', 'note': '瀑布图（chart_examples §17），contributors 直接可用'})


def detect_mix_effect(records: list, value_col: str, group_col: str,
                      date_col: str, period: str = 'M') -> Optional[Dict]:
    """结构效应分解：significance = 显著效应 / 2 倍标准误；impact = |增速变化| / 1pp。
    两种效应都在噪声内时不出洞察。"""
    from data_business import mix_decomposition
    res = mix_decomposition(records, value_col, group_col, date_col, period)
    if not res or 'within_pp' not in res:
        return None
    # 窗口只有 1 期或标准误为 0：没法判断是否超出正常波动，不出洞察
    if res.get('significance_estimable') is False or res.get('noise_se_pp') is None:
        return None
    se2 = 2 * res['noise_se_pp'] or 1e-9
    w, m = res['within_pp'], res['mix_pp']
    if max(abs(w), abs(m)) <= se2:
        return None
    wa, wb = res['window_a'], res['window_b']
    return _mk(
        'scene', 'mix_effect',
        min(max(abs(w), abs(m)) / se2 / 3, 1.0),
        min(abs(res['change_pp']) / 1.0, 1.0),
        {'value_col': value_col, 'group_col': group_col,
         'window_a': wa, 'window_b': wb},
        (f'{value_col} 平均增速从 {wa[0]}–{wa[1]} 的 {res["total_growth_a_pct"]:.2f}% '
         f'变为 {wb[0]}–{wb[1]} 的 {res["total_growth_b_pct"]:.2f}%'
         f'（{res["change_pp"]:+.2f} 个百分点）：各{group_col}自身变化贡献 {w:+.2f}，'
         f'{group_col}比重迁移贡献 {m:+.2f}。{res["verdict"]}。{res.get("plain", "")}'),
        res,
        {'chart': 'bar', 'note': 'groups[].within_pp / mix_pp 分组条形（正负双向）；'
                                 '配各组两窗口增速对比'})


def detect_root_cause(records: list, value_col: str, dim_cols: List[str],
                      date_col: str, period: str = 'M') -> Optional[Dict]:
    """Adtributor 根因：significance = 根因维度解释力；impact = |增速|/20。"""
    from data_business import adtributor
    res = adtributor(records, value_col, dim_cols, date_col, period)
    if res is None:
        return None
    top_dim = res['dims'][0]
    members = '、'.join(m['name'] for m in top_dim['members'])
    return _mk(
        'scene', 'root_cause',
        min(max(top_dim['explained_ep'], 0.0), 1.0),
        min(abs(res['total_growth_pct']) / 20, 1.0),
        {'value_col': value_col, 'dims': dim_cols,
         'root_dim': res['root_cause_dim']},
        (f'{value_col} 变化（{res["total_growth_pct"]:+.1f}%）最主要由 '
         f'{res["root_cause_dim"]} 维度解释：{members} '
         f'合计解释 {top_dim["explained_ep"] * 100:.0f}% 的变化'),
        res,
        {'chart': 'bar', 'note': '按维度成员 EP 画横向条形，根因成员高亮'})


def detect_simpson(records: list, col_a: str, col_b: str, segment_col: str
                   ) -> Optional[Dict]:
    """Simpson 悖论：整体与分段方向反转。significance = 反转权重比例。"""
    from data_business import simpson_check
    res = simpson_check(records, col_a, col_b, segment_col)
    if res is None or not res['is_simpson']:
        return None
    return _mk(
        'scene', 'simpson', res['reversed_weight_ratio'],
        abs(res['overall_r']),
        {'col_a': col_a, 'col_b': col_b, 'segment_col': segment_col},
        (f'Simpson 悖论：{col_a} 与 {col_b} 整体'
         f'{"正" if res["overall_r"] > 0 else "负"}相关'
         f'（r={res["overall_r"]:+.2f}），但按 {segment_col} 分组后 '
         f'{res["reversed_weight_ratio"] * 100:.0f}% 的样本方向相反——'
         f'整体结论由分组结构变化驱动，不能直接下因果判断'),
        res,
        {'chart': 'scatter', 'note': '按 segment 着色的分组散点 + 整体趋势线'})


def detect_rfm_segment(records: list, id_col: str, date_col: str,
                       amount_col: str, k: int = 4) -> Optional[Dict]:
    """RFM 分群：significance = max(silhouette, 0)；impact = top 分群金额占比。"""
    from data_business import rfm_segments
    res = rfm_segments(records, id_col, date_col, amount_col, k)
    if res is None:
        return None
    top = res['segments'][0]
    sig = max(res['silhouette'] or 0.0, 0.0)
    if sig < 0.2:
        return None
    return _mk(
        'scene', 'rfm_segment', sig, top['monetary_share'] or 0.5,
        {'id_col': id_col, 'amount_col': amount_col, 'k': res['k']},
        (f'{res["n_users"]} 个客户按 RFM 自然分为 {res["k"]} 群：'
         f'「{top["segment"]}」{top["n_users"]} 人'
         f'（{top["user_share"] * 100:.0f}%）贡献 '
         f'{(top["monetary_share"] or 0) * 100:.0f}% 的金额'
         f'（轮廓系数 {res["silhouette"]:.2f}）'),
        res,
        {'chart': 'scatter', 'note': '聚类散点（chart_examples §13）+ 分群 kpi-row'})


def detect_funnel(records: list, stage_col: str, stages: List[str] = None,
                  id_col: str = None) -> Optional[Dict]:
    """漏斗：significance = 最差环节流失率；impact = 1。"""
    from data_business import funnel
    res = funnel(records, stage_col, stages, id_col)
    if res is None or res['worst_step'] is None:
        return None
    worst = res['worst_step']
    loss = 100 - worst['step_conversion_pct']
    return _mk(
        'scene', 'funnel', min(loss / 100 * 1.5, 1.0), 1.0,
        {'stage_col': stage_col, 'count_unit': res['count_unit']},
        (f'漏斗整体转化 {res["overall_conversion_pct"]:.1f}%，'
         f'最大流失在「{worst["stage"]}」环节'
         f'（单步转化 {worst["step_conversion_pct"]:.1f}%，'
         f'流失 {loss:.1f}%）'
         + ('；阶段顺序为按量推断，如与业务不符请显式给 --stages'
            if res['stage_order_inferred'] else '')),
        res,
        {'chart': 'funnel', 'note': '漏斗图（chart_examples §16）'})


def detect_cohort_retention(records: list, id_col: str, date_col: str,
                            period: str = 'M') -> Optional[Dict]:
    """Cohort 留存：significance = 首期流失率；impact = 1。"""
    from data_business import cohort_retention
    res = cohort_retention(records, id_col, date_col, period)
    if res is None or res['n_cohorts'] < 3:
        return None
    curve = res['avg_retention_curve']
    if len(curve) < 2 or curve[1] is None:
        return None
    churn1 = 100 - curve[1]
    tail = next((c for c in reversed(curve) if c is not None), None)
    # sig 去掉 1.5 倍放大（首期留存 ≤33% 的普通业务就恒满分）；
    # impact = 首期流失率本身
    return _mk(
        'scene', 'cohort_retention', min(churn1 / 100, 1.0), churn1 / 100,
        {'id_col': id_col, 'period': period},
        (f'{res["n_cohorts"]} 个 cohort 平均：第 1 期留存 {curve[1]:.0f}%'
         f'（流失 {churn1:.0f}%）'
         + (f'，第 {len(curve) - 1} 期仍留存 {tail:.0f}%'
            if tail is not None else '')),
        res,
        {'chart': 'heatmap', 'note': 'cohort 留存热力矩阵 + 平均留存曲线'})


# ─── 场景档：finance ──────────────────────────────────────────────

def detect_drawdown(records: list, price_col: str, date_col: str = None,
                    bench_col: str = None) -> Optional[Dict]:
    """最大回撤：significance = min(|mdd|/50, 1)，threshold |mdd| ≥ 10%。
    年化频率由 finance_metrics 按日期间隔自动推断（freq=None）。"""
    from data_business import finance_metrics
    res = finance_metrics(records, price_col, date_col, bench_col)
    if res is None:
        return None
    mdd = res['max_drawdown']
    if abs(mdd['pct']) < 10:
        return None
    rec_txt = (f'，{mdd["recovered"]} 收复前高' if mdd['recovered']
               else '，尚未收复前高')
    # impact = 回撤幅度本身（占净值的比例），不再硬编码 1.0
    return _mk(
        'scene', 'drawdown', min(abs(mdd['pct']) / 50, 1.0),
        min(abs(mdd['pct']) / 100, 1.0),
        {'price_col': price_col},
        (f'{price_col} 最大回撤 {mdd["pct"]:.1f}%'
         f'（{mdd["peak"]} 见顶，{mdd["trough"]} 见底{rec_txt}）'),
        {'max_drawdown': mdd, 'total_return_pct': res['total_return_pct'],
         'range': res['range']},
        {'chart': 'line', 'mark_area': [mdd['peak'], mdd['trough']]})


def detect_volatility_regime(records: list, price_col: str,
                             date_col: str = None) -> Optional[Dict]:
    """波动率区制：滚动波动率峰值 vs 中位数。threshold 峰值/中位 ≥ 1.8。
    年化频率由 finance_metrics 按日期间隔自动推断。"""
    from data_business import finance_metrics
    res = finance_metrics(records, price_col, date_col)
    if res is None or not res['volatility_regime']:
        return None
    reg = res['volatility_regime']
    ratio = (reg['max_rolling_vol_pct'] / reg['median_rolling_vol_pct']
             if reg['median_rolling_vol_pct'] else 0.0)
    if ratio < 1.8 and not reg['is_high_regime_now']:
        return None
    now_txt = '，当前仍处于高波动区间' if reg['is_high_regime_now'] else ''
    # impact = 峰值倍数归一（5 倍及以上视为满影响），不再硬编码 1.0
    return _mk(
        'scene', 'volatility_regime', min(ratio / 3, 1.0),
        min(ratio / 5, 1.0),
        {'price_col': price_col},
        (f'{price_col} 存在明显波动率区制：{reg["max_vol_window_start"]} '
         f'附近滚动波动率达 {reg["max_rolling_vol_pct"]:.1f}%，'
         f'为常态（{reg["median_rolling_vol_pct"]:.1f}%）的 '
         f'{ratio:.1f} 倍{now_txt}'),
        {'volatility_regime': reg,
         'volatility_ann_pct': res['volatility_ann_pct']},
        {'chart': 'line', 'note': '价格 + 滚动波动率双轴'})


def detect_risk_ratio(records: list, price_col: str, date_col: str = None,
                      bench_col: str = None, rf: float = 0.0
                      ) -> Optional[Dict]:
    """风险收益比：Sharpe / 年化收益 / 波动 /（有基准时）beta。
    年化频率由 finance_metrics 按日期间隔自动推断。"""
    from data_business import finance_metrics
    res = finance_metrics(records, price_col, date_col, bench_col, rf)
    if res is None or res['sharpe'] is None:
        return None
    sharpe = res['sharpe']
    beta_txt = ''
    if res.get('benchmark') and res['benchmark'].get('beta') is not None:
        beta_txt = f'，对基准 beta {res["benchmark"]["beta"]:.2f}'
    fat_txt = ('；收益分布厚尾（超额峰度 '
               f'{res["return_excess_kurtosis"]:.1f}，极端行情概率高于正态）'
               if res['fat_tail'] else '')
    # 下限从 0.3 降到 0.2、impact 用区间收益幅度：finance 档三条同时
    # 硬编码高分会集体霸榜，把 core 的实证洞察全部挤出报告主线
    return _mk(
        'scene', 'risk_ratio',
        max(0.2, min(abs(sharpe) / 2, 1.0)),
        min(abs(res['total_return_pct']) / 50, 1.0),
        {'price_col': price_col},
        (f'{price_col} 区间总收益 {res["total_return_pct"]:+.1f}%，'
         f'年化波动 {res["volatility_ann_pct"]:.1f}%，'
         f'Sharpe {sharpe:.2f}{beta_txt}{fat_txt}'),
        {k: res[k] for k in ('total_return_pct', 'cagr_pct',
                             'volatility_ann_pct', 'sharpe',
                             'return_skewness', 'return_excess_kurtosis',
                             'fat_tail', 'benchmark', 'range', 'n_periods')
         if k in res},
        {'chart': 'line', 'note': 'K线图（chart_examples §5）或净值曲线 + kpi-row'})


# ─── 场景档：hr ───────────────────────────────────────────────────

def detect_survival(records: list, start_col: str = None,
                    end_col: str = None, duration_col: str = None,
                    event_col: str = None) -> Optional[Dict]:
    """生存分析：significance = 风险峰值 hazard/30；impact = 事件率。"""
    from data_business import survival_km
    res = survival_km(records, duration_col, event_col, start_col, end_col)
    if res is None or res['hazard_peak'] is None:
        return None
    peak = res['hazard_peak']
    unit = '月' if res['unit'] == 'months' else res['unit']
    return _mk(
        'scene', 'survival',
        min((peak['hazard_pct'] or 0) / 30, 1.0),
        res['event_rate_pct'] / 100,
        {'unit': res['unit']},
        (f'流失风险峰值在第 {peak["bucket_start"]:.0f}~'
         f'{peak["bucket_end"]:.0f} {unit}（该区间事件率 '
         f'{peak["hazard_pct"]:.1f}%）；总体事件率 '
         f'{res["event_rate_pct"]:.1f}%'
         + (f'，留存中位数 {res["median_survival"]:.0f} {unit}'
            if res['median_survival'] is not None else '')),
        res,
        {'chart': 'line', 'note': 'KM 生存曲线（阶梯线）+ hazard 柱状'})


def detect_stratified_benchmark(records: list, value_col: str, group_col: str,
                                stratum_col: str = None) -> Optional[Dict]:
    """分层对标：significance = max|gap|/20，threshold 有 flagged 组。
    通用算法；HR 场景下由列推断自动实例化（value=指标列、stratum=层级列）。"""
    from data_business import stratified_benchmark
    res = stratified_benchmark(records, value_col, group_col, stratum_col)
    if res is None or not res['flagged']:
        return None
    worst = min(res['flagged'], key=lambda g: g['weighted_gap_pct'])
    n_total = sum(g['n'] for g in res['groups'])
    ctrl = ('（同层级对比）' if res['stratum_controlled']
            else '（未控制分层，谨慎解读）')
    return _mk(
        'scene', 'stratified_benchmark',
        min(abs(worst['weighted_gap_pct']) / 20, 1.0),
        worst['n'] / n_total if n_total else 0.5,
        {'value_col': value_col, 'group_col': group_col,
         'stratum_col': stratum_col},
        (f'{worst["group"]} 的 {value_col} 系统性偏'
         f'{"低" if worst["weighted_gap_pct"] < 0 else "高"} '
         f'{abs(worst["weighted_gap_pct"]):.1f}%{ctrl}，'
         f'共 {len(res["flagged"])} 个组超过 ±8% 阈值'),
        res,
        {'chart': 'bar', 'highlight': [g['group'] for g in res['flagged']]})


# ─── 场景档：eval（评测）──────────────────────────────────────────

def detect_model_gap(records: list, model_col: str, case_col: str,
                     score_col: str = None, pass_col: str = None
                     ) -> Optional[Dict]:
    """模型配对差距：significance = 检验显著性或方向一致性；impact = 归一差距。
    小样本（配对 n<10）时降级为描述性洞察，summary 不出现"显著"。"""
    from data_eval import pairwise_compare
    res = pairwise_compare(records, model_col, case_col, score_col, pass_col)
    if res is None:
        return None
    best, best_gap = None, 0.0
    for pair in res['pairs']:
        sc = pair.get('score')
        if sc and sc['mean_diff'] is not None and abs(sc['mean_diff']) > best_gap:
            best, best_gap = pair, abs(sc['mean_diff'])
    if best is None:
        return None
    sc = best['score']
    a, b = best['model_a'], best['model_b']
    winner, loser = (a, b) if sc['mean_diff'] > 0 else (b, a)
    # 归一化差距：用配对 case 的均值量级估计
    base = _mean([abs(x['a']) + abs(x['b']) for x in sc['top_gaps']]) / 2 or 1
    rel_gap = min(abs(sc['mean_diff']) / base, 1.0)
    test = sc.get('test')
    if test and test['p_value'] < 0.05:
        # p 值不是效应量：sig=1-p 在大样本下恒 ≈1，改由显著性给底、
        # 方向一致性定档（真实差距大小已由 impact=rel_gap 承担）
        cons = sc.get('sign_consistency') or 0.5
        sig = 0.7 + 0.3 * cons
        desc = f'（Wilcoxon p={test["p_value"]:.3f}，n={sc["n_cases"]}）'
    else:
        cons = sc.get('sign_consistency') or 0
        if cons < 0.7 or rel_gap < 0.03:
            return None
        sig = cons * min(sc['n_cases'] / MIN_PAIRS_INSIGHT, 1.0) * 0.8
        desc = (f'（{sc["n_cases"]} 个配对 case，'
                f'{sc["win"] + sc["loss"]} 个有差异中 '
                f'{max(sc["win"], sc["loss"])} 个同向；样本量小，仅供参考）')
    return _mk(
        'scene', 'model_gap', sig, rel_gap,
        {'model_col': model_col, 'case_col': case_col,
         'winner': winner, 'loser': loser},
        (f'{winner} 整体强于 {loser}：配对均分差 '
         f'{abs(sc["mean_diff"]):.2f}，win/tie/loss = '
         f'{sc["win"]}/{sc["tie"]}/{sc["loss"]} {desc}'),
        {'pair': best, 'all_models': res['models']},
        {'chart': 'bar', 'note': '堆叠条形 win/tie/loss（chart_examples §20）'
                                 '+ top_gaps 差距条形'})


def detect_version_regression(records: list, model_col: str, case_col: str,
                              baseline: str, target: str,
                              pass_col: str = None, score_col: str = None
                              ) -> Optional[Dict]:
    """版本回归：significance = 翻转 case 占比；impact = |净变化|占比。"""
    from data_eval import version_regression
    res = version_regression(records, model_col, case_col, baseline, target,
                             pass_col, score_col)
    if res is None:
        return None
    n = res['n_cases']
    if res['mode'] == 'pass':
        flips = (res['quadrants']['fixed']['count']
                 + res['quadrants']['regressed']['count'])
        reg = res['quadrants']['regressed']['count']
        if flips == 0:
            return None
        direction = ('净修复' if res['net_change'] > 0
                     else '净回归' if res['net_change'] < 0 else '互有胜负')
        return _mk(
            'scene', 'version_regression',
            min(flips / n * 2, 1.0), min(abs(res['net_change']) / n * 4, 1.0),
            {'baseline': baseline, 'target': target, 'mode': 'pass'},
            (f'{baseline} → {target}：{n} 个 case 中修复 '
             f'{res["quadrants"]["fixed"]["count"]} 个、回归 {reg} 个'
             f'（{direction} {abs(res["net_change"])} 个），通过率 '
             f'{res["pass_rate_baseline"] * 100:.0f}% → '
             f'{res["pass_rate_target"] * 100:.0f}%'),
            res,
            {'chart': 'sankey', 'note': 'sankey 字段直接可用（chart_examples §21）；'
                                        '回归 case 名单逐条列出'})
    flips = res['improved'] + res['regressed']
    if flips == 0:
        return None
    return _mk(
        'scene', 'version_regression',
        min(flips / n * 2, 1.0), min(abs(res['mean_diff']) /
                                     (res['delta_threshold'] * 4 or 1), 1.0),
        {'baseline': baseline, 'target': target, 'mode': 'score'},
        (f'{baseline} → {target}：{n} 个 case 中提升 {res["improved"]} 个、'
         f'回归 {res["regressed"]} 个（阈值 ±{res["delta_threshold"]:.1f}），'
         f'均分变化 {res["mean_diff"]:+.2f}'),
        res,
        {'chart': 'bar', 'note': 'top_regressed 差值条形（负值红色高亮）'})


def detect_dimension_weakness(records: list, model_col: str = None,
                              dim_score_cols: List[str] = None,
                              dim_col: str = None, score_col: str = None
                              ) -> Optional[Dict]:
    """维度短板：significance = 最大相对差距；impact = 差距绝对量归一。"""
    from data_eval import dimension_matrix
    res = dimension_matrix(records, model_col, dim_score_cols,
                           dim_col, score_col)
    if res is None or not res['per_model']:
        return None
    worst = min(res['per_model'], key=lambda x: x['weakest']['gap'])
    gap = worst['weakest']['gap']
    avg = res['dim_avg'].get(worst['weakest']['dim'])
    # avg 为 0 时相对差距无意义（不能悄悄替换成 1 再打印假均值）
    rel = abs(gap) / abs(avg) if avg else 0
    if rel < 0.05 and abs(gap) < 2:
        return None
    strong_gap = worst['strongest']['gap']
    avg_txt = f'（{avg:.1f}）' if avg else ''
    return _mk(
        'scene', 'dimension_weakness',
        min(rel * 2, 1.0), min(rel * 2, 1.0),
        {'model_col': model_col, 'dims': res['dims']},
        (f'{worst["model"]} 的相对短板是 {worst["weakest"]["dim"]}：'
         f'比全体均值{avg_txt}低 {abs(gap):.1f}；'
         f'其相对强项是 {worst["strongest"]["dim"]}'
         f'（{strong_gap:+.1f}）'),
        res,
        {'chart': 'bar', 'note': '模型×维度分组柱状（matrix 直接可用）；'
                                 '维度多时用热力图'})


def detect_hard_case(records: list, case_col: str, score_col: str = None,
                     pass_col: str = None, model_col: str = None
                     ) -> Optional[Dict]:
    """难 case：全挂 case 或均分远低于整体的 case。"""
    from data_eval import difficulty
    res = difficulty(records, case_col, score_col, pass_col, model_col)
    if res is None:
        return None
    lo, hi = res['value_range']
    scale = (hi - lo) or 1
    key = 'pass_rate' if (pass_col and not score_col) else 'mean'
    hardest = res['hardest'][0] if res['hardest'] else None
    if hardest is None:
        return None
    # "整体水平"用全体 case 的均值：hardest+easiest 两头截断的均值系统性偏低
    overall = res.get('overall_mean')
    if overall is None:
        overall = _mean([e[key] for e in res['hardest'] + res['easiest']])
    rel_gap = (overall - hardest[key]) / scale
    n_all_fail = len(res['all_fail_cases'])
    if n_all_fail == 0 and rel_gap < 0.3:
        return None
    sig = min(0.5 + n_all_fail * 0.1, 1.0) if n_all_fail else min(rel_gap, 1.0)
    summary = (f'{n_all_fail} 个 case 所有模型全挂'
               f'（如 {"、".join(res["all_fail_cases"][:3])}）'
               if n_all_fail else
               f'最难的 case「{hardest["case"]}」均值 {hardest[key]:.2f}，'
               f'远低于整体水平')
    return _mk(
        'scene', 'hard_case', sig,
        min((n_all_fail or 1) / max(res['n_cases'], 1) * 4, 1.0),
        {'case_col': case_col},
        summary + '——这是提升空间最集中的地方',
        res,
        {'chart': 'bar', 'note': 'hardest 按均分升序条形；全挂 case 列表格'})


def detect_rater_disagreement(records: list, case_col: str = None,
                              rater_col: str = None, label_col: str = None,
                              confidence_col: str = None) -> Optional[Dict]:
    """标注可靠性：多评委 → 一致性系数低；单评委 → 低置信集中。"""
    if rater_col and case_col and label_col:
        from data_eval import rater_agreement
        res = rater_agreement(records, case_col, rater_col, label_col)
        if res is None:
            return None
        alpha = res.get('krippendorff_alpha')
        if alpha is None or alpha >= 0.67:  # 通行的可接受下限
            return None
        return _mk(
            'scene', 'rater_disagreement',
            min(1 - alpha, 1.0), res['disputed_rate'],
            {'rater_col': rater_col, 'label_col': label_col},
            (f'{res["n_raters"]} 位评委的标注一致性偏低'
             f'（Krippendorff α={alpha:.2f}，低于 0.67 的通行下限），'
             f'{res["disputed_rate"] * 100:.0f}% 的样本存在分歧——'
             f'结论可靠性受限，建议复核分歧样本'),
            res,
            {'chart': 'bar', 'note': 'disputed_units 列表 + 分歧率 kpi-row'})
    if confidence_col and label_col:
        from data_eval import confidence_stratify
        res = confidence_stratify(records, label_col, confidence_col)
        if res is None or not res['low_concentrated_labels']:
            return None
        top = res['low_concentrated_labels'][0]
        ratio = top['low_share'] / res['low_share'] if res['low_share'] else 0
        return _mk(
            'scene', 'rater_disagreement',
            min(ratio / 5, 1.0), min(top['low_share'] * 2, 1.0),
            {'label_col': label_col, 'confidence_col': confidence_col},
            (f'「{top["label"]}」标签的低置信占比 '
             f'{top["low_share"] * 100:.1f}%，是整体（'
             f'{res["low_share"] * 100:.1f}%）的 {ratio:.1f} 倍——'
             f'该类标注最不可靠，{res["review_suggestion"]}'),
            res,
            {'chart': 'bar', 'note': 'by_label 低置信占比条形，集中标签高亮'})
    return None


def detect_unstable_case(records: list, model_col: str, case_col: str,
                         score_col: str) -> Optional[Dict]:
    """重复不稳定：同 model×case 多次运行波动大。"""
    from data_eval import stability
    res = stability(records, model_col, case_col, score_col)
    if res is None or not res['volatile']:
        return None
    top = res['volatile'][0]
    return _mk(
        'scene', 'unstable_case',
        min(top['range_vs_scale'] * 2, 1.0),
        min(res['volatile_count'] / max(res['n_cells'], 1) * 2, 1.0),
        {'model_col': model_col, 'case_col': case_col},
        (f'{res["volatile_count"]}/{res["n_cells"]} 个 model×case 组合'
         f'重复间波动大，最不稳定的是 {top["model"]} × {top["case"]}：'
         f'{top["n_repeats"]} 次得分 {top["values"]}，'
         f'极差达量程的 {top["range_vs_scale"] * 100:.0f}%——'
         f'单次结果不可作为结论'),
        res,
        {'chart': 'boxplot', 'note': '分组箱线图（chart_examples §19）；'
                                     'volatile 组合明细表'})


def detect_cost_quality(records: list, entity_col: str, quality_col: str,
                        cost_col: str) -> Optional[Dict]:
    """质量×成本：有实体被支配，或成本差距远大于质量差距。"""
    from data_eval import tradeoff
    res = tradeoff(records, entity_col, quality_col, cost_col)
    if res is None:
        return None
    pts = res['points']
    costs = [p['cost'] for p in pts if p['cost'] > 0]
    quals = [p['quality'] for p in pts]
    dominated = [p for p in pts if not p['on_frontier']]
    if not dominated or len(costs) < 2:
        return None
    cost_ratio = max(costs) / min(costs) if min(costs) > 0 else 0
    qual_spread = ((max(quals) - min(quals)) / abs(max(quals))
                   if max(quals) else 0)
    worst = dominated[0]
    return _mk(
        'scene', 'cost_quality',
        min(max(cost_ratio - 1, 0) / 2, 1.0) if cost_ratio else 0.5,
        min(qual_spread * 2 + 0.3, 1.0),
        {'entity_col': entity_col, 'quality_col': quality_col,
         'cost_col': cost_col},
        (f'{worst["entity"]} 被 {"、".join(worst["dominated_by"])} 支配：'
         f'质量不占优（{worst["quality"]:.1f}）而成本更高'
         f'（{worst["cost"]:.0f} {cost_col}）；帕累托前沿：'
         f'{"、".join(res["frontier"])}'),
        res,
        {'chart': 'scatter', 'note': 'x=成本 y=质量散点，前沿实体高亮，'
                                     '被支配实体标注'})


def detect_rare_class(records: list, label_col: str,
                      text_cols: List[str] = None, id_col: str = None
                      ) -> Optional[Dict]:
    """稀有类：极度不平衡分布里的长尾类别，样本已抽出供逐条阅读。"""
    from data_eval import tail_classes
    res = tail_classes(records, label_col, text_cols, id_col)
    if res is None or not res.get('rare'):
        return None
    head = res.get('head_share', 0)
    if head < 0.6:
        return None
    rare_total = sum(r['count'] for r in res['rare'])
    names = '、'.join(f'{r["label"]}({r["count"]})' for r in res['rare'][:4])
    return _mk(
        'scene', 'rare_class',
        min((head - 0.5) * 2, 1.0),
        min(rare_total / 50, 1.0),
        {'label_col': label_col},
        (f'{label_col} 分布高度集中（头部类占 {head * 100:.1f}%），'
         f'真正值得关注的是 {rare_total} 条长尾样本：{names}——'
         f'samples 里已带出原文，报告中应逐条归纳失败模式'),
        res,
        {'chart': 'bar', 'note': '类别分布条形（头部类可截断）+ '
                                 '稀有类样本表格/引用原文'})


MIN_PAIRS_INSIGHT = 10


# ─── 预测档 ───────────────────────────────────────────────────────

def detect_forecast(records: list, date_col: str, value_col: str,
                    period: str = 'M', horizon: int = 6) -> Optional[Dict]:
    """Holt-Winters 预测。score 固定中高（预测通常是被显式要求的）。"""
    from data_timeseries import holt_winters
    series = _aggregate_timeseries(records, date_col, value_col, period)
    if len(series) < 8:
        return None
    keys = [k for k, _ in series]
    vals = [v for _, v in series]
    res = holt_winters(vals, _PERIOD_LEN.get(period.upper(), 12), horizon)
    if res is None:
        return None
    f1 = res['forecast'][0]
    last_v = vals[-1]
    chg = (f1['value'] - last_v) / abs(last_v) * 100 if last_v != 0 else 0.0
    # sig 固定 0.7（forecast 模块由规划显式启用）；impact 按预测变动幅度，
    # 带 0.3 下限保证启用时仍能进报告，但不再恒压过实证洞察。
    # 回测打不过朴素基线时降到 0.4，并在摘要里写明只能作趋势外推参考
    bt = res.get('backtest')
    sig = 0.7
    bt_txt = ''
    if bt:
        nm = '季节朴素' if bt['naive_method'] == 'seasonal_naive' else '朴素'
        mape = (f'回测 MAPE {bt["model_mape_pct"]:.1f}% vs {nm}基线 '
                f'{bt["naive_mape_pct"]:.1f}%'
                if bt['model_mape_pct'] is not None and bt['naive_mape_pct'] is not None
                else f'回测 MAE {bt["model_mae"]:.2f} vs {nm}基线 {bt["naive_mae"]:.2f}')
        if bt['beats_naive']:
            bt_txt = f'；{mape}，优于基线'
        else:
            sig = 0.4
            bt_txt = f'；{mape}，不优于基线，只能作趋势外推参考'
    return _mk(
        'forecast', 'forecast', sig,
        max(0.3, min(abs(chg) / 20, 1.0)),
        {'date_col': date_col, 'value_col': value_col, 'period': period,
         'horizon': horizon},
        (f'按 {res["model"]} 模型，{value_col} 下一期预计 '
         f'{f1["value"]:.2f}（{chg:+.1f}%，区间 '
         f'{f1["lower"]:.2f}~{f1["upper"]:.2f}），'
         f'未来 {horizon} 期趋势斜率 {res["trend_per_period"]:+.2f}/期{bt_txt}'),
        {**res, 'last_period': keys[-1], 'last_value': round(last_v, 4),
         'history_tail': [{'period': keys[i], 'value': round(vals[i], 4)}
                          for i in range(max(0, len(vals) - 12), len(vals))]},
        {'chart': 'line',
         'note': '历史实线 + 预测虚线 + lower/upper 置信带（markArea）'})


def detect_lead_lag(records: list, date_col: str, col_a: str, col_b: str,
                    period: str = 'M') -> Optional[Dict]:
    """滞后相关（差分基准）。threshold |r| ≥ 0.4、lag ≠ 0、领先增益 ≥ 0.1。"""
    from data_timeseries import lead_lag
    sa = dict(_aggregate_timeseries(records, date_col, col_a, period, 'mean'))
    sb = dict(_aggregate_timeseries(records, date_col, col_b, period, 'mean'))
    common = sorted(set(sa) & set(sb))
    if len(common) < 10:
        return None
    res = lead_lag([sa[k] for k in common], [sb[k] for k in common])
    if res is None:
        return None
    best = res['best']
    if (abs(best['r']) < 0.4 or best['lag'] == 0
            or (res['lead_gain'] or 0) < 0.1):
        return None
    if best['lag'] > 0:
        rel = f'{col_a} 领先 {col_b} {best["lag"]} 期'
    else:
        rel = f'{col_b} 领先 {col_a} {-best["lag"]} 期'
    # impact = 领先增益（比同期相关强多少）归一，不再硬编码 1.0
    return _mk(
        'forecast', 'lead_lag', abs(best['r']),
        min((res['lead_gain'] or 0) / 0.3, 1.0),
        {'date_col': date_col, 'col_a': col_a, 'col_b': col_b,
         'period': period},
        (f'{rel}（差分互相关 r={best["r"]:+.2f}，'
         f'同期仅 {res["r_at_zero"]:+.2f}）——可作先行指标'),
        res,
        {'chart': 'line', 'multi_series': [col_a, col_b],
         'note': '双序列折线，标注 lag'})


# ─── 列角色推断（场景档模块用） ────────────────────────────────────

def _infer_cols(records: list, schema: dict, numeric: List[str],
                categorical: List[str], date_cols: List[str]) -> Dict[str, Any]:
    """从列名词典 + 形态推断业务角色列，推断不出的角色为 None（对应检测跳过）。"""
    col_meta = {c['name']: c for c in schema['columns']}

    def pick(names: List[str], words: List[str]) -> Optional[str]:
        hits = _name_hits(names, words)
        return hits[0] if hits else None

    amount = pick(numeric, _SCENE_WORDS['amount']) or (
        numeric[0] if numeric else None)
    id_col = pick([c for c in categorical], _SCENE_WORDS['entity_id'])
    if id_col is None:
        high_card = [c for c in categorical
                     if col_meta.get(c, {}).get('unique', 0)
                     >= max(20, schema['total_rows'] * 0.05)]
        id_col = high_card[0] if high_card else None
    dims = [c for c in categorical
            if c != id_col and 2 <= col_meta.get(c, {}).get('unique', 0) <= 30]
    stage = pick(categorical, ['stage', 'step', 'funnel', '阶段', '环节'])
    salary = pick(numeric, _SCENE_WORDS['salary'])
    level = pick(categorical, ['level', 'grade', 'rank', '职级', '级别'])
    start = pick(date_cols + categorical, _SCENE_WORDS['hire'])
    end = pick(date_cols + categorical, _SCENE_WORDS['term'])
    price = pick(numeric, ['close', '收盘']) or amount
    bench = pick(numeric, ['bench', 'index', 'spx', 'hs300',
                           '基准', '指数'])

    # 评测角色列（eval 模块用）
    col_names = list(col_meta.keys())
    ev_model = pick(categorical, _SCENE_WORDS['eval_model'])
    ev_case = pick([c for c in categorical if c != ev_model],
                   _SCENE_WORDS['eval_case'])
    ev_score = None
    for c in numeric:  # overall 优先于各维度分
        low = c.lower()
        if low == 'overall' or low.endswith('.overall') or low.endswith('总分'):
            ev_score = c
            break
    ev_score = ev_score or pick(numeric, _SCENE_WORDS['eval_score'])
    ev_pass = pick(col_names, _SCENE_WORDS['eval_pass'])
    ev_rater = pick(categorical, _SCENE_WORDS['eval_rater'])
    ev_label = pick(categorical, ['label', 'cls', 'class', 'anchor', 'verdict',
                                  '标签', '类别', '锚点'])
    ev_conf = pick(col_names, ['confidence', '置信'])
    ev_cost = pick(numeric, ['token', 'duration', 'cost', 'latency',
                             '耗时', '时长'])
    # 备注文本列：平均长度最长的高多样性文本列（稀有类样本引用用）
    ev_note = None
    long_texts = []
    for c in col_meta.values():
        if c['type'] == 'text' and c.get('unique', 0) >= 20:
            avg_len = _mean([len(s) for s in c.get('sample', [''])]) if c.get('sample') else 0
            long_texts.append((c['name'], avg_len))
    if long_texts:
        cand = max(long_texts, key=lambda kv: kv[1])
        if cand[1] >= 10:
            ev_note = cand[0]

    # 账单 / 采购角色列（供应商优先于商户：采购表里两者都可能命中）
    merchant = (pick(categorical, _SCENE_WORDS['supplier'])
                or pick(categorical, _SCENE_WORDS['merchant']))
    direction = pick(categorical, _SCENE_WORDS['direction'])
    pay_method = pick(categorical, _SCENE_WORDS['pay_method'])
    category = pick(categorical, ['交易分类', '分类', '类目', '类别', 'category'])
    status = pick(categorical, ['状态', 'status'])
    item = pick(categorical, ['品名', '物料', '商品名', 'sku', 'item', 'product',
                              '品类', '商品', '物品'])
    unit_price = pick(numeric, _SCENE_WORDS['unit_price'])
    qty = pick(numeric, _SCENE_WORDS['quantity'])
    invoice_date = pick(date_cols + categorical,
                        ['开票', 'invoice', '发票日期', '账单日期', 'bill_date'])
    paid_date = pick(date_cols + categorical,
                     ['付款日期', '支付日期', '实付', 'paid', 'payment_date'])
    due = pick(date_cols + categorical, ['到期', 'due', '应付日期'])

    return {'amount': amount, 'id': id_col, 'dims': dims[:3], 'stage': stage,
            'salary': salary, 'level': level, 'start': start, 'end': end,
            'price': price, 'bench': bench,
            'model': ev_model, 'case': ev_case, 'score': ev_score,
            'pass': ev_pass, 'rater': ev_rater, 'label': ev_label,
            'confidence': ev_conf, 'cost': ev_cost, 'note': ev_note,
            'merchant': merchant, 'direction': direction, 'pay_method': pay_method,
            'category': category, 'status': status, 'item': item,
            'unit_price': unit_price, 'qty': qty, 'invoice_date': invoice_date,
            'paid_date': paid_date, 'due': due}


# ─── 场景档：ledger（个人账单 / 支付流水）──────────────────────────
# 原语在 data_ledger.py；这里只做"是否值得说 + 打分 + 一句话摘要"。

_PERIOD_ZH = {'weekly': '周', 'biweekly': '两周', 'monthly': '月', 'bimonthly': '两月',
              'quarterly': '季', 'semiannual': '半年', 'yearly': '年'}


def _ledger_monthly_expense(txs: list) -> float:
    months: Dict[Tuple[int, int], float] = defaultdict(float)
    for t in txs:
        if t['direction'] == 'expense' and not t['is_refund']:
            months[(t['date'].year, t['date'].month)] += t['amount']
    return sum(months.values()) / len(months) if months else 0.0


def _ledger_total_expense(txs: list) -> float:
    return sum(t['amount'] for t in txs
               if t['direction'] != 'income' and not t['is_refund'])


def detect_recurring_charge(txs: list) -> Optional[Dict]:
    """周期性支出（订阅 / 房租 / 还款）：sig 随项数增加，impact = 月均负担占月均支出。"""
    from data_ledger import recurring_charges
    res = recurring_charges(txs)
    if not res:
        return None
    active = [i for i in res['items'] if i['direction'] == 'expense' and i['active']]
    if not active:
        return None
    mexp = _ledger_monthly_expense(txs)
    burden = res['active_expense_monthly_burden']
    share = burden / mexp if mexp else 0.0
    top = active[0]
    silent = res['silent_candidates']
    summary = (f'识别到 {len(active)} 项持续中的周期性支出，合计约 {burden:,.0f} 元/月'
               + (f'（占月均支出 {share * 100:.0f}%）' if mexp else '')
               + f'，最大一项是 {top["merchant"]}'
               f'（{top["amount"]:,.0f} 元/{_PERIOD_ZH.get(top["period"], top["period"])}）'
               + (f'；{"、".join(silent[:3])} 只有周期扣款、没有其它交易，疑似闲置订阅'
                  if silent else ''))
    return _mk(
        'scene', 'recurring_charge', min(0.5 + 0.1 * len(active), 1.0),
        min(share, 1.0) if mexp else 0.5,
        {'n_active': len(active)},
        summary,
        {'items': active[:10], 'monthly_burden': burden,
         'monthly_expense': round(mexp, 2), 'silent_candidates': silent,
         'next_due': [{'merchant': i['merchant'], 'next_expected': i['next_expected'],
                       'amount': i['amount']} for i in active[:5]]},
        {'chart': 'bar', 'note': '周期支出条形（月均等价）+ 下次扣款日期表格'})


def detect_duplicate_charge(txs: list) -> Optional[Dict]:
    """疑似重复扣费 + 未配对退款。"""
    from data_ledger import refunds_and_duplicates
    res = refunds_and_duplicates(txs)
    if not res:
        return None
    dups = res['suspected_duplicate_charges']
    unmatched = res['unmatched_refunds']
    if not dups and not unmatched:
        return None
    at_risk = res['duplicate_amount_at_risk'] + sum(u['amount'] for u in unmatched)
    mexp = _ledger_monthly_expense(txs)
    parts = []
    if dups:
        parts.append(f'{len(dups)} 组同商户同金额同日的疑似重复扣费'
                     f'（涉及 {res["duplicate_amount_at_risk"]:,.0f} 元，如 '
                     f'{dups[0]["merchant"]} {dups[0]["amount"]:,.0f} 元）')
    if unmatched:
        parts.append(f'{len(unmatched)} 笔退款找不到对应的原支出')
    return _mk(
        'scene', 'duplicate_charge',
        min(0.4 + 0.15 * (len(dups) + len(unmatched)), 1.0),
        min(at_risk / mexp, 1.0) if mexp else 0.5,
        {'n_duplicates': len(dups), 'n_unmatched_refunds': len(unmatched)},
        '；'.join(parts) + '，建议逐笔核对',
        {'duplicates': dups[:10], 'unmatched_refunds': unmatched[:10],
         'matched_refunds': res['matched_refunds'],
         'refunded_total': res['refunded_total'], 'amount_at_risk': round(at_risk, 2)},
        {'chart': 'bar', 'note': '重复扣费 / 未配对退款明细表格，不必画图'})


def detect_cashflow_health(txs: list, period: str = 'M',
                           category_dict: str = None) -> Optional[Dict]:
    """收入 / 支出 / 结余率概览。需要识别到收入，否则跳过。"""
    from data_ledger import cashflow
    res = cashflow(txs, period, category_dict)
    if not res or res['savings_rate'] is None:
        return None
    sr = res['savings_rate']
    valid = [s for s in res['series'] if s['savings_rate'] is not None]
    best = max(valid, key=lambda s: s['savings_rate']) if valid else None
    worst = min(valid, key=lambda s: s['savings_rate']) if valid else None
    summary = (f'{len(res["series"])} 个{_PERIOD_ZH.get({"M": "monthly", "W": "weekly", "Q": "quarterly", "Y": "yearly"}.get(period, "monthly"))}'
               f'合计收入 {res["total_income"]:,.0f} 元、支出 {res["total_expense"]:,.0f} 元，'
               f'结余率 {sr * 100:.0f}%'
               + (f'；结余最好的是 {best["period"]}（{best["savings_rate"] * 100:.0f}%），'
                  f'最差的是 {worst["period"]}（{worst["savings_rate"] * 100:.0f}%）'
                  if best and worst and best is not worst else '')
               + f'；必要支出占 {res["essential_share"] * 100:.0f}%')
    return _mk(
        'scene', 'cashflow_health', 0.7, min(max(1 - sr, 0.2), 1.0),
        {'period': period},
        summary,
        {'series': res['series'], 'total_income': res['total_income'],
         'total_expense': res['total_expense'], 'savings_rate': sr,
         'essential_share': res['essential_share'],
         'by_category': res['by_category'][:8], 'pay_methods': res['pay_methods']},
        {'chart': 'bar', 'note': '收入/支出双系列柱 + 结余率折线双轴；kpi-row 结余率'})


def detect_spending_anomaly(txs: list) -> Optional[Dict]:
    from data_ledger import ledger_anomalies
    res = ledger_anomalies(txs)
    if not res:
        return None
    large, spikes = res['large_transactions'], res['spike_days']
    if not large and not spikes:
        return None
    total = _ledger_total_expense(txs)
    large_amt = sum(x['amount'] for x in large)
    max_z = max((x['robust_z'] for x in large), default=3.5)
    parts = []
    if large:
        parts.append(f'{len(large)} 笔远超个人常态的大额支出（合计 {large_amt:,.0f} 元，'
                     f'占总支出 {large_amt / total * 100:.0f}%，最大 {large[0]["merchant"]} '
                     f'{large[0]["amount"]:,.0f} 元）' if total else '')
    if spikes:
        parts.append(f'{len(spikes)} 天单日支出达到日均的 {spikes[0]["x_daily_avg"]} 倍以上'
                     f'（如 {spikes[0]["date"]}）')
    hf = res['high_frequency_same_merchant']
    if hf:
        parts.append(f'{hf[0]["date"]} 在 {hf[0]["merchant"]} 一天消费 {hf[0]["count"]} 次')
    return _mk(
        'scene', 'spending_anomaly', min(max_z / 12, 1.0),
        min(large_amt / total, 1.0) if total else 0.3,
        {'n_large': len(large), 'n_spike_days': len(spikes)},
        '；'.join(p for p in parts if p),
        {'large_transactions': large[:10], 'spike_days': spikes[:5],
         'high_frequency_same_merchant': hf[:5],
         'night_transactions': res['night_transactions'],
         'amount_p50': res['amount_p50'], 'amount_p95': res['amount_p95']},
        {'chart': 'scatter', 'note': '按日支出折线 + markPoint 标大额；大额明细表格'})


def detect_category_structure(txs: list, category_dict: str = None
                              ) -> Optional[Dict]:
    from data_ledger import categorize
    res = categorize(txs, category_dict)
    cats = [c for c in res['categories'] if c['expense'] > 0]
    if len(cats) < 3:
        return None
    top = cats[0]
    n = len(cats)
    share = top['expense_share']
    sig = (share - 1 / n) / (1 - 1 / n)
    if sig < 0.3:
        return None
    second = cats[1]
    return _mk(
        'scene', 'category_structure', sig, share,
        {'top_category': top['category']},
        (f'支出集中在{top["category"]}（{share * 100:.0f}%，{top["expense"]:,.0f} 元），'
         f'其次是{second["category"]}（{second["expense_share"] * 100:.0f}%）；'
         f'必要支出占 {res["essential_share"] * 100:.0f}%'
         + (f'，{top["top_merchants"][0]["merchant"]} 是{top["category"]}里花得最多的商户'
            if top['top_merchants'] else '')),
        {'categories': cats[:10], 'essential_share': res['essential_share'],
         'coverage': res['coverage'],
         'unmatched_top_merchants': res['unmatched_top_merchants'][:5]},
        {'chart': 'pie', 'highlight': [top['category']]})


# ─── 场景档：procurement（采购 / 对公支付审计）──────────────────────

def detect_benford_deviation(txs: list) -> Optional[Dict]:
    from data_ledger import benford_first_digit
    res = benford_first_digit([t['amount'] for t in txs])
    if not res or res['conformity'] in ('close_conformity', 'acceptable_conformity'):
        return None
    worst = res['most_deviant_digit']
    return _mk(
        'scene', 'benford_deviation', min(res['mad'] / 0.03, 1.0), 0.5,
        {'n': res['n']},
        (f'金额首位数字分布偏离 Benford 定律（偏离度 {res["mad"]:.3f}，'
         f'{"明显不符" if res["conformity"] == "nonconformity" else "边缘"}）：'
         f'以 {worst["digit"]} 开头的金额占 {worst["observed_pct"]:.1f}%，'
         f'期望 {worst["expected_pct"]:.1f}%——常见于人为拆分、固定价目或造假，'
         f'需结合业务核实'
         + (f'（{res["caveat"]}）' if res.get('caveat') else '')),
        res,
        {'chart': 'bar', 'note': '首位数字观测 vs 期望双系列柱'})


def detect_split_order(txs: list, threshold: float) -> Optional[Dict]:
    from data_ledger import split_orders
    res = split_orders(txs, threshold)
    if not res or res['n_groups'] == 0:
        return None
    total = _ledger_total_expense(txs)
    g = res['groups'][0]
    return _mk(
        'scene', 'split_order', min(0.5 + 0.1 * res['n_groups'], 1.0),
        min(res['total_amount_in_groups'] / total, 1.0) if total else 0.5,
        {'threshold': threshold},
        (f'发现 {res["n_groups"]} 组疑似拆单（合计 {res["total_amount_in_groups"]:,.0f} 元）：'
         f'{g["entity"]} 在 {g["start"]}~{g["end"]} 分 {g["n"]} 笔付款，每笔都低于 '
         f'{threshold:,.0f} 元的审批线但合计 {g["total"]:,.0f} 元'
         + (f'；全部支出中有 {res["near_threshold_share"] * 100:.0f}% 的单据金额'
            f'恰好卡在审批线以下' if res['near_threshold_share'] >= 0.1 else '')),
        res,
        {'chart': 'bar', 'note': '拆单组明细表格；按实体的拆单组数条形'})


def detect_price_dispersion(records: list, item_col: str, price_col: str,
                            amount_col: str, qty_col: str, entity_col: str,
                            date_col: str, txs: list) -> Optional[Dict]:
    from data_ledger import price_variance
    res = price_variance(records, item_col, price_col, amount_col, qty_col,
                         entity_col, date_col)
    if not res:
        return None
    top = res['items'][0]
    if top['cv'] < 0.15 and top['max_over_min_pct'] < 20:
        return None
    total = _ledger_total_expense(txs) if txs else 0.0
    return _mk(
        'scene', 'price_dispersion', min(top['cv'] / 0.5, 1.0),
        min(res['total_potential_saving'] / total, 1.0) if total else 0.5,
        {'item_col': item_col},
        (f'{top["item"]} 的采购单价最高比最低贵 {top["max_over_min_pct"]:.0f}%'
         + (f'（{top["costliest_entity"]} 报价最高，{top["cheapest_entity"]} 最低）'
            if top['costliest_entity'] and top['cheapest_entity'] else '')
         + f'；若都按最低价采购，{res["n_items"]} 个品类合计可省约 '
           f'{res["total_potential_saving"]:,.0f} 元（上限估计）'),
        res,
        {'chart': 'boxplot', 'note': '按品类的单价箱线 / 供应商中位价条形'})


def detect_duplicate_payment(txs: list, records: list, ref_col: str = None
                             ) -> Optional[Dict]:
    from data_ledger import duplicate_payments
    res = duplicate_payments(txs, records, ref_col=ref_col)
    if not res or (res['n_pairs'] == 0 and not res['duplicate_refs']):
        return None
    total = _ledger_total_expense(txs)
    p = res['pairs'][0] if res['pairs'] else None
    return _mk(
        'scene', 'duplicate_payment', min(0.4 + 0.15 * res['n_pairs'], 1.0),
        min(res['amount_at_risk'] / total, 1.0) if total else 0.5,
        {'window_days': res['window_days']},
        (f'{res["n_pairs"]} 对同供应商同金额、{res["window_days"]} 天内的重复付款'
         f'（涉及 {res["amount_at_risk"]:,.0f} 元'
         + (f'，如 {p["entity"]} {p["amount"]:,.0f} 元在 {p["dates"][0]} 与 {p["dates"][1]}'
            if p else '') + '）'
         + (f'；{len(res["duplicate_refs"])} 个票号出现多次' if res['duplicate_refs'] else '')
         + '，需核对票据'),
        res,
        {'chart': 'bar', 'note': '重复付款明细表格'})


def detect_overdue_payables(records: list, invoice_date_col: str,
                            paid_date_col: str = None, due_col: str = None,
                            amount_col: str = None, entity_col: str = None
                            ) -> Optional[Dict]:
    from data_ledger import payables_aging
    res = payables_aging(records, invoice_date_col, paid_date_col, due_col,
                         amount_col=amount_col, entity_col=entity_col)
    if not res:
        return None
    late = res['late_payment_rate'] or 0.0
    overdue_share = (res['overdue_amount'] / res['open_amount']
                     if res['open_amount'] else 0.0)
    if late < 0.1 and res['overdue_amount'] == 0:
        return None
    worst_ent = res['by_entity'][0] if res['by_entity'] else None
    return _mk(
        'scene', 'overdue_payables', min(late * 2 + overdue_share, 1.0),
        max(overdue_share, late),
        {'as_of': res['as_of']},
        (f'已付款单据中 {late * 100:.0f}% 超过账期才付（平均 '
         f'{res["avg_days_to_pay"]} 天付款）'
         + (f'；截至 {res["as_of"]} 未付 {res["open_amount"]:,.0f} 元中已逾期 '
            f'{res["overdue_amount"]:,.0f} 元' if res['open_amount'] else '')
         + (f'，{worst_ent["entity"]} 逾期最多' if worst_ent and worst_ent['overdue_amount'] else '')),
        res,
        {'chart': 'bar', 'note': '账龄分桶柱 + 供应商逾期条形'})


def detect_period_end_spike(txs: list, period: str = 'M') -> Optional[Dict]:
    from data_ledger import period_end_spike
    res = period_end_spike(txs, period)
    if not res or not res['flagged_periods']:
        return None
    f = res['flagged_periods'][0]
    return _mk(
        'scene', 'period_end_spike', min((res['avg_ratio'] or 1) / 2.5, 1.0),
        len(res['flagged_periods']) / max(len(res['series']), 1),
        {'period': period},
        (f'{len(res["flagged_periods"])} 个期间的支出集中在期末最后 {res["last_days"]} 天'
         f'（如 {f["period"]} 末 {res["last_days"]} 天花了全期的 {f["tail_share"] * 100:.0f}%，'
         f'是均匀预期的 {f["ratio"]} 倍），有突击花预算或集中结算的特征'),
        res,
        {'chart': 'bar', 'note': '各期"期末占比 / 均匀预期"比值柱，标 1.5 倍参考线'})


# ─── 调度器 ────────────────────────────────────────────────────────

# 单个 detector 的运行时异常不应炸掉整次分析：逐个兜底，异常记入 warnings。
# extract_insights 每次调用时清空；CLI 会把它带进输出 JSON 的 warnings 字段。
# ─── Panel Insights（实体 × 时间，数值取自 data_business.panel_metrics）──────────

def _fmt_num(v: float) -> str:
    a = abs(v)
    if a >= 1e8:
        return f'{v / 1e8:.2f} 亿'
    if a >= 1e4:
        return f'{v / 1e4:.1f} 万'
    return f'{v:,.4g}'


def detect_panel_ranking(res: Dict) -> Optional[Dict]:
    lt = res['latest']
    if not lt['top']:
        return None
    top3 = '、'.join(
        f"{t['entity']}（{_fmt_num(t['value'])}"
        + (f"，占 {t['share'] * 100:.1f}%" if t['share'] is not None else '') + '）'
        for t in lt['top'][:3])
    n = len(lt['top'])
    parts = [f"{lt['period']} 期 {res['value_col']} 排名前 3：{top3}"]
    if lt.get('top_n_share') is not None:
        s = f"前 {n} 名合计占 {lt['top_n_share'] * 100:.1f}%"
        if lt.get('top_n_share_first') is not None:
            s += f"（{res['periods'][0]} 期为 {lt['top_n_share_first'] * 100:.1f}%）"
        parts.append(s)
    if lt['entered_top']:
        def mv(d):
            a = f"第 {d['rank_first']}" if d['rank_first'] else '首期无数据'
            b = f"第 {d['rank_last']}" if d['rank_last'] else '末期无数据'
            return f"{d['entity']}（{a} → {b}）"
        parts.append(f"新进前 {n}：{'、'.join(mv(d) for d in lt['entered_detail'])}；"
                     f"跌出：{'、'.join(mv(d) for d in lt['left_detail']) or '无'}"
                     f"（名次按 {res['periods'][0]} 期 → {lt['period']} 期）")
    impact = lt['top_n_share'] if lt.get('top_n_share') is not None else 0.6
    return _mk('scene', 'panel_ranking', 0.9, impact,
               {'entity_col': res['entity_col'], 'value_col': res['value_col'],
                'period': lt['period']},
               '；'.join(parts),
               {'top': lt['top'], 'top_n_share': lt.get('top_n_share'),
                'top_n_share_first': lt.get('top_n_share_first'),
                'entered_top': lt['entered_top'], 'left_top': lt['left_top'],
                'entered_detail': lt['entered_detail'], 'left_detail': lt['left_detail'],
                'first_top': lt['first_top'],
                'share_denominator': lt.get('share_denominator')},
               {'chart': 'bar', 'highlight': lt['entered_top']})


def detect_panel_crossing(res: Dict) -> Optional[Dict]:
    cs = res['crossings']
    if not cs:
        return None
    lt = res['latest']['top']
    heads = {t['entity'] for t in lt[:2]}
    sig = 0.95 if any(c['overtaker'] in heads and c['overtaken'] in heads
                      for c in cs) else 0.7
    desc = '；'.join(
        f"{c['period']} 期 {c['overtaker']} 超过 {c['overtaken']}"
        f"（{_fmt_num(c['values'][c['overtaker']])} vs "
        f"{_fmt_num(c['values'][c['overtaken']])}）" for c in cs[:3])
    return _mk('scene', 'panel_crossing', sig, 0.8,
               {'entity_col': res['entity_col'], 'value_col': res['value_col']},
               f'头部实体的历史超越（逐期全量计算）：{desc}',
               {'crossings': cs},
               {'chart': 'line', 'mark_points': [
                   {'period': c['period'], 'entity': c['overtaker']}
                   for c in cs[:3]]})


def detect_panel_growth(res: Dict) -> Optional[Dict]:
    g = res['growth']
    if not g['fastest']:
        return None
    f, l = g['span']

    def fmt(x):
        tag = '，小基数' if x.get('small_base') else ''
        return (f"{x['entity']}（年均 {x['cagr'] * 100:+.2f}%，"
                f"是期初的 {x['multiple']:.1f} 倍{tag}）")
    slow = '、'.join(f"{x['entity']}（年均 {x['cagr'] * 100:+.2f}%）"
                     for x in g['slowest'][:3])
    allf = g.get('fastest_all') or g['fastest']
    s = f"{f}–{l} 全部实体中年均增速最快（不设门槛）：{'、'.join(fmt(x) for x in allf[:3])}"
    if g['small_base_fastest'] and allf and allf[0].get('small_base'):
        s += (f"；期初规模 ≥ {_fmt_num(g['base_floor'])} 的实体中最快："
              + '、'.join(fmt(x) for x in g['fastest'][:3])
              + '（引用时二选一并写明口径，不能把门槛内名单说成"全部实体中最快"）')
    s += (f"；最慢：{slow}；{g['n_declined_full']} 个实体全期净减少，"
          f"近期（{g['recent_span'][0]}–{g['recent_span'][1]}）"
          f"{g['n_declined_recent']} 个在减少")
    return _mk('scene', 'panel_growth', 0.8, 0.7,
               {'entity_col': res['entity_col'], 'value_col': res['value_col'],
                'span': g['span']},
               s, g, {'chart': 'bar'})


def detect_panel_peak(res: Dict) -> Optional[Dict]:
    p = res['peak']
    if not p['n_below_peak_1pct']:
        return None
    n_ent = res['latest']['n_entities'] or 1
    def fmt_drops(bs):
        return '、'.join(f"{b['entity']}（{b['peak_period']} 期见顶，"
                         f"{b['drop_pct'] * 100:+.1f}%）" for b in bs[:3])
    alld = p.get('largest_drops_all') or p['largest_drops']
    s = (f"{p['n_below_peak']} 个实体最新一期低于自身历史峰值"
         f"（{p['n_below_peak_1pct']} 个低 1% 以上）；全部实体中回落最深（不设门槛）：{fmt_drops(alld)}")
    if p['largest_drops'] and [b['entity'] for b in alld[:3]] != [b['entity'] for b in p['largest_drops'][:3]]:
        s += (f"；峰值 ≥ {_fmt_num(p['peak_floor'])} 的实体中回落最深：{fmt_drops(p['largest_drops'])}"
              '（引用时二选一并写明口径）')
    if p['recently_peaked']:
        s += '；近期刚见顶：' + '、'.join(
            f"{b['entity']}（{b['peak_period']}）" for b in p['recently_peaked'][:4])
    return _mk('scene', 'panel_peak', min(1.0, p['n_below_peak_1pct'] / n_ent * 3),
               0.6, {'entity_col': res['entity_col'], 'value_col': res['value_col']},
               s, p, {'chart': 'bar'})


def detect_panel_shock(res: Dict) -> Optional[Dict]:
    sh = res['shocks']
    if not sh:
        return None
    top = '、'.join(f"{x['entity']} {x['period']} 期 {x['change_pct']:+.1f}%"
                    f"（常态 {x['expected_pct']:+.1f}%）" for x in sh[:3])
    return _mk('point', 'panel_shock', min(1.0, max(abs(x['z']) for x in sh) / 8),
               0.6, {'entity_col': res['entity_col'], 'value_col': res['value_col']},
               f"检出 {res['n_shocks']} 次单实体单期突变：{top}。原因只做有依据的推测"
               '（真实事件 / 口径修订 / 录入错误）',
               {'shocks': sh}, {'chart': 'line', 'mark_points': sh[:5]})


# ─── 派生重复列 / 用户 ID / 截面宽表（melt 长表）识别 ─────────────────────

# 同一指标的"原值 / 清洗值 / 换单位"列：两两相关恒为 1，不是洞察
_CLEAN_HINTS = ('clean', 'parsed', 'adj', 'fixed', 'corrected', 'normalized',
                '清洗', '修正', '解析', '校正', '调整后')


def _paired_values(records: list, a: str, b: str
                   ) -> Tuple[List[float], List[float]]:
    xs, ys = [], []
    for r in records:
        x, y = _to_float(r.get(a)), _to_float(r.get(b))
        if x is not None and y is not None:
            xs.append(x)
            ys.append(y)
    return xs, ys


def _is_bijection(xs: List[float], ys: List[float]) -> bool:
    """取值一一对应（x 定 y、y 定 x），且取值有重复——全唯一的连续值两两
    "一一对应"是平凡的，不算。"""
    fwd: Dict[float, float] = {}
    back: Dict[float, float] = {}
    for x, y in zip(xs, ys):
        kx, ky = round(x, 9), round(y, 9)
        if fwd.setdefault(kx, ky) != ky or back.setdefault(ky, kx) != kx:
            return False
    return 10 <= len(fwd) < len(xs)


def _linear_exact(xs: List[float], ys: List[float]) -> bool:
    """y = a + b·x 确定性线性变换（换单位、比例 ↔ 百分数）：≥99% 的行残差
    ≤ 1e-4 × std(y)（容忍显示精度舍入）。"""
    n = len(xs)
    mx, my = _mean(xs), _mean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx == 0:
        return False
    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
    a = my - b * mx
    tol = max(1e-9, 1e-4 * _std(ys))
    ok = sum(1 for x, y in zip(xs, ys) if abs(y - (a + b * x)) <= tol)
    return ok >= 0.99 * n


def _derived_duplicates(records: list, cols: List[str],
                        prefer: Optional[str] = None,
                        max_rows: int = 20000) -> Tuple[List[Dict], set]:
    """近似重复 / 确定性派生列对（原值 vs 清洗值、元 vs 万元、比例 vs 百分数）。

    判定：配对行上 |Pearson| ≥ 0.999 且 |Spearman| ≥ 0.999；或取值一一映射
    （单调变换，Spearman ≥ 0.999）。relation：identical（配对行取值相同，常见于
    清洗列只把错误值置空）/ linear（确定性线性变换）/ one_to_one（一一映射的
    非线性变换）/ monotone（秩完全一致，|ρ| ≥ 0.9999：log 等单调变换或两条累计序列）/
    near_linear（仅相关极高，不是确定性变换）。
    返回 (pairs, drop)：确定性派生（前三种）的一方进 drop，不再参与相关类与单列
    洞察；monotone / near_linear 只跳过这一对的相关类洞察。保留哪一列：prefer（显式
    --value-col）> 列名带 clean / 清洗 等字样的 > 先出现的。"""
    from stats_util import _avg_ranks
    step = len(records) // max_rows + 1
    recs = records[::step] if step > 1 else records
    pairs: List[Dict] = []
    drop: set = set()

    def keep_first(a: str, b: str) -> bool:
        if prefer in (a, b):
            return prefer == a
        ha = any(h in a.lower() for h in _CLEAN_HINTS)
        hb = any(h in b.lower() for h in _CLEAN_HINTS)
        if ha != hb:
            return ha
        return True

    for i in range(len(cols)):
        for j in range(i + 1, len(cols)):
            a, b = cols[i], cols[j]
            if a in drop or b in drop:
                continue
            xs, ys = _paired_values(recs, a, b)
            if len(xs) < 10:
                continue
            r = _pearson(xs, ys)
            if r is None:
                continue
            rho = _pearson(_avg_ranks(xs), _avg_ranks(ys)) or 0.0
            if abs(rho) < 0.999:
                continue
            if abs(r) < 0.999 and abs(rho) < 0.9999 and not _is_bijection(xs, ys):
                continue
            if all(abs(x - y) <= 1e-9 * max(1.0, abs(x)) for x, y in zip(xs, ys)):
                rel = 'identical'
            elif _linear_exact(xs, ys):
                rel = 'linear'
            elif _is_bijection(xs, ys):
                rel = 'one_to_one'
            elif abs(r) >= 0.999:
                rel = 'near_linear'
            else:
                # 秩完全一致但不线性：log / 平方这类单调变换，也可能是两条累计序列，
                # 只跳过这一对的相关类洞察，不删列
                rel = 'monotone'
            exact = rel in ('identical', 'linear', 'one_to_one')
            kept, other = (a, b) if keep_first(a, b) else (b, a)
            if exact:
                drop.add(other)
            pairs.append({'col_a': a, 'col_b': b, 'pearson_r': round(r, 6),
                          'spearman_rho': round(rho, 6), 'n_pairs': len(xs),
                          'relation': rel, 'deterministic': exact,
                          'kept': kept, 'dropped': other if exact else None})
    return pairs, drop


# RFM / cohort 留存只认"人 / 客户"这类会反复回来的主体；订单号、合同号、机构名不算
_USER_ID_WORDS = ['user', 'customer', 'member', 'uid', 'client', 'buyer',
                  'consumer', 'subscriber', 'player', 'patient', 'account',
                  '用户', '客户', '会员', '顾客', '买家', '消费者', '账号', '玩家', '患者']
_NOT_USER_WORDS = ['order', 'invoice', 'contract', 'txn', 'transaction',
                   '订单', '发票', '合同', '流水']


def _customer_id(records: list, categorical: List[str], id_col: Optional[str],
               date_col: str, period: str) -> Tuple[Optional[str], str]:
    """返回 (可用于 RFM / cohort 的用户 ID 列, 原因)。

    可信 = 显式 --id-col，或列名命中用户 / 客户词（不含订单 / 合同等）；
    高基数兜底推断出来的列（机构名、合同方、商品名）不算。再要求 ID 确实重复出现：
    在 ≥2 个不同期出现过的 ID ≥5 个且占 ≥5%，否则留存曲线只是"每个 ID 只来一次"。"""
    if id_col:
        cand, how = id_col, '显式 --id-col'
    else:
        hits = [c for c in _name_hits(categorical, _USER_ID_WORDS)
                if not _name_hits([c], _NOT_USER_WORDS)]
        if not hits:
            return None, ('没有可信的用户 / 客户 ID 列（列名需含 user / customer / member / '
                          '用户 / 客户 / 会员 等），RFM 分群与 cohort 留存已跳过；确有用户 ID 请用 --id-col 指定')
        cand, how = hits[0], f'列名推断（{hits[0]}）'
    seen: Dict[str, set] = defaultdict(set)
    for r in records:
        k = r.get(cand)
        d = _parse_col_date(records, date_col, r.get(date_col))
        if k in (None, '') or d is None:
            continue
        seen[str(k)].add(_period_key(d, period))
    if not seen:
        return None, f'{cand} 没有可用取值，RFM 分群与 cohort 留存已跳过'
    rep = sum(1 for s in seen.values() if len(s) >= 2)
    if rep < 5 or rep / len(seen) < 0.05:
        return None, (f'{cand}（{how}）中只有 {rep}/{len(seen)} 个 ID 在两个以上的期出现，'
                      '不是会反复回访的用户，RFM 分群与 cohort 留存已跳过')
    return cand, how


_TOTAL_WORDS = ('合计', '总计', '小计', 'total', 'sum', 'all')


def _detect_melted_xs(records: list, schema: dict, value_col: Optional[str],
                      group_col: Optional[str], numeric: List[str],
                      forced: bool) -> Optional[Dict]:
    """识别"截面宽表 melt 出来的长表"：实体列 × 类别列 组合唯一且基本铺满网格、
    一个非负可加数值列、没有时间列、各类别量级差很多（最大 / 最小类别合计 ≥10 倍，
    或有类别合计为 0）。forced（--cross-section）时放宽铺满率、不要求量级差。
    评测表（模型 × case × 分数）分数可比、量级差小，不会被误判。"""
    vc = value_col or (numeric[0] if len(numeric) == 1 else None)
    if not vc:
        return None
    vals = _numeric_values(records, vc)
    if len(vals) < 20 or min(vals) < 0 or _looks_like_rate(vc, vals):
        return None
    n = len(records)
    others = [c['name'] for c in schema['columns'] if c['name'] != vc]
    uniq = {c: len({str(r.get(c, '')) for r in records}) for c in others}
    best = None
    for i, a in enumerate(others):
        for b in others[i + 1:]:
            na, nb = uniq[a], uniq[b]
            min_fill = 0.5 if forced else 0.9
            if min(na, nb) < 3 or na * nb < n or n / (na * nb) < min_fill:
                continue
            combos = {(str(r.get(a, '')), str(r.get(b, ''))) for r in records}
            if len(combos) != n:
                continue
            fill = n / (na * nb)
            if best is None or fill > best[2]:
                best = (a, b, fill)
    if not best:
        return None
    a, b, fill = best
    # 类别列：显式 --group-col 且取值少的那列优先；否则取值少的一列是类别
    if uniq[a] == uniq[b]:
        var = group_col if group_col in (a, b) else b
    else:
        var = a if uniq[a] < uniq[b] else b
    ent = b if var == a else a
    if uniq[ent] < 5 or uniq[var] > 60:
        return None
    tot: Dict[str, float] = defaultdict(float)
    for r in records:
        x = _to_float(r.get(vc))
        if x is not None:
            tot[str(r.get(var, ''))] += x
    pos = [t for t in tot.values() if t > 0]
    spread = (max(pos) / min(pos)) if pos else 0
    if not forced and not (spread >= 10 or len(pos) < len(tot)):
        return None
    return {'mode': 'melted', 'entity_col': ent, 'var_col': var, 'value_col': vc,
            'n_entities': uniq[ent], 'n_vars': uniq[var], 'fill': round(fill, 3),
            'category_total_spread': round(spread, 1) if spread else None}


def _pivot_wide(records: list, ent: str, var: str, val: str
                ) -> Tuple[List[Dict], List[str]]:
    """长表 → 宽表（一行一个实体），类别列按总量降序。"""
    rows: Dict[str, Dict[str, Any]] = {}
    tot: Dict[str, float] = defaultdict(float)
    for r in records:
        e, v, x = str(r.get(ent, '')), str(r.get(var, '')), _to_float(r.get(val))
        if x is None:
            continue
        row = rows.setdefault(e, {ent: e})
        row[v] = row.get(v, 0.0) + x
        tot[v] += x
    cols = sorted(tot, key=lambda k: -tot[k])
    return list(rows.values()), cols


def _wide_layout(wide: List[Dict], schema_numeric: List[str],
                 categorical: List[str]) -> Tuple[Optional[str], List[str]]:
    """宽表的实体列与类别列：实体列 = 逐行唯一的非数值列（没有就第一列）；
    类别列 = 数值列去掉合计 / 比率列。"""
    if not wide:
        return None, []
    n = len(wide)
    ent = next((c for c in categorical
                if len({str(r.get(c, '')) for r in wide}) >= 0.98 * n), None)
    if ent is None:
        ent = next(iter(wide[0].keys()))
    var_cols = [c for c in schema_numeric if c != ent
                and str(c).strip().lower() not in _TOTAL_WORDS
                and not _looks_like_rate(c, _numeric_values(wide, c))]
    return ent, var_cols


def detect_scale_composition(rows: list, scale_col: str, var: str,
                             share_col: str) -> Optional[Dict]:
    """截面宽表的"规模 × 构成"：实体规模（行合计）与某类别占比的 Spearman 秩相关。
    回答"大实体是不是某类占比更高"，比两两计数相关（大实体各项都多）有信息量。
    阈值 |ρ| ≥ 0.25 且 p < 0.05；significance = min(|ρ| × 1.4, 1)，impact = 规模
    最大 / 最小四分位组平均占比之差（百分点）/ 20。"""
    from stats_util import _avg_ranks, pearson_p
    pts = [(_to_float(r.get(scale_col)), _to_float(r.get(share_col))) for r in rows]
    pts = [(s, x) for s, x in pts if s is not None and x is not None]
    if len(pts) < 12:
        return None
    rho = _pearson(_avg_ranks([p[0] for p in pts]), _avg_ranks([p[1] for p in pts]))
    _count_test('correlation')
    if rho is None or abs(rho) < 0.25:
        return None
    p_val = pearson_p(rho, len(pts))
    if p_val >= 0.05:
        return None
    srt = sorted(pts, key=lambda p: p[0])
    q = max(len(srt) // 4, 1)
    lo_mean, hi_mean = _mean([x for _, x in srt[:q]]), _mean([x for _, x in srt[-q:]])
    gap = hi_mean - lo_mean
    trend = '越高' if rho > 0 else '越低'
    summary = (f'规模越大的实体 {var} 占比{trend}（{scale_col} 与 {share_col} 的 Spearman '
               f'ρ={rho:+.3f}，n={len(pts)}，p{"" if p_val < 1e-4 else "="}{_fmt_p(p_val)}）：'
               f'规模最大的 1/4 实体平均占比 {hi_mean:.1f}%，最小的 1/4 为 {lo_mean:.1f}%'
               f'（差 {gap:+.1f} 个百分点）')
    return _mk(
        'compound', 'correlation', min(abs(rho) * 1.4, 1.0), min(abs(gap) / 20, 1.0),
        {'col_a': scale_col, 'col_b': share_col, 'xs_basis': 'scale_vs_share'},
        summary,
        {'spearman_rho': round(rho, 4), 'p_value': p_val, 'n_pairs': len(pts),
         'top_quartile_mean_share_pct': round(hi_mean, 2),
         'bottom_quartile_mean_share_pct': round(lo_mean, 2),
         'quartile_gap_pp': round(gap, 2), 'quartile_size': q},
        {'chart': 'scatter', 'cols': [scale_col, share_col],
         'note': '横轴规模（行合计，可取对数）、纵轴该类占比；或按规模四分位画构成堆叠柱'
                 '（chart_data.py composition --by-scale 4）'})


# 截面宽表 melt 成长表后，这些洞察在"所有类别混在一起的数值列"上算，
# 只是在重复"各类别量级不同"（THEFT 几百、INTIMIDATION 个位数）
_XS_SUPPRESS = {'distribution_shift', 'group_diff', 'skewness', 'kurtosis',
                'outlier', 'bimodality', 'cross_cell'}
def _xs_scale_factor(ev: Dict) -> float:
    """截面计数相关的降权系数：按占比口径 share_based_r 判断"同高"有多少是规模效应。
    |share_r| < 0.3 → 0.35（几乎全是规模效应）；闭合效应 → 0.5；同号且 > 0.5 → 1；其余 0.75。"""
    sr = ev.get('share_based_r')
    if sr is None:
        return 1.0
    if ev.get('scale_effect') == 'closure':
        return 0.5
    if abs(sr) < 0.3:
        return 0.35
    if abs(sr) > 0.5 and sr * ev.get('pearson_r', 0) > 0:
        return 1.0
    return 0.75


def detect_scale_overview(rows: list, var_cols: List[str], scale_col: str,
                          comp: List[Dict]) -> Optional[Dict]:
    """截面宽表的规模效应总览：类别两两计数相关有多少对很高、换成占比口径后还剩多少，
    以及构成随规模变化最明显的类别（comp = 规模 × 构成的 Spearman 结果）。
    significance = 高相关对中占比口径 |r| < 0.3 的比例；impact = 计数相关中位数。"""
    raw, share = [], []
    for i in range(len(var_cols)):
        for j in range(i + 1, len(var_cols)):
            a, b = var_cols[i], var_cols[j]
            xs, ys = _paired_values(rows, a, b)
            r = _pearson(xs, ys) if len(xs) >= 10 else None
            if r is None:
                continue
            sh = _share_based_pearson(rows, a, b, var_cols)
            raw.append(r)
            share.append(sh['share_based_r'] if sh else None)
    if len(raw) < 3:
        return None
    from stats_util import median
    high = [(r, sr) for r, sr in zip(raw, share) if r > 0.5 and sr is not None]
    if len(high) < max(3, 0.3 * len(raw)):
        return None
    dom = sum(1 for _, sr in high if abs(sr) < 0.3)
    med_r = median(raw)
    med_sr = median([abs(sr) for _, sr in high])
    frac = dom / len(high)
    moves = sorted(comp, key=lambda c: -abs(c['rho']))[:3]
    mv = ('；构成随规模变化：' + '、'.join(
        f"{c['var']} 占比 ρ={c['rho']:+.2f}（规模最大 1/4 的平均 {c['hi']:.1f}% vs 最小 1/4 的 "
        f"{c['lo']:.1f}%）" for c in moves)) if moves else ''
    summary = (f'{len(var_cols)} 个类别两两计数相关中 {len(high)}/{len(raw)} 对 r>0.5'
               f'（全部对的中位 r={med_r:+.2f}），换成占比口径后其中 {dom} 对 |r|<0.3'
               f'（中位 |r|={med_sr:.2f}）：各类"同高"主要是规模效应——大实体各类都多，'
               '不是类别之间的联动' + mv
               + ('' if moves else '；各类别占比与规模的秩相关都 <0.25，构成基本不随规模变化'))
    return _mk(
        'compound', 'correlation', frac, max(min(med_r, 1.0), 0.0),
        {'col_a': scale_col, 'col_b': '全部类别', 'xs_basis': 'scale_overview'},
        summary,
        {'n_pairs_total': len(raw), 'n_pairs_r_gt_0_5': len(high),
         'n_scale_dominant': dom, 'median_r': round(med_r, 4),
         'median_abs_share_r_high': round(med_sr, 4),
         'scale_vs_share': [{'var': c['var'], 'spearman_rho': round(c['rho'], 4),
                             'top_quartile_mean_share_pct': round(c['hi'], 2),
                             'bottom_quartile_mean_share_pct': round(c['lo'], 2)}
                            for c in comp]},
        {'chart': 'bar', 'note': '按规模四分位画各类构成的堆叠柱（chart_data.py composition '
                                 '--by-scale 4）；或计数相关 vs 占比口径相关的对照热力图'})


def _xs_wide_insights(wide: List[Dict], ent: str, var_cols: List[str]
                      ) -> List[Dict]:
    """在宽表（一行一个实体）上算截面主线：规模分布、类别两两相关（带占比口径，
    规模效应主导的降权）、spearman_gap、规模 × 构成。"""
    out: List[Dict] = []
    if len(wide) < 10 or len(var_cols) < 2:
        return out
    scale_name = '合计'
    while scale_name in var_cols:
        scale_name += '_'
    rows = []
    for r in wide:
        row = {ent: r.get(ent)}
        parts = [(c, _to_float(r.get(c))) for c in var_cols]
        tot = sum(v for _, v in parts if v is not None)
        for c, v in parts:
            row[c] = v
            row[f'{c} 占比'] = (v / tot * 100) if (v is not None and tot > 0) else None
        row[scale_name] = tot
        rows.append(row)

    def tag(ins, basis):
        if ins:
            ins['scope']['xs_basis'] = basis
            ins['scope']['entity_col'] = ent
            ins['scope']['source'] = 'wide'
            out.append(ins)
        return ins

    # 规模（行合计）的分布：集中 / 离群实体
    tag(detect_skewness(rows, scale_name), 'entity_total')
    tag(detect_outlier(rows, scale_name), 'entity_total')
    # 类别两两：计数相关（附占比口径），规模效应主导的降权
    for i in range(len(var_cols)):
        for j in range(i + 1, len(var_cols)):
            a, b = var_cols[i], var_cols[j]
            ins = detect_correlation(rows, a, b, var_cols)
            if ins:
                f = _xs_scale_factor(ins['evidence'])
                if f < 1:
                    ev = ins['evidence']
                    ev['significance'] = round(ev['significance'] * f, 4)
                    ev['xs_downweight'] = f
                    ins['score'] = _score(ev['significance'], ev['impact'])
                tag(ins, 'count')
            tag(detect_spearman_gap(rows, a, b, ent), 'count')
    # 规模 × 构成：每个类别的占比与规模
    for c in var_cols:
        tag(detect_scale_composition(rows, scale_name, c, f'{c} 占比'), 'scale_vs_share')
    # 规模效应总览（含不显著的构成变化，供"构成基本不随规模变化"这类结论）
    from stats_util import _avg_ranks
    comp = []
    for c in var_cols:
        pts = [(r[scale_name], r[f'{c} 占比']) for r in rows
               if r.get(f'{c} 占比') is not None]
        if len(pts) < 12:
            continue
        rho = _pearson(_avg_ranks([p[0] for p in pts]), _avg_ranks([p[1] for p in pts]))
        if rho is None:
            continue
        srt = sorted(pts, key=lambda p: p[0])
        q = max(len(srt) // 4, 1)
        comp.append({'var': c, 'rho': rho, 'hi': _mean([x for _, x in srt[-q:]]),
                     'lo': _mean([x for _, x in srt[:q]])})
    sig_comp = [c for c in comp if abs(c['rho']) >= 0.25]
    ov = detect_scale_overview(rows, var_cols, scale_name, sig_comp)
    if ov:
        ov['evidence']['scale_vs_share'] = [
            {'var': c['var'], 'spearman_rho': round(c['rho'], 4),
             'top_quartile_mean_share_pct': round(c['hi'], 2),
             'bottom_quartile_mean_share_pct': round(c['lo'], 2)} for c in comp]
    tag(ov, 'scale_overview')
    return out


_RUNTIME_WARNINGS: List[str] = []


def _warn_once(msg: str):
    if msg not in _RUNTIME_WARNINGS:
        _RUNTIME_WARNINGS.append(msg)


def _wrap_detector(fn):
    def wrapped(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except Exception as e:  # noqa: BLE001 — 洞察检测失败只降级不中断
            _RUNTIME_WARNINGS.append(
                f'{fn.__name__} 执行异常已跳过：{type(e).__name__}: {e}')
            return None
    wrapped.__name__ = fn.__name__
    wrapped.__doc__ = fn.__doc__
    return wrapped


for _name in [n for n in list(globals()) if n.startswith('detect_')]:
    if callable(globals()[_name]):
        globals()[_name] = _wrap_detector(globals()[_name])


_MODULES = {'core', 'business', 'finance', 'hr', 'forecast', 'eval',
            'ledger', 'procurement', 'panel'}

_DETECTOR_NAMES = {
    # core
    'dominance', 'top2', 'outlier', 'temporal_outlier',
    'trend', 'skewness', 'kurtosis', 'evenness',
    'correlation', 'temporal_correlation', 'spearman_gap',
    'group_diff', 'cross_cell',
    'changepoint', 'period_compare', 'streak', 'rank_shift',
    'distribution_shift', 'pareto', 'bimodality', 'calendar_pattern',
    # business
    'contribution', 'mix_effect', 'root_cause', 'simpson', 'rfm_segment',
    'funnel', 'cohort_retention',
    # finance
    'drawdown', 'volatility_regime', 'risk_ratio',
    # hr
    'survival', 'stratified_benchmark',
    # forecast
    'forecast', 'lead_lag',
    # eval
    'model_gap', 'version_regression', 'dimension_weakness', 'hard_case',
    'rater_disagreement', 'unstable_case', 'cost_quality', 'rare_class',
    # ledger（个人账单）
    'recurring_charge', 'duplicate_charge', 'cashflow_health',
    'spending_anomaly', 'category_structure',
    # procurement（采购审计）
    'benford_deviation', 'split_order', 'price_dispersion',
    'duplicate_payment', 'overdue_payables', 'period_end_spike',
    # panel（实体 × 时间）
    'panel_ranking', 'panel_crossing', 'panel_growth', 'panel_peak',
    'panel_shock',
}


def extract_insights(records: list,
                     value_col: Optional[str] = None,
                     group_col: Optional[str] = None,
                     date_col: Optional[str] = None,
                     value_cols_multi: Optional[List[str]] = None,
                     subtypes: Optional[set] = None,
                     period: Optional[str] = None,
                     modules: Optional[set] = None,
                     id_col: Optional[str] = None,
                     stage_col: Optional[str] = None,
                     stages: Optional[List[str]] = None,
                     level_col: Optional[str] = None,
                     start_col: Optional[str] = None,
                     end_col: Optional[str] = None,
                     duration_col: Optional[str] = None,
                     event_col: Optional[str] = None,
                     bench_col: Optional[str] = None,
                     dim_cols: Optional[List[str]] = None,
                     horizon: int = 6,
                     model_col: Optional[str] = None,
                     case_col: Optional[str] = None,
                     pass_col: Optional[str] = None,
                     rater_col: Optional[str] = None,
                     label_col: Optional[str] = None,
                     confidence_col: Optional[str] = None,
                     cost_col: Optional[str] = None,
                     baseline: Optional[str] = None,
                     target: Optional[str] = None,
                     dim_score_cols: Optional[List[str]] = None,
                     merchant_col: Optional[str] = None,
                     direction_col: Optional[str] = None,
                     category_col: Optional[str] = None,
                     pay_method_col: Optional[str] = None,
                     status_col: Optional[str] = None,
                     category_dict: Optional[str] = None,
                     threshold: Optional[float] = None,
                     item_col: Optional[str] = None,
                     price_col: Optional[str] = None,
                     qty_col: Optional[str] = None,
                     ref_col: Optional[str] = None,
                     invoice_date_col: Optional[str] = None,
                     paid_date_col: Optional[str] = None,
                     due_col: Optional[str] = None,
                     cross_section: Optional[bool] = None,
                     wide_records: Optional[list] = None) -> List[Dict]:
    """按 modules 调度 detector，返回所有触发的 insight（未排序）。

    cross_section：None = 自动识别"截面宽表 melt 出的长表"（实体 × 类别 × 数量），
    True = 按截面处理（--cross-section），False = 关闭识别。wide_records：对应的
    宽表记录（--wide-file）；不给时由长表透视得到。截面模式下，混合各类别算出的
    分布 / 离群 / 组间差异类洞察被抑制（只是在重复"各类别量级不同"），改在宽表上
    产出规模分布、类别两两相关（带占比口径，规模效应主导的降权）、规模 × 构成。
    运行级说明（派生重复列、截面模式、cohort 跳过原因）写进 _RUN_META['notes']。

    modules 缺省 {'core'}——只跑自动档；场景档 / 预测档由第二步规划
    按场景检测结果显式附加，禁止无差别全开。
    列角色未显式给定时按列名词典 + 形态推断，推断失败的检测自动跳过。
    """
    if not records:
        return []
    del _RUNTIME_WARNINGS[:]
    _TEST_COUNTS.clear()
    _RUN_META.clear()
    modules = {m for m in (modules or {'core'}) if m in _MODULES}
    schema = get_schema(records)
    numeric_cols, categorical_cols, date_cols = _classify_cols(records, schema)

    want = (lambda name: subtypes is None or name in subtypes)
    value_cols = [value_col] if value_col else numeric_cols
    # 分组列候选：排除 ID 形态列（高基数 / 唯一率高），2~50 个取值才是有效分组
    if group_col:
        group_cols = [group_col]
    else:
        col_meta = {c['name']: c for c in schema['columns']}
        n_rows = max(schema['total_rows'], 1)
        group_cols = [
            c for c in categorical_cols
            if 2 <= col_meta.get(c, {}).get('unique', 0) <= 50
            and col_meta.get(c, {}).get('unique', 0) / n_rows <= 0.5
        ][:2]
    chosen_date = date_col or (date_cols[0] if date_cols else None)
    # 数值编码的日期列（20240115 / unix 秒）不是业务指标：
    # 未显式指定 value_col 时把它从指标候选里剔除，避免对日期算偏度/峰度霸榜
    if not value_col and chosen_date:
        value_cols = [v for v in value_cols if v != chosen_date]
    if period is None:
        period = infer_period(records, chosen_date)
    else:
        # 整数年份列显式要求按 M / Q / W / D 聚合：改回 Y（与 data_timeseries 一致）
        period, _pw = coerce_year_period(records, chosen_date, period)
        if _pw:
            _warn_once(_pw)
    notes: List[str] = []
    _RUN_META['notes'] = notes

    # 派生重复列（原值 vs 清洗值、换单位）：相关恒为 1，不是洞察；确定性派生的一方
    # 也不再单独产出偏度 / 离群等单列洞察（否则同一件事说两遍）
    dup_pairs, dup_drop = [], set()
    if 'core' in modules:
        dup_src = [c for c in numeric_cols if c != chosen_date]
        if len(dup_src) >= 2:
            dup_pairs, dup_drop = _derived_duplicates(records, dup_src, prefer=value_col)
    dup_skip = {frozenset((d['col_a'], d['col_b'])) for d in dup_pairs}
    if dup_pairs:
        _RUN_META['derived_duplicates'] = dup_pairs
        _rel = {'identical': '配对行取值相同', 'linear': '确定性线性变换',
                'one_to_one': '取值一一映射', 'monotone': '秩完全一致的单调变换',
                'near_linear': '相关 ≥0.999'}
        notes.append('以下列对视为重复 / 派生列，不输出它们之间的相关类洞察：'
                     + '；'.join(f"{d['col_a']} ↔ {d['col_b']}（{_rel[d['relation']]}，"
                                f"r={d['pearson_r']:+.4f}"
                                + (f"，只保留 {d['kept']}" if d['dropped'] else '') + '）'
                                for d in dup_pairs))
        if not value_col:
            value_cols = [v for v in value_cols if v not in dup_drop]

    # 面板（实体 × 时间）：分布 / 离群 / 集中度 / 相关类洞察只在最新一期截面上算，
    # 把 65 年的值混成一个分布（偏度 +5.6、375 个"离群点"）没有意义
    panel = _panel_shape(records, schema, date_cols) if chosen_date else None
    xs_records, as_of = records, None
    if panel and panel['time_col'] == chosen_date:
        keyed = [(_period_key(d, period), r) for d, r in
                 ((_parse_col_date(records, chosen_date, r.get(chosen_date)), r) for r in records) if d]
        if keyed:
            as_of = max(k for k, _ in keyed)
            xs_records = [r for k, r in keyed if k == as_of]
            _warn_once(f'面板数据（{panel["entity_col"]} × {chosen_date}）：分布、离群、'
                       f'集中度、相关类洞察只在最新一期 {as_of} 的截面上计算；'
                       '排名 / 增长 / 峰值 / 超越请用 --modules panel')
        st = detect_structure(records, schema, date_cols)
        cands = st.get('aggregate_candidates', [])
        highs = [c['value'] for c in cands if c['confidence'] == 'high']
        mediums = [c['value'] for c in cands if c['confidence'] != 'high']
        if highs:
            ex = '、'.join((highs + mediums)[:4])
            _warn_once(f"{st['entity_col']} 列疑似含 {len(cands)} 个汇总行（{ex}…），"
                       '排名、求和、占比、分布类洞察会被重复计算污染；'
                       '先用 data_import.py split 拆出明细文件再跑')
        elif mediums:
            _warn_once(f"{st['entity_col']} 列有 {len(mediums)} 个名称像区域 / 分组的实体"
                       f"（{'、'.join(mediums[:4])}），确认它们是明细而不是汇总行")
    inferred = _infer_cols(records, schema, numeric_cols, categorical_cols,
                           date_cols)

    # 截面宽表（实体 × 类别）：melt 出的长表自动识别，或 --cross-section / --wide-file 声明
    xs: Optional[Dict] = None
    if 'core' in modules and cross_section is not False:
        if chosen_date or as_of:
            if cross_section or wide_records is not None:
                _warn_once('--cross-section / --wide-file 只用于没有时间列的截面数据；'
                           '本数据有时间列，已按时序 / 面板处理')
        else:
            xs = _detect_melted_xs(records, schema, value_col, group_col,
                                   [c for c in numeric_cols if c not in dup_drop],
                                   bool(cross_section or wide_records is not None))
            if xs is None and wide_records is not None:
                xs = {'mode': 'wide_file'}
            elif xs is None and cross_section and len(numeric_cols) >= 3:
                xs = {'mode': 'wide_input'}
            elif xs is None and cross_section:
                _warn_once('--cross-section：没有识别出"实体 × 类别 × 数值"的长表，也不是'
                           '≥3 个数值列的宽表；用 --wide-file 指定宽表')
    xs_wide: List[Dict] = []
    if xs:
        if wide_records is not None:
            w_schema = get_schema(wide_records)
            w_num, w_cat, _ = _classify_cols(wide_records, w_schema)
            ent, var_cols = _wide_layout(wide_records, w_num, w_cat)
            if xs.get('entity_col') in (wide_records[0] if wide_records else {}):
                ent = xs['entity_col']
            wide, xs['wide_source'] = wide_records, 'wide_file'
        elif xs['mode'] == 'melted':
            wide, var_cols = _pivot_wide(records, xs['entity_col'], xs['var_col'],
                                         xs['value_col'])
            ent, xs['wide_source'] = xs['entity_col'], 'pivot'
        else:
            ent, var_cols = _wide_layout(records, numeric_cols, categorical_cols)
            var_cols = [c for c in var_cols if c not in dup_drop]
            wide, xs['wide_source'] = records, 'input'
        xs.update(entity_col=ent, wide_var_cols=var_cols, n_wide_rows=len(wide))
        xs_wide = _xs_wide_insights(wide, ent, var_cols) if ent else []

    insights: List[Dict] = []

    def _push(ins: Optional[Dict]):
        if ins:
            insights.append(ins)

    def _push_xs(ins: Optional[Dict]):
        # 截面洞察标注所属期，避免被读成全期结论
        if ins and as_of:
            ins['scope']['as_of'] = as_of
            ins['summary'] = f'（{as_of} 期截面）' + ins['summary']
        _push(ins)

    ts_value_cols = [v for v in value_cols if v != chosen_date]

    if 'core' in modules:
        # Point: Dominance / Top-2（需要 value + group）
        for v in value_cols:
            for g in group_cols:
                if want('dominance'):
                    _push_xs(detect_dominance(xs_records, v, g))
                if want('top2'):
                    _push_xs(detect_top2(xs_records, v, g))

        # Point: Outlier（截面）
        if want('outlier'):
            for v in value_cols:
                _push_xs(detect_outlier(xs_records, v))

        # Point: Temporal Outlier（季节调整残差）
        if want('temporal_outlier') and chosen_date:
            for v in ts_value_cols:
                _push(detect_temporal_outlier(records, chosen_date, v, period))

        # Shape: Trend（Theil-Sen）
        if want('trend') and chosen_date:
            for v in ts_value_cols:
                _push(detect_trend(records, chosen_date, v, period))

        # Shape: Skewness / Kurtosis
        for v in value_cols:
            if want('skewness'):
                _push_xs(detect_skewness(xs_records, v))
            if want('kurtosis'):
                _push_xs(detect_kurtosis(xs_records, v))
            if want('bimodality'):
                _push_xs(detect_bimodality(
                    xs_records, v, list(dict.fromkeys(group_cols + categorical_cols))[:6]))

        # Shape: 日历效应（日级明细才会触发；面板 / 月度表自动跳过）
        # 未指定指标时按记录数（订单量 / 事件数）测：对客单价这类非可加指标按天求和没有意义
        if want('calendar_pattern') and chosen_date and not as_of:
            _push(detect_calendar_pattern(records, chosen_date, value_col,
                                          date_cols))

        # Shape: Evenness
        if want('evenness'):
            for v in value_cols:
                for g in group_cols:
                    _push_xs(detect_evenness(xs_records, v, g))

        # Compound: Correlation / Spearman gap（数值列两两）
        # OHLC 同价格四口径互相关是废话，成对跳过
        ohlc_like = set(_name_hits(numeric_cols, _SCENE_WORDS['ohlc']))
        candidates = [c for c in numeric_cols
                      if c != chosen_date and c not in dup_drop]
        # 宽表输入且按截面处理时，类别两两相关在 _xs_wide_insights 里算（带规模效应降权）
        if xs and xs['mode'] == 'wide_input':
            candidates = []
        # 截面宽表（≥3 个数值列）：全部数值列作为实体"规模"，让 correlation
        # 顺带算占比口径，区分"真联动"和"大实体各项都多"（比率列 / 负值列的
        # 过滤在 _share_based_pearson 里做）
        scale_cols = candidates if len(candidates) >= 3 else None
        # 离群实体名单用实体列标注：显式 --id-col > 面板实体列 > 推断的 id 列
        # > 逐行唯一的分类列（数值型 id 列在 schema 里没有 unique，_infer_cols 认不出）
        entity_label = (id_col or (panel or {}).get('entity_col')
                        or inferred['id'])
        if not entity_label and len(xs_records) >= 15:
            for c in categorical_cols:
                vals = [str(r.get(c, '')) for r in xs_records]
                if len(set(vals)) >= 0.98 * len(vals):
                    entity_label = c
                    break
        for i in range(len(candidates)):
            for j in range(i + 1, len(candidates)):
                if candidates[i] in ohlc_like and candidates[j] in ohlc_like:
                    continue
                if frozenset((candidates[i], candidates[j])) in dup_skip:
                    continue
                if want('correlation'):
                    _push_xs(detect_correlation(xs_records, candidates[i],
                                                candidates[j], scale_cols))
                if want('spearman_gap'):
                    _push_xs(detect_spearman_gap(xs_records, candidates[i],
                                                 candidates[j], entity_label))

        # Compound: Temporal Correlation
        if want('temporal_correlation') and chosen_date:
            cols = (value_cols_multi
                    or [c for c in numeric_cols
                        if c != chosen_date and c not in dup_drop])
            if not value_cols_multi and len(ohlc_like) >= 2:
                keep_price = next(
                    (c for c in cols if c in ohlc_like
                     and ('close' in c.lower() or '收盘' in c)), None)
                cols = [c for c in cols
                        if c not in ohlc_like or c == keep_price]
            if len(cols) >= 2:
                _push(detect_temporal_correlation(records, chosen_date,
                                                  cols, period))

        # Compound: Group diff / Cross cell
        if want('group_diff'):
            for v in value_cols:
                for g in group_cols:
                    _push_xs(detect_group_diff(xs_records, v, g))
        if want('cross_cell'):
            # 优先用有效分组列（用户指定或过滤过 ID/高基数的候选）；
            # 直接取前两个 categorical 可能落在订单号 × 备注文本上做卡方
            cc_cols = list(dict.fromkeys(
                group_cols + [c for c in categorical_cols
                              if c not in group_cols]))[:2]
            if len(cc_cols) >= 2:
                _push_xs(detect_cross_cell(xs_records, cc_cols[0], cc_cols[1]))

        # Change: 时序结构
        if chosen_date:
            for v in ts_value_cols:
                if want('changepoint'):
                    _push(detect_changepoint(records, chosen_date, v, period))
                if want('period_compare'):
                    _push(detect_period_compare(records, chosen_date, v,
                                                period))
                if want('streak'):
                    _push(detect_streak(records, chosen_date, v, period))
            # 面板数据前后半段各混着所有实体，分布"漂移"只是实体构成的差异
            if want('distribution_shift') and not as_of:
                for v in ts_value_cols:
                    _push(detect_distribution_shift(records, v,
                                                    date_col=chosen_date))
            if want('rank_shift'):
                for v in value_cols:
                    for g in group_cols:
                        _push(detect_rank_shift(records, v, g, chosen_date,
                                                period))
        elif want('distribution_shift') and group_cols:
            for v in value_cols:
                _push(detect_distribution_shift(records, v,
                                                group_col=group_cols[0]))

        # Change: Pareto（实体 ID 列也是合法分组——"前 20% 客户贡献 80%"）
        if want('pareto'):
            pareto_groups = list(dict.fromkeys(
                group_cols + ([inferred['id']] if inferred['id'] else [])))
            for v in value_cols:
                for g in pareto_groups:
                    _push_xs(detect_pareto(xs_records, v, g))

        if xs:
            suppressed: Dict[str, int] = defaultdict(int)
            if xs['mode'] != 'wide_input':
                kept = []
                for ins in insights:
                    if ins['subtype'] in _XS_SUPPRESS:
                        suppressed[ins['subtype']] += 1
                    else:
                        kept.append(ins)
                insights[:] = kept
            for ins in xs_wide:
                if want(ins['subtype']):
                    _push(ins)
            xs['suppressed'] = dict(suppressed)
            xs['n_wide_insights'] = len(xs_wide)
            _RUN_META['cross_section'] = xs
            if xs['mode'] == 'melted':
                head = (f"识别为截面宽表 melt 出的长表（{xs['entity_col']} {xs['n_entities']} 个 × "
                        f"{xs['var_col']} {xs['n_vars']} 个，数值列 {xs['value_col']}）")
            elif xs['mode'] == 'wide_file':
                head = '按截面数据处理（--wide-file 提供宽表）'
            else:
                head = '按截面宽表处理（--cross-section）'
            notes.append(head + '：'
                         + (f"已抑制混合各类别算出的 {', '.join(sorted(suppressed))} 共 "
                            f"{sum(suppressed.values())} 条（只是在重复各类别量级不同）；"
                            if suppressed else '')
                         + f"在宽表（{len(var_cols)} 个类别列）上另算了规模分布、类别两两相关"
                           '（带占比口径，规模效应主导的降权）与规模 × 构成，scope.source = wide')

    if 'business' in modules:
        amount = value_col or inferred['amount']
        the_id = id_col or inferred['id']
        dims = dim_cols or ([group_col] if group_col else []) or inferred['dims']
        if amount and chosen_date and dims:
            if want('contribution'):
                _push(detect_contribution(records, amount, dims[0],
                                          chosen_date, period))
                _push(detect_contribution(records, amount, dims[0],
                                          chosen_date, period, full_span=True))
            if want('mix_effect'):
                _push(detect_mix_effect(records, amount, dims[0],
                                        chosen_date, period))
            if want('root_cause') and len(dims) >= 2:
                _push(detect_root_cause(records, amount, dims,
                                        chosen_date, period))
        if want('simpson') and dims:
            nums = [c for c in numeric_cols if c != chosen_date][:4]
            for i in range(len(nums)):
                for j in range(i + 1, len(nums)):
                    _push(detect_simpson(records, nums[i], nums[j], dims[0]))
        # RFM / cohort 留存只在有可信用户 ID（显式 --id-col 或列名命中用户 / 客户）且
        # ID 确实跨期重复出现时才算；订单号、合同号、高基数兜底推断的机构名都不算
        if chosen_date and (want('rfm_segment') or want('cohort_retention')):
            cid, why = _customer_id(records, categorical_cols, id_col, chosen_date, period)
            if cid:
                if want('rfm_segment') and amount:
                    _push(detect_rfm_segment(records, cid, chosen_date, amount))
                if want('cohort_retention'):
                    _push(detect_cohort_retention(records, cid, chosen_date, period))
            else:
                notes.append(why)
        the_stage = stage_col or inferred['stage']
        if want('funnel') and the_stage:
            _push(detect_funnel(records, the_stage, stages, the_id))

    if 'finance' in modules:
        price = value_col or inferred['price']
        bench = bench_col or inferred['bench']
        if price:
            # 年化频率由 finance_metrics 按日期间隔自动推断：
            # 月度净值若按默认日频年化，波动率 / Sharpe 会虚高 √(252/12)≈4.6 倍
            if want('drawdown'):
                _push(detect_drawdown(records, price, chosen_date, bench))
            if want('volatility_regime'):
                _push(detect_volatility_regime(records, price, chosen_date))
            if want('risk_ratio'):
                _push(detect_risk_ratio(records, price, chosen_date, bench))

    if 'hr' in modules:
        the_value = value_col or inferred['salary']
        the_level = level_col or inferred['level']
        the_start = start_col or inferred['start']
        the_end = end_col or inferred['end']
        if want('survival') and (duration_col or (the_start and the_end)):
            _push(detect_survival(records, the_start, the_end,
                                  duration_col, event_col))
        if want('stratified_benchmark') and the_value and group_cols:
            # 分层对标：value=指标列（显式给定或按场景推断）、stratum=层级列
            _push(detect_stratified_benchmark(records, the_value,
                                              group_cols[0], the_level))

    if 'eval' in modules:
        e_model = model_col or inferred['model']
        e_case = case_col or inferred['case']
        e_score = value_col or inferred['score']
        e_pass = pass_col or inferred['pass']
        e_rater = rater_col or inferred['rater']
        e_label = label_col or inferred['label']
        e_conf = confidence_col or inferred['confidence']
        e_cost = cost_col or inferred['cost']
        e_dims = dim_score_cols or None
        if e_model and e_case and (e_score or e_pass):
            if want('model_gap'):
                _push(detect_model_gap(records, e_model, e_case,
                                       e_score, e_pass))
            if want('version_regression') and baseline and target:
                _push(detect_version_regression(records, e_model, e_case,
                                                baseline, target,
                                                e_pass, e_score))
            if want('unstable_case') and e_score:
                _push(detect_unstable_case(records, e_model, e_case, e_score))
        if want('dimension_weakness') and (e_dims or len(numeric_cols) >= 3):
            # 宽表缺省：除 score/cost 外的数值列都视为维度分（≤8 列）
            dims_auto = e_dims or [c for c in numeric_cols
                                   if c not in (e_score, e_cost, chosen_date)
                                   and 'token' not in c.lower()][:8]
            if len(dims_auto) >= 2:
                _push(detect_dimension_weakness(records, e_model, dims_auto))
        if want('hard_case') and e_case and (e_score or e_pass):
            _push(detect_hard_case(records, e_case, e_score, e_pass, e_model))
        if want('rater_disagreement'):
            _push(detect_rater_disagreement(records, e_case, e_rater,
                                            e_label, e_conf))
        if want('cost_quality') and e_model and e_score and e_cost:
            _push(detect_cost_quality(records, e_model, e_score, e_cost))
        if want('rare_class') and e_label:
            _push(detect_rare_class(records, e_label,
                                    [inferred['note']] if inferred['note']
                                    else None, inferred['id']))

    if 'panel' in modules:
        ent = group_col or (panel or {}).get('entity_col')
        pv = value_col or (ts_value_cols[0] if ts_value_cols else None)
        if ent and pv and chosen_date:
            from data_business import panel_metrics
            pres = panel_metrics(records, ent, chosen_date, pv, period)
            if pres:
                for name, fn in (('panel_ranking', detect_panel_ranking),
                                 ('panel_crossing', detect_panel_crossing),
                                 ('panel_growth', detect_panel_growth),
                                 ('panel_peak', detect_panel_peak),
                                 ('panel_shock', detect_panel_shock)):
                    if want(name):
                        _push(fn(pres))
        else:
            _warn_once('panel 模块需要实体列（--group-col）、时间列（--date-col）'
                       '与指标列（--value-col），未能推断，已跳过')

    if 'forecast' in modules and chosen_date:
        if want('forecast'):
            for v in ts_value_cols[:2]:
                _push(detect_forecast(records, chosen_date, v, period,
                                      horizon))
        if want('lead_lag'):
            cols = (value_cols_multi
                    or [c for c in numeric_cols
                        if c != chosen_date and c not in dup_drop])[:4]
            for i in range(len(cols)):
                for j in range(i + 1, len(cols)):
                    _push(detect_lead_lag(records, chosen_date, cols[i],
                                          cols[j], period))

    # ── ledger / procurement：共用流水整形（data_ledger.prepare_ledger）──
    txs: list = []
    l_amount = l_merchant = None
    if 'ledger' in modules or 'procurement' in modules:
        l_amount = value_col or inferred['amount']
        l_merchant = merchant_col or inferred['merchant']
        l_dir = direction_col or inferred['direction']
        l_cat = category_col or inferred['category']
        l_pay = pay_method_col or inferred['pay_method']
        l_status = status_col or inferred['status']
        if l_amount and chosen_date:
            from data_ledger import prepare_ledger
            try:
                txs, _meta = prepare_ledger(records, chosen_date, l_amount,
                                            l_merchant, l_dir, l_cat, l_pay,
                                            l_status)
                if _meta.get('direction_source') == 'all_expense' and 'ledger' in modules:
                    _RUNTIME_WARNINGS.append(
                        '账单未识别到收支方向列，全部流水按支出处理（结余率不可用）；'
                        '如有收入请用 --direction-col 指定')
            except Exception as e:  # noqa: BLE001
                _RUNTIME_WARNINGS.append(f'流水整形失败已跳过 ledger/procurement：{e}')
        else:
            _RUNTIME_WARNINGS.append(
                'ledger/procurement 模块需要日期列与金额列（--date-col / --value-col），'
                '未识别到，已跳过')

    if 'ledger' in modules and txs:
        if want('recurring_charge') and l_merchant:
            _push(detect_recurring_charge(txs))
        if want('duplicate_charge') and l_merchant:
            _push(detect_duplicate_charge(txs))
        if want('cashflow_health'):
            _push(detect_cashflow_health(txs, period, category_dict))
        if want('spending_anomaly'):
            _push(detect_spending_anomaly(txs))
        if want('category_structure'):
            _push(detect_category_structure(txs, category_dict))

    if 'procurement' in modules:
        if txs:
            if want('benford_deviation'):
                _push(detect_benford_deviation(txs))
            if want('split_order') and threshold:
                _push(detect_split_order(txs, threshold))
            if want('duplicate_payment') and l_merchant:
                _push(detect_duplicate_payment(txs, records, ref_col))
            if want('period_end_spike'):
                _push(detect_period_end_spike(txs, period))
        p_item = item_col or inferred['item']
        p_price = price_col or inferred['unit_price']
        p_qty = qty_col or inferred['qty']
        if want('price_dispersion') and p_item and (p_price or (l_amount and p_qty)):
            _push(detect_price_dispersion(records, p_item, p_price, l_amount,
                                          p_qty, l_merchant, chosen_date, txs))
        p_inv = invoice_date_col or inferred['invoice_date'] or chosen_date
        p_paid = paid_date_col or inferred['paid_date']
        p_due = due_col or inferred['due']
        if want('overdue_payables') and p_inv and (p_paid or p_due):
            _push(detect_overdue_payables(records, p_inv, p_paid, p_due,
                                          l_amount, l_merchant))

    _apply_multiple_testing(insights)
    for ins in insights:
        _tag_strength(ins)
    if 'core' in modules:
        _RUN_META['red_flags'] = _red_flags(
            records, ts_value_cols, group_cols, chosen_date, period,
            (panel or {}).get('entity_col') if as_of else None)
    return insights


# ─── 运行级后处理：多重比较 / 证据强度 / 结果红旗 ─────────────────────

_FDR_SUBTYPES = {'group_diff', 'correlation', 'spearman_gap',
                 'temporal_correlation', 'cross_cell', 'distribution_shift',
                 'calendar_pattern'}


def _apply_multiple_testing(insights: List[Dict]):
    """Benjamini–Hochberg：分母 m 用本次实际做过的检验总数（含没过效应门槛的），
    q ≥ 0.05 的洞察 significance 减半并在摘要里写明。"""
    from stats_util import bh_adjust
    m = sum(_TEST_COUNTS.values())
    tested = [i for i in insights if i['subtype'] in _FDR_SUBTYPES
              and isinstance(i['evidence'].get('p_value'), (int, float))]
    n_fail = 0
    if tested:
        qs = bh_adjust([i['evidence']['p_value'] for i in tested], m)
        for ins, q in zip(tested, qs):
            ev = ins['evidence']
            ev['q_value'] = round(q, 6)
            ev['fdr_pass'] = q < 0.05
            if q >= 0.05:
                n_fail += 1
                ev['significance'] = round(ev['significance'] * 0.5, 4)
                ins['score'] = _score(ev['significance'], ev['impact'])
                ins['summary'] += f'（共做 {m} 次检验，多重比较校正后不显著，q={q:.2f}）'
    _RUN_META['multiple_testing'] = {
        'method': 'benjamini_hochberg', 'n_tests': m,
        'tests_by_subtype': dict(_TEST_COUNTS),
        'n_insights_tested': len(tested), 'n_fail_fdr': n_fail,
        'note': ('n_tests 是本次做过的统计检验总数；报告引用这些洞察时'
                 '以 q_value（校正后）判断显著，不用原始 p'),
    }


def _ev_n(ev: Dict) -> Optional[int]:
    for k in ('n', 'n_pairs', 'n_total', 'n_days'):
        if isinstance(ev.get(k), (int, float)):
            return int(ev[k])
    if isinstance(ev.get('n_pair'), list):
        return int(min(ev['n_pair']))
    if isinstance(ev.get('n'), list):
        return int(min(ev['n']))
    if isinstance(ev.get('n_periods'), int):
        return ev['n_periods']
    return None


def _tag_strength(ins: Dict):
    """证据强度 强 / 中 / 弱 + 理由。写报告时弱证据只能用"可能 / 初步看"类表述。"""
    ev = ins['evidence']
    weak, strong = [], []
    if ev.get('fdr_pass') is False:
        weak.append('多重比较校正后不显著')
    unc = ev.get('uncertainty') or {}
    if ev.get('ci_crosses_zero') or unc.get('ci_crosses_zero'):
        weak.append('95% 区间含 0')
    if unc.get('within_normal_range'):
        weak.append('变化仍在历史常见波动范围内')
    bt = ev.get('backtest')
    if ins['subtype'] == 'forecast' and bt and not bt.get('beats_naive'):
        weak.append('预测回测不优于朴素基线')
    n = _ev_n(ev)
    small = 8 if ins['type'] in ('change', 'forecast') or 'n_periods' in ev else 30
    if n is not None and n < small:
        weak.append(f'样本量小（n={n}）')
    if ev.get('caveat'):
        weak.append('有口径提示（见 caveat）')
    q = ev.get('q_value', ev.get('p_value'))
    if isinstance(q, (int, float)) and q < 0.01:
        strong.append('校正后 q<0.01' if 'q_value' in ev else 'p<0.01')
    if ev.get('significance', 0) >= 0.8:
        strong.append('效应大')
    if weak:
        level = '弱'
    elif strong and (n is None or n >= (12 if small == 8 else 100)):
        level = '强'
    else:
        level = '中'
    ins['evidence_strength'] = level
    ins['strength_reasons'] = weak or strong or ['显著但效应 / 样本一般']


def _red_flags(records: list, value_cols: List[str], group_cols: List[str],
               date_col: Optional[str], period: str,
               entity_col: Optional[str] = None) -> List[Dict]:
    """结果自检红旗：不是洞察，是"先查数据再下结论"的信号。
    big_jump 相邻期总量变化 >50%；flat_run 连续 ≥3 期数值完全相同
    （面板数据按实体逐条查）；
    round_total 总量是整千且明细不全是整千；rate_extreme 分组比率恰为 0% / 100%；
    identical_groups 多个分组明细数值逐个相同。"""
    from stats_util import is_binary
    flags: List[Dict] = []
    for v in value_cols[:3]:
        vals_v = _numeric_values(records, v)
        # 比率列按期求和没有意义，跳过总量跳变检查
        if date_col and not _looks_like_rate(v, vals_v):
            series = _aggregate_timeseries(records, date_col, v, period)
            jumps = []
            for (k0, a), (k1, b) in zip(series, series[1:]):
                if a and abs((b - a) / abs(a)) > 0.5:
                    jumps.append({'period': k1, 'from': round(a, 4), 'to': round(b, 4),
                                  'pct': round((b - a) / abs(a) * 100, 1)})
            if jumps:
                jumps.sort(key=lambda x: -abs(x['pct']))
                flags.append({'type': 'big_jump', 'column': v, 'count': len(jumps),
                              'detail': f'{len(jumps)} 个相邻期变化超过 50%，'
                                        '先确认是真实变化还是口径 / 缺数 / 重复导入',
                              'examples': jumps[:5]})
            if entity_col:
                by_ent: Dict[str, list] = defaultdict(list)
                for r in records:
                    by_ent[str(r.get(entity_col, ''))].append(r)
                subs = list(by_ent.items())[:200]
            else:
                subs = [(None, records)]
            flat = []
            for ent, recs in subs:
                ser = series if ent is None else _aggregate_timeseries(
                    recs, date_col, v, period)
                run, best = 1, (1, None)
                for (k0, a), (k1, b) in zip(ser, ser[1:]):
                    run = run + 1 if (a == b and a != 0) else 1
                    if run > best[0]:
                        best = (run, k1)
                if best[0] >= 3:
                    flat.append({'entity': ent, 'periods': best[0], 'until': best[1]})
            if flat:
                flags.append({'type': 'flat_run', 'column': v, 'count': len(flat),
                              'detail': f'{len(flat)} 条序列连续 ≥3 期数值完全相同，'
                                        '疑似沿用上期 / 缺数填充',
                              'examples': flat[:5]})
        vals = vals_v
        if vals:
            total = sum(vals)
            if (abs(total) >= 10000 and abs(total - round(total)) < 1e-6
                    and round(total) % 1000 == 0
                    and not all(abs(x) % 1000 == 0 for x in vals)):
                flags.append({'type': 'round_total', 'column': v, 'count': 1,
                              'detail': f'总量恰为整数 {total:,.0f}，'
                                        '确认没有被筛选 / 默认值 / 人为调平'})
        for g in group_cols:
            by: Dict[str, List[float]] = defaultdict(list)
            for r in records:
                x = _to_float(r.get(v))
                k = str(r.get(g, '')).strip()
                if x is not None and k:
                    by[k].append(x)
            by = {k: xs for k, xs in by.items() if len(xs) >= 5}
            if len(by) < 2:
                continue
            allv = [x for xs in by.values() for x in xs]
            if is_binary(allv) or _looks_like_rate(v, allv):
                top = 100 if max(allv) > 1 else 1
                ext = [k for k, xs in by.items()
                       if _mean(xs) in (0, top)]
                if ext:
                    flags.append({'type': 'rate_extreme', 'column': v, 'group_col': g,
                                  'count': len(ext),
                                  'detail': f'{len(ext)} 个分组的比率恰为 0% 或 100%，'
                                            '可能是样本太少或数据不全',
                                  'examples': ext[:5]})
            # 明细数值逐个相同才算（只比合计，整数数据碰巧相等很常见）
            sums: Dict[tuple, List[str]] = defaultdict(list)
            for k, xs in by.items():
                sums[tuple(sorted(round(x, 6) for x in xs))].append(k)
            same = [ks for t, ks in sums.items() if len(ks) >= 2 and any(t)
                    and len(set(t)) > 1]
            if same:
                flags.append({'type': 'identical_groups', 'column': v, 'group_col': g,
                              'count': len(same),
                              'detail': '多个分组的明细数值逐个相同，确认是否复制粘贴 / 维度没生效',
                              'examples': [' = '.join(ks[:3]) for ks in same[:3]]})
    return flags


def _scene_with_structure(records: list) -> dict:
    """场景检测带上 structure：截面宽表（实体 × 类别列）才会被判成 cross_section_wide，
    与 data_import.py schema 的结果一致。"""
    sch = get_schema(records)
    sc = detect_scene(records, sch)
    try:
        st = detect_structure(records, sch, sc.get('date_cols', []))
    except Exception:  # structure 只是补充信息，算不出来不影响洞察输出
        return sc
    return detect_scene(records, sch, st)


# ─── CLI ─────────────────────────────────────────────────────────

def main():
    from result_store import add_out_arg, save_result, print_result
    import argparse

    p = argparse.ArgumentParser(
        description='小虎数据洞察提取工具（自动档 19 + 场景档 30 + 预测档 2）')
    p.add_argument('file', help='数据文件路径 (csv/xlsx/json/jsonl/tsv)')
    p.add_argument('--encoding', default='utf-8')
    p.add_argument('--sample', type=int, default=None,
                   help='大文件抽样行数（business 模块禁用！会破坏 cohort/漏斗）')
    p.add_argument('--modules', default='core',
                   help='逗号分隔的模块：core,business,finance,hr,forecast,eval,'
                        'ledger,procurement,panel；'
                        '默认仅 core，按第二步规划附加')
    p.add_argument('--value-col', dest='value_col', default=None,
                   help='主数值列；缺省遍历全部 numeric 列')
    p.add_argument('--value-col-multi', dest='value_cols_multi',
                   action='append', default=[],
                   help='多列 (用于 temporal_correlation / lead_lag)，可重复')
    p.add_argument('--group-col', dest='group_col', default=None,
                   help='分组列；缺省取前两个 categorical 列')
    p.add_argument('--date-col', dest='date_col', default=None,
                   help='日期列；缺省自动识别')
    p.add_argument('--dim-col', dest='dim_cols', action='append', default=[],
                   help='根因候选维度（business），可重复')
    p.add_argument('--id-col', dest='id_col', default=None,
                   help='实体 ID 列（business：RFM/cohort）')
    p.add_argument('--stage-col', dest='stage_col', default=None,
                   help='漏斗阶段列（business）')
    p.add_argument('--stages', default=None,
                   help='逗号分隔的有序阶段（business）')
    p.add_argument('--level-col', dest='level_col', default=None,
                   help='分层对标的层级列（hr 模块）')
    p.add_argument('--start-col', dest='start_col', default=None,
                   help='生存分析开始日期列（hr 模块，留存起点）')
    p.add_argument('--end-col', dest='end_col', default=None,
                   help='生存分析结束日期列（hr，空值=删失）')
    p.add_argument('--duration-col', dest='duration_col', default=None)
    p.add_argument('--event-col', dest='event_col', default=None)
    p.add_argument('--bench-col', dest='bench_col', default=None,
                   help='基准价格列（finance，算 beta）')
    p.add_argument('--horizon', type=int, default=6, help='预测期数')
    p.add_argument('--model-col', dest='model_col', default=None,
                   help='模型/引擎/版本列（eval 模块）')
    p.add_argument('--case-col', dest='case_col', default=None,
                   help='用例/任务列（eval 模块）')
    p.add_argument('--pass-col', dest='pass_col', default=None,
                   help='通过/门禁列（eval 模块）')
    p.add_argument('--rater-col', dest='rater_col', default=None,
                   help='评委/标注者列（eval 模块）')
    p.add_argument('--label-col', dest='label_col', default=None,
                   help='标注标签列（eval 模块：稀有类/置信度分层）')
    p.add_argument('--confidence-col', dest='confidence_col', default=None,
                   help='标注置信度列（eval 模块）')
    p.add_argument('--cost-col', dest='cost_col', default=None,
                   help='成本列 tokens/时长（eval 模块：质量×成本）')
    p.add_argument('--baseline', default=None,
                   help='版本回归的基准版本值（eval 模块）')
    p.add_argument('--target', default=None,
                   help='版本回归的目标版本值（eval 模块）')
    p.add_argument('--dim-score-col', dest='dim_score_cols', action='append',
                   default=[], help='宽表维度得分列（eval 模块，可重复）')
    # ledger / procurement 模块
    p.add_argument('--merchant-col', '--entity-col', dest='merchant_col',
                   default=None, help='商户 / 交易对方 / 供应商列（ledger, procurement）')
    p.add_argument('--direction-col', dest='direction_col', default=None,
                   help='收/支方向列（ledger）')
    p.add_argument('--category-col', dest='category_col', default=None,
                   help='已有类目列，如支付宝"交易分类"（ledger）')
    p.add_argument('--pay-method-col', dest='pay_method_col', default=None)
    p.add_argument('--status-col', dest='status_col', default=None,
                   help='交易状态列（含"退款"字样用于退款识别）')
    p.add_argument('--category-dict', dest='category_dict', default=None,
                   help='自定义类目词典 JSON（ledger）')
    p.add_argument('--threshold', type=float, default=None,
                   help='拆单审批阈值金额（procurement，不给则不跑 split_order）')
    p.add_argument('--item-col', dest='item_col', default=None,
                   help='品类 / SKU 列（procurement 价格方差）')
    p.add_argument('--price-col', dest='price_col', default=None,
                   help='单价列（procurement）')
    p.add_argument('--qty-col', dest='qty_col', default=None,
                   help='数量列（procurement）')
    p.add_argument('--ref-col', dest='ref_col', default=None,
                   help='票号 / 单号列（procurement 重复付款）')
    p.add_argument('--invoice-date-col', dest='invoice_date_col', default=None)
    p.add_argument('--paid-date-col', dest='paid_date_col', default=None)
    p.add_argument('--due-col', dest='due_col', default=None)
    p.add_argument('--period', default=None,
                   choices=['D', 'W', 'M', 'Q', 'Y'],
                   help='时序聚合粒度；缺省按日期列推断（纯年份列 → Y，其余 → M）')
    p.add_argument('--subtypes', default=None,
                   help='逗号分隔的子类型过滤，如 trend,dominance')
    p.add_argument('--min-score', type=float, default=0.0,
                   help='按洞察 score（非 significance）过滤的最小值（0-1）')
    p.add_argument('--top', type=int, default=20,
                   help='只返回 top N 条（默认 20，0 表示不限）')
    p.add_argument('--cross-section', dest='cross_section', action='store_true',
                   default=None,
                   help='按截面数据处理：输入是截面宽表 melt 出的长表（实体 × 类别 × 数量）'
                        '或宽表本身；缺省自动识别 melt 长表')
    p.add_argument('--no-cross-section', dest='cross_section', action='store_false',
                   help='关闭截面长表的自动识别')
    p.add_argument('--wide-file', dest='wide_file', default=None,
                   help='与长表对应的截面宽表（一行一个实体、每列一个类别）；'
                        '给了就在它上面算规模效应 / 占比口径相关，隐含 --cross-section')
    p.add_argument('--max-per-subtype', dest='max_per_subtype', type=int,
                   default=3,
                   help='每个 subtype 最多保留条数（默认 3，0 表示不限），'
                        '防止宽表的 correlation/skewness 等重复洞察稀释主线')

    add_out_arg(p)
    args = p.parse_args()
    modules = {m.strip() for m in args.modules.split(',') if m.strip()}
    unknown_m = modules - _MODULES
    if unknown_m:
        print(f'[data_insights] 未知模块: {unknown_m}，'
              f'可选: {sorted(_MODULES)}', file=sys.stderr)
        sys.exit(2)
    if args.sample and 'business' in modules:
        print('[data_insights] ⚠️ business 模块含 cohort/漏斗/RFM，'
              '已忽略 --sample（均匀抽样会破坏留存分母与漏斗配对）',
              file=sys.stderr)
        args.sample = None
    try:
        records = load_data(args.file, encoding=args.encoding,
                            sample=args.sample)
    except (ValueError, OSError) as e:
        print(json.dumps({'error': str(e)}, ensure_ascii=False))
        print(str(e), file=sys.stderr)
        sys.exit(1)

    # 列名前置校验：写错列名会静默产出 0 条洞察（exit 0），弱模型会
    # 据此得出"该数据没有洞察"的错误结论。键取前 500 行的并集（JSONL 常异构）
    available = []
    seen_keys = set()
    for r in records[:500]:
        for k in r.keys():
            if k not in seen_keys:
                seen_keys.add(k)
                available.append(k)
    named_cols = [c for c in (
        [args.value_col, args.group_col, args.date_col, args.id_col,
         args.stage_col, args.level_col, args.start_col, args.end_col,
         args.duration_col, args.event_col, args.bench_col, args.model_col,
         args.case_col, args.pass_col, args.rater_col, args.label_col,
         args.confidence_col, args.cost_col, args.merchant_col,
         args.direction_col, args.category_col, args.pay_method_col,
         args.status_col, args.item_col, args.price_col, args.qty_col,
         args.ref_col, args.invoice_date_col, args.paid_date_col, args.due_col]
        + args.value_cols_multi + args.dim_cols + args.dim_score_cols) if c]
    missing = [c for c in dict.fromkeys(named_cols) if c not in seen_keys]
    if missing:
        print(json.dumps({
            'file': args.file,
            'error': f'列不存在: {missing}',
            'available_columns': available,
        }, ensure_ascii=False))
        print(f'[data_insights] 列不存在: {missing}', file=sys.stderr)
        sys.exit(2)

    wide_records = None
    if args.wide_file:
        try:
            wide_records = load_data(args.wide_file, encoding=args.encoding)
        except (ValueError, OSError) as e:
            print(json.dumps({'error': f'--wide-file 读取失败：{e}'}, ensure_ascii=False))
            sys.exit(1)

    subtypes = None
    if args.subtypes:
        subtypes = {s.strip() for s in args.subtypes.split(',') if s.strip()}
        unknown = subtypes - _DETECTOR_NAMES
        if unknown:
            print(f'[data_insights] 未知 subtype: {unknown}，'
                  f'可选: {sorted(_DETECTOR_NAMES)}', file=sys.stderr)
            sys.exit(2)

    insights = extract_insights(
        records,
        value_col=args.value_col,
        group_col=args.group_col,
        date_col=args.date_col,
        value_cols_multi=args.value_cols_multi or None,
        subtypes=subtypes,
        period=args.period,
        modules=modules,
        id_col=args.id_col,
        stage_col=args.stage_col,
        stages=([s.strip() for s in args.stages.split(',') if s.strip()]
                if args.stages else None),
        level_col=args.level_col,
        start_col=args.start_col,
        end_col=args.end_col,
        duration_col=args.duration_col,
        event_col=args.event_col,
        bench_col=args.bench_col,
        dim_cols=args.dim_cols or None,
        horizon=args.horizon,
        model_col=args.model_col,
        case_col=args.case_col,
        pass_col=args.pass_col,
        rater_col=args.rater_col,
        label_col=args.label_col,
        confidence_col=args.confidence_col,
        cost_col=args.cost_col,
        baseline=args.baseline,
        target=args.target,
        dim_score_cols=args.dim_score_cols or None,
        merchant_col=args.merchant_col,
        direction_col=args.direction_col,
        category_col=args.category_col,
        pay_method_col=args.pay_method_col,
        status_col=args.status_col,
        category_dict=args.category_dict,
        threshold=args.threshold,
        item_col=args.item_col,
        price_col=args.price_col,
        qty_col=args.qty_col,
        ref_col=args.ref_col,
        invoice_date_col=args.invoice_date_col,
        paid_date_col=args.paid_date_col,
        due_col=args.due_col,
        cross_section=args.cross_section,
        wide_records=wide_records,
    )

    insights = [i for i in insights if i['score'] >= args.min_score]
    insights.sort(key=lambda x: -x['score'])
    # 日历伪影（工作日效应）不当头号洞察：已降权，这里再兜底一次
    if (len(insights) > 1 and insights[0]['subtype'] == 'calendar_pattern'
            and insights[0]['evidence'].get('calendar_artifact')):
        insights.insert(1, insights.pop(0))
    if args.max_per_subtype and args.max_per_subtype > 0:
        # 截面宽表的计数相关 / 规模 × 构成 / 规模分布各自计数，互不挤占名额
        kept, seen_subtype = [], {}
        for ins in insights:
            key = (ins['subtype'], ins['scope'].get('xs_basis'))
            c = seen_subtype.get(key, 0)
            if c < args.max_per_subtype:
                kept.append(ins)
                seen_subtype[key] = c + 1
        insights = kept
    if args.top and args.top > 0:
        insights = insights[:args.top]
    for idx, ins in enumerate(insights):
        ins['id'] = f'i_{idx + 1:03d}'

    by_type: Dict[str, int] = {}
    by_subtype: Dict[str, int] = {}
    for ins in insights:
        by_type[ins['type']] = by_type.get(ins['type'], 0) + 1
        by_subtype[ins['subtype']] = by_subtype.get(ins['subtype'], 0) + 1

    output = {
        'file': args.file,
        'modules': sorted(modules),
        # 场景要带 structure，否则截面宽表会落成 generic（与 data_import.py schema 的判定保持一致）
        'scene': _scene_with_structure(records),
        'summary': {
            'total_insights': len(insights),
            'by_type': by_type,
            'by_subtype': by_subtype,
        },
        'insights': insights,
    }
    if _RUN_META.get('multiple_testing'):
        output['multiple_testing'] = _RUN_META['multiple_testing']
    if _RUN_META.get('red_flags'):
        output['red_flags'] = _RUN_META['red_flags']
    if _RUN_META.get('notes'):
        output['notes'] = list(_RUN_META['notes'])
    if _RUN_META.get('derived_duplicates'):
        output['derived_duplicates'] = _RUN_META['derived_duplicates']
    if _RUN_META.get('cross_section'):
        output['cross_section'] = _RUN_META['cross_section']
    if _RUNTIME_WARNINGS:
        output['warnings'] = list(_RUNTIME_WARNINGS)
    path = save_result(output, 'data_insights', args, p)
    print_result(output, args, path)


if __name__ == '__main__':
    main()

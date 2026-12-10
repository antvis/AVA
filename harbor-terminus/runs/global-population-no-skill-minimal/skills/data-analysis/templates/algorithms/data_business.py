#!/usr/bin/env python3
"""
小虎业务分析工具 — 贡献分解、根因定位、Simpson 检测、Pareto、排名变动、
RFM 分群、漏斗、Cohort 留存、金融组合指标、生存分析、分层对标
XiaoHu Business Analyze — business-semantic analysis primitives

位置：<Base directory>/templates/algorithms/data_business.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

⚠️ 本文件的明细级原语（--cohort / --funnel / --rfm）内部做流式聚合，
   **禁止对输入数据均匀抽样**（会破坏 cohort 分母与漏斗配对），不要传 --sample。

CLI 用法：
  # 贡献分解：两期总量变化按维度成员拆解（"本月增长 82% 来自华东"）
  python3 data_business.py <file> --contribution --value-col amount \
    --group-col region --date-col date [--period M] [--split-date 2024-06-01]

  # 多维根因定位（Adtributor）：哪个维度、哪些成员最能解释总量变化
  python3 data_business.py <file> --rootcause --value-col amount \
    --dim-col region --dim-col category --date-col date

  # Simpson 悖论检测：整体相关方向与分组内方向相反
  python3 data_business.py <file> --simpson --value-col price \
    --value-col quantity --group-col channel

  # Pareto / 集中度：80/20、HHI、Gini、CR4
  python3 data_business.py <file> --pareto --value-col revenue --group-col sku

  # 排名变动：首末期分组排名对比 + bump 图数据
  python3 data_business.py <file> --rankshift --value-col revenue \
    --group-col region --date-col date [--period M] [--top 10]

  # RFM 分群（复用 KMeans，簇自动命名；需 numpy）
  python3 data_business.py <file> --rfm --id-col user_id --date-col date \
    --value-col amount [--k 4]

  # 漏斗转化
  python3 data_business.py <file> --funnel --stage-col stage \
    [--stages "浏览,加购,下单,支付"] [--id-col user_id]

  # Cohort 留存矩阵
  python3 data_business.py <file> --cohort --id-col user_id --date-col date \
    [--period M]

  # 金融组合指标：回撤 / 波动 / Sharpe / beta（价格列直接给收盘价）
  python3 data_business.py <file> --finance --value-col close \
    [--date-col date] [--bench-col benchmark] [--rf 0.02] [--freq D]

  # 生存分析（Kaplan-Meier）：从开始到事件发生的留存时长（任务实例：订阅流失、
  # 会员留存、设备故障间隔……结束列为空 = 仍在留存，自动删失）
  python3 data_business.py <file> --survival --start-col start_date \
    --end-col end_date
  python3 data_business.py <file> --survival --duration-col tenure_months \
    --event-col churned

  # 分层对标：同层内对比各组与层基准的差距（任务实例：同城市等级门店坪效对比、
  # 同价位段商品毛利对比、同层级团队人效对比……）
  python3 data_business.py <file> --benchmark --value-col margin \
    --group-col store [--stratum-col city_tier]

  # 面板（实体 × 时间，如国家 × 年、门店 × 月）：最新排名 / 集中度、全期与近期增长、
  # 峰值回落、头部实体历史超越（精确到期）、单实体冲击。输入先用
  # data_import.py split 剔除汇总行（World / 合计 / 区域）
  python3 data_business.py pop.detail.csv --panel --value-col Value \
    --group-col "Country Name" --date-col Year [--top 10] [--recent 5]

模块导入：
  from data_business import (contribution, adtributor, simpson_check, pareto,
                             rank_shift, rfm_segments, funnel, cohort_retention,
                             finance_metrics, survival_km, stratified_benchmark,
                             panel_metrics)
"""

import json
import math
import os
import sys
from collections import defaultdict
from typing import Any, Dict, List, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from data_timeseries import parse_date, _to_float, _period_key, _pearson, \
    infer_period, coerce_year_period, parse_col_date  # noqa: E402


# ─── 通用：两期切分 ──────────────────────────────────────────────────────────

def _period_span_end(d, period: str):
    """d 所在 period 的最后一个日历日（判断末期数据是否完整用）。"""
    from datetime import date as _date, timedelta as _td
    p = period.upper()
    if p == 'M':
        nxt = _date(d.year + (d.month == 12), d.month % 12 + 1, 1)
        return nxt - _td(days=1)
    if p == 'Q':
        qm = ((d.month - 1) // 3) * 3 + 3
        nxt = _date(d.year + (qm == 12), qm % 12 + 1, 1)
        return nxt - _td(days=1)
    if p == 'Y':
        return _date(d.year, 12, 31)
    if p == 'W':
        return d + _td(days=7 - d.isocalendar()[2])
    return d


def _finer_than_period(dates: list, period: str) -> bool:
    """原始日期是否比聚合粒度细（相邻不同日期的中位间隔 < 0.8 个 period）。
    年度数据（整数年份列）按 Y、月度数据（YYYY-MM）按 M 聚合时为 False。"""
    from data_timeseries import _PERIOD_DAYS
    uniq = sorted(set(dates))
    if len(uniq) < 3:
        return False
    diffs = sorted((b - a).days for a, b in zip(uniq, uniq[1:]))
    return diffs[len(diffs) // 2] < _PERIOD_DAYS.get(period.upper(), 1) * 0.8


def _split_two_periods(records: list, date_col: str, period: str = 'M',
                       split_date: str = None, pair: Tuple[str, str] = None
                       ) -> Optional[Tuple[list, list, str, str]]:
    """把 records 切成对比的两段。

    pair 给定 → 指定的两期（如 ('2019', '2024')、('2023-01', '2024-01')），各取该期一期；
      存量指标（人口、库存、在册人数、余额）只能这样比，按段求和会把多期存量叠加。
    split_date 给定 → 之前 vs 之后（含当天），各段内求和，只适合流量指标（销售额、订单数）。
    缺省 → 最后一个完整 period vs 上一个 period（只取这两期，其余丢弃）。
    返回 (before, after, label_before, label_after, note)。
    """
    dated = []
    for r in records:
        d = parse_col_date(records, date_col, r.get(date_col))
        if d is not None:
            dated.append((d, r))
    if len(dated) < 4:
        return None
    if pair:
        kb, ka = pair
        before = [r for d, r in dated if _period_key(d, period) == kb]
        after = [r for d, r in dated if _period_key(d, period) == ka]
        if not before or not after:
            return None
        return before, after, kb, ka, None
    if split_date:
        from data_timeseries import col_date_order
        sp = parse_date(split_date, col_date_order(records, date_col))
        if sp is None:
            return None
        before = [r for d, r in dated if d < sp]
        after = [r for d, r in dated if d >= sp]
        if not before or not after:
            return None
        return (before, after, f'< {sp.isoformat()}', f'>= {sp.isoformat()}',
                None)
    keys = sorted({_period_key(d, period) for d, _ in dated})
    if len(keys) < 2:
        return None
    kb, ka = keys[-2], keys[-1]
    note = None
    # 末期完整性：满月 vs 只过了 3 天的下一个月对比出的"暴跌 90%"
    # 是统计口径伪影。数据没覆盖到末期最后一天时，回退用前两个完整期。
    # 只在原始日期比 period 细时判断（与 data_timeseries.series_quality 同规则）：
    # 整数年份列（2021 → 2021-01-01）、"2024-03" 这类月度键本身就是整期，
    # 不能拿"1 月 1 日 < 12 月 31 日"判成末期不完整
    max_d = max(d for d, _ in dated)
    coarse = not _finer_than_period([d for d, _ in dated], period)
    if (period.upper() != 'D' and max_d < _period_span_end(max_d, period)
            and coarse):
        note = (f'日期列只到 {period} 粒度（整数年份列 / YYYY-MM 月份键），无法判断末期 {ka} '
                '是否完整；末期若尚未结束（当年 / 当月数据未收齐），'
                '用 --compare-periods 指定两个完整期')
    elif (period.upper() != 'D' and max_d < _period_span_end(max_d, period)):
        if len(keys) >= 3:
            note = (f'末期 {ka} 数据不完整（仅覆盖到 {max_d.isoformat()}），'
                    f'已改用 {keys[-3]} vs {keys[-2]} 两个完整期对比；'
                    f'如需包含末期请显式传 --split-date')
            kb, ka = keys[-3], keys[-2]
        else:
            note = (f'末期 {ka} 数据不完整（仅覆盖到 {max_d.isoformat()}），'
                    '两期对比可能是口径伪影，结论仅供参考')
    before = [r for d, r in dated if _period_key(d, period) == kb]
    after = [r for d, r in dated if _period_key(d, period) == ka]
    return before, after, kb, ka, note


def _group_sums(records: list, value_col: str, group_col: str
                ) -> Dict[str, float]:
    sums: Dict[str, float] = defaultdict(float)
    for r in records:
        v = _to_float(r.get(value_col))
        if v is None:
            continue
        k = str(r.get(group_col, '')).strip()
        if k:
            sums[k] += v
    return dict(sums)


# ─── 贡献分解 ────────────────────────────────────────────────────────────────

def contribution(records: list, value_col: str, group_col: str, date_col: str,
                 period: str = 'M', split_date: str = None, top: int = 10,
                 pair: Tuple[str, str] = None) -> Optional[Dict]:
    """两期对比，把总量变化 Δ 按 group_col 成员加法分解。

    contrib_share_i = Δ_i / Δ_total（各成员之和恒等于 1，含负贡献）。
    输出直接可画瀑布图（chart_examples §17）。
    pair=('首期', '末期') 做全期分解；再跑一次近期窗口，两者对比能看出增长来源的迁移。
    """
    sp = _split_two_periods(records, date_col, period, split_date, pair)
    if sp is None:
        return None
    before, after, lb, la, split_note = sp
    sb = _group_sums(before, value_col, group_col)
    sa = _group_sums(after, value_col, group_col)
    names = sorted(set(sb) | set(sa))
    if not names:
        return None
    total_b = sum(sb.values())
    total_a = sum(sa.values())
    delta = total_a - total_b
    items = []
    for name in names:
        b, a = sb.get(name, 0.0), sa.get(name, 0.0)
        di = a - b
        items.append({
            'name': name,
            'before': round(b, 4),
            'after': round(a, 4),
            'delta': round(di, 4),
            'contrib_share': round(di / delta, 4) if delta != 0 else None,
            'growth_pct': round(di / abs(b) * 100, 2) if b != 0 else None,
            'is_new': b == 0 and a != 0,
            'is_gone': a == 0 and b != 0,
        })
    items.sort(key=lambda x: -abs(x['delta']))
    head, tail = items[:top], items[top:]
    if tail:
        td = sum(x['delta'] for x in tail)
        head.append({
            'name': f'其他（{len(tail)} 项）',
            'before': round(sum(x['before'] for x in tail), 4),
            'after': round(sum(x['after'] for x in tail), 4),
            'delta': round(td, 4),
            'contrib_share': round(td / delta, 4) if delta != 0 else None,
            'growth_pct': None, 'is_new': False, 'is_gone': False,
        })
    result = {
        'value_col': value_col, 'group_col': group_col,
        'period_before': lb, 'period_after': la,
        'total_before': round(total_b, 4),
        'total_after': round(total_a, 4),
        'total_delta': round(delta, 4),
        'total_growth_pct': (round(delta / abs(total_b) * 100, 2)
                             if total_b != 0 else None),
        'contributors': head,
    }
    if split_note:
        result['note'] = split_note
    return result


# ─── Adtributor 多维根因定位 ─────────────────────────────────────────────────

def _js_surprise(p: float, q: float) -> float:
    """单成员 JS 散度贡献（p=期望占比，q=实际占比）。"""
    s = 0.0
    if p > 0:
        s += 0.5 * p * math.log(2 * p / (p + q)) if (p + q) > 0 else 0.0
    if q > 0:
        s += 0.5 * q * math.log(2 * q / (p + q)) if (p + q) > 0 else 0.0
    return s


def adtributor(records: list, value_col: str, dim_cols: List[str],
               date_col: str, period: str = 'M', split_date: str = None,
               teep: float = 0.05, tep: float = 0.67, top_members: int = 5,
               pair: Tuple[str, str] = None) -> Optional[Dict]:
    """Adtributor（Bhagwan et al., NSDI'14）简化版：
    对每个候选维度算 surprise（占比结构变化的 JS 散度）与 EP（解释力），
    surprise 最大的维度即最能解释总量变化的根因维度。

    teep: 成员最小解释力门槛；tep: 维度内累计解释力停止阈值。
    """
    sp = _split_two_periods(records, date_col, period, split_date, pair)
    if sp is None:
        return None
    before, after, lb, la, split_note = sp
    total_b = sum(v for v in
                  (_to_float(r.get(value_col)) for r in before) if v)
    total_a = sum(v for v in
                  (_to_float(r.get(value_col)) for r in after) if v)
    delta = total_a - total_b
    if total_b <= 0 or total_a <= 0 or delta == 0:
        return None

    dims_out = []
    for dim in dim_cols:
        sb = _group_sums(before, value_col, dim)
        sa = _group_sums(after, value_col, dim)
        names = set(sb) | set(sa)
        if len(names) < 2:
            continue
        members = []
        for name in names:
            b, a = sb.get(name, 0.0), sa.get(name, 0.0)
            p, q = b / total_b, a / total_a
            ep = (a - b) / delta
            members.append({
                'name': name,
                'surprise': _js_surprise(max(p, 0), max(q, 0)),
                'ep': ep,
                'before_share': round(p, 4),
                'after_share': round(q, 4),
                'delta': round(a - b, 4),
            })
        # 选成员：|EP| 过门槛，按 surprise 降序，累计 EP 达 tep 即止
        members.sort(key=lambda m: -m['surprise'])
        chosen, cum_ep = [], 0.0
        for m in members:
            if abs(m['ep']) < teep:
                continue
            chosen.append(m)
            cum_ep += m['ep']
            if cum_ep >= tep and len(chosen) >= 1:
                break
        if not chosen:
            continue
        dims_out.append({
            'dim': dim,
            'surprise': round(sum(m['surprise'] for m in members), 6),
            'explained_ep': round(cum_ep, 4),
            'members': [{**m, 'surprise': round(m['surprise'], 6),
                         'ep': round(m['ep'], 4)}
                        for m in chosen[:top_members]],
        })
    if not dims_out:
        return None
    dims_out.sort(key=lambda d: -d['surprise'])
    result = {
        'value_col': value_col,
        'period_before': lb, 'period_after': la,
        'total_delta': round(delta, 4),
        'total_growth_pct': round(delta / abs(total_b) * 100, 2),
        'root_cause_dim': dims_out[0]['dim'],
        'dims': dims_out,
    }
    if split_note:
        result['note'] = split_note
    return result


# ─── 结构效应分解（shift-share）────────────────────────────────────────────

def mix_decomposition(records: list, value_col: str, group_col: str,
                      date_col: str, period: str = 'M', window: int = None,
                      top: int = 12) -> Optional[Dict]:
    """总量增速的变化 = 组内效应（各组自身变快 / 变慢）+ 结构效应（组间比重迁移）。

    总量逐期增速恒等于 Σ w_i(t-1) × g_i(t)（w 为上期占比，g 为该组增速）。
    取前 window 期与后 window 期两个窗口，用对称公式分解两窗口间总增速的变化：
      within = Σ (w̄A+w̄B)/2 × (ḡB−ḡA)      mix = Σ (w̄B−w̄A) × (ḡA+ḡB)/2
    适用于任何"可加指标 × 分组 × 时间"：各地区销售额、各渠道用户数、各国人口。
    回答的问题：整体放缓 / 加速，是各组自己在变，还是比重在向快 / 慢的组迁移——
    两者方向相反时，整体数字会掩盖各组的真实变化（Simpson 型陷阱）。
    """
    series: Dict[str, Dict[str, float]] = defaultdict(dict)
    for r in records:
        d = parse_col_date(records, date_col, r.get(date_col))
        v = _to_float(r.get(value_col))
        g = str(r.get(group_col, '')).strip()
        if d is None or v is None or not g:
            continue
        k = _period_key(d, period)
        series[g][k] = series[g].get(k, 0.0) + v
    periods = sorted({k for s in series.values() for k in s})
    if len(series) < 2 or len(periods) < 3:
        return None
    if any(v < 0 for s in series.values() for v in s.values()):
        return {'note': '指标含负值，比重无意义，不做结构分解'}
    # 组太多时保留最新期最大的 top 组，其余并为"其他"
    last = periods[-1]
    order = sorted(series, key=lambda g: -series[g].get(last, 0.0))
    if len(order) > top:
        other: Dict[str, float] = defaultdict(float)
        for g in order[top - 1:]:
            for k, v in series[g].items():
                other[k] += v
        series = {g: series[g] for g in order[:top - 1]}
        series[f'其他（{len(order) - top + 1} 组）'] = dict(other)
    total = {k: sum(s.get(k, 0.0) for s in series.values()) for k in periods}
    steps = []   # (期, {组: (上期占比, 本期增速)}, 总增速)
    for k0, k1 in zip(periods, periods[1:]):
        if total[k0] <= 0:
            continue
        row = {}
        for g, s in series.items():
            v0, v1 = s.get(k0), s.get(k1)
            if v0 and v1 is not None:
                row[g] = (v0 / total[k0], v1 / v0 - 1)
        steps.append((k1, row, total[k1] / total[k0] - 1))
    if len(steps) < 2:
        return None
    n_steps = len(steps)
    warnings: List[str] = []
    # 窗口：缺省 = 增速期数的一半（前半 vs 后半），最多 5 期。窗口只有 1 期时
    # 窗口内没有方差，标准误恒为 0，任何差异都会被判成"显著"——必须 ≥2 期
    max_w = n_steps // 2
    if window:
        w = window
        if w > max_w:
            warnings.append(f'--window {window} 超过增速期数（{n_steps}）的一半，'
                            f'前后窗口会重叠，已改为 {max(max_w, 1)}')
            w = max(max_w, 1)
    else:
        w = max(1, min(5, max_w))
    A, B = steps[:w], steps[-w:]
    se_ok = w >= 2
    if not se_ok:
        warnings.append(
            f'只有 {n_steps} 个逐期增速，每个窗口仅 {w} 期：窗口内没有方差，'
            '无法估计标准误，不判断显著性；分解数字只能描述方向，'
            '报告不得写"显著 / 主要来自"' + ('（期数太少，换更细的 --period 或补数据）'
                                       if window is None else '（加大 --window）'))

    def avg(win, g, idx):
        xs = [row[g][idx] for _, row, _ in win if g in row]
        return sum(xs) / len(xs) if xs else None
    groups, within, mix = [], 0.0, 0.0
    for g in series:
        wa, wb, ga, gb = avg(A, g, 0), avg(B, g, 0), avg(A, g, 1), avg(B, g, 1)
        if None in (wa, wb, ga, gb):
            continue
        wi = (wa + wb) / 2 * (gb - ga)
        mi = (wb - wa) * (ga + gb) / 2
        within += wi
        mix += mi
        groups.append({'group': g, 'share_a': round(wa, 4), 'share_b': round(wb, 4),
                       'growth_a_pct': round(ga * 100, 3), 'growth_b_pct': round(gb * 100, 3),
                       'within_pp': round(wi * 100, 3), 'mix_pp': round(mi * 100, 3)})
    groups.sort(key=lambda x: -abs(x['within_pp'] + x['mix_pp']))
    ta = sum(t for _, _, t in A) / len(A)
    tb = sum(t for _, _, t in B) / len(B)

    def var(xs, m):
        return sum((x - m) ** 2 for x in xs) / (len(xs) - 1) if len(xs) > 1 else 0.0
    # 两窗口均值差的标准误：月度 / 日度数据逐期增速噪声大，小窗口下分解结果可能全是噪声
    se = math.sqrt(var([t for _, _, t in A], ta) / len(A)
                   + var([t for _, _, t in B], tb) / len(B))
    if se_ok and se <= 1e-12:
        se_ok = False
        warnings.append('两窗口内逐期增速完全相同，标准误为 0，无法判断显著性')
    if not se_ok:
        # 标准误不可得：库内用 inf（任何效应都不"超出噪声"，data_insights 不出洞察），
        # 落盘 JSON 里被消毒为 null
        se = float('inf')
    sig_w, sig_m = abs(within) > 2 * se, abs(mix) > 2 * se
    if not se_ok:
        verdict = ('无法判断：窗口只有 1 期或窗口内增速无波动，标准误不可估计，'
                   '组内效应 / 结构效应是否超出噪声未知；只描述方向，不写"显著 / 主要来自"')
    elif not (sig_w or sig_m):
        verdict = ('两种效应都在噪声范围内（< 2 倍标准误）：窗口间增速差异不足以下结论，'
                   '加大 --window 或降低粒度（月 → 季 / 年）后再看')
    elif sig_w != sig_m:
        verdict = ('主要来自各组自身的变化，比重迁移的影响在噪声范围内' if sig_w else
                   '主要来自比重迁移（方向见 plain），各组自身变化在噪声范围内')
    elif within * mix < 0:
        verdict = ('组内效应与结构效应方向相反：整体增速的变化被结构迁移'
                   + ('抵消了一部分——各组自身的变化比整体数字显示的更剧烈'
                      if abs(within) > abs(mix) else
                      '反超——整体走势与多数组自身的走势相反（Simpson 型），报告必须点明'))
    else:
        verdict = ('两种效应同向：' + ('主要来自各组自身的变化'
                                    if abs(within) >= abs(mix) else '主要来自比重迁移'))
    # 结构效应的方向用白话写死：mix > 0 = 比重在往增速高的组转移，把整体增速抬高
    if abs(mix) < 1e-12:
        direction = '比重几乎没有迁移'
    elif mix > 0:
        direction = (f'比重在向增速更高的组转移，这一迁移把整体增速抬高了 {abs(mix) * 100:.2f} 个百分点'
                     '（结构效应为正）')
    else:
        direction = (f'比重在向增速更低的组转移，这一迁移把整体增速拉低了 {abs(mix) * 100:.2f} 个百分点'
                     '（结构效应为负）')
    wdir = ('各组自身增速普遍在' + ('加快' if within > 0 else '放慢')
            + f'，合计让整体增速{"提高" if within > 0 else "降低"} {abs(within) * 100:.2f} 个百分点')
    plain = f'{wdir}；{direction}。'
    if not se_ok:
        plain += '（标准误不可估计，以上只是方向，不能说明是否超出正常波动）'
    # 百分点口径只在增速温和时可解读：效应超过 100 个百分点、或两窗口增速相差超过 50 个百分点
    # （总量翻倍 / 腰斩、样本截断造成的断崖）时，"拉低 469 个百分点"这种数读者无法理解，
    # 报告照抄就是错；改成倍数 / 份额表述，并把 interpretable 标为 false
    interpretable = (abs(within) <= 1.0 and abs(mix) <= 1.0 and abs(tb - ta) <= 0.5)
    if not interpretable:
        ratio_txt = (f'整体从前窗口的平均逐期增速 {ta * 100:+.1f}% 变为后窗口的 {tb * 100:+.1f}%'
                     f'（变化 {(tb - ta) * 100:+.0f} 个百分点，幅度太大）')
        share_txt = ('组内效应与结构效应的大小之比约 '
                     f'{abs(within) / abs(mix):.1f} : 1' if abs(mix) > 1e-9 else '结构效应接近 0')
        plain = (f'{ratio_txt}。分解结果不能按"百分点"写进报告：各组自身变化的方向是'
                 f'{"加快" if within > 0 else "放慢"}、比重迁移的方向是'
                 f'{"向增速更高的组" if mix > 0 else ("向增速更低的组" if mix < 0 else "基本不变")}，'
                 f'{share_txt}。报告只写方向和主次（"主要来自各组自身的变化 / 主要来自比重迁移"），'
                 '不写数值；总量变化这么大时先查样本口径（截断、不完整期、汇总行）再归因')
    out = {
        'value_col': value_col, 'group_col': group_col,
        'window': w, 'window_auto': window is None, 'n_growth_steps': n_steps,
        'window_a': [A[0][0], A[-1][0]], 'window_b': [B[0][0], B[-1][0]],
        'plain': plain,
        'interpretable': interpretable,
        'significance_estimable': se_ok,
        'noise_rule': '"噪声范围内" = 效应绝对值 < 2 倍标准误（两窗口逐期增速均值差的标准误）；报告引用时写明这条口径',
        'total_growth_a_pct': round(ta * 100, 3), 'total_growth_b_pct': round(tb * 100, 3),
        'change_pp': round((tb - ta) * 100, 3),
        'within_pp': round(within * 100, 3), 'mix_pp': round(mix * 100, 3),
        'residual_pp': round(((tb - ta) - within - mix) * 100, 3),
        'noise_se_pp': round(se * 100, 3),
        'verdict': verdict, 'groups': groups,
        'units': ('*_pct 为百分数；*_pp 为百分点。within + mix + residual = change；'
                  'residual 来自窗口内组的进出，通常很小'),
        'note': (f'窗口 = 前 / 后各 {w} 期的逐期增速均值（共 {n_steps} 个逐期增速；'
                 + ('缺省 = 期数一半，最多 5' if window is None else '--window 指定')
                 + '）；用 --window 调整'),
    }
    if warnings:
        out['warnings'] = warnings
    return out


# ─── Simpson 悖论检测 ───────────────────────────────────────────────────────

def simpson_check(records: list, col_a: str, col_b: str, segment_col: str,
                  min_group_n: int = 10) -> Optional[Dict]:
    """整体 corr(a,b) 方向 vs 各分段内方向：方向反转即 Simpson 悖论信号。

    判定：|整体 r| ≥ 0.2，且按样本量加权 ≥70% 的分段内 r 与整体反号
    （分段 |r| ≥ 0.15 才计入投票）。
    """
    pairs_all: List[Tuple[float, float]] = []
    by_seg: Dict[str, List[Tuple[float, float]]] = defaultdict(list)
    for r in records:
        a, b = _to_float(r.get(col_a)), _to_float(r.get(col_b))
        if a is None or b is None:
            continue
        pairs_all.append((a, b))
        seg = str(r.get(segment_col, '')).strip()
        if seg:
            by_seg[seg].append((a, b))
    if len(pairs_all) < 30:
        return None
    overall = _pearson([p[0] for p in pairs_all], [p[1] for p in pairs_all])
    if overall is None or abs(overall) < 0.2:
        return None

    seg_stats = []
    for seg, pairs in by_seg.items():
        if len(pairs) < min_group_n:
            continue
        r = _pearson([p[0] for p in pairs], [p[1] for p in pairs])
        if r is None:
            continue
        seg_stats.append({'segment': seg, 'r': round(r, 4), 'n': len(pairs)})
    if len(seg_stats) < 2:
        return None
    voters = [s for s in seg_stats if abs(s['r']) >= 0.15]
    if not voters:
        return None
    w_total = sum(s['n'] for s in voters)
    w_reversed = sum(s['n'] for s in voters
                     if (s['r'] > 0) != (overall > 0))
    reversed_ratio = w_reversed / w_total if w_total else 0.0
    is_simpson = reversed_ratio >= 0.7
    return {
        'col_a': col_a, 'col_b': col_b, 'segment_col': segment_col,
        'overall_r': round(overall, 4),
        'is_simpson': is_simpson,
        'reversed_weight_ratio': round(reversed_ratio, 4),
        'segments': sorted(seg_stats, key=lambda s: -s['n']),
    }


# ─── Pareto / 集中度 ────────────────────────────────────────────────────────

def pareto(records: list, value_col: str, group_col: str = None,
           curve_points: int = 50) -> Optional[Dict]:
    """80/20 帕累托 + 集中度指数。group_col 缺省时每行视为一个实体。"""
    if group_col:
        sums = _group_sums(records, value_col, group_col)
        vals = sorted(sums.values(), reverse=True)
    else:
        vals = sorted((v for v in (_to_float(r.get(value_col))
                                   for r in records) if v is not None and v > 0),
                      reverse=True)
    vals = [v for v in vals if v > 0]
    n = len(vals)
    if n < 5:
        return None
    total = sum(vals)
    if total <= 0:
        return None
    shares = [v / total for v in vals]
    # 累计曲线 + 80% 覆盖点
    cum, cum_curve, idx80 = 0.0, [], None
    for i, s in enumerate(shares):
        cum += s
        cum_curve.append(cum)
        if idx80 is None and cum >= 0.8:
            idx80 = i + 1
    hhi = sum(s * s for s in shares)
    # Gini（离散，按降序 shares 换算）
    asc = sorted(shares)
    gini = (2 * sum((i + 1) * x for i, x in enumerate(asc)) / (n * sum(asc))
            - (n + 1) / n) if sum(asc) > 0 else 0.0
    cr4 = sum(shares[:4])
    step = max(1, n // curve_points)
    curve = [{'rank': i + 1, 'cum_share': round(cum_curve[i], 4)}
             for i in range(0, n, step)]
    if curve[-1]['rank'] != n:
        curve.append({'rank': n, 'cum_share': round(cum_curve[-1], 4)})
    return {
        'value_col': value_col, 'group_col': group_col,
        'n_entities': n,
        'top_n_for_80pct': idx80,
        'top_pct_for_80pct': round(idx80 / n * 100, 1) if idx80 else None,
        'top1_share': round(shares[0], 4),
        'cr4': round(cr4, 4),
        'hhi': round(hhi, 4),
        'gini': round(gini, 4),
        'curve': curve,
    }


# ─── 排名变动 ────────────────────────────────────────────────────────────────

def rank_shift(records: list, value_col: str, group_col: str, date_col: str,
               period: str = 'M', top: int = 10) -> Optional[Dict]:
    """逐期分组排名，对比首末期找蹿升 / 跌落者，附 bump 图数据。"""
    by_period: Dict[str, Dict[str, float]] = defaultdict(lambda: defaultdict(float))
    for r in records:
        d = parse_col_date(records, date_col, r.get(date_col))
        v = _to_float(r.get(value_col))
        g = str(r.get(group_col, '')).strip()
        if d is None or v is None or not g:
            continue
        by_period[_period_key(d, period)][g] += v
    keys = sorted(by_period.keys())
    if len(keys) < 2:
        return None

    def ranks(sums: Dict[str, float]) -> Dict[str, int]:
        # 次序键加名称：等值实体按 dict 迭代序排名会跨期不稳定，产生假变动
        ordered = sorted(sums.items(), key=lambda x: (-x[1], x[0]))
        return {name: i + 1 for i, (name, _) in enumerate(ordered)}

    r_first, r_last = ranks(by_period[keys[0]]), ranks(by_period[keys[-1]])
    common = set(r_first) & set(r_last)
    if len(common) < 3:
        return None
    movers = []
    for name in common:
        movers.append({
            'name': name,
            'rank_first': r_first[name],
            'rank_last': r_last[name],
            'rank_delta': r_first[name] - r_last[name],  # 正 = 上升
            'value_last': round(by_period[keys[-1]][name], 4),
        })
    movers.sort(key=lambda m: -abs(m['rank_delta']))
    # bump 数据：末期 top N 实体的逐期排名
    top_names = [name for name, _ in
                 sorted(by_period[keys[-1]].items(), key=lambda x: -x[1])[:top]]
    bump = {name: [] for name in top_names}
    for k in keys:
        rk = ranks(by_period[k])
        for name in top_names:
            bump[name].append(rk.get(name))
    return {
        'value_col': value_col, 'group_col': group_col,
        'period_first': keys[0], 'period_last': keys[-1],
        'n_periods': len(keys),
        'periods': keys,
        'n_entities': len(common),  # 截断前的实体总数（显著性分母用）
        'total_value_last': round(sum(by_period[keys[-1]].values()), 4),
        'movers': movers[:top],
        'bump': bump,
    }


# ─── RFM 分群 ────────────────────────────────────────────────────────────────

def rfm_segments(records: list, id_col: str, date_col: str, amount_col: str,
                 k: int = 4) -> Optional[Dict]:
    """构造 R/F/M 特征 → KMeans → 按簇心相对位置自动命名业务分群。
    明细级原语：内部全量聚合，禁止上游抽样。需 numpy。"""
    per_user: Dict[str, Dict[str, Any]] = {}
    max_date = None
    for r in records:
        uid = str(r.get(id_col, '')).strip()
        d = parse_col_date(records, date_col, r.get(date_col))
        v = _to_float(r.get(amount_col))
        if not uid or d is None or v is None:
            continue
        max_date = d if max_date is None or d > max_date else max_date
        u = per_user.setdefault(uid, {'last': d, 'freq': 0, 'monetary': 0.0})
        u['last'] = d if d > u['last'] else u['last']
        u['freq'] += 1
        u['monetary'] += v
    if len(per_user) < max(20, k * 5) or max_date is None:
        return None
    ids = list(per_user.keys())
    X = [[(max_date - per_user[u]['last']).days,
          float(per_user[u]['freq']),
          per_user[u]['monetary']] for u in ids]

    from data_analyze import kmeans
    km = kmeans(X, k=k)
    if km is None:
        return None
    labels = km['labels']
    centers = km['centers']  # 原始空间 [R, F, M]

    med = [sorted(c[i] for c in centers)[len(centers) // 2] for i in range(3)]

    def name_of(c: List[float]) -> str:
        r_good = c[0] <= med[0]   # recency 越小越好
        f_high = c[1] >= med[1]
        m_high = c[2] >= med[2]
        if r_good and f_high and m_high:
            return '高价值活跃'
        if not r_good and (f_high or m_high):
            return '高价值流失风险'
        if r_good and not f_high and not m_high:
            return '新客/低频'
        if not r_good and not f_high and not m_high:
            return '沉睡客户'
        return '一般价值'

    total_m = sum(per_user[u]['monetary'] for u in ids)
    segments = []
    for j in range(km['k']):
        members = [ids[i] for i in range(len(ids)) if labels[i] == j]
        seg_m = sum(per_user[u]['monetary'] for u in members)
        segments.append({
            'segment': name_of(centers[j]),
            'cluster': j,
            'n_users': len(members),
            'user_share': round(len(members) / len(ids), 4),
            'monetary_share': round(seg_m / total_m, 4) if total_m else None,
            'center': {
                'recency_days': round(centers[j][0], 1),
                'frequency': round(centers[j][1], 2),
                'monetary': round(centers[j][2], 2),
            },
        })
    segments.sort(key=lambda s: -(s['monetary_share'] or 0))
    # 分群名去重：k=4 时多个簇可能都命中"一般价值"，同名 segment 无法被引用
    seen_names: Dict[str, int] = {}
    for seg in segments:
        n = seen_names.get(seg['segment'], 0)
        seen_names[seg['segment']] = n + 1
        if n:
            seg['segment'] = f"{seg['segment']}{n + 1}"
    return {
        'id_col': id_col, 'amount_col': amount_col,
        'n_users': len(ids),
        'asof': max_date.isoformat(),
        'k': km['k'],
        'silhouette': km['silhouette'],
        'segments': segments,
    }


# ─── 漏斗转化 ────────────────────────────────────────────────────────────────

def funnel(records: list, stage_col: str, stages: List[str] = None,
           id_col: str = None) -> Optional[Dict]:
    """有序阶段转化率。stages 未给定时按数量降序推断顺序。
    id_col 给定时按去重用户数计数，否则按行数。"""
    counter: Dict[str, Any] = defaultdict(set) if id_col else defaultdict(int)
    for r in records:
        st = str(r.get(stage_col, '')).strip()
        if not st:
            continue
        if id_col:
            uid = str(r.get(id_col, '')).strip()
            if uid:
                counter[st].add(uid)
        else:
            counter[st] += 1
    counts = {st: (len(v) if id_col else v) for st, v in counter.items()}
    if len(counts) < 2:
        return None
    unmatched_stages = []
    if stages:
        order = [s for s in stages if s in counts]
        # 拼错 / 数据中不存在的阶段不能静默丢弃——丢掉后输出的仍是
        # 一个"看起来正常"的漏斗，这是最坏的一类失败
        unmatched_stages = [s for s in stages if s not in counts]
        if len(order) < 2:
            return None
    else:
        order = [s for s, _ in sorted(counts.items(), key=lambda x: -x[1])]

    steps = []
    for i, st in enumerate(order):
        c = counts[st]
        conv = c / counts[order[i - 1]] * 100 if i > 0 and counts[order[i - 1]] else None
        step = {
            'stage': st,
            'count': c,
            'step_conversion_pct': round(conv, 2) if conv is not None else None,
            'overall_pct': round(c / counts[order[0]] * 100, 2)
                           if counts[order[0]] else None,
        }
        # id 模式下补充相邻阶段用户交集率：阶段用户不相交时
        # 计数比值不是"转化率"，交集率能暴露这种数据形态
        if id_col and i > 0:
            prev_users, cur_users = counter[order[i - 1]], counter[st]
            inter = len(prev_users & cur_users)
            step['prev_stage_overlap_pct'] = (
                round(inter / len(cur_users) * 100, 2) if cur_users else None)
        steps.append(step)
    drops = [s for s in steps[1:] if s['step_conversion_pct'] is not None]
    worst = min(drops, key=lambda s: s['step_conversion_pct']) if drops else None
    result = {
        'stage_col': stage_col,
        'count_unit': 'distinct_' + id_col if id_col else 'rows',
        'stage_order_inferred': stages is None,
        'steps': steps,
        'overall_conversion_pct': steps[-1]['overall_pct'],
        'worst_step': worst,
    }
    if unmatched_stages:
        result['unmatched_stages'] = unmatched_stages
        result['warning'] = (f'--stages 中 {unmatched_stages} 在数据中不存在'
                             f'（可用阶段: {sorted(counts)[:12]}），已跳过；'
                             '请核对阶段名')
    if id_col:
        low_overlap = [s['stage'] for s in steps[1:]
                       if s.get('prev_stage_overlap_pct') is not None
                       and s['prev_stage_overlap_pct'] < 50]
        if low_overlap:
            result['warning_overlap'] = (
                f'阶段 {low_overlap} 与上一阶段的用户交集率低于 50%，'
                '各阶段用户群可能不是同一批人，转化率解读需谨慎')
    return result


# ─── Cohort 留存 ─────────────────────────────────────────────────────────────

def _period_index(d, period: str) -> int:
    """把日期映射为整数期号，便于算偏移。"""
    p = period.upper()
    if p == 'M':
        return d.year * 12 + d.month - 1
    if p == 'Q':
        return d.year * 4 + (d.month - 1) // 3
    if p == 'W':
        # 连续周号（0001-01-01 是周一）。不能用 iso_year*53+iso_week：
        # 52 周年份跨年时相邻两周索引差 2，留存矩阵会整体错位出现假空洞
        return (d.toordinal() - 1) // 7
    if p == 'Y':
        return d.year
    return d.toordinal()


def cohort_retention(records: list, id_col: str, date_col: str,
                     period: str = 'M', max_cohorts: int = 12,
                     max_offset: int = 12) -> Optional[Dict]:
    """首活跃期 cohort × 期偏移留存矩阵。
    明细级原语：内部全量聚合，禁止上游抽样（否则留存分母残缺）。"""
    first: Dict[str, int] = {}
    label: Dict[int, str] = {}
    for r in records:
        uid = str(r.get(id_col, '')).strip()
        d = parse_col_date(records, date_col, r.get(date_col))
        if not uid or d is None:
            continue
        pi = _period_index(d, period)
        label[pi] = _period_key(d, period)
        if uid not in first or pi < first[uid]:
            first[uid] = pi
    if not first:
        return None

    cohorts: Dict[int, set] = defaultdict(set)
    for uid, pi in first.items():
        cohorts[pi].add(uid)
    cohort_keys = sorted(cohorts.keys())[-max_cohorts:]
    if len(cohort_keys) < 2:
        return None

    # cohort × offset 活跃集合
    active_matrix: Dict[Tuple[int, int], set] = defaultdict(set)
    for r in records:
        uid = str(r.get(id_col, '')).strip()
        d = parse_col_date(records, date_col, r.get(date_col))
        if not uid or d is None:
            continue
        c = first[uid]
        if c not in cohorts or c not in cohort_keys:
            continue
        offset = _period_index(d, period) - c
        if 0 <= offset <= max_offset:
            active_matrix[(c, offset)].add(uid)

    matrix = []
    curve_num = [0.0] * (max_offset + 1)
    curve_den = [0] * (max_offset + 1)
    # 掩码基于日历上数据覆盖到的最大期（c+o 期是否已发生）。
    # 不能用"该 cohort 的最后活跃期"：那会把彻底流失的 cohort 从后续期
    # 的分母中剔除（真值 0% 被记成 null），平均留存曲线必然向上偏
    max_pi = max(label.keys())
    for c in cohort_keys:
        size = len(cohorts[c])
        row = {'cohort': label.get(c, str(c)), 'size': size, 'retention': []}
        for o in range(0, max_offset + 1):
            if c + o > max_pi:
                row['retention'].append(None)
                continue
            n_active = len(active_matrix.get((c, o), set()))
            pct = round(n_active / size * 100, 1) if size else None
            row['retention'].append(pct)
            if pct is not None:
                curve_num[o] += n_active
                curve_den[o] += size
        matrix.append(row)
    avg_curve = [round(curve_num[o] / curve_den[o] * 100, 1)
                 if curve_den[o] else None for o in range(max_offset + 1)]
    return {
        'id_col': id_col, 'period': period,
        'n_users': len(first),
        'n_cohorts': len(cohort_keys),
        'max_offset': max_offset,
        'matrix': matrix,
        'avg_retention_curve': avg_curve,
    }


# ─── 金融组合指标 ────────────────────────────────────────────────────────────

_PPY = {'D': 252, 'W': 52, 'M': 12, 'Q': 4, 'Y': 1}


def finance_metrics(records: list, price_col: str, date_col: str = None,
                    bench_col: str = None, rf: float = 0.0,
                    freq: str = None) -> Optional[Dict]:
    """从价格序列计算：总收益、年化收益/波动、Sharpe、最大回撤、
    滚动波动率高低区间、收益分布肥尾，及对基准的 beta / 相关。

    freq 为行频率（年化用）：None 时按相邻日期的中位间隔自动推断，
    推断不了（无日期列）回退按日频。错误的 freq 会让年化波动 / Sharpe
    偏差数倍（日频 vs 月频差 √(252/12)≈4.6 倍）。"""
    rows = []
    for r in records:
        p = _to_float(r.get(price_col))
        if p is None or p <= 0:
            continue
        d = parse_col_date(records, date_col, r.get(date_col)) if date_col else None
        b = _to_float(r.get(bench_col)) if bench_col else None
        rows.append((d, p, b))
    if date_col:
        rows = [x for x in rows if x[0] is not None]
        rows.sort(key=lambda x: x[0])
    if len(rows) < 20:
        return None
    dates = [x[0] for x in rows]
    prices = [x[1] for x in rows]
    n = len(prices)
    rets = [prices[i + 1] / prices[i] - 1 for i in range(n - 1)]
    if freq is None:
        freq = 'D'
        if date_col and n >= 3:
            gaps = sorted((dates[i + 1] - dates[i]).days
                          for i in range(n - 1))
            med_gap = gaps[len(gaps) // 2]
            if med_gap >= 250:
                freq = 'Y'
            elif med_gap >= 60:
                freq = 'Q'
            elif med_gap >= 20:
                freq = 'M'
            elif med_gap >= 5:
                freq = 'W'
    ppy = _PPY.get(freq.upper(), 252)
    years = (n - 1) / ppy
    mean_r = sum(rets) / len(rets)
    var_r = sum((r - mean_r) ** 2 for r in rets) / max(len(rets) - 1, 1)
    vol_ann = math.sqrt(var_r) * math.sqrt(ppy)
    total_ret = prices[-1] / prices[0] - 1
    cagr = ((prices[-1] / prices[0]) ** (1 / years) - 1) if years > 0.2 else None
    sharpe = ((mean_r * ppy - rf) / vol_ann) if vol_ann > 0 else None

    # 最大回撤
    peak, peak_i = prices[0], 0
    mdd, mdd_peak_i, mdd_trough_i = 0.0, 0, 0
    for i, p in enumerate(prices):
        if p > peak:
            peak, peak_i = p, i
        dd = p / peak - 1
        if dd < mdd:
            mdd, mdd_peak_i, mdd_trough_i = dd, peak_i, i
    recover_i = None
    for i in range(mdd_trough_i, n):
        if prices[i] >= prices[mdd_peak_i]:
            recover_i = i
            break

    def _lab(i: int) -> str:
        return dates[i].isoformat() if dates[i] else str(i)

    # 滚动波动率高低区间
    w = max(10, min(30, len(rets) // 5))
    roll = []
    for i in range(len(rets) - w + 1):
        seg = rets[i:i + w]
        m = sum(seg) / w
        roll.append(math.sqrt(sum((x - m) ** 2 for x in seg) / (w - 1))
                    * math.sqrt(ppy))
    med_vol = sorted(roll)[len(roll) // 2] if roll else 0.0
    hi_i = max(range(len(roll)), key=lambda i: roll[i]) if roll else None

    # 收益偏度 / 峰度（肥尾）
    sd = math.sqrt(var_r)
    skew = (sum(((r - mean_r) / sd) ** 3 for r in rets) / len(rets)
            if sd > 0 else 0.0)
    kurt = (sum(((r - mean_r) / sd) ** 4 for r in rets) / len(rets) - 3
            if sd > 0 else 0.0)

    out: Dict[str, Any] = {
        'price_col': price_col, 'n_periods': n, 'freq': freq,
        'range': [_lab(0), _lab(n - 1)],
        'total_return_pct': round(total_ret * 100, 2),
        'cagr_pct': round(cagr * 100, 2) if cagr is not None else None,
        'volatility_ann_pct': round(vol_ann * 100, 2),
        'sharpe': round(sharpe, 3) if sharpe is not None else None,
        'max_drawdown': {
            'pct': round(mdd * 100, 2),
            'peak': _lab(mdd_peak_i),
            'trough': _lab(mdd_trough_i),
            'recovered': _lab(recover_i) if recover_i is not None else None,
        },
        'volatility_regime': ({
            'median_rolling_vol_pct': round(med_vol * 100, 2),
            'max_rolling_vol_pct': round(roll[hi_i] * 100, 2),
            'max_vol_window_start': _lab(hi_i),
            'is_high_regime_now': roll[-1] > 1.5 * med_vol,
        } if roll else None),
        'return_skewness': round(skew, 3),
        'return_excess_kurtosis': round(kurt, 3),
        'fat_tail': kurt > 1.0,
    }
    if bench_col:
        pairs = [(rows[i + 1][1] / rows[i][1] - 1,
                  rows[i + 1][2] / rows[i][2] - 1)
                 for i in range(n - 1)
                 if rows[i][2] and rows[i + 1][2]]
        if len(pairs) >= 20:
            ra = [p[0] for p in pairs]
            rb = [p[1] for p in pairs]
            mb = sum(rb) / len(rb)
            var_b = sum((x - mb) ** 2 for x in rb) / max(len(rb) - 1, 1)
            ma = sum(ra) / len(ra)
            cov = sum((a - ma) * (b - mb) for a, b in pairs) / max(len(pairs) - 1, 1)
            out['benchmark'] = {
                'col': bench_col,
                'beta': round(cov / var_b, 3) if var_b > 0 else None,
                'correlation': _pearson(ra, rb) and round(_pearson(ra, rb), 4),
            }
    return out


# ─── 生存分析（Kaplan-Meier） ────────────────────────────────────────────────

_EVENT_TRUE = {'1', '1.0', 'true', 'yes', 'y', '是', '离职', 'churned', 'left',
               'terminated', 'quit'}


def _event_flag(v) -> int:
    """事件列解析：Excel/TSV 经 load_data 读入后整型列会变成 "1.0" 这类
    浮点字符串，只认 '1' 会把全部事件当删失。非零数值一律视为事件发生。"""
    s = str(v).strip().lower()
    if s in _EVENT_TRUE:
        return 1
    f = _to_float(s)
    return 1 if f is not None and f != 0 else 0


def survival_km(records: list, duration_col: str = None,
                event_col: str = None, start_col: str = None,
                end_col: str = None, max_curve_points: int = 60
                ) -> Optional[Dict]:
    """Kaplan-Meier 生存曲线：从开始到事件发生的留存时长分布。
    通用算法，任务实例：订阅流失、会员留存、设备故障间隔。两种输入：
    ① duration_col（时长数值）+ event_col（1=事件发生，0=删失）；
    ② start_col + end_col（结束为空 = 仍在留存，删失点取数据内最大日期）。
    返回曲线、留存中位数、风险峰值区间（离散 hazard）。"""
    obs: List[Tuple[float, int]] = []  # (duration, event)
    if duration_col:
        for r in records:
            t = _to_float(r.get(duration_col))
            if t is None or t < 0:
                continue
            ev = 1
            if event_col is not None:
                ev = _event_flag(r.get(event_col, ''))
            obs.append((t, ev))
        unit = duration_col
    elif start_col and end_col:
        parsed = []
        max_end = None
        for r in records:
            s = parse_col_date(records, start_col, r.get(start_col))
            e = parse_col_date(records, end_col, r.get(end_col))
            if s is None:
                continue
            parsed.append((s, e))
            for d in (s, e):
                if d and (max_end is None or d > max_end):
                    max_end = d
        if max_end is None:
            return None
        # 按天计时长：按月取整会把所有不足一个月的留存塌成 0，
        # 日级数据（订阅流失/设备故障）得到的是废曲线
        for s, e in parsed:
            end = e if e is not None else max_end
            obs.append((float((end - s).days), 1 if e is not None else 0))
        unit = 'days'
    else:
        return None
    obs = [(t, e) for t, e in obs if t >= 0]
    if len(obs) < 30 or not any(e for _, e in obs):
        return None

    obs.sort()
    n_total = len(obs)
    event_times = sorted({t for t, e in obs if e == 1})
    s = 1.0
    curve = [{'t': 0, 'survival': 1.0}]
    median_t = None
    # 排序后用二分定位 n_risk、预计数事件数：逐事件时刻全量扫 obs 是
    # O(n × 事件时刻数)，连续型时长的十万行会长时间无输出
    import bisect
    times_sorted = [t for t, _ in obs]
    events_at: Dict[float, int] = defaultdict(int)
    for t, e in obs:
        if e == 1:
            events_at[t] += 1
    for t in event_times:
        n_risk = n_total - bisect.bisect_left(times_sorted, t)
        d = events_at[t]
        if n_risk <= 0:
            break
        s *= (1 - d / n_risk)
        curve.append({'t': round(t, 2), 'survival': round(s, 4)})
        if median_t is None and s <= 0.5:
            median_t = t
    if len(curve) > max_curve_points:
        step = max(1, len(curve) // max_curve_points)
        curve = curve[::step] + ([curve[-1]] if curve[-1] not in curve[::step]
                                 else [])

    # 离散 hazard：按时长分桶找事件率峰值
    max_t = max(t for t, _ in obs)
    bucket = max(1.0, round(max_t / 24))
    hz: Dict[int, Dict[str, int]] = defaultdict(lambda: {'events': 0, 'risk': 0})
    for t, e in obs:
        b = int(t // bucket)
        if e == 1:
            hz[b]['events'] += 1
    for b in list(hz.keys()):
        thr = b * bucket
        hz[b]['risk'] = n_total - bisect.bisect_left(times_sorted, thr)
    hazard = [{'bucket_start': b * bucket,
               'bucket_end': (b + 1) * bucket,
               'hazard_pct': round(v['events'] / v['risk'] * 100, 2)
               if v['risk'] >= 10 else None,
               'events': v['events']}
              for b, v in sorted(hz.items())]
    valid_h = [h for h in hazard if h['hazard_pct'] is not None]
    peak = max(valid_h, key=lambda h: h['hazard_pct']) if valid_h else None
    return {
        'unit': unit,
        'n': n_total,
        'n_events': sum(e for _, e in obs),
        'event_rate_pct': round(sum(e for _, e in obs) / n_total * 100, 1),
        'median_survival': median_t,
        'curve': curve,
        'hazard_peak': peak,
        'hazard': hazard,
    }


# ─── 分层对标 ────────────────────────────────────────────────────────────────

def stratified_benchmark(records: list, value_col: str, group_col: str,
                         stratum_col: str = None, min_n: int = 5,
                         flag_gap_pct: float = 8.0) -> Optional[Dict]:
    """分层组间对标：在同一层（stratum）内比较各组中位数与层基准的差距，
    再按人数加权汇总到组，找出系统性偏高/偏低的组。

    通用算法，任务实例：同城市等级门店坪效对比、同价位段商品毛利对比、
    同层级团队人效对比。stratum_col 给定时在层内比较（推荐），
    否则直接组间比较（结果会混入层结构差异，输出会注明）。"""
    rows = []
    n_dropped_nonpos = 0
    for r in records:
        s = _to_float(r.get(value_col))
        g = str(r.get(group_col, '')).strip()
        if s is None or not g:
            continue
        if s <= 0:
            # 比值口径（median/st_med）不适用非正值，但不能不声不响地丢：
            # 亏损门店/负毛利整行被剔除会系统性抬高层中位数
            n_dropped_nonpos += 1
            continue
        st = str(r.get(stratum_col, '')).strip() if stratum_col else '_all'
        rows.append((g, st, s))
    if len(rows) < 30:
        return None

    def median(xs: List[float]) -> float:
        ss = sorted(xs)
        m = len(ss)
        return ss[m // 2] if m % 2 else (ss[m // 2 - 1] + ss[m // 2]) / 2

    by_stratum: Dict[str, List[Tuple[str, float]]] = defaultdict(list)
    for g, st, s in rows:
        by_stratum[st].append((g, s))

    # 组 → 各层内 gap 的加权汇总
    group_acc: Dict[str, Dict[str, float]] = defaultdict(
        lambda: {'w': 0.0, 'gap_w': 0.0, 'n': 0})
    stratum_detail = []
    for st, pairs in by_stratum.items():
        st_med = median([s for _, s in pairs])
        by_g: Dict[str, List[float]] = defaultdict(list)
        for g, s in pairs:
            by_g[g].append(s)
        for g, vals in by_g.items():
            if len(vals) < min_n:
                continue
            gap = (median(vals) / st_med - 1) * 100 if st_med > 0 else 0.0
            group_acc[g]['w'] += len(vals)
            group_acc[g]['gap_w'] += gap * len(vals)
            group_acc[g]['n'] += len(vals)
            stratum_detail.append({
                'stratum': st, 'group': g, 'n': len(vals),
                'median': round(median(vals), 2),
                'stratum_median': round(st_med, 2),
                'gap_pct': round(gap, 2),
            })
    groups = []
    for g, acc in group_acc.items():
        if acc['w'] <= 0:
            continue
        gap = acc['gap_w'] / acc['w']
        groups.append({
            'group': g, 'n': int(acc['n']),
            'weighted_gap_pct': round(gap, 2),
            'flagged': abs(gap) >= flag_gap_pct,
        })
    if not groups:
        return None
    groups.sort(key=lambda x: x['weighted_gap_pct'])
    result = {
        'value_col': value_col, 'group_col': group_col,
        'stratum_col': stratum_col,
        'stratum_controlled': stratum_col is not None,
        'note': (None if stratum_col else
                 '未控制分层：组间差距可能来自层结构不同，谨慎解读'),
        'groups': groups,
        'flagged': [g for g in groups if g['flagged']],
        'detail': sorted(stratum_detail, key=lambda x: x['gap_pct'])[:20],
    }
    if n_dropped_nonpos:
        result['n_dropped_nonpositive'] = n_dropped_nonpos
        result['dropped_note'] = (
            f'已剔除 {n_dropped_nonpos} 条非正值记录（比值口径不适用负值/零），'
            '若亏损/负值本身是分析对象，本结果不适用')
    return result


# ─── CLI ─────────────────────────────────────────────────────────────────────

# ─── 面板（实体 × 时间）──────────────────────────────────────────────────────

_NON_ADDITIVE = ('rate', 'ratio', 'pct', 'percent', '%', 'index', 'avg', 'mean',
                 'price', 'per ', 'per_', 'score', '率', '比', '指数', '均', '价',
                 '人均', '占比', '得分')


def panel_metrics(records: list, entity_col: str, date_col: str, value_col: str,
                  period: str = 'Y', top: int = 10, recent: int = 5,
                  additive: Optional[bool] = None) -> Optional[Dict]:
    """面板数据（每个实体一条时间序列）的核心事实，全部在逐期全量数据上计算：

    - latest：最新一期排名、top-N 占比（可加指标才算占比）、首期 top-N 对比
    - growth：全期 CAGR 与近 recent 期 CAGR 的领先 / 落后者（基期过小的实体单列）
    - peak：已低于自身历史峰值的实体及回落幅度
    - crossings：最新一期头部实体之间的历史超越（精确到期，不从降采样图上读）
    - shocks：单实体逐期变化相对滚动中位数的突变（|z|>4 且偏离 >2 个百分点）

    输入必须是已剔除汇总行的明细（data_import.py split），否则 World / 区域会霸榜。
    """
    series: Dict[str, Dict[str, float]] = defaultdict(dict)
    for r in records:
        e = str(r.get(entity_col, '')).strip()
        d = parse_col_date(records, date_col, r.get(date_col))
        v = _to_float(r.get(value_col))
        if not e or d is None or v is None:
            continue
        k = _period_key(d, period)
        series[e][k] = series[e].get(k, 0.0) + v
    periods = sorted({k for s in series.values() for k in s})
    if len(series) < 3 or len(periods) < 3:
        return None
    if additive is None:
        low = value_col.lower()
        additive = not any(w in low for w in _NON_ADDITIVE)
    first, last = periods[0], periods[-1]
    n_years = len(periods) - 1

    def _numtxt(x: float) -> str:
        return f'{x:,.0f}' if abs(x) >= 1000 else f'{x:g}'

    def cagr(a: float, b: float, steps: int) -> Optional[float]:
        if a is None or b is None or a <= 0 or b <= 0 or steps <= 0:
            return None
        return (b / a) ** (1 / steps) - 1

    # latest 截面
    cur = {e: s[last] for e, s in series.items() if last in s}
    ranked = sorted(cur.items(), key=lambda kv: -kv[1])
    total = sum(cur.values()) if additive else None
    first_vals = {e: s[first] for e, s in series.items() if first in s}
    first_rank = {e: i + 1 for i, (e, _) in
                  enumerate(sorted(first_vals.items(), key=lambda kv: -kv[1]))}
    def _head_item(i, e, v):
        # 头部实体的全期倍数 / CAGR 一并给出：报告点评每个头部实体时最常顺手写
        # "增长了 X 倍"，不给就只能心算
        fv = series[e].get(first)
        g = cagr(fv, v, n_years)
        return {'rank': i + 1, 'entity': e, 'value': round(v, 4),
                'share': round(v / total, 4) if total else None,
                'rank_first': first_rank.get(e),
                'first_value': round(fv, 4) if fv is not None else None,
                'multiple': round(v / fv, 3) if fv else None,
                'cagr': round(g, 5) if g is not None else None}

    latest = {
        'period': last, 'n_entities': len(cur),
        'top': [_head_item(i, e, v) for i, (e, v) in enumerate(ranked[:top])],
        'multiple_note': 'multiple = 最新期 ÷ 首期（"是原来的 X 倍"），不是"增长了 X 倍"',
    }
    if total:
        latest['total'] = round(total, 4)
        latest['share_denominator'] = ('明细之和；原表有总计行（World / 合计）时，'
                                       '报告占比改用总计行作分母')
        latest['top_n_share'] = round(sum(v for _, v in ranked[:top]) / total, 4)
        ft = sum(first_vals.values())
        if ft > 0 and len(first_vals) >= top:
            latest['top_n_share_first'] = round(
                sum(sorted(first_vals.values(), reverse=True)[:top]) / ft, 4)
    top_now = {e for e, _ in ranked[:top]}
    top_first = {e for e, _ in sorted(first_vals.items(),
                                      key=lambda kv: -kv[1])[:top]}
    latest['entered_top'] = sorted(top_now - top_first)
    latest['left_top'] = sorted(top_first - top_now)
    # 名次一并给出：只给名字时，"从第 X 名升到第 Y 名"只能凭印象写
    cur_rank = {e: i + 1 for i, (e, _) in enumerate(ranked)}

    def _moved(e):
        return {'entity': e, 'rank_first': first_rank.get(e),
                'rank_last': cur_rank.get(e),
                'first_value': round(first_vals[e], 4) if e in first_vals else None,
                'value': round(cur[e], 4) if e in cur else None}
    latest['entered_detail'] = [_moved(e) for e in latest['entered_top']]
    latest['left_detail'] = [_moved(e) for e in latest['left_top']]
    # 首期的头部名单多给 5 名：第 N+1、N+2 名是"谁在不在前 N"最容易说错的地方
    latest['first_top'] = [
        {'rank': i + 1, 'entity': e, 'value': round(v, 4), 'rank_last': cur_rank.get(e)}
        for i, (e, v) in enumerate(sorted(first_vals.items(),
                                          key=lambda kv: -kv[1])[:top + 5])]
    vals_sorted = sorted(cur.values())
    latest['median'] = round(vals_sorted[len(vals_sorted) // 2], 4)

    # 增长：全期与近期；基期低于首期中位数 10% 的实体单列（小基数倍数失真）
    base_floor = sorted(first_vals.values())[len(first_vals) // 2] * 0.1 \
        if first_vals else 0
    full, small = [], []
    for e, s in series.items():
        g = cagr(s.get(first), s.get(last), n_years)
        if g is None:
            continue
        item = {'entity': e, 'cagr': round(g, 5),
                'multiple': round(s[last] / s[first], 3),
                'start': round(s[first], 4), 'end': round(s[last], 4)}
        (full if s[first] >= base_floor else small).append(item)
    full.sort(key=lambda x: -x['cagr'])
    small.sort(key=lambda x: -x['cagr'])
    for x in small:
        x['small_base'] = True
    # 最慢 / 下降名单不受基期门槛限制：小基数只会夸大"倍数"，不会把下降变成增长。
    # 按门槛过滤会让名单漏项，而报告往往接着对整份名单做概括（"全部位于某地区"）
    everyone = sorted(full + small, key=lambda x: x['cagr'])
    declined = [x for x in everyone if x['cagr'] < 0]
    rp = periods[-1 - recent] if len(periods) > recent else first
    rec = []
    for e, s in series.items():
        g = cagr(s.get(rp), s.get(last), periods.index(last) - periods.index(rp))
        if g is not None:
            rec.append({'entity': e, 'cagr': round(g, 5),
                        'change_pct': round(s[last] / s[rp] - 1, 4)})
    rec.sort(key=lambda x: -x['cagr'])
    growth = {
        'span': [first, last], 'base_floor': round(base_floor, 4),
        'fastest': full[:top], 'slowest': everyone[:top],
        # 不设门槛的真实最快名单：写"增长最快"时默认用它，小基数的带 small_base 标记
        'fastest_all': everyone[::-1][:top],
        'small_base_fastest': small[:5],
        'n_declined_full': len(declined),
        'declined_full': [x['entity'] for x in declined[:40]],
        'filter_note': ('fastest 只含首期 ≥ base_floor 的实体，小基数的单列在 small_base_fastest；'
                        'fastest_all / slowest / declined_full 不设门槛（small_base 标记小基数）。'
                        '写"增长最快"要么用 fastest_all，要么写明"期初规模 ≥ base_floor 的实体中"。'
                        '报告写"最快 / 最慢 / 全部属于某类"前，先对照这两份完整名单'),
        'filtered': {'fastest': f'只含首期 ≥ {_numtxt(base_floor)}（首期中位数的 10%）的实体；不设门槛的见 fastest_all'},
        'recent_span': [rp, last], 'recent_fastest': rec[:top],
        'recent_slowest': rec[::-1][:top],
        'n_declined_recent': sum(1 for x in rec if x['cagr'] < 0),
    }

    # 峰值回落
    below = []
    for e, s in series.items():
        if last not in s:
            continue
        pk = max(s, key=lambda k: s[k])
        if pk != last and s[pk] > 0:
            below.append({'entity': e, 'peak_period': pk,
                          'peak': round(s[pk], 4), 'latest': round(s[last], 4),
                          'drop_pct': round(s[last] / s[pk] - 1, 4)})
    below.sort(key=lambda x: x['drop_pct'])
    med = latest['median']
    peak = {'n_below_peak': len(below),
            'n_below_peak_1pct': sum(1 for b in below if b['drop_pct'] < -0.01),
            'largest_drops': [b for b in below if b['peak'] >= med][:top],
            # 不设门槛的真实"回落最深"名单：写"回落最深 / 降幅最大"时默认用它
            'largest_drops_all': below[:top],
            'peak_floor': round(med, 4),
            'recently_peaked': sorted(
                [b for b in below if b['peak'] >= med
                 and periods.index(b['peak_period']) >= len(periods) - 1 - recent],
                key=lambda b: -b['peak'])[:top],
            'filtered': {
                'largest_drops': f'只含峰值 ≥ {_numtxt(med)}（最新一期中位数）的实体；不设门槛的见 largest_drops_all',
                'recently_peaked': f'只含峰值 ≥ {_numtxt(med)}（最新一期中位数）的实体'}}

    # 头部实体之间的历史超越：逐期比较，记录每次先后顺序翻转的那一期
    heads = [e for e, _ in ranked[:min(top, 8)]]
    crossings = []
    for i in range(len(heads)):
        for j in range(i + 1, len(heads)):
            a, b = heads[i], heads[j]
            prev = None
            for k in periods:
                va, vb = series[a].get(k), series[b].get(k)
                if va is None or vb is None:
                    continue
                sign = va > vb
                if prev is not None and sign != prev:
                    lead, lag = (a, b) if sign else (b, a)
                    crossings.append({'period': k, 'overtaker': lead,
                                      'overtaken': lag,
                                      'values': {lead: round(series[lead][k], 4),
                                                 lag: round(series[lag][k], 4)}})
                prev = sign
    crossings.sort(key=lambda c: c['period'], reverse=True)

    # 单实体冲击：逐期变化率 vs 5 期滚动中位数
    shocks = []
    for e, s in series.items():
        ks = [k for k in periods if k in s]
        ch = []
        for p0, p1 in zip(ks, ks[1:]):
            if s[p0] > 0:
                ch.append((p1, (s[p1] / s[p0] - 1) * 100))
        if len(ch) < 8:
            continue
        xs = [c for _, c in ch]
        resid = []
        for idx in range(len(xs)):
            w = sorted(xs[max(0, idx - 2):idx + 3])
            resid.append(xs[idx] - w[len(w) // 2])
        mu = sum(resid) / len(resid)
        sd = math.sqrt(sum((r - mu) ** 2 for r in resid) / len(resid)) or 0
        if sd == 0:
            continue
        for (k, c), r in zip(ch, resid):
            z = (r - mu) / sd
            if abs(z) > 4 and abs(r) > 2:
                shocks.append({'entity': e, 'period': k,
                               'change_pct': round(c, 2),
                               'expected_pct': round(c - r, 2),
                               'z': round(z, 1)})
    shocks.sort(key=lambda x: -abs(x['change_pct'] - x['expected_pct']))

    return {'entity_col': entity_col, 'value_col': value_col,
            'period': period, 'periods': [first, last],
            'n_periods': len(periods), 'additive': additive,
            'latest': latest, 'growth': growth, 'peak': peak,
            'crossings': crossings[:10], 'shocks': shocks[:15],
            'n_shocks': len(shocks),
            'shock_rule': ('逐期变化率与前后 5 期滚动中位数的残差，|z|>4 且偏离 >2 个百分点；'
                           '只统计有 ≥8 期变化的实体。报告引用 n_shocks 时写明这条口径'),
            'charts': panel_chart_data(series, periods, ranked, crossings,
                                       top=top)}


def panel_chart_data(series: Dict[str, Dict[str, float]], periods: list,
                     ranked: list, crossings: list, top: int = 10) -> Dict:
    """面板图表的现成数据：单位已换算、横轴覆盖到最新一期、事件期不被抽掉。

    报告里的图表数组照抄这里，不要自己从长 JSON 里挑点、换单位——
    手挑的点会错年份、错实体，手换算的单位会错位数。"""
    from data_import import nice_scale, scaled, downsample_labels
    heads = [e for e, _ in ranked[:top]]
    events = sorted({c['period'] for c in crossings})
    mx = max((abs(series[e][k]) for e in heads for k in series[e]), default=0)
    div, unit = nice_scale(mx)
    labels = downsample_labels(periods, 100, keep=events)
    out = {
        'unit': unit, 'divisor': div,
        'top_series': {
            'labels': labels,
            'series': [{'entity': e,
                        'data': [scaled(series[e].get(k), div, mx) for k in labels]}
                       for e in heads],
            'note': '同一组迷你图 / 折线共用这套 labels 和 yMin=0、yMax=y_max，'
                    '不要另挑年份',
            'y_max': scaled(mx, div, mx),
        },
    }
    if crossings:
        c = max(crossings, key=lambda c: max(c['values'].values()))
        pair = [c['overtaker'], c['overtaken']]
        pmx = max(abs(series[e][k]) for e in pair for k in series[e])
        pdiv, punit = nice_scale(pmx)
        out['crossing_series'] = {
            'period': c['period'], 'pair': pair, 'unit': punit, 'divisor': pdiv,
            'labels': list(periods) if len(periods) <= 100 else
            downsample_labels(periods, 100, keep=[c['period']]),
            'note': 'markPoint 的 coord 横坐标必须等于 period，横轴必须含 period 和最新一期',
        }
        out['crossing_series']['series'] = [
            {'entity': e, 'data': [scaled(series[e].get(k), pdiv, pmx)
                                   for k in out['crossing_series']['labels']]}
            for e in pair]
    # 排名折线：逐期全量（≤100 期），最新一期与超越期自然在内。
    # 不再抽到 20 期再补插事件期——那样横轴间隔不均（1965、1969、1974……2005、2006），
    # 类目轴会把不等间隔画成等距，时间被扭曲。期数多时模板里关掉 symbol 即可
    rank_heads = heads[:8]
    rl = downsample_labels(periods, 100, keep=[p for p in events if p in periods])
    ranks = {}
    for k in rl:
        order = sorted((e for e in series if k in series[e]),
                       key=lambda e: -series[e][k])
        pos = {e: i + 1 for i, e in enumerate(order)}
        for e in rank_heads:
            ranks.setdefault(e, []).append(pos.get(e))
    out['rank_series'] = {'labels': rl,
                          'series': [{'entity': e, 'data': ranks[e]}
                                     for e in rank_heads]}
    return out


def main():
    from result_store import add_out_arg, save_result, print_result
    import argparse
    from data_import import load_data

    p = argparse.ArgumentParser(description='小虎业务分析工具')
    p.add_argument('file', help='数据文件路径 (csv/xlsx/json/tsv)')
    p.add_argument('--encoding', default='utf-8')
    p.add_argument('--value-col', dest='value_cols', action='append',
                   default=[], help='数值列（--simpson 需要恰好两个）')
    p.add_argument('--group-col', dest='group_col', default=None)
    p.add_argument('--dim-col', dest='dim_cols', action='append', default=[],
                   help='候选根因维度（--rootcause，可重复）')
    p.add_argument('--date-col', dest='date_col', default=None)
    p.add_argument('--id-col', dest='id_col', default=None)
    p.add_argument('--stage-col', dest='stage_col', default=None)
    p.add_argument('--stages', default=None,
                   help='逗号分隔的有序阶段，如 "浏览,加购,下单,支付"')
    p.add_argument('--stratum-col', dest='stratum_col', default=None,
                   help='分层对标的层列（如职级/城市等级/价位段）')
    p.add_argument('--duration-col', dest='duration_col', default=None)
    p.add_argument('--event-col', dest='event_col', default=None)
    p.add_argument('--start-col', dest='start_col', default=None)
    p.add_argument('--end-col', dest='end_col', default=None)
    p.add_argument('--bench-col', dest='bench_col', default=None)
    p.add_argument('--split-date', dest='split_date', default=None,
                   help='两期切分日期（缺省=最后两个 period 对比）；前后两段各自求和，只适合流量指标')
    p.add_argument('--compare-periods', dest='compare_periods', default=None,
                   help='--contribution / --rootcause 指定对比的两期，如 "2019,2024" / "2023-01,2024-01"；'
                        '存量指标（人口、库存、余额）必须用它，不能用 --split-date')
    p.add_argument('--window', type=int, default=None,
                   help='--mix 前后窗口期数（缺省 = 逐期增速个数的一半，最多 5；'
                        '窗口 1 期时无法估计标准误，不判断显著性）')
    p.add_argument('--period', default=None, choices=['D', 'W', 'M', 'Q', 'Y'],
                   help='聚合粒度；缺省按日期列推断（纯年份列 → Y，其余 → M）')
    p.add_argument('--recent', type=int, default=5,
                   help='--panel 近期窗口期数（默认 5）')
    p.add_argument('--freq', default=None, choices=['D', 'W', 'M', 'Q', 'Y'],
                   help='金融指标年化频率（缺省按日期间隔自动推断）')
    p.add_argument('--rf', type=float, default=0.0, help='无风险利率（年化）')
    p.add_argument('--top', type=int, default=10)
    p.add_argument('--k', type=int, default=4, help='RFM 簇数')
    p.add_argument('--contribution', action='store_true', help='贡献分解')
    p.add_argument('--mix',          action='store_true',
                   help='结构效应分解：总量增速变化 = 组内效应 + 比重迁移效应')
    p.add_argument('--rootcause',    action='store_true', help='Adtributor 根因')
    p.add_argument('--simpson',      action='store_true', help='Simpson 悖论检测')
    p.add_argument('--pareto',       action='store_true', help='Pareto/集中度')
    p.add_argument('--rankshift',    action='store_true', help='排名变动')
    p.add_argument('--rfm',          action='store_true', help='RFM 分群')
    p.add_argument('--funnel',       action='store_true', help='漏斗转化')
    p.add_argument('--cohort',       action='store_true', help='Cohort 留存')
    p.add_argument('--finance',      action='store_true', help='金融组合指标')
    p.add_argument('--survival',     action='store_true', help='KM 生存分析')
    p.add_argument('--benchmark',    action='store_true',
                   help='分层对标（同层内组间基准差距，如同城市等级门店坪效对比）')
    p.add_argument('--panel',        action='store_true',
                   help='面板（实体 × 时间）：排名 / 增长 / 峰值回落 / 超越 / 冲击，'
                        '--group-col 给实体列；输入须先剔除汇总行')
    add_out_arg(p)
    args = p.parse_args()

    def die(msg: str, extra: Dict = None):
        # 错误必须同时进 stdout JSON：弱模型只读 stdout
        payload = {'file': args.file, 'error': msg}
        if extra:
            payload.update(extra)
        print(json.dumps(payload, ensure_ascii=False))
        print(f'[data_business] {msg}', file=sys.stderr)
        sys.exit(2)

    try:
        records = load_data(args.file, encoding=args.encoding)
    except (ValueError, OSError) as e:
        die(str(e))
    output: Dict[str, Any] = {'file': args.file}
    vc = args.value_cols

    # 列名前置校验（键取前 500 行并集）：写错列名会静默落进空字符串组 /
    # 空结果，其中 --stratum-col 写错还会假装"已控制分层"
    seen_keys = set()
    for r in records[:500]:
        seen_keys.update(r.keys())
    named = [c for c in (vc + args.dim_cols
                         + [args.group_col, args.date_col, args.id_col,
                            args.stage_col, args.stratum_col,
                            args.duration_col, args.event_col,
                            args.start_col, args.end_col, args.bench_col])
             if c]
    missing = [c for c in dict.fromkeys(named) if c not in seen_keys]
    if missing:
        die(f'列不存在: {missing}',
            {'available_columns': sorted(seen_keys)})

    if args.period is None:
        args.period = infer_period(records, args.date_col)
    else:
        args.period, warn = coerce_year_period(records, args.date_col, args.period)
        if warn:
            output.setdefault('warnings', []).append(warn)

    ran = False
    if args.panel:
        ran = True
        if not (vc and args.group_col and args.date_col):
            die('--panel 需要 --value-col --group-col（实体列）--date-col')
        res = panel_metrics(records, args.group_col, args.date_col, vc[0],
                            args.period, args.top, args.recent)
        output['panel'] = res or {'note': '实体数或期数不足（需 ≥3）'}

    pair = None
    if args.compare_periods and (args.contribution or args.rootcause):
        if not args.date_col:
            die('--compare-periods 需要 --date-col')
        pair = tuple(x.strip() for x in args.compare_periods.split(','))
        if len(pair) != 2:
            die('--compare-periods 需要两期，逗号分隔，如 "2019,2024"')
        have = sorted({_period_key(d, args.period) for d in
                       (parse_col_date(records, args.date_col, r.get(args.date_col)) for r in records) if d})
        miss = [x for x in pair if x not in have]
        if miss:
            die(f'--compare-periods 里的期不存在: {miss}（粒度 {args.period}）',
                {'available_periods': have[:5] + ['…'] + have[-5:]
                 if len(have) > 10 else have})

    if args.contribution:
        ran = True
        if not (vc and args.group_col and args.date_col):
            die('--contribution 需要 --value-col --group-col --date-col')
        res = contribution(records, vc[0], args.group_col, args.date_col,
                           args.period, args.split_date, args.top, pair)
        output['contribution'] = res or {'note': '两期数据不足，无法分解'}

    if args.mix:
        ran = True
        if not (vc and args.group_col and args.date_col):
            die('--mix 需要 --value-col --group-col --date-col')
        res = mix_decomposition(records, vc[0], args.group_col, args.date_col,
                                args.period, args.window, max(args.top, 2))
        output['mix'] = res or {'note': '分组 < 2 或期数 < 3，无法分解'}

    if args.rootcause:
        ran = True
        if not (vc and args.dim_cols and args.date_col):
            die('--rootcause 需要 --value-col --dim-col --date-col')
        res = adtributor(records, vc[0], args.dim_cols, args.date_col,
                         args.period, args.split_date, pair=pair)
        output['rootcause'] = res or {'note': '总量无变化或数据不足'}

    if args.simpson:
        ran = True
        if len(vc) != 2 or not args.group_col:
            die('--simpson 需要恰好两个 --value-col 与 --group-col（分段列）')
        res = simpson_check(records, vc[0], vc[1], args.group_col)
        output['simpson'] = res or {'note': '整体相关不足或分段样本不足'}

    if args.pareto:
        ran = True
        if not vc:
            die('--pareto 需要 --value-col')
        res = pareto(records, vc[0], args.group_col)
        output['pareto'] = res or {'note': '实体数不足（需 ≥5）'}

    if args.rankshift:
        ran = True
        if not (vc and args.group_col and args.date_col):
            die('--rankshift 需要 --value-col --group-col --date-col')
        res = rank_shift(records, vc[0], args.group_col, args.date_col,
                         args.period, args.top)
        output['rankshift'] = res or {'note': '期数或共同实体不足'}

    if args.rfm:
        ran = True
        if not (args.id_col and args.date_col and vc):
            die('--rfm 需要 --id-col --date-col --value-col（金额列）')
        try:
            import numpy  # noqa: F401 — RFM 的 KMeans 依赖 numpy
        except ImportError:
            output['rfm'] = {'error': 'numpy 未安装，请运行: pip install numpy'}
        else:
            res = rfm_segments(records, args.id_col, args.date_col, vc[0],
                               args.k)
            output['rfm'] = res or {'note': '用户数不足（需 ≥20 且 ≥5×k）'}

    if args.funnel:
        ran = True
        if not args.stage_col:
            die('--funnel 需要 --stage-col')
        stages = ([s.strip() for s in args.stages.split(',') if s.strip()]
                  if args.stages else None)
        res = funnel(records, args.stage_col, stages, args.id_col)
        output['funnel'] = res or {'note': '有效阶段不足（需 ≥2）'}

    if args.cohort:
        ran = True
        if not (args.id_col and args.date_col):
            die('--cohort 需要 --id-col --date-col')
        res = cohort_retention(records, args.id_col, args.date_col, args.period)
        output['cohort'] = res or {'note': 'cohort 数不足（需 ≥2）'}

    if args.finance:
        ran = True
        if not vc:
            die('--finance 需要 --value-col（价格列，如 close）')
        res = finance_metrics(records, vc[0], args.date_col, args.bench_col,
                              args.rf, args.freq)
        if res and args.bench_col and 'benchmark' not in res:
            # 基准算不出来时不能只是"没有 benchmark 键"，要说清原因
            res['benchmark_note'] = (f"基准列 '{args.bench_col}' 有效配对不足"
                                     '（需 ≥20）或数值无法解析，未计算 beta')
        output['finance'] = res or {'note': '价格序列不足（需 ≥20）'}

    if args.survival:
        ran = True
        if not (args.duration_col or (args.start_col and args.end_col)):
            die('--survival 需要 --duration-col [--event-col] '
                '或 --start-col + --end-col')
        res = survival_km(records, args.duration_col, args.event_col,
                          args.start_col, args.end_col)
        output['survival'] = res or {'note': '有效观测不足（需 ≥30 且含事件）'}

    if args.benchmark:
        ran = True
        if not (vc and args.group_col):
            die('--benchmark 需要 --value-col --group-col [--stratum-col]')
        res = stratified_benchmark(records, vc[0], args.group_col,
                                   args.stratum_col)
        output['benchmark'] = res or {'note': '样本不足（需 ≥30）'}

    if not ran:
        p.print_help()
        sys.exit(2)
    path = save_result(output, 'data_business', args, p)
    print_result(output, args, path)


if __name__ == '__main__':
    main()

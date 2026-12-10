#!/usr/bin/env python3
"""
小虎评测分析工具 — 得分概览、配对对比、版本回归、维度短板、难度分层、
评分者一致性、重复稳定性、质量×成本、稀有类挖掘、有序量表
XiaoHu Eval Analyze — evaluation/benchmark analysis primitives

位置：<Base directory>/templates/algorithms/data_eval.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

适用数据形态：
  A. benchmark 结果表：model/engine × case/task × (repeat) × score/pass/门禁
  B. 大规模打标表：单评估器逐条打标（label + confidence + 备注文本）

⚠️ 小样本纪律：配对数 n < 10 时检验功效不足，输出自动降级为描述性结论
   （逐 case win/loss + 方向一致性），`caveat` 字段会说明原因。
   报告中禁止在 n < 10 时使用"显著"表述。

CLI 用法：
  # 得分概览：整体/分模型 通过率、均分、分位数；门禁失败率 + 原因计数
  python3 data_eval.py <file> --overview --score-col overall \
    [--pass-col gatingPass] [--model-col engine] [--gate-reason-col gatingFailures]

  # 配对对比：模型两两 win/tie/loss + Wilcoxon（连续分）/ McNemar（通过型）
  python3 data_eval.py <file> --compare --model-col engine --case-col task \
    --score-col overall [--pass-col gatingPass]

  # 版本回归：baseline vs target 逐 case 翻转四象限 + 桑基数据
  python3 data_eval.py <file> --regression --model-col version --case-col task \
    --baseline v1 --target v2 --pass-col passed
  python3 data_eval.py <file> --regression --model-col version --case-col task \
    --baseline v1 --target v2 --score-col overall [--delta 5]

  # 维度短板：模型 × 维度均分矩阵 + 各模型相对弱项
  python3 data_eval.py <file> --dimensions --model-col engine \
    --dim-score-col scores.grounding --dim-score-col scores.factuality   # 宽表
  python3 data_eval.py <file> --dimensions --model-col engine \
    --dim-col dimension --score-col score                                # 长表

  # 难度分层：全挂/全过 case + 题目区分度（case 得分与总体表现的相关）
  python3 data_eval.py <file> --difficulty --case-col task \
    --score-col overall [--model-col engine] [--pass-col passed]

  # 评分者一致性：多评委 Cohen's kappa / Krippendorff's alpha；
  # 单评委时给置信度分层（低置信占比、低置信集中在哪些标签）
  python3 data_eval.py <file> --agreement --case-col case_id \
    --rater-col judge --label-col verdict
  python3 data_eval.py <file> --agreement --label-col evaluation.cls \
    --confidence-col evaluation.confidence

  # 重复稳定性：同 model×case 多次 repeat 的极差/CV，volatile 检出
  python3 data_eval.py <file> --stability --model-col engine --case-col task \
    --score-col overall

  # 质量×成本：帕累托前沿 + 支配关系（质量最大化，成本最小化）
  python3 data_eval.py <file> --tradeoff --model-col engine \
    --score-col overall --cost-col tokensIn

  # 稀有类挖掘：不平衡分布的长尾类别 + 样本抽取（含文本列原文）
  python3 data_eval.py <file> --tail --label-col evaluation.anchor \
    [--text-col evaluation.note] [--id-col identity.session_id] \
    [--tail-threshold 0.02] [--top 10]

  # 有序量表：负向率、加权指数、有序分布（发散堆叠条形数据）
  python3 data_eval.py <file> --ordinal --ordinal-col evaluation.cls \
    --ordinal-levels "极高负向,高负向,中负向,低负向,低正向,中正向,高正向" \
    [--group-col evaluation.direction]

模块导入：
  from data_eval import (score_overview, pairwise_compare, version_regression,
                         dimension_matrix, difficulty, rater_agreement,
                         confidence_stratify, stability, tradeoff,
                         tail_classes, ordinal_stats)
"""

import json
import math
import os
import sys
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from data_timeseries import _to_float, _pearson  # noqa: E402


# ─── 通用 ────────────────────────────────────────────────────────────────────

_TRUE_WORDS = {'true', '1', '1.0', 'yes', 'y', 'pass', 'passed', 'success',
               'correct', 'ok', '通过', '正确', '成功', '是'}
_FALSE_WORDS = {'false', '0', '0.0', 'no', 'n', 'fail', 'failed', 'failure',
                'incorrect', 'error', '未通过', '失败', '错误', '否'}


def _to_bool(v: Any) -> Optional[bool]:
    """把 pass/fail 类取值解析为布尔；无法判定返回 None。"""
    if v is None:
        return None
    s = str(v).strip().lower()
    if s in _TRUE_WORDS:
        return True
    if s in _FALSE_WORDS:
        return False
    return None


def _mean(xs: List[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def _std(xs: List[float]) -> float:
    if len(xs) < 2:
        return 0.0
    m = _mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def _quantile(sorted_xs: List[float], q: float) -> float:
    if not sorted_xs:
        return 0.0
    pos = q * (len(sorted_xs) - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(sorted_xs) - 1)
    return sorted_xs[lo] + (sorted_xs[hi] - sorted_xs[lo]) * (pos - lo)


def _norm_sf(z: float) -> float:
    """标准正态右尾概率。"""
    return 0.5 * math.erfc(z / math.sqrt(2))


def _score_stats(vals: List[float]) -> Dict[str, float]:
    s = sorted(vals)
    return {
        'n': len(s), 'mean': round(_mean(s), 4),
        'median': round(_quantile(s, 0.5), 4),
        'p25': round(_quantile(s, 0.25), 4), 'p75': round(_quantile(s, 0.75), 4),
        'min': round(s[0], 4), 'max': round(s[-1], 4),
        'std': round(_std(s), 4),
    }


MIN_PAIRS_FOR_TEST = 10  # 小样本纪律：配对数低于此值不做显著性检验


# ─── 得分概览 ────────────────────────────────────────────────────────────────

def score_overview(records: list, score_col: str = None, pass_col: str = None,
                   model_col: str = None, gate_reason_col: str = None
                   ) -> Optional[Dict]:
    """整体 / 分模型的得分统计、通过率、门禁失败原因计数。"""
    if not records or not (score_col or pass_col):
        return None
    out: Dict[str, Any] = {}

    def collect(rows: list) -> Dict[str, Any]:
        d: Dict[str, Any] = {}
        if score_col:
            vals = [v for v in (_to_float(r.get(score_col)) for r in rows)
                    if v is not None]
            if vals:
                d['score'] = _score_stats(vals)
        if pass_col:
            bools = [b for b in (_to_bool(r.get(pass_col)) for r in rows)
                     if b is not None]
            if bools:
                d['pass_rate'] = round(sum(bools) / len(bools), 4)
                d['pass_n'] = len(bools)
                d['fail_count'] = sum(1 for b in bools if not b)
        return d

    overall = collect(records)
    if not overall:
        return None
    out['overall'] = overall

    if model_col:
        by_model = {}
        groups: Dict[str, list] = defaultdict(list)
        for r in records:
            groups[str(r.get(model_col, '')).strip()].append(r)
        for m, rows in sorted(groups.items()):
            if m:
                by_model[m] = collect(rows)
        if by_model:
            out['by_model'] = by_model

    if gate_reason_col:
        reasons: Counter = Counter()
        for r in records:
            raw = str(r.get(gate_reason_col, '')).strip()
            if not raw or raw in ('[]', 'null', 'None'):
                continue
            try:
                parsed = json.loads(raw)
                items = parsed if isinstance(parsed, list) else [parsed]
            except (json.JSONDecodeError, ValueError):
                items = [t.strip() for t in raw.replace(';', ',').split(',')]
            for it in items:
                it = str(it).strip()
                if it:
                    reasons[it] += 1
        if reasons:
            out['gate_failure_reasons'] = [
                {'reason': k, 'count': v} for k, v in reasons.most_common(10)]
    return out


# ─── 配对对比 ────────────────────────────────────────────────────────────────

def _wilcoxon_signed_rank(diffs: List[float]) -> Optional[Dict]:
    """Wilcoxon 符号秩检验（正态近似 + 结平差校正）。"""
    d = [x for x in diffs if x != 0]
    n = len(d)
    if n < MIN_PAIRS_FOR_TEST:
        return None
    ad = sorted((abs(x), x > 0) for x in d)
    # 平均秩（处理 |d| 相同的并列）
    ranks: List[float] = [0.0] * n
    i = 0
    tie_term = 0.0
    while i < n:
        j = i
        while j + 1 < n and ad[j + 1][0] == ad[i][0]:
            j += 1
        avg_rank = (i + j) / 2 + 1
        t = j - i + 1
        if t > 1:
            tie_term += t ** 3 - t
        for k in range(i, j + 1):
            ranks[k] = avg_rank
        i = j + 1
    w_plus = sum(rk for rk, (_, pos) in zip(ranks, ad) if pos)
    mu = n * (n + 1) / 4
    var = n * (n + 1) * (2 * n + 1) / 24 - tie_term / 48
    if var <= 0:
        return None
    z = (w_plus - mu) / math.sqrt(var)
    p = 2 * _norm_sf(abs(z))
    return {'method': 'wilcoxon_signed_rank', 'n': n,
            'w_plus': round(w_plus, 2), 'z': round(z, 4),
            'p_value': round(min(p, 1.0), 6)}


def _mcnemar(b: int, c: int) -> Optional[Dict]:
    """McNemar 精确二项检验（b、c 为两个不一致方向的配对数）。"""
    n = b + c
    if n == 0:
        return None
    k = min(b, c)
    p = sum(math.comb(n, i) for i in range(k + 1)) / (2 ** n) * 2
    return {'method': 'mcnemar_exact', 'discordant': n,
            'p_value': round(min(p, 1.0), 6)}


def pairwise_compare(records: list, model_col: str, case_col: str,
                     score_col: str = None, pass_col: str = None
                     ) -> Optional[Dict]:
    """模型（版本/引擎）两两配对对比。

    同一 case 的多次 repeat 先聚合（得分取均值、通过取多数）。
    n < MIN_PAIRS_FOR_TEST 时不做检验，降级为 win/loss + 方向一致性描述。
    """
    if not records or not (score_col or pass_col):
        return None
    # (model, case) → 聚合
    scores: Dict[tuple, list] = defaultdict(list)
    passes: Dict[tuple, list] = defaultdict(list)
    for r in records:
        m = str(r.get(model_col, '')).strip()
        c = str(r.get(case_col, '')).strip()
        if not m or not c:
            continue
        if score_col:
            v = _to_float(r.get(score_col))
            if v is not None:
                scores[(m, c)].append(v)
        if pass_col:
            b = _to_bool(r.get(pass_col))
            if b is not None:
                passes[(m, c)].append(b)
    models = sorted({m for m, _ in list(scores.keys()) + list(passes.keys())})
    if len(models) < 2:
        return None
    dropped_models = []
    if len(models) > 6:
        # 两两组合上限，避免组合爆炸。按记录数保留最多的 6 个，
        # 不能按字典序截断（v10 < v9，最新版本反而最先被丢）
        n_by_model: Dict[str, int] = defaultdict(int)
        for (m, _c), vs in list(scores.items()) + list(passes.items()):
            n_by_model[m] += len(vs)
        keep = sorted(models, key=lambda m: -n_by_model[m])[:6]
        dropped_models = sorted(set(models) - set(keep))
        models = sorted(keep)

    pairs = []
    for i in range(len(models)):
        for j in range(i + 1, len(models)):
            a, b_model = models[i], models[j]
            entry: Dict[str, Any] = {'model_a': a, 'model_b': b_model}
            if score_col:
                common = sorted({c for m, c in scores if m == a}
                                & {c for m, c in scores if m == b_model})
                diffs, per_case = [], []
                for c in common:
                    va, vb = _mean(scores[(a, c)]), _mean(scores[(b_model, c)])
                    diffs.append(va - vb)
                    per_case.append({'case': c, 'a': round(va, 4),
                                     'b': round(vb, 4),
                                     'diff': round(va - vb, 4)})
                if common:
                    win = sum(1 for d in diffs if d > 0)
                    loss = sum(1 for d in diffs if d < 0)
                    tie = len(diffs) - win - loss
                    entry['score'] = {
                        'n_cases': len(common),
                        'win': win, 'tie': tie, 'loss': loss,
                        'mean_diff': round(_mean(diffs), 4),
                        'sign_consistency': round(
                            max(win, loss) / (win + loss), 4)
                        if win + loss else None,
                        'test': _wilcoxon_signed_rank(diffs),
                        'top_gaps': sorted(per_case,
                                           key=lambda x: -abs(x['diff']))[:5],
                    }
                    if len(common) < MIN_PAIRS_FOR_TEST:
                        entry['score']['caveat'] = (
                            f'配对 case 仅 {len(common)} 个（<{MIN_PAIRS_FOR_TEST}），'
                            '检验功效不足，只给描述性结论，不得使用"显著"表述')
                    elif entry['score']['test'] is None:
                        # Wilcoxon 的有效 n 是非零差值个数：配对够多但差值
                        # 多为 0 时检验同样没做，必须带 caveat 而不是静默 null
                        nz = sum(1 for d in diffs if d != 0)
                        entry['score']['caveat'] = (
                            f'非零差值仅 {nz} 个（<{MIN_PAIRS_FOR_TEST}），'
                            '未做显著性检验，只给描述性结论，'
                            '不得使用"显著"表述')
            if pass_col:
                common = sorted({c for m, c in passes if m == a}
                                & {c for m, c in passes if m == b_model})
                bb = cc = both_pass = both_fail = 0
                for c in common:
                    pa = sum(passes[(a, c)]) * 2 > len(passes[(a, c)])
                    pb = (sum(passes[(b_model, c)]) * 2
                          > len(passes[(b_model, c)]))
                    if pa and not pb:
                        bb += 1
                    elif pb and not pa:
                        cc += 1
                    elif pa:
                        both_pass += 1
                    else:
                        both_fail += 1
                if common:
                    entry['pass'] = {
                        'n_cases': len(common),
                        'a_only_pass': bb, 'b_only_pass': cc,
                        'both_pass': both_pass, 'both_fail': both_fail,
                        'test': (_mcnemar(bb, cc)
                                 if bb + cc >= MIN_PAIRS_FOR_TEST else None),
                    }
                    if bb + cc < MIN_PAIRS_FOR_TEST:
                        entry['pass']['caveat'] = (
                            f'不一致配对仅 {bb + cc} 个，不足以检验，'
                            '按描述性结论解读')
            pairs.append(entry)
    if not pairs:
        return None
    result = {'models': models, 'pairs': pairs}
    if dropped_models:
        result['dropped_models'] = dropped_models
        result['note'] = (f'模型数超过 6 个，已按记录数保留前 6，'
                          f'丢弃 {dropped_models}；如需对比被丢弃的模型，'
                          '请分批指定数据或过滤后重跑')
    return result


# ─── 版本回归 ────────────────────────────────────────────────────────────────

def version_regression(records: list, model_col: str, case_col: str,
                       baseline: str, target: str,
                       pass_col: str = None, score_col: str = None,
                       delta: float = None) -> Optional[Dict]:
    """baseline vs target 逐 case 翻转分析。

    pass_col 模式：fixed / regressed / stable_pass / stable_fail 四象限 + 桑基数据。
    score_col 模式：按 delta（缺省=分数极差的 5%）分 improved / regressed / flat。
    """
    if not records or not (pass_col or score_col):
        return None
    agg: Dict[tuple, list] = defaultdict(list)
    for r in records:
        m = str(r.get(model_col, '')).strip()
        c = str(r.get(case_col, '')).strip()
        if m not in (baseline, target) or not c:
            continue
        if pass_col:
            b = _to_bool(r.get(pass_col))
            if b is not None:
                agg[(m, c)].append(1.0 if b else 0.0)
        else:
            v = _to_float(r.get(score_col))
            if v is not None:
                agg[(m, c)].append(v)
    common = sorted({c for m, c in agg if m == baseline}
                    & {c for m, c in agg if m == target})
    if not common:
        return None

    if pass_col:
        quad = {'fixed': [], 'regressed': [], 'stable_pass': [],
                'stable_fail': []}
        for c in common:
            pb = _mean(agg[(baseline, c)]) >= 0.5
            pt = _mean(agg[(target, c)]) >= 0.5
            key = ('stable_pass' if pb and pt else
                   'stable_fail' if not pb and not pt else
                   'regressed' if pb and not pt else 'fixed')
            quad[key].append(c)
        n = len(common)
        sankey_nodes = [{'name': f'{baseline} 通过'}, {'name': f'{baseline} 失败'},
                        {'name': f'{target} 通过'}, {'name': f'{target} 失败'}]
        sankey_links = [
            {'source': f'{baseline} 通过', 'target': f'{target} 通过',
             'value': len(quad['stable_pass'])},
            {'source': f'{baseline} 通过', 'target': f'{target} 失败',
             'value': len(quad['regressed'])},
            {'source': f'{baseline} 失败', 'target': f'{target} 通过',
             'value': len(quad['fixed'])},
            {'source': f'{baseline} 失败', 'target': f'{target} 失败',
             'value': len(quad['stable_fail'])},
        ]
        return {
            'mode': 'pass', 'baseline': baseline, 'target': target,
            'n_cases': n,
            'quadrants': {k: {'count': len(v), 'cases': v[:20]}
                          for k, v in quad.items()},
            'net_change': len(quad['fixed']) - len(quad['regressed']),
            'pass_rate_baseline': round(
                (len(quad['stable_pass']) + len(quad['regressed'])) / n, 4),
            'pass_rate_target': round(
                (len(quad['stable_pass']) + len(quad['fixed'])) / n, 4),
            'sankey': {'nodes': sankey_nodes,
                       'links': [l for l in sankey_links if l['value'] > 0]},
        }

    # score 模式
    per_case = []
    all_vals = [v for vals in agg.values() for v in vals]
    if delta is None:
        delta = (max(all_vals) - min(all_vals)) * 0.05 if all_vals else 0
    for c in common:
        vb, vt = _mean(agg[(baseline, c)]), _mean(agg[(target, c)])
        per_case.append({'case': c, 'baseline': round(vb, 4),
                         'target': round(vt, 4), 'diff': round(vt - vb, 4)})
    improved = [x for x in per_case if x['diff'] > delta]
    regressed = [x for x in per_case if x['diff'] < -delta]
    return {
        'mode': 'score', 'baseline': baseline, 'target': target,
        'n_cases': len(common), 'delta_threshold': round(delta, 4),
        'improved': len(improved), 'regressed': len(regressed),
        'flat': len(common) - len(improved) - len(regressed),
        'mean_diff': round(_mean([x['diff'] for x in per_case]), 4),
        'top_regressed': sorted(regressed, key=lambda x: x['diff'])[:10],
        'top_improved': sorted(improved, key=lambda x: -x['diff'])[:10],
    }


# ─── 维度短板 ────────────────────────────────────────────────────────────────

def dimension_matrix(records: list, model_col: str = None,
                     dim_score_cols: List[str] = None,
                     dim_col: str = None, score_col: str = None
                     ) -> Optional[Dict]:
    """模型 × 维度均分矩阵 + 各模型相对弱项。

    宽表：dim_score_cols 直接给每个维度一列；
    长表：dim_col（维度名列）+ score_col（得分列）。
    """
    if not records:
        return None
    # (model, dim) → 值
    cell: Dict[tuple, list] = defaultdict(list)
    dims: List[str] = []
    if dim_score_cols:
        dims = dim_score_cols
        for r in records:
            m = (str(r.get(model_col, '')).strip() if model_col else '全部')
            for d in dims:
                v = _to_float(r.get(d))
                if v is not None:
                    cell[(m, d)].append(v)
    elif dim_col and score_col:
        for r in records:
            m = (str(r.get(model_col, '')).strip() if model_col else '全部')
            d = str(r.get(dim_col, '')).strip()
            v = _to_float(r.get(score_col))
            if d and v is not None:
                cell[(m, d)].append(v)
        dims = sorted({d for _, d in cell})
    else:
        return None
    models = sorted({m for m, _ in cell})
    if not models or not dims:
        return None

    matrix = []
    for m in models:
        row = {'model': m}
        for d in dims:
            vals = cell.get((m, d), [])
            row[d] = round(_mean(vals), 4) if vals else None
        matrix.append(row)

    # 各维度全体均值 → 每个模型的相对差距，最弱项 = 差距最大的维度
    dim_avg = {d: _mean([v for m in models for v in cell.get((m, d), [])])
               for d in dims}
    weaknesses = []
    for m in models:
        gaps = []
        for d in dims:
            vals = cell.get((m, d), [])
            if vals and dim_avg[d]:
                gaps.append({'dim': d, 'gap': round(_mean(vals) - dim_avg[d], 4)})
        if gaps:
            worst = min(gaps, key=lambda g: g['gap'])
            best = max(gaps, key=lambda g: g['gap'])
            weaknesses.append({'model': m, 'weakest': worst, 'strongest': best})
    return {'models': models, 'dims': dims, 'matrix': matrix,
            'dim_avg': {d: round(v, 4) for d, v in dim_avg.items()},
            'per_model': weaknesses}


# ─── 难度分层 ────────────────────────────────────────────────────────────────

def difficulty(records: list, case_col: str, score_col: str = None,
               pass_col: str = None, model_col: str = None
               ) -> Optional[Dict]:
    """case 难度分层：全挂 / 全过 case + 题目区分度（item-total 相关）。

    "考生"= 每次运行（model×repeat 或行）；区分度 = case 得分与该考生
    在其余 case 上均分的相关（point-biserial / Pearson）。
    """
    if not records or not (score_col or pass_col):
        return None
    val_of = ((lambda r: _to_float(r.get(score_col))) if score_col
              else (lambda r: (None if _to_bool(r.get(pass_col)) is None
                               else float(_to_bool(r.get(pass_col))))))
    # runner = model 值（含 repeat 聚合到 model 粒度不合适——直接按行分 runner 会
    # 让同 model 的 repeat 互相独立，区分度按 model×case 聚合后计算）
    cell: Dict[tuple, list] = defaultdict(list)
    for r in records:
        c = str(r.get(case_col, '')).strip()
        m = (str(r.get(model_col, '')).strip() if model_col else '_run')
        v = val_of(r)
        if c and v is not None:
            cell[(m, c)].append(v)
    cases = sorted({c for _, c in cell})
    runners = sorted({m for m, _ in cell})
    if len(cases) < 2:
        return None

    per_case = []
    for c in cases:
        vals = [v for m in runners for v in cell.get((m, c), [])]
        if not vals:
            continue
        entry: Dict[str, Any] = {'case': c, 'n': len(vals),
                                 'mean': round(_mean(vals), 4)}
        if pass_col and not score_col:
            entry['pass_rate'] = entry.pop('mean')
        # 区分度：runner 在该 case 的均分 vs 该 runner 在其余 case 的均分
        xs, ys = [], []
        for m in runners:
            mine = cell.get((m, c), [])
            others = [v for c2 in cases if c2 != c
                      for v in cell.get((m, c2), [])]
            if mine and others:
                xs.append(_mean(mine))
                ys.append(_mean(others))
        if len(xs) >= 3:
            rho = _pearson(xs, ys)
            if rho is not None:
                entry['discrimination'] = round(rho, 4)
        per_case.append(entry)

    key = 'pass_rate' if (pass_col and not score_col) else 'mean'
    lo = min((e[key] for e in per_case), default=0)
    hi = max((e[key] for e in per_case), default=0)
    all_fail = [e['case'] for e in per_case if e[key] == lo and lo == 0]
    # score 模式下"全过"= 达到量表满分（取观测最大值且区分度为满分线的 case
    # 无法判定满分线，故仅当 hi==lo 之外还有依据时列出）；pass 模式 = 通过率 1
    if pass_col and not score_col:
        all_pass = [e['case'] for e in per_case if e[key] == 1]
    else:
        all_pass = ([e['case'] for e in per_case if e[key] == hi]
                    if hi > lo else [])
    low_disc = [e for e in per_case
                if e.get('discrimination') is not None
                and e['discrimination'] < 0.2]
    overall_mean = _mean([e[key] for e in per_case])
    return {
        'n_cases': len(per_case), 'n_runners': len(runners),
        # 全体 case 的整体均值：难度对比的"整体水平"必须用它，
        # 不能用 hardest+easiest 两头截断的均值（系统性偏低）
        'overall_mean': round(overall_mean, 4),
        'hardest': sorted(per_case, key=lambda e: e[key])[:10],
        'easiest': sorted(per_case, key=lambda e: -e[key])[:5],
        'all_fail_cases': all_fail[:20],
        'all_pass_cases': all_pass[:20],
        'all_pass_note': (None if (pass_col and not score_col) else
                          'score 模式下 all_pass_cases = 得分达到观测最高分的 case'),
        'low_discrimination': sorted(
            low_disc, key=lambda e: e['discrimination'])[:10],
        'caveat': (f'仅 {len(runners)} 个模型/运行，区分度估计不稳定'
                   if len(runners) < 6 else None),
        'value_range': [round(lo, 4), round(hi, 4)],
    }


# ─── 评分者一致性 ────────────────────────────────────────────────────────────

def rater_agreement(records: list, case_col: str, rater_col: str,
                    label_col: str) -> Optional[Dict]:
    """多评委标注一致性：2 评委 → Cohen's kappa；≥2 评委 → Krippendorff's alpha。"""
    if not records:
        return None
    # unit(case) → rater → label
    units: Dict[str, Dict[str, str]] = defaultdict(dict)
    for r in records:
        c = str(r.get(case_col, '')).strip()
        j = str(r.get(rater_col, '')).strip()
        lab = str(r.get(label_col, '')).strip()
        if c and j and lab:
            units[c][j] = lab
    raters = sorted({j for u in units.values() for j in u})
    multi = {c: u for c, u in units.items() if len(u) >= 2}
    if len(raters) < 2 or len(multi) < 5:
        return None

    out: Dict[str, Any] = {'n_raters': len(raters),
                           'n_units_multirated': len(multi)}

    # Krippendorff's alpha（nominal，容忍缺失）
    labels = sorted({lab for u in multi.values() for lab in u.values()})
    idx = {lab: i for i, lab in enumerate(labels)}
    k = len(labels)
    o = [[0.0] * k for _ in range(k)]
    for u in multi.values():
        vals = list(u.values())
        m_u = len(vals)
        for a in range(m_u):
            for b in range(m_u):
                if a != b:
                    o[idx[vals[a]]][idx[vals[b]]] += 1.0 / (m_u - 1)
    n_tot = sum(sum(row) for row in o)
    if n_tot > 1:
        n_c = [sum(row) for row in o]
        d_o = sum(o[i][j] for i in range(k) for j in range(k) if i != j)
        d_e = sum(n_c[i] * n_c[j] for i in range(k) for j in range(k)
                  if i != j) / (n_tot - 1)
        if d_e > 0:
            out['krippendorff_alpha'] = round(1 - d_o / d_e, 4)

    # 恰有 2 个评委时补 Cohen's kappa
    if len(raters) == 2:
        a_name, b_name = raters
        pairs = [(u[a_name], u[b_name]) for u in multi.values()
                 if a_name in u and b_name in u]
        if len(pairs) >= 5:
            n = len(pairs)
            po = sum(1 for x, y in pairs if x == y) / n
            ca, cb = Counter(x for x, _ in pairs), Counter(y for _, y in pairs)
            pe = sum(ca[l] * cb[l] for l in set(ca) | set(cb)) / (n * n)
            if pe < 1:
                out['cohen_kappa'] = round((po - pe) / (1 - pe), 4)
            out['observed_agreement'] = round(po, 4)

    # 分歧最大的 unit（供人工复核）
    disputed = [{'case': c, 'labels': dict(Counter(u.values()))}
                for c, u in multi.items() if len(set(u.values())) > 1]
    out['disputed_units'] = disputed[:10]
    out['disputed_rate'] = round(len(disputed) / len(multi), 4)
    return out


def confidence_stratify(records: list, label_col: str, confidence_col: str,
                        low_threshold: float = None) -> Optional[Dict]:
    """单评估器：置信度分层。低置信样本占比 + 低置信集中在哪些标签。

    confidence 数值型：低置信 = < low_threshold（缺省取 P25 与 0.85 的较小者）；
    类别型（high/medium/low）：低置信 = low/低。
    """
    if not records:
        return None
    rows = []
    for r in records:
        lab = str(r.get(label_col, '')).strip()
        raw = r.get(confidence_col)
        if not lab or raw is None or str(raw).strip() == '':
            continue
        num = _to_float(raw)
        rows.append((lab, num, str(raw).strip().lower()))
    if len(rows) < 10:
        return None
    # ≥80% 可解析成数值就按数值处理（all() 会因个别脏值整体切到类别模式，
    # 类别词表又匹配不上 → 低置信恒 0 条且无告警）
    n_num = sum(1 for _, num, _ in rows if num is not None)
    numeric = n_num >= len(rows) * 0.8
    if numeric:
        vals = sorted(num for _, num, _ in rows if num is not None)
        if low_threshold is None:
            # 0.85 的绝对阈值只适用于 0-1 量纲；0-100 打分制下会恒选不中，
            # 按量纲自适应（>1.5 视为百分制）
            cap = 0.85 if vals[-1] <= 1.5 else 85.0
            low_threshold = min(_quantile(vals, 0.25), cap)
        is_low = [num is not None and num < low_threshold
                  for _, num, _ in rows]
        thr_desc = f'confidence < {round(low_threshold, 4)}'
    else:
        is_low = [s in ('low', '低') for _, _, s in rows]
        thr_desc = 'confidence = low'
        if not any(is_low):
            thr_desc += (
                '（警告：置信度取值均不在 low/低 词表中，低置信计数可能失真，'
                '样例值: ' + ', '.join(sorted({s for _, _, s in rows})[:5]) + '）')

    n = len(rows)
    n_low = sum(is_low)
    by_label: Dict[str, Dict[str, int]] = defaultdict(
        lambda: {'total': 0, 'low': 0})
    for (lab, _, _), low in zip(rows, is_low):
        by_label[lab]['total'] += 1
        if low:
            by_label[lab]['low'] += 1
    label_rows = []
    for lab, d in sorted(by_label.items(), key=lambda kv: -kv[1]['total']):
        label_rows.append({
            'label': lab, 'total': d['total'], 'low': d['low'],
            'low_share': round(d['low'] / d['total'], 4)})
    overall_low = n_low / n
    concentrated = [x for x in label_rows
                    if x['total'] >= 5 and overall_low > 0
                    and x['low_share'] > 2 * overall_low]
    return {
        'n': n, 'low_threshold': thr_desc,
        'low_count': n_low, 'low_share': round(overall_low, 4),
        'by_label': label_rows[:15],
        'low_concentrated_labels': concentrated[:5],
        'review_suggestion': (
            f'建议优先人工抽查低置信样本 {n_low} 条'
            + ('，尤其集中在 '
               + '、'.join(x['label'] for x in concentrated[:3])
               if concentrated else '')),
    }


# ─── 重复稳定性 ──────────────────────────────────────────────────────────────

def stability(records: list, model_col: str, case_col: str, score_col: str,
              cv_threshold: float = 0.15) -> Optional[Dict]:
    """同 model×case 多次 repeat 的稳定性：极差 / 标准差 / CV，volatile 检出。"""
    if not records or not score_col:
        return None
    cell: Dict[tuple, list] = defaultdict(list)
    for r in records:
        m = str(r.get(model_col, '')).strip()
        c = str(r.get(case_col, '')).strip()
        v = _to_float(r.get(score_col))
        if m and c and v is not None:
            cell[(m, c)].append(v)
    repeated = {k: v for k, v in cell.items() if len(v) >= 2}
    if len(repeated) < 2:
        return None
    all_vals = [v for vals in cell.values() for v in vals]
    scale = max(all_vals) - min(all_vals) or 1.0

    detail = []
    for (m, c), vals in sorted(repeated.items()):
        mean = _mean(vals)
        rng = max(vals) - min(vals)
        cv = _std(vals) / abs(mean) if mean else None
        detail.append({
            'model': m, 'case': c, 'n_repeats': len(vals),
            'mean': round(mean, 4), 'range': round(rng, 4),
            'range_vs_scale': round(rng / scale, 4),
            'cv': round(cv, 4) if cv is not None else None,
            'values': [round(v, 4) for v in vals],
        })
    volatile = [d for d in detail
                if (d['cv'] is not None and d['cv'] > cv_threshold)
                or d['range_vs_scale'] > 0.2]
    by_model: Dict[str, list] = defaultdict(list)
    for d in detail:
        by_model[d['model']].append(d['range_vs_scale'])
    model_stability = [
        {'model': m, 'mean_range_vs_scale': round(_mean(v), 4),
         'volatile_cases': sum(1 for d in volatile if d['model'] == m)}
        for m, v in sorted(by_model.items())]
    return {
        'n_cells': len(detail),
        'volatile': sorted(volatile,
                           key=lambda d: -d['range_vs_scale'])[:10],
        'volatile_count': len(volatile),
        'by_model': model_stability,
        'most_stable': sorted(detail,
                              key=lambda d: d['range_vs_scale'])[:5],
    }


# ─── 质量 × 成本 ─────────────────────────────────────────────────────────────

def tradeoff(records: list, entity_col: str, quality_col: str, cost_col: str
             ) -> Optional[Dict]:
    """质量最大化 × 成本最小化的帕累托前沿与支配关系。"""
    if not records:
        return None
    q: Dict[str, list] = defaultdict(list)
    c: Dict[str, list] = defaultdict(list)
    for r in records:
        e = str(r.get(entity_col, '')).strip()
        qv, cv = _to_float(r.get(quality_col)), _to_float(r.get(cost_col))
        if e and qv is not None and cv is not None:
            q[e].append(qv)
            c[e].append(cv)
    entities = sorted(set(q) & set(c))
    if len(entities) < 2:
        return None
    points = [{'entity': e, 'quality': round(_mean(q[e]), 4),
               'cost': round(_mean(c[e]), 4), 'n': len(q[e])}
              for e in entities]
    for p in points:
        dominators = [o['entity'] for o in points if o is not p
                      and o['quality'] >= p['quality']
                      and o['cost'] <= p['cost']
                      and (o['quality'] > p['quality']
                           or o['cost'] < p['cost'])]
        p['on_frontier'] = not dominators
        if dominators:
            p['dominated_by'] = dominators
    frontier = sorted((p for p in points if p['on_frontier']),
                      key=lambda p: p['cost'])
    return {'points': points, 'frontier': [p['entity'] for p in frontier],
            'quality_col': quality_col, 'cost_col': cost_col}


# ─── 稀有类挖掘 ──────────────────────────────────────────────────────────────

def tail_classes(records: list, label_col: str, text_cols: List[str] = None,
                 id_col: str = None, threshold: float = 0.02, top: int = 10
                 ) -> Optional[Dict]:
    """不平衡分布的长尾类别检出 + 样本抽取（含文本列原文，供报告逐条归纳）。"""
    if not records:
        return None
    counts: Counter = Counter()
    for r in records:
        lab = str(r.get(label_col, '')).strip()
        if lab:
            counts[lab] += 1
    n = sum(counts.values())
    if n < 20 or len(counts) < 2:
        return None
    dist = [{'label': lab, 'count': cnt, 'share': round(cnt / n, 4)}
            for lab, cnt in counts.most_common()]
    rare_labels = [d['label'] for d in dist if d['share'] < threshold]
    if not rare_labels:
        return {'n': n, 'distribution': dist[:15], 'rare': [],
                'note': f'无占比 < {threshold:.0%} 的稀有类'}

    samples: Dict[str, list] = defaultdict(list)
    for i, r in enumerate(records):
        lab = str(r.get(label_col, '')).strip()
        if lab in rare_labels and len(samples[lab]) < top:
            item: Dict[str, Any] = {'_row': i}
            if id_col:
                item['id'] = r.get(id_col, '')
            for tc in (text_cols or []):
                item[tc] = r.get(tc, '')
            samples[lab].append(item)
    rare = [{'label': lab,
             'count': counts[lab],
             'share': round(counts[lab] / n, 4),
             'samples': samples.get(lab, [])}
            for lab in rare_labels]
    return {'n': n, 'distribution': dist[:15],
            'rare_threshold': threshold, 'rare': rare,
            'head_share': round(dist[0]['count'] / n, 4)}


# ─── 有序量表 ────────────────────────────────────────────────────────────────

def ordinal_stats(records: list, ordinal_col: str, levels: List[str],
                  group_col: str = None) -> Optional[Dict]:
    """有序量表（如 极高负向…高正向）：分布、负向率、加权指数 [-1, 1]。

    levels 按从最负向到最正向排列；加权指数 = (均值序号 - 中点) / 中点。
    """
    if not records or len(levels) < 3:
        return None
    idx = {lab: i for i, lab in enumerate(levels)}
    mid = (len(levels) - 1) / 2

    # 正负边界：优先按级别名识别（量表可能不对称，如 7 级中 4 负 3 正、无中性档），
    # 识别不出时回退为中点切分
    neg_words = ('负', '不满', '差', 'neg', 'bad', 'poor')
    pos_words = ('正', '满意', '好', 'pos', 'good', 'excellent')

    def _is_neg(label: str) -> bool:
        low = label.lower()
        if any(w in low for w in neg_words):
            return True
        # 否定前缀 + 正向词（"不好" / "not good"）是负向，
        # 只查子串会因命中 '好' 被单边误判成正向且不触发中点回退
        return any(f'不{w}' in low or f'not {w}' in low for w in pos_words)

    neg_idx = {i for i, l in enumerate(levels) if _is_neg(l)}
    pos_idx = {i for i, l in enumerate(levels)
               if any(w in l.lower() for w in pos_words) and not _is_neg(l)}
    if not (neg_idx and pos_idx and not neg_idx & pos_idx):
        neg_idx = {i for i in range(len(levels)) if i < mid}
        pos_idx = {i for i in range(len(levels)) if i > mid}

    def collect(rows: list) -> Optional[Dict]:
        vals = [idx[str(r.get(ordinal_col, '')).strip()] for r in rows
                if str(r.get(ordinal_col, '')).strip() in idx]
        if not vals:
            return None
        n = len(vals)
        cnt = Counter(vals)
        return {
            'n': n,
            'distribution': [{'level': levels[i],
                              'count': cnt.get(i, 0),
                              'share': round(cnt.get(i, 0) / n, 4)}
                             for i in range(len(levels))],
            'negative_share': round(
                sum(c for i, c in cnt.items() if i in neg_idx) / n, 4),
            'positive_share': round(
                sum(c for i, c in cnt.items() if i in pos_idx) / n, 4),
            'weighted_index': round((_mean(vals) - mid) / mid, 4),
        }

    overall = collect(records)
    if overall is None:
        return None
    unmatched = [str(r.get(ordinal_col, '')).strip() for r in records
                 if str(r.get(ordinal_col, '')).strip()
                 and str(r.get(ordinal_col, '')).strip() not in idx]
    out: Dict[str, Any] = {'levels': levels,
                           'negative_levels': [levels[i] for i in sorted(neg_idx)],
                           'positive_levels': [levels[i] for i in sorted(pos_idx)],
                           'overall': overall}
    if unmatched:
        out['unmatched_values'] = [
            {'value': v, 'count': c}
            for v, c in Counter(unmatched).most_common(5)]
    if group_col:
        groups: Dict[str, list] = defaultdict(list)
        for r in records:
            g = str(r.get(group_col, '')).strip()
            if g:
                groups[g].append(r)
        by_group = {}
        for g, rows in sorted(groups.items(),
                              key=lambda kv: -len(kv[1]))[:12]:
            st = collect(rows)
            if st:
                by_group[g] = st
        if by_group:
            out['by_group'] = by_group
    return out


# ─── CLI ─────────────────────────────────────────────────────────────────────

def main():
    from result_store import add_out_arg, save_result, print_result
    import argparse
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from data_import import load_data

    p = argparse.ArgumentParser(description='小虎评测分析工具')
    p.add_argument('file')
    p.add_argument('--encoding', default='utf-8')
    p.add_argument('--score-col', dest='score_col', default=None)
    p.add_argument('--pass-col', dest='pass_col', default=None)
    p.add_argument('--model-col', dest='model_col', default=None,
                   help='模型/引擎/版本列')
    p.add_argument('--case-col', dest='case_col', default=None,
                   help='用例/任务列')
    p.add_argument('--rater-col', dest='rater_col', default=None)
    p.add_argument('--label-col', dest='label_col', default=None)
    p.add_argument('--confidence-col', dest='confidence_col', default=None)
    p.add_argument('--gate-reason-col', dest='gate_reason_col', default=None,
                   help='门禁失败原因列（JSON 数组或逗号分隔）')
    p.add_argument('--dim-col', dest='dim_col', default=None,
                   help='长表维度名列（与 --score-col 搭配）')
    p.add_argument('--dim-score-col', dest='dim_score_cols', action='append',
                   default=[], help='宽表维度得分列（可重复）')
    p.add_argument('--cost-col', dest='cost_col', default=None,
                   help='成本列（tokens/时长等）')
    p.add_argument('--text-col', dest='text_cols', action='append', default=[],
                   help='稀有类样本要带出的文本列（可重复）')
    p.add_argument('--id-col', dest='id_col', default=None)
    p.add_argument('--ordinal-col', dest='ordinal_col', default=None)
    p.add_argument('--ordinal-levels', dest='ordinal_levels', default=None,
                   help='逗号分隔、从最负向到最正向')
    p.add_argument('--group-col', dest='group_col', default=None)
    p.add_argument('--baseline', default=None, help='回归对比的基准版本值')
    p.add_argument('--target', default=None, help='回归对比的目标版本值')
    p.add_argument('--delta', type=float, default=None,
                   help='score 回归判定阈值（缺省=极差 5%%）')
    p.add_argument('--tail-threshold', dest='tail_threshold', type=float,
                   default=0.02, help='稀有类占比阈值')
    p.add_argument('--cv-threshold', dest='cv_threshold', type=float,
                   default=0.15)
    p.add_argument('--low-conf', dest='low_conf', type=float, default=None,
                   help='数值型置信度的低置信阈值')
    p.add_argument('--top', type=int, default=10)
    p.add_argument('--overview',   action='store_true', help='得分概览')
    p.add_argument('--compare',    action='store_true', help='配对对比')
    p.add_argument('--regression', action='store_true', help='版本回归')
    p.add_argument('--dimensions', action='store_true', help='维度短板')
    p.add_argument('--difficulty', action='store_true', help='难度分层')
    p.add_argument('--agreement',  action='store_true', help='评分者一致性')
    p.add_argument('--stability',  action='store_true', help='重复稳定性')
    p.add_argument('--tradeoff',   action='store_true', help='质量×成本')
    p.add_argument('--tail',       action='store_true', help='稀有类挖掘')
    p.add_argument('--ordinal',    action='store_true', help='有序量表')
    add_out_arg(p)
    args = p.parse_args()

    def die(msg: str, extra: Dict = None):
        # 错误必须同时进 stdout JSON：弱模型只读 stdout
        payload = {'file': args.file, 'error': msg}
        if extra:
            payload.update(extra)
        print(json.dumps(payload, ensure_ascii=False))
        print(f'[data_eval] {msg}', file=sys.stderr)
        sys.exit(2)

    try:
        records = load_data(args.file, encoding=args.encoding)
    except (ValueError, OSError) as e:
        die(str(e))
    output: Dict[str, Any] = {'file': args.file}

    # 列名前置校验（键取前 500 行并集，JSONL 常异构）
    seen_keys = set()
    for r in records[:500]:
        seen_keys.update(r.keys())
    named = [c for c in (
        [args.score_col, args.pass_col, args.model_col, args.case_col,
         args.rater_col, args.label_col, args.confidence_col,
         args.gate_reason_col, args.dim_col, args.cost_col, args.id_col,
         args.ordinal_col, args.group_col]
        + args.dim_score_cols + args.text_cols) if c]
    missing = [c for c in dict.fromkeys(named) if c not in seen_keys]
    if missing:
        die(f'列不存在: {missing}', {'available_columns': sorted(seen_keys)})

    # --baseline/--target 的取值校验：值写错时下游只会报"共同 case 不足"，
    # 方向误导（模型会去怀疑 case-col 或数据量，而不是核对版本字面量）
    if args.regression and args.model_col and args.model_col in seen_keys:
        model_vals = {str(r.get(args.model_col, '')).strip()
                      for r in records if str(r.get(args.model_col, '')).strip()}
        for role, val in (('--baseline', args.baseline),
                          ('--target', args.target)):
            if val and val not in model_vals:
                die(f"{role} 的取值 '{val}' 在列 '{args.model_col}' 中不存在",
                    {'available_values': sorted(model_vals)[:20]})

    ran = False
    if args.overview:
        ran = True
        if not (args.score_col or args.pass_col):
            die('--overview 需要 --score-col 或 --pass-col')
        res = score_overview(records, args.score_col, args.pass_col,
                             args.model_col, args.gate_reason_col)
        output['overview'] = res or {'note': '无可用得分/通过数据'}

    if args.compare:
        ran = True
        if not (args.model_col and args.case_col
                and (args.score_col or args.pass_col)):
            die('--compare 需要 --model-col --case-col + --score-col/--pass-col')
        res = pairwise_compare(records, args.model_col, args.case_col,
                               args.score_col, args.pass_col)
        output['compare'] = res or {'note': '模型数或配对 case 不足'}

    if args.regression:
        ran = True
        if not (args.model_col and args.case_col and args.baseline
                and args.target and (args.score_col or args.pass_col)):
            die('--regression 需要 --model-col --case-col --baseline --target '
                '+ --score-col/--pass-col')
        res = version_regression(records, args.model_col, args.case_col,
                                 args.baseline, args.target,
                                 args.pass_col, args.score_col, args.delta)
        output['regression'] = res or {'note': '两版本共同 case 不足'}

    if args.dimensions:
        ran = True
        if not (args.dim_score_cols or (args.dim_col and args.score_col)):
            die('--dimensions 需要 --dim-score-col（宽表，可重复）'
                '或 --dim-col + --score-col（长表）')
        res = dimension_matrix(records, args.model_col, args.dim_score_cols,
                               args.dim_col, args.score_col)
        output['dimensions'] = res or {'note': '维度/模型数据不足'}

    if args.difficulty:
        ran = True
        if not (args.case_col and (args.score_col or args.pass_col)):
            die('--difficulty 需要 --case-col + --score-col/--pass-col')
        res = difficulty(records, args.case_col, args.score_col,
                         args.pass_col, args.model_col)
        output['difficulty'] = res or {'note': 'case 数不足（需 ≥2）'}

    if args.agreement:
        ran = True
        if args.rater_col:
            if not (args.case_col and args.label_col):
                die('--agreement 多评委模式需要 --case-col --rater-col --label-col')
            res = rater_agreement(records, args.case_col, args.rater_col,
                                  args.label_col)
            if res is None and args.confidence_col:
                # 实际只有单评委（或共同标注单元不足）时自动降级为置信度分层，
                # 与 SKILL 的"单评委降级"承诺一致
                res = confidence_stratify(records, args.label_col,
                                          args.confidence_col, args.low_conf)
                if res:
                    res['degraded'] = ('多评委共同标注单元不足，'
                                       '已降级为单评委置信度分层')
            output['agreement'] = res or {'note': '多评委共同标注单元不足（需 ≥5）'}
        elif args.confidence_col:
            if not args.label_col:
                die('--agreement 置信度分层模式需要 --label-col --confidence-col')
            res = confidence_stratify(records, args.label_col,
                                      args.confidence_col, args.low_conf)
            output['agreement'] = res or {'note': '样本不足（需 ≥10）'}
        else:
            die('--agreement 需要 --rater-col（多评委）或 --confidence-col（单评委）')

    if args.stability:
        ran = True
        if not (args.model_col and args.case_col and args.score_col):
            die('--stability 需要 --model-col --case-col --score-col')
        res = stability(records, args.model_col, args.case_col,
                        args.score_col, args.cv_threshold)
        output['stability'] = res or {'note': '无重复运行（同 model×case ≥2 次）'}

    if args.tradeoff:
        ran = True
        if not (args.model_col and args.score_col and args.cost_col):
            die('--tradeoff 需要 --model-col --score-col --cost-col')
        res = tradeoff(records, args.model_col, args.score_col, args.cost_col)
        output['tradeoff'] = res or {'note': '实体数不足（需 ≥2）'}

    if args.tail:
        ran = True
        if not args.label_col:
            die('--tail 需要 --label-col')
        res = tail_classes(records, args.label_col, args.text_cols,
                           args.id_col, args.tail_threshold, args.top)
        output['tail'] = res or {'note': '样本或类别数不足'}

    if args.ordinal:
        ran = True
        if not (args.ordinal_col and args.ordinal_levels):
            die('--ordinal 需要 --ordinal-col --ordinal-levels')
        levels = [s.strip() for s in args.ordinal_levels.split(',')
                  if s.strip()]
        res = ordinal_stats(records, args.ordinal_col, levels, args.group_col)
        output['ordinal'] = res or {'note': '有序级别不足或无匹配值'}

    if not ran:
        p.print_help()
        sys.exit(2)
    path = save_result(output, 'data_eval', args, p)
    print_result(output, args, path)


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""
统计检验与区间估计工具（纯标准库，供 data_insights / data_analyze / data_timeseries 共用）

- 分布函数：norm_sf / t_sf2（双侧）/ chi2_sf
- 检验：pearson_p、welch_t、mann_whitney、two_prop_z、kruskal
- 多重比较：bh_adjust（Benjamini–Hochberg）
- 区间：bootstrap_ci（固定种子，可复现）
- 分布形态：percentile、skewness、bimodality（双峰）
"""

import math
import random
from typing import Callable, Dict, List, Optional, Sequence


# ─── 分布函数 ─────────────────────────────────────────────────────

def norm_sf(z: float) -> float:
    """标准正态右尾概率。"""
    return 0.5 * math.erfc(z / math.sqrt(2))


def _betacf(a: float, b: float, x: float) -> float:
    """不完全 Beta 函数的连分式（Numerical Recipes betacf）。"""
    tiny = 1e-300
    qab, qap, qam = a + b, a + 1.0, a - 1.0
    c, d = 1.0, 1.0 - qab * x / qap
    d = 1.0 / (d if abs(d) > tiny else tiny)
    h = d
    for m in range(1, 300):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 1e-12:
            break
    return h


def betainc_reg(a: float, b: float, x: float) -> float:
    """正则化不完全 Beta 函数 I_x(a, b)。"""
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    lbt = (math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b)
           + a * math.log(x) + b * math.log(1 - x))
    bt = math.exp(lbt)
    if x < (a + 1) / (a + b + 2):
        return bt * _betacf(a, b, x) / a
    return 1.0 - bt * _betacf(b, a, 1 - x) / b


def t_sf2(t: float, df: float) -> float:
    """t 分布双侧 p 值。"""
    if df <= 0:
        return 1.0
    if df > 1e6:
        return 2 * norm_sf(abs(t))
    return max(0.0, min(1.0, betainc_reg(df / 2, 0.5, df / (df + t * t))))


def _gammainc_upper_reg(s: float, x: float) -> float:
    """正则化上不完全 Gamma Q(s, x)。"""
    if x <= 0:
        return 1.0
    if x < s + 1:
        term = total = 1.0 / s
        a = s
        for _ in range(500):
            a += 1
            term *= x / a
            total += term
            if abs(term) < abs(total) * 1e-14:
                break
        p = total * math.exp(-x + s * math.log(x) - math.lgamma(s))
        return max(0.0, min(1.0, 1 - p))
    tiny = 1e-300
    b = x + 1 - s
    c = 1 / tiny
    d = 1 / b
    h = d
    for i in range(1, 500):
        an = -i * (i - s)
        b += 2
        d = an * d + b
        d = tiny if abs(d) < tiny else d
        c = b + an / c
        c = tiny if abs(c) < tiny else c
        d = 1 / d
        delta = d * c
        h *= delta
        if abs(delta - 1) < 1e-14:
            break
    return max(0.0, min(1.0, math.exp(-x + s * math.log(x) - math.lgamma(s)) * h))


def chi2_sf(x: float, k: int) -> float:
    """卡方分布右尾概率。"""
    if k <= 0:
        return 1.0
    return _gammainc_upper_reg(k / 2, x / 2)


# ─── 基础统计 ─────────────────────────────────────────────────────

def _mean(xs: Sequence[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def _var(xs: Sequence[float]) -> float:
    """样本方差（n-1）。"""
    if len(xs) < 2:
        return 0.0
    m = _mean(xs)
    return sum((x - m) ** 2 for x in xs) / (len(xs) - 1)


def percentile(sorted_xs: Sequence[float], q: float) -> float:
    """线性插值分位数（q ∈ [0, 1]，输入须已排序）。"""
    n = len(sorted_xs)
    if n == 0:
        return float('nan')
    if n == 1:
        return sorted_xs[0]
    pos = q * (n - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, n - 1)
    return sorted_xs[lo] + (sorted_xs[hi] - sorted_xs[lo]) * (pos - lo)


def median(xs: Sequence[float]) -> float:
    return percentile(sorted(xs), 0.5)


def skewness(xs: Sequence[float]) -> float:
    n = len(xs)
    if n < 3:
        return 0.0
    m = _mean(xs)
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / n)
    if sd == 0:
        return 0.0
    return sum(((x - m) / sd) ** 3 for x in xs) / n


def excess_kurtosis(xs: Sequence[float]) -> float:
    n = len(xs)
    if n < 4:
        return 0.0
    m = _mean(xs)
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / n)
    if sd == 0:
        return 0.0
    return sum(((x - m) / sd) ** 4 for x in xs) / n - 3


def is_binary(xs: Sequence[float]) -> bool:
    """取值只有 0 / 1（转化、通过、是否流失等二值指标）。"""
    return bool(xs) and set(xs) <= {0.0, 1.0} and len(set(xs)) == 2


def _avg_ranks(xs: Sequence[float]) -> List[float]:
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    ranks = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        r = (i + j) / 2 + 1
        for k in range(i, j + 1):
            ranks[order[k]] = r
        i = j + 1
    return ranks


# ─── 检验 ─────────────────────────────────────────────────────────

def pearson_p(r: float, n: int) -> float:
    """相关系数 r 的双侧 p 值（t 检验，df = n-2）。"""
    if n < 4 or r is None:
        return 1.0
    r = max(-0.999999, min(0.999999, r))
    t = r * math.sqrt((n - 2) / (1 - r * r))
    return t_sf2(t, n - 2)


def welch_t(a: Sequence[float], b: Sequence[float]) -> Optional[Dict]:
    """Welch t 检验（t 分布 + Welch–Satterthwaite 自由度）。"""
    na, nb = len(a), len(b)
    if na < 2 or nb < 2:
        return None
    va, vb = _var(a), _var(b)
    se2 = va / na + vb / nb
    if se2 <= 0:
        return None
    t = (_mean(a) - _mean(b)) / math.sqrt(se2)
    den = ((va / na) ** 2 / (na - 1) if va else 0) + \
          ((vb / nb) ** 2 / (nb - 1) if vb else 0)
    df = se2 * se2 / den if den > 0 else na + nb - 2
    return {'t': t, 'df': df, 'p': t_sf2(t, df)}


def mann_whitney(a: Sequence[float], b: Sequence[float]) -> Optional[Dict]:
    """Mann-Whitney U（正态近似 + 结校正）。
    effect = 秩二列相关 r_rb = 2·U_a/(na·nb) − 1，>0 表示 a 倾向更大。"""
    na, nb = len(a), len(b)
    if na < 3 or nb < 3:
        return None
    allv = list(a) + list(b)
    ranks = _avg_ranks(allv)
    ra = sum(ranks[:na])
    u_a = ra - na * (na + 1) / 2
    n = na + nb
    counts: Dict[float, int] = {}
    for v in allv:
        counts[v] = counts.get(v, 0) + 1
    tie = sum(c ** 3 - c for c in counts.values())
    var_u = na * nb / 12 * ((n + 1) - tie / (n * (n - 1)))
    if var_u <= 0:
        return None
    z = (u_a - na * nb / 2) / math.sqrt(var_u)
    return {'u': u_a, 'z': z, 'p': min(1.0, 2 * norm_sf(abs(z))),
            'rank_biserial': 2 * u_a / (na * nb) - 1}


def two_prop_z(x1: float, n1: int, x2: float, n2: int) -> Optional[Dict]:
    """两比例 z 检验（合并方差）+ 差值 Wald 95% 区间 + Cohen's h。"""
    if n1 <= 0 or n2 <= 0:
        return None
    p1, p2 = x1 / n1, x2 / n2
    pp = (x1 + x2) / (n1 + n2)
    se = math.sqrt(pp * (1 - pp) * (1 / n1 + 1 / n2))
    if se == 0:
        return None
    z = (p1 - p2) / se
    se_d = math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2)
    h = 2 * math.asin(math.sqrt(p1)) - 2 * math.asin(math.sqrt(p2))
    return {'p1': p1, 'p2': p2, 'diff': p1 - p2, 'z': z,
            'p': min(1.0, 2 * norm_sf(abs(z))),
            'ci95': [p1 - p2 - 1.96 * se_d, p1 - p2 + 1.96 * se_d],
            'cohens_h': h}


def kruskal(groups: Sequence[Sequence[float]]) -> Optional[Dict]:
    """Kruskal-Wallis H（结校正）。effect = ε² = H/(n−1)。"""
    groups = [list(g) for g in groups if len(g) >= 2]
    k = len(groups)
    if k < 2:
        return None
    allv = [v for g in groups for v in g]
    n = len(allv)
    ranks = _avg_ranks(allv)
    h, pos = 0.0, 0
    for g in groups:
        rs = sum(ranks[pos:pos + len(g)])
        h += rs * rs / len(g)
        pos += len(g)
    h = 12 / (n * (n + 1)) * h - 3 * (n + 1)
    counts: Dict[float, int] = {}
    for v in allv:
        counts[v] = counts.get(v, 0) + 1
    tie = 1 - sum(c ** 3 - c for c in counts.values()) / (n ** 3 - n)
    if tie <= 0:
        return None
    h /= tie
    return {'h': h, 'df': k - 1, 'p': chi2_sf(h, k - 1),
            'epsilon_sq': h / (n - 1) if n > 1 else 0.0}


# ─── 多重比较 ─────────────────────────────────────────────────────

def bh_adjust(pvals: Sequence[float], m: Optional[int] = None) -> List[float]:
    """Benjamini–Hochberg q 值。m = 实际做过的检验总数（≥ len(pvals)）：
    只拿到"过了效应门槛"的那部分 p 值时，用总检验数作分母才不会低估假阳性。"""
    k = len(pvals)
    if not k:
        return []
    m = max(m or k, k)
    order = sorted(range(k), key=lambda i: pvals[i])
    q = [1.0] * k
    prev = 1.0
    for rank in range(k, 0, -1):
        i = order[rank - 1]
        prev = min(prev, pvals[i] * m / rank)
        q[i] = min(1.0, prev)
    return q


# ─── 区间估计 ─────────────────────────────────────────────────────

def bootstrap_ci(stat: Callable[..., float], samples: Sequence[Sequence],
                 b: int = 1000, alpha: float = 0.05, seed: int = 7,
                 max_n: int = 5000) -> Optional[List[float]]:
    """百分位 bootstrap 区间：各样本独立有放回重抽，stat(*resampled) 的 α/2、1−α/2 分位。
    单个样本超过 max_n 时先固定种子降采样（只影响区间宽度估计的速度）。"""
    rng = random.Random(seed)
    pools = []
    for s in samples:
        s = list(s)
        if not s:
            return None
        if len(s) > max_n:
            s = rng.sample(s, max_n)
        pools.append(s)
    vals = []
    for _ in range(b):
        res = [[p[rng.randrange(len(p))] for _ in range(len(p))] for p in pools]
        try:
            v = stat(*res)
        except (ZeroDivisionError, ValueError):
            continue
        if v is not None and not math.isnan(v):
            vals.append(v)
    if len(vals) < b * 0.5:
        return None
    vals.sort()
    return [percentile(vals, alpha / 2), percentile(vals, 1 - alpha / 2)]


# ─── 分布形态 ─────────────────────────────────────────────────────

def bimodality(xs: Sequence[float], max_n: int = 3000,
               grid: int = 256) -> Optional[Dict]:
    """双峰检测：双峰系数 BC + 高斯核密度数峰。

    BC = (g² + 1) / (k + 3(n−1)²/((n−2)(n−3)))，> 0.555 提示双峰 / 多峰；
    KDE（Silverman 带宽）找局部极大，次峰高度 ≥ 主峰 15% 且两峰间谷底
    ≤ 较低峰的 70% 才算两个峰。返回 None 表示样本不足或无变化。"""
    xs = [x for x in xs if x is not None]
    n = len(xs)
    if n < 30:
        return None
    rng = random.Random(11)
    data = rng.sample(xs, max_n) if n > max_n else list(xs)
    data.sort()
    lo, hi = data[0], data[-1]
    if hi == lo:
        return None
    g = skewness(xs)
    k = excess_kurtosis(xs)
    bc = (g * g + 1) / (k + 3 * (n - 1) ** 2 / ((n - 2) * (n - 3)))
    sd = math.sqrt(_var(data))
    iqr = percentile(data, 0.75) - percentile(data, 0.25)
    spread = min(sd, iqr / 1.349) if iqr > 0 else sd
    if spread <= 0:
        return None
    bw = 0.9 * spread * len(data) ** (-0.2)
    step = (hi - lo) / (grid - 1)
    xs_grid = [lo + i * step for i in range(grid)]
    dens = [0.0] * grid
    # 只累加 ±4 带宽内的点：排序后用窗口指针，复杂度 O(n·窗口)
    import bisect
    for i, gx in enumerate(xs_grid):
        a = bisect.bisect_left(data, gx - 4 * bw)
        b2 = bisect.bisect_right(data, gx + 4 * bw)
        s = 0.0
        for v in data[a:b2]:
            u = (gx - v) / bw
            s += math.exp(-0.5 * u * u)
        dens[i] = s
    peaks = [i for i in range(1, grid - 1)
             if dens[i] > dens[i - 1] and dens[i] >= dens[i + 1]]
    if dens[0] > dens[1]:
        peaks.insert(0, 0)
    if dens[-1] > dens[-2]:
        peaks.append(grid - 1)
    top = max(dens) or 1.0
    peaks = [p for p in peaks if dens[p] >= 0.15 * top]
    best = None
    for ia in range(len(peaks)):
        for ib in range(ia + 1, len(peaks)):
            pa, pb = peaks[ia], peaks[ib]
            v_idx = min(range(pa, pb + 1), key=lambda i: dens[i])
            ratio = dens[v_idx] / min(dens[pa], dens[pb])
            score = min(dens[pa], dens[pb]) * (1 - ratio)
            if ratio <= 0.7 and (best is None or score > best[0]):
                best = (score, pa, pb, v_idx, ratio)
    out = {'bimodality_coef': round(bc, 4), 'n': n,
           'n_peaks': len(peaks), 'is_bimodal': False}
    if best is None:
        return out
    _, pa, pb, v_idx, ratio = best
    valley = xs_grid[v_idx]
    low_share = sum(1 for x in xs if x <= valley) / n
    out.update({
        'is_bimodal': bc > 0.555 and 0.05 <= low_share <= 0.95,
        'modes': [round(xs_grid[pa], 4), round(xs_grid[pb], 4)],
        'valley': round(valley, 4),
        'valley_ratio': round(ratio, 4),
        'mode_shares': [round(low_share, 4), round(1 - low_share, 4)],
    })
    return out

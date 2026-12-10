#!/usr/bin/env python3
"""
小虎时序分析工具 — 变点检测、同环比、季节性残差异常、预测、连涨连跌、滞后相关
XiaoHu Timeseries Analyze — changepoint / YoY-MoM / STL anomaly / forecast / streak / lead-lag

位置：<Base directory>/templates/algorithms/data_timeseries.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

CLI 用法：
  # 变点检测（二分分割，找结构断点）
  python3 data_timeseries.py <file> --changepoint --date-col date --value-col amount [--period M]

  # 同比 / 环比（YoY / MoM）
  python3 data_timeseries.py <file> --compare --date-col date --value-col amount [--period M] [--agg sum]

  # 季节性残差异常（先去季节项再检验，避免把周期低谷误报为异常；需 numpy）
  python3 data_timeseries.py <file> --anomaly --date-col date --value-col amount [--period-len 12]

  # Holt-Winters 预测（时序足够长时自动带季节项）
  python3 data_timeseries.py <file> --forecast --date-col date --value-col amount \
    [--horizon 6] [--period-len 12]

  # 连涨连跌
  python3 data_timeseries.py <file> --streak --date-col date --value-col amount

  # 日历效应（星期几 / 上中下旬 / 小时；日级明细 ≥28 天；不给 --value-col 时按记录数）
  python3 data_timeseries.py <file> --calendar --date-col created_at [--value-col amount]

  # 滞后相关（找领先指标；lag>0 表示 A 领先 B）
  python3 data_timeseries.py <file> --leadlag --date-col date \
    --value-col-multi ad_spend --value-col-multi gmv [--max-lag 12]

  # 速度动态（总量一路涨也要看速度）：逐期增速的峰 / 谷 / 最新值、谷底后是否回升、
  # 年净变化峰值、按年代（或等长分段）的区间 CAGR、近 N 期 CAGR、增速序列的变点
  python3 data_timeseries.py <file> --rate --date-col date --value-col amount [--recent 5]

  默认剔除不完整的首 / 末期（如数据截至 15 号的当月），并在输出 series_quality
  里列出剔除的期与中间缺期；--keep-partial 保留。

  --period 缺省按日期列推断：纯年份列（1960、2024）→ Y，其余 → M。
  面板数据（多个实体 × 多期）必须用 --where "COL=VALUE" 取单个实体的序列，
  否则会把所有实体（含"合计 / World"这类汇总行）按期加总：
  python3 data_timeseries.py pop.csv --anomaly --date-col Year --value-col Value \
    --where "Country Name=China"

模块导入：
  from data_timeseries import (series_from_records, changepoints, period_compare,
                               stl_anomalies, holt_winters, streaks, lead_lag)
"""

import json
import math
import os
import re
import sys
from collections import defaultdict
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


# ─── 日期 / 序列工具（与 data_insights 同规则，纯标准库） ─────────────────────

_DATE_RES = [
    (re.compile(r'^(\d{4})[-/](\d{1,2})[-/](\d{1,2})'),
     lambda m: (int(m.group(1)), int(m.group(2)), int(m.group(3)))),
    (re.compile(r'^(\d{4})(\d{2})(\d{2})$'),
     lambda m: (int(m.group(1)), int(m.group(2)), int(m.group(3)))),
    (re.compile(r'^(\d{4})[-/](\d{1,2})$'),
     lambda m: (int(m.group(1)), int(m.group(2)), 1)),
    # 中文与点分隔日期（2024年5月1日 / 2024年5月 / 2024.5.1 / 2024.05）
    (re.compile(r'^(\d{4})年(\d{1,2})月(?:(\d{1,2})日?)?'),
     lambda m: (int(m.group(1)), int(m.group(2)), int(m.group(3) or 1))),
    (re.compile(r'^(\d{4})\.(\d{1,2})(?:\.(\d{1,2}))?$'),
     lambda m: (int(m.group(1)), int(m.group(2)), int(m.group(3) or 1))),
    # 纯年份（1960 / 1960.0，面板数据常见的整数 Year 列）；1800–2100 之外不认，
    # 避免把门店编号之类的 4 位数当成年份
    (re.compile(r'^(\d{4})(?:\.0+)?$'),
     lambda m: (_year_only(int(m.group(1))), 1, 1)),
]


def _year_only(y: int) -> int:
    if not 1800 <= y <= 2100:
        raise ValueError('not a year')
    return y


_YEAR_ONLY_RE = re.compile(r'^\d{4}(?:\.0+)?$')


def is_year_only_col(records: list, date_col: Optional[str],
                     limit: int = 5000) -> bool:
    """日期列是否全是纯年份（2021 / 2021.0，整数年份列 close_year、Year 之类）。
    这类值被 parse_date 解析成当年 1 月 1 日，只表示"哪一年"，不能当日级日期
    判断末期是否完整，也不能按比年更细的粒度聚合。"""
    if not date_col:
        return False
    vals = [str(r.get(date_col, '')).strip() for r in records[:limit]]
    vals = [v for v in vals if v]
    return bool(vals) and all(_YEAR_ONLY_RE.match(v) for v in vals)


def infer_period(records: list, date_col: Optional[str]) -> str:
    """--period 未显式给出时的默认粒度：日期列全是纯年份 → Y，否则 M。
    年度数据按 M 聚合会被当成"每年只有 1 月有数"，季节周期也会错设成 12。"""
    if not date_col:
        return 'M'
    return 'Y' if is_year_only_col(records, date_col, 500) else 'M'


def coerce_year_period(records: list, date_col: Optional[str],
                       period: str) -> Tuple[str, Optional[str]]:
    """整数年份列被显式要求按比年更细的粒度（M / Q / W / D）聚合时改回 Y：
    否则期键变成 "2015-01" 这类假月份，CAGR / 季节周期按"月"算全错。
    返回 (实际粒度, 警告或 None)。"""
    if period and period.upper() != 'Y' and is_year_only_col(records, date_col):
        return 'Y', (f"日期列 '{date_col}' 是整数年份列，只能按年聚合："
                     f'--period {period} 已改为 Y')
    return period, None


# 日在前 / 月在前的 "a-b-yyyy"（05-03-2020、05/03/2020、05.03.2020）：单看一个值
# 分不出 3 月 5 日还是 5 月 3 日，必须按整列判定（见 date_order / col_date_order）
_XY_RE = re.compile(r'^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?!\d)')


def date_order(values) -> Optional[str]:
    """列级 dd-mm / mm-dd 判定，规则与 data_import.date_format 保持一致
    （为避免两个模块顶层互相 import，这里独立实现；改一边要同步另一边）：
    有第一段 >12 的值 → 'dmy'；有第二段 >12 的 → 'mdy'；两种都有按多数；
    全部 ≤12 看不出来时按分隔符惯例：'-' / '.' → 'dmy'，'/' → 'mdy'。
    列里没有 a-b-yyyy 形态的值返回 None。"""
    first = second = 0
    seps: Dict[str, int] = defaultdict(int)
    n = 0
    for v in values:
        if v is None:
            continue
        m = _XY_RE.match(str(v).strip())
        if not m:
            continue
        n += 1
        a, b = int(m.group(1)), int(m.group(3))
        first += a > 12
        second += b > 12
        seps[m.group(2)] += 1
    if not n:
        return None
    if first or second:
        return 'dmy' if first >= second else 'mdy'
    return 'mdy' if max(seps, key=seps.get) == '/' else 'dmy'


_ORDER_CACHE: List[Tuple[Any, str, Optional[str]]] = []


def col_date_order(records: list, col: Optional[str]) -> Optional[str]:
    """records 里 col 列的 dd-mm / mm-dd 写法（取前 5000 个值判定，按 records 对象缓存）。"""
    if not col or not records:
        return None
    for recs, c, order in _ORDER_CACHE:
        if recs is records and c == col:
            return order
    order = date_order(r.get(col) for r in records[:5000])
    _ORDER_CACHE.insert(0, (records, col, order))
    del _ORDER_CACHE[4:]
    return order


def parse_col_date(records: list, col: str, v: Any) -> Optional[date]:
    """按 col 列的列级写法解析 records 里的一个值（dd-mm-yyyy 列的 05-03-2020 = 3 月 5 日）。"""
    return parse_date(v, col_date_order(records, col))


def parse_date(s: Any, order: Optional[str] = None) -> Optional[date]:
    """单值日期解析。order = 'dmy' / 'mdy' 指定 a-b-yyyy 形态的日月顺序（列级判定后传入）；
    不给时按单值推断：第一段 >12 → 日在前，第二段 >12 → 月在前，都 ≤12 时
    '-' / '.' 按日在前、'/' 按月在前（与 data_import.date_format 的惯例一致）。"""
    if s is None:
        return None
    txt = str(s).strip()
    if not txt:
        return None
    m = _XY_RE.match(txt)
    if m:
        a, b, y = int(m.group(1)), int(m.group(3)), int(m.group(4))
        if order not in ('dmy', 'mdy'):
            order = ('dmy' if a > 12 else 'mdy' if b > 12 else
                     'mdy' if m.group(2) == '/' else 'dmy')
        d, mo = (a, b) if order == 'dmy' else (b, a)
        try:
            return date(y, mo, d)
        except ValueError:
            return None
    for regex, extract in _DATE_RES:
        m = regex.match(txt)
        if m:
            try:
                y, mo, d = extract(m)
                return date(y, mo, d)
            except ValueError:
                return None
    return None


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


def _period_key(d: date, period: str) -> str:
    p = period.upper()
    if p == 'Y':
        return f'{d.year:04d}'
    if p == 'Q':
        return f'{d.year:04d}-Q{(d.month - 1) // 3 + 1}'
    if p == 'M':
        return f'{d.year:04d}-{d.month:02d}'
    if p == 'W':
        iso_y, iso_w, _ = d.isocalendar()
        return f'{iso_y:04d}-W{iso_w:02d}'
    return d.isoformat()


_PERIOD_DAYS = {'D': 1, 'W': 7, 'M': 30.44, 'Q': 91.31, 'Y': 365.25}


def _period_start(d: date, p: str) -> date:
    if p == 'Y':
        return date(d.year, 1, 1)
    if p == 'Q':
        return date(d.year, (d.month - 1) // 3 * 3 + 1, 1)
    if p == 'M':
        return date(d.year, d.month, 1)
    if p == 'W':
        return d - timedelta(days=d.weekday())
    return d


def _next_period_start(d: date, p: str) -> date:
    s = _period_start(d, p)
    if p == 'Y':
        return date(s.year + 1, 1, 1)
    if p == 'Q':
        return date(s.year + (s.month > 9), (s.month + 2) % 12 + 1, 1)
    if p == 'M':
        return date(s.year + (s.month == 12), s.month % 12 + 1, 1)
    if p == 'W':
        return s + timedelta(days=7)
    return s + timedelta(days=1)


def series_quality(dates: List[date], period: str = 'M',
                   agg: str = 'sum') -> Dict[str, Any]:
    """时序数据质量：首 / 末期不完整 + 中间缺期。

    - 不完整期：原始记录比聚合粒度细（如日度数据按月汇总），首 / 末期只覆盖了
      一部分（数据截至 15 号，当月合计天然偏低）。只对 sum/count/first/last 标记——
      sum/count 会伪造"骤降"，first/last 取不到真正的期初 / 期末值；
      mean/median/max/min 不受覆盖天数影响。
    - 缺期：首末期之间整期没有记录。聚合后该期直接消失，前后两期被当成相邻。
    """
    p = period.upper()
    out: Dict[str, Any] = {'partial_periods': [], 'missing_periods': [],
                           'n_missing_periods': 0}
    # 未来日期多为录入错误，不参与覆盖度判断，否则末期 / 缺期全被它带偏
    today = date.today()
    uniq = sorted(d for d in set(dates) if d <= today)
    if len(uniq) < len(set(dates)):
        out['n_future_dates'] = sum(1 for d in dates if d > today)
    if len(uniq) < 3:
        return out
    diffs = sorted((b - a).days for a, b in zip(uniq, uniq[1:]))
    step = diffs[len(diffs) // 2]
    first, last = uniq[0], uniq[-1]
    pdays = _PERIOD_DAYS.get(p, 1)

    if (step < pdays * 0.8 and agg in ('sum', 'count', 'first', 'last')
            and _period_key(first, p) != _period_key(last, p)):
        for d, gap in ((first, (first - _period_start(first, p)).days),
                       (last, (_next_period_start(last, p) - last).days - 1)):
            if gap > step:
                span = (_next_period_start(d, p) - _period_start(d, p)).days
                out['partial_periods'].append({
                    'period': _period_key(d, p),
                    'coverage': round(1 - gap / span, 2),
                    'data_edge': d.isoformat()})

    if step <= pdays * 1.1:
        present = {_period_key(d, p) for d in uniq}
        missing = []
        s = _period_start(first, p)
        while s <= last and len(missing) < 10000:
            k = _period_key(s, p)
            if k not in present:
                missing.append(k)
            s = _next_period_start(s, p)
        out['n_missing_periods'] = len(missing)
        out['missing_periods'] = missing[:20]
    return out


# 最近一次 series_from_records 的质量检查结果（CLI 带进输出 series_quality）
LAST_SERIES_QUALITY: Dict[str, Any] = {}


def series_from_records(records: list, date_col: str, value_col: str,
                        period: str = 'M', agg: str = 'sum',
                        drop_partial: bool = True
                        ) -> Tuple[List[str], List[float]]:
    """按 period 聚合成时序，返回 (period_keys, values)，按时间升序。
    date_col 为 None 时按原始行序返回（keys 为行号字符串）。
    drop_partial：剔除不完整的首 / 末期（见 series_quality），剔除信息记入
    LAST_SERIES_QUALITY。"""
    LAST_SERIES_QUALITY.clear()
    if not date_col:
        vals = [v for v in (_to_float(r.get(value_col)) for r in records)
                if v is not None]
        return [str(i) for i in range(len(vals))], vals
    buckets: Dict[str, List[float]] = defaultdict(list)
    bucket_dates: Dict[str, List[date]] = defaultdict(list)
    dates: List[date] = []
    order = col_date_order(records, date_col)
    for r in records:
        d = parse_date(r.get(date_col), order)
        if d is None:
            continue
        v = _to_float(r.get(value_col))
        if v is None:
            continue
        dates.append(d)
        k = _period_key(d, period)
        buckets[k].append(v)
        bucket_dates[k].append(d)
    q = series_quality(dates, period, agg)
    if drop_partial and q['partial_periods'] and len(buckets) > 4:
        for pp in q['partial_periods']:
            buckets.pop(pp['period'], None)
        q['partial_dropped'] = True
    if q['partial_periods'] or q['n_missing_periods'] or q.get('n_future_dates'):
        LAST_SERIES_QUALITY.update(q)
    keys = sorted(buckets.keys())
    return keys, [agg_values(buckets[k], agg, bucket_dates[k]) for k in keys]


AGG_CHOICES = ['sum', 'mean', 'median', 'count', 'max', 'min', 'first', 'last']


def agg_values(vs: List[float], agg: str = 'sum',
               ds: Optional[List[date]] = None) -> float:
    """期内聚合。first / last 按日期取期内最早 / 最晚一条（存量指标的期初 / 期末值，
    如月末余额、年末人口）；同日多条取文件中先 / 后出现的那条。"""
    if agg == 'mean':
        return sum(vs) / len(vs)
    if agg == 'median':
        xs = sorted(vs)
        n = len(xs)
        return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2
    if agg == 'count':
        return float(len(vs))
    if agg == 'max':
        return max(vs)
    if agg == 'min':
        return min(vs)
    if agg in ('first', 'last'):
        if not ds:
            return vs[0] if agg == 'first' else vs[-1]
        idx = list(range(len(vs)))
        if agg == 'first':
            return vs[min(idx, key=lambda i: (ds[i], i))]
        return vs[max(idx, key=lambda i: (ds[i], i))]
    return sum(vs)


def _mean(xs: List[float]) -> float:
    return sum(xs) / len(xs) if xs else 0.0


def _ols_slope(ys: List[float]) -> Tuple[float, float]:
    """对 index 0..n-1 做 OLS，返回 (slope, r_squared)。"""
    n = len(ys)
    if n < 2:
        return 0.0, 0.0
    xs = list(range(n))
    mx, my = _mean([float(x) for x in xs]), _mean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx == 0:
        return 0.0, 0.0
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
    ss_tot = sum((y - my) ** 2 for y in ys)
    ss_res = sum((y - (my + slope * (x - mx))) ** 2 for x, y in zip(xs, ys))
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else 0.0
    return slope, r2


# ─── 变点检测（二分分割 + BIC 型惩罚，纯标准库） ─────────────────────────────

def changepoints(values: List[float], max_changepoints: int = 5,
                 min_segment: int = 3, penalty: float = None) -> Optional[Dict]:
    """均值变点检测：二分分割（binary segmentation），SSE 代价。

    penalty 缺省用 2·σ²·ln(n)（σ² 由一阶差分稳健估计，对趋势不敏感）。
    返回 {breakpoints: [idx...], segments: [{start, end, mean, slope}...], gain_ratio}。
    """
    n = len(values)
    if n < 2 * min_segment + 1:
        return None

    prefix = [0.0] * (n + 1)
    prefix2 = [0.0] * (n + 1)
    for i, v in enumerate(values):
        prefix[i + 1] = prefix[i] + v
        prefix2[i + 1] = prefix2[i] + v * v

    def sse(i: int, j: int) -> float:  # y[i:j]
        m = j - i
        if m <= 0:
            return 0.0
        s = prefix[j] - prefix[i]
        s2 = prefix2[j] - prefix2[i]
        return max(0.0, s2 - s * s / m)

    if penalty is None:
        diffs = [values[i + 1] - values[i] for i in range(n - 1)]
        sigma2 = (sum(d * d for d in diffs) / len(diffs)) / 2 if diffs else 0.0
        penalty = 2 * sigma2 * math.log(n) if sigma2 > 0 else 0.0
    if penalty <= 0:
        # 常数序列或零方差：无变点可言
        return None

    breakpoints: List[int] = []
    segments = [(0, n)]
    total_sse0 = sse(0, n)
    while len(breakpoints) < max_changepoints:
        best = None  # (gain, seg_idx, split)
        for si, (a, b) in enumerate(segments):
            if b - a < 2 * min_segment:
                continue
            base = sse(a, b)
            for t in range(a + min_segment, b - min_segment + 1):
                gain = base - sse(a, t) - sse(t, b)
                if best is None or gain > best[0]:
                    best = (gain, si, t)
        if best is None or best[0] <= penalty:
            break
        _, si, t = best
        a, b = segments[si]
        segments[si:si + 1] = [(a, t), (t, b)]
        breakpoints.append(t)
        breakpoints.sort()
        segments.sort()

    if not breakpoints:
        return None
    seg_out = []
    for a, b in segments:
        seg_vals = values[a:b]
        slope, _ = _ols_slope(seg_vals)
        seg_out.append({
            'start': a, 'end': b - 1,
            'mean': round(_mean(seg_vals), 4),
            'slope': round(slope, 6),
            'n': b - a,
        })
    total_sse1 = sum(sse(a, b) for a, b in segments)
    gain_ratio = 1 - total_sse1 / total_sse0 if total_sse0 > 0 else 0.0
    return {
        'n': n,
        'breakpoints': breakpoints,
        'segments': seg_out,
        'gain_ratio': round(gain_ratio, 4),  # 分段后 SSE 下降比例，可作显著性
        'penalty': round(penalty, 6),
    }


# ─── 同比 / 环比 ──────────────────────────────────────────────────────────────

_YOY_OFFSET = {'M': 12, 'Q': 4, 'W': 52, 'D': 365}


def _shift_period_key(key: str, period: str, back: int) -> Optional[str]:
    """把 period key 往前推 back 个「年周期」——直接做年份减法，天然跳过缺失期。"""
    p = period.upper()
    try:
        if p == 'M':
            y, m = int(key[:4]), int(key[5:7])
            return f'{y - 1:04d}-{m:02d}'
        if p == 'Q':
            return f'{int(key[:4]) - 1:04d}{key[4:]}'
        if p == 'W':
            return f'{int(key[:4]) - 1:04d}{key[4:]}'
        if p == 'D':
            d = parse_date(key)
            if d is None:
                return None
            return date(d.year - 1, d.month, d.day).isoformat()
        if p == 'Y':
            # 年粒度的"同比"即上一年（与环比同义）；缺这个分支时
            # yoy_pct 恒为 None，上游会把年度对比误标成"环比"
            return f'{int(key) - 1:04d}'
    except ValueError:
        return None
    return None


def period_compare(records: list, date_col: str, value_col: str,
                   period: str = 'M', agg: str = 'sum',
                   drop_partial: bool = True) -> Optional[Dict]:
    """同比 / 环比：返回逐期 {period, value, mom_pct, yoy_pct} 及摘要。

    mom = 环比上一期；yoy = 同比去年同期（按 period key 年份回推，缺失期安全）。
    """
    keys, vals = series_from_records(records, date_col, value_col, period, agg,
                                     drop_partial)
    if len(keys) < 3:
        return None
    lookup = dict(zip(keys, vals))
    rows = []
    for i, k in enumerate(keys):
        mom = None
        if i > 0 and vals[i - 1] != 0:
            mom = (vals[i] - vals[i - 1]) / abs(vals[i - 1]) * 100
        yoy = None
        prev_key = _shift_period_key(k, period, 1)
        if prev_key in lookup and lookup[prev_key] != 0:
            yoy = (vals[i] - lookup[prev_key]) / abs(lookup[prev_key]) * 100
        rows.append({
            'period': k, 'value': round(vals[i], 4),
            'mom_pct': round(mom, 2) if mom is not None else None,
            'yoy_pct': round(yoy, 2) if yoy is not None else None,
        })

    yoy_rows = [r for r in rows if r['yoy_pct'] is not None]
    mom_rows = [r for r in rows if r['mom_pct'] is not None]
    summary: Dict[str, Any] = {'n_periods': len(rows)}
    if rows:
        summary['latest'] = rows[-1]
    if yoy_rows:
        summary['yoy_best'] = max(yoy_rows, key=lambda r: r['yoy_pct'])
        summary['yoy_worst'] = min(yoy_rows, key=lambda r: r['yoy_pct'])
        # 同比转负 / 转正的拐点期
        flips = []
        for i in range(1, len(yoy_rows)):
            a, b = yoy_rows[i - 1]['yoy_pct'], yoy_rows[i]['yoy_pct']
            if a >= 0 > b:
                flips.append({'period': yoy_rows[i]['period'], 'to': 'negative'})
            elif a < 0 <= b:
                flips.append({'period': yoy_rows[i]['period'], 'to': 'positive'})
        summary['yoy_sign_flips'] = flips
    if mom_rows:
        summary['mom_best'] = max(mom_rows, key=lambda r: r['mom_pct'])
        summary['mom_worst'] = min(mom_rows, key=lambda r: r['mom_pct'])
    return {'period': period, 'agg': agg, 'series': rows, 'summary': summary}


# ─── 季节性残差异常（依赖 data_analyze.seasonal_decompose，需 numpy） ─────────

def stl_anomalies(values: List[float], period_len: int,
                  z_thresh: float = 3.0) -> Optional[Dict]:
    """季节调整 + 滚动中位数去趋势后，对残差做稳健 z 检验（median/MAD）。

    与裸 MAD 检验的区别：有周期的数据不会把周期性低谷 / 高峰误报为异常。
    残差全程有值（滚动中位数在首尾收缩窗口），异常落在序列两端也能检出；
    中位数对异常点本身稳健，不会被待检异常拉平。
    序列不足 2 个周期时跳过季节调整，直接去趋势检验。
    """
    n = len(values)
    if n < 8:
        return None
    method = 'stl'
    if period_len and period_len >= 2 and n >= 2 * period_len:
        from data_analyze import seasonal_decompose
        dec = seasonal_decompose(values, period_len)
        if dec is None:
            # numpy 缺失或分解失败时不整体放弃：退化为去趋势检验，
            # 返回 None 会被 CLI 折叠成"未检测到显著异常"（结论方向完全错误）
            method = 'detrend'
            adjusted = list(values)
        else:
            seasonal = dec['seasonal']
            adjusted = [values[i] - (seasonal[i] or 0.0) for i in range(n)]
    else:
        method = 'detrend'
        adjusted = list(values)

    half = max(2, min(5, n // 4))
    resid: List[Optional[float]] = []
    for i in range(n):
        window = sorted(adjusted[max(0, i - half):min(n, i + half + 1)])
        trend = window[len(window) // 2]
        resid.append(adjusted[i] - trend)

    finite = [r for r in resid if r is not None and math.isfinite(r)]
    if len(finite) < 5:
        return None
    srt = sorted(finite)
    med = srt[len(srt) // 2]
    mad = sorted(abs(r - med) for r in finite)[len(finite) // 2]
    scale = mad * 1.4826  # MAD → σ 一致性系数
    if scale == 0:
        return None
    anomalies = []
    for i, r in enumerate(resid):
        if r is None or not math.isfinite(r):
            continue
        z = (r - med) / scale
        if abs(z) > z_thresh:
            anomalies.append({'index': i, 'value': round(values[i], 4),
                              'residual_z': round(z, 2)})
    if not anomalies:
        return None
    anomalies.sort(key=lambda a: -abs(a['residual_z']))
    return {
        'method': method,
        'period_len': period_len if method == 'stl' else None,
        'n': n,
        'n_anomalies': len(anomalies),
        'max_z': round(max(abs(a['residual_z']) for a in anomalies), 2),
        'anomalies': anomalies[:10],
    }


# ─── Holt-Winters 预测（纯标准库，网格粗搜参数） ─────────────────────────────

def holt_winters(values: List[float], period_len: int = None,
                 horizon: int = 6, backtest: bool = True) -> Optional[Dict]:
    """加法 Holt-Winters（时序 ≥2 周期时带季节项，否则退化为 Holt 双参数）。

    参数在 {0.1,0.3,0.5,0.7,0.9} 网格上按一步预测 SSE 粗搜。
    预测区间为 ±1.96·RMSE·√h 的近似区间（h 为步数），仅供参考。
    backtest=True 时附 `backtest`：留出最后几期，与朴素基线比回测误差。
    """
    n = len(values)
    if n < 6:
        return None
    seasonal = bool(period_len and period_len >= 2 and n >= 2 * period_len)
    m = period_len if seasonal else 0
    grid = [0.1, 0.3, 0.5, 0.7, 0.9]

    def run(alpha: float, beta: float, gamma: float
            ) -> Tuple[float, float, float, List[float], List[float]]:
        """返回 (sse, level, trend, season, fitted)。"""
        if seasonal:
            level = _mean(values[:m])
            level2 = _mean(values[m:2 * m])
            trend = (level2 - level) / m
            season = [values[i] - level for i in range(m)]
            start = m
        else:
            level = values[0]
            trend = values[1] - values[0]
            season = []
            start = 1
        sse, cnt = 0.0, 0
        fitted: List[Optional[float]] = [None] * start
        for t in range(start, n):
            s = season[t % m] if seasonal else 0.0
            pred = level + trend + s
            fitted.append(pred)
            err = values[t] - pred
            sse += err * err
            cnt += 1
            new_level = alpha * (values[t] - s) + (1 - alpha) * (level + trend)
            trend = beta * (new_level - level) + (1 - beta) * trend
            if seasonal:
                season[t % m] = gamma * (values[t] - new_level) + (1 - gamma) * s
            level = new_level
        rmse = math.sqrt(sse / cnt) if cnt else float('inf')
        return rmse, level, trend, season, fitted

    best = None
    for a in grid:
        for b in grid:
            for g in (grid if seasonal else [0.0]):
                rmse, level, trend, season, fitted = run(a, b, g)
                if best is None or rmse < best[0]:
                    best = (rmse, a, b, g, level, trend, season, fitted)
    rmse, a, b, g, level, trend, season, fitted = best

    forecast = []
    for h in range(1, horizon + 1):
        s = season[(n + h - 1) % m] if seasonal else 0.0
        point = level + h * trend + s
        band = 1.96 * rmse * math.sqrt(h)
        forecast.append({
            'h': h,
            'value': round(point, 4),
            'lower': round(point - band, 4),
            'upper': round(point + band, 4),
        })
    return {
        'model': 'holt_winters_additive' if seasonal else 'holt_linear',
        'period_len': m or None,
        'alpha': a, 'beta': b, 'gamma': g if seasonal else None,
        'rmse': round(rmse, 4),
        'level': round(level, 4),
        'trend_per_period': round(trend, 4),
        'forecast': forecast,
        'fitted_tail': [round(v, 4) for v in fitted[-12:] if v is not None],
        'naive_forecast': _naive_forecast(values, m or period_len, horizon),
        **({'backtest': forecast_backtest(values, period_len, horizon)}
           if backtest else {}),
    }


def _naive_forecast(values: List[float], period_len: Optional[int],
                    horizon: int) -> Dict:
    """朴素基线：有完整一个季节周期时用季节朴素（= 上一周期同期），否则用"下一期 = 最新一期"。"""
    n = len(values)
    if period_len and period_len >= 2 and n >= period_len:
        vals = [values[n - period_len + (h % period_len)] for h in range(horizon)]
        method = 'seasonal_naive'
    else:
        vals = [values[-1]] * horizon
        method = 'naive'
    return {'method': method, 'values': [round(v, 4) for v in vals]}


def forecast_backtest(values: List[float], period_len: Optional[int],
                      horizon: int) -> Optional[Dict]:
    """留出最后 h 期（h = min(horizon, n//4)）回测：Holt-Winters vs 朴素基线。
    beats_naive=False 表示模型并不比"照抄上期 / 去年同期"更准，预测只能作趋势外推参考。"""
    n = len(values)
    h = max(1, min(horizon, n // 4))
    train, test = values[:-h], values[-h:]
    if len(train) < 6:
        return None
    hw = holt_winters(train, period_len, h, backtest=False)
    if hw is None:
        return None
    hw_pred = [f['value'] for f in hw['forecast']]
    naive = _naive_forecast(train, period_len, h)

    def _err(pred):
        mae = sum(abs(a - b) for a, b in zip(test, pred)) / h
        nz = [(a, b) for a, b in zip(test, pred) if a != 0]
        mape = (sum(abs(a - b) / abs(a) for a, b in nz) / len(nz) * 100
                if nz else None)
        return mae, mape
    hw_mae, hw_mape = _err(hw_pred)
    nv_mae, nv_mape = _err(naive['values'])
    beats = hw_mae < nv_mae
    return {
        'holdout_periods': h,
        'model_mae': round(hw_mae, 4),
        'model_mape_pct': round(hw_mape, 2) if hw_mape is not None else None,
        'naive_method': naive['method'],
        'naive_mae': round(nv_mae, 4),
        'naive_mape_pct': round(nv_mape, 2) if nv_mape is not None else None,
        'beats_naive': beats,
        'verdict': ('模型回测误差低于朴素基线，可作预测参考' if beats else
                    '模型回测误差不低于朴素基线（照抄上期 / 去年同期），'
                    '预测只能作趋势外推参考，不能写成确定结论'),
    }


# ─── 日历效应 ────────────────────────────────────────────────────────────────

_WEEKDAY_CN = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
_TIME_RE = re.compile(r'[T\s](\d{1,2}):(\d{2})')


def calendar_effects(records: list, date_col: str,
                     value_col: Optional[str] = None) -> Optional[Dict]:
    """日历效应：星期几、月内时段（上 / 中 / 下旬）、一天内小时。

    先按天汇总（value_col 缺省 = 记录数），再按星期 / 旬分组做 Kruskal-Wallis；
    时间戳带时分时，按（天, 小时）汇总后按小时分组检验。
    significant = p < 0.05 且 最高组均值 / 最低组均值 ≥ 1.15（小时：峰值 / 均值 ≥ 1.5）。
    需日级数据 ≥ 28 天；月度 / 年度聚合表返回 None。节假日需外部日历，不在此检测。"""
    from stats_util import kruskal
    daily: Dict[date, float] = defaultdict(float)
    hourly: Dict[Tuple[date, int], float] = defaultdict(float)
    n_rec = n_time = 0
    order = col_date_order(records, date_col)
    for r in records:
        raw = r.get(date_col)
        d = parse_date(raw, order)
        if d is None:
            continue
        if value_col:
            v = _to_float(r.get(value_col))
            if v is None:
                continue
        else:
            v = 1.0
        n_rec += 1
        daily[d] += v
        m = _TIME_RE.search(str(raw))
        if m and int(m.group(1)) < 24:
            n_time += 1
            hourly[(d, int(m.group(1)))] += v
    if len(daily) < 28:
        return None
    if all(d.day == 1 for d in daily):
        return None
    first, last = min(daily), max(daily)
    span = (last - first).days + 1
    if span < 28:
        return None
    # 日覆盖率高（≥60%）时把没有记录的日子补 0（交易为 0 也是信息）；稀疏数据不补
    if len(daily) / span >= 0.6:
        cur = first
        while cur <= last:
            daily.setdefault(cur, 0.0)
            cur += timedelta(days=1)
    out: Dict[str, Any] = {'n_days': len(daily), 'value_col': value_col or '记录数',
                           'note': '节假日效应需外部节假日日历，未检测'}

    def _test(groups: Dict[Any, List[float]], labels, kind):
        gs = {k: v for k, v in groups.items() if len(v) >= 3}
        if len(gs) < 2:
            return None
        res = kruskal(list(gs.values()))
        if res is None:
            return None
        means = [{'group': labels(k), 'mean': round(sum(v) / len(v), 4), 'n': len(v)}
                 for k, v in sorted(gs.items())]
        hi = max(means, key=lambda x: x['mean'])
        lo = min(means, key=lambda x: x['mean'])
        overall = sum(sum(v) for v in gs.values()) / sum(len(v) for v in gs.values())
        if kind == 'hour':
            ratio = hi['mean'] / overall if overall > 0 else None
            big = ratio is not None and ratio >= 1.5
        else:
            ratio = hi['mean'] / lo['mean'] if lo['mean'] > 0 else None
            big = ratio is None or ratio >= 1.15
        return {'test': 'kruskal_wallis', 'h': round(res['h'], 3), 'df': res['df'],
                'p_value': res['p'], 'epsilon_sq': round(res['epsilon_sq'], 4),
                'means': means, 'peak': hi['group'], 'trough': lo['group'],
                'peak_ratio': round(ratio, 3) if ratio else None,
                'ratio_basis': '峰值 / 整体均值' if kind == 'hour' else '最高 / 最低',
                'significant': res['p'] < 0.05 and big}

    wk: Dict[int, List[float]] = defaultdict(list)
    for d, v in daily.items():
        wk[d.weekday()].append(v)
    w = _test(wk, lambda k: _WEEKDAY_CN[k], 'weekday')
    if w:
        wkday = [v for k, vs in wk.items() if k < 5 for v in vs]
        wkend = [v for k, vs in wk.items() if k >= 5 for v in vs]
        if wkday and wkend and sum(wkday) > 0:
            w['weekend_vs_weekday'] = round((sum(wkend) / len(wkend))
                                            / (sum(wkday) / len(wkday)), 3)
        out['weekday'] = w
    if span >= 60:
        mp: Dict[int, List[float]] = defaultdict(list)
        for d, v in daily.items():
            mp[0 if d.day <= 10 else 1 if d.day <= 20 else 2].append(v)
        t = _test(mp, lambda k: ['上旬(1-10日)', '中旬(11-20日)', '下旬(21日-月末)'][k],
                  'month_part')
        if t:
            out['month_part'] = t
    if n_rec and n_time / n_rec >= 0.8:
        hours = {h for _, h in hourly}
        if len(hours) >= 6:
            days_with = {d for d, _ in hourly}
            hg: Dict[int, List[float]] = defaultdict(list)
            for d in days_with:
                for h in range(24):
                    hg[h].append(hourly.get((d, h), 0.0))
            t = _test(hg, lambda k: f'{k:02d}时', 'hour')
            if t:
                top3 = sorted(t['means'], key=lambda x: -x['mean'])[:3]
                t['peak_hours'] = [x['group'] for x in top3]
                out['hour'] = t
    if not any(k in out for k in ('weekday', 'month_part', 'hour')):
        return None
    return out


# ─── 连涨连跌 ────────────────────────────────────────────────────────────────

def streaks(values: List[float]) -> Optional[Dict]:
    """最长 / 当前连涨连跌段。显著性对照随机游走的期望最长 run ≈ log2(n)。"""
    n = len(values)
    if n < 5:
        return None
    diffs = [values[i + 1] - values[i] for i in range(n - 1)]
    runs: List[Dict] = []
    cur_dir, cur_len, cur_start = 0, 0, 0
    for i, d in enumerate(diffs):
        direction = 1 if d > 0 else (-1 if d < 0 else 0)
        if direction != 0 and direction == cur_dir:
            cur_len += 1
        else:
            if cur_dir != 0 and cur_len > 0:
                runs.append({'dir': cur_dir, 'len': cur_len,
                             'start': cur_start, 'end': i})
            cur_dir, cur_len, cur_start = direction, (1 if direction else 0), i
    if cur_dir != 0 and cur_len > 0:
        runs.append({'dir': cur_dir, 'len': cur_len,
                     'start': cur_start, 'end': len(diffs)})
    if not runs:
        return None
    longest = max(runs, key=lambda r: r['len'])
    expected = math.log2(max(n - 1, 2))
    sig = max(0.0, min(1.0, (longest['len'] - expected) / max(expected, 1)))
    tail = runs[-1] if runs[-1]['end'] == len(diffs) else None
    return {
        'n': n,
        'longest': {
            'direction': 'up' if longest['dir'] > 0 else 'down',
            'length': longest['len'],
            'start_index': longest['start'],
            'end_index': longest['end'],
        },
        'current': ({
            'direction': 'up' if tail['dir'] > 0 else 'down',
            'length': tail['len'],
        } if tail else None),
        'expected_random_run': round(expected, 2),
        'significance': round(sig, 4),
    }


# ─── 滞后相关（lead-lag） ────────────────────────────────────────────────────

def _pearson(xs: List[float], ys: List[float]) -> Optional[float]:
    n = len(xs)
    if n < 3 or len(ys) != n:
        return None
    mx, my = _mean(xs), _mean(ys)
    sx = math.sqrt(sum((x - mx) ** 2 for x in xs) / n)
    sy = math.sqrt(sum((y - my) ** 2 for y in ys) / n)
    if sx == 0 or sy == 0:
        return None
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / n
    return cov / (sx * sy)


def lead_lag(xs: List[float], ys: List[float], max_lag: int = None,
             use_diff: bool = True) -> Optional[Dict]:
    """互相关扫 lag ∈ [-L, L]。lag > 0 表示 A 领先 B lag 期
    （即 corr(A[t], B[t+lag])）；lag < 0 表示 B 领先 A。

    默认在一阶差分上做互相关（use_diff）——两条同涨的序列原值相关必然虚高，
    差分后共同趋势被消掉，领先关系才是真信号。原值相关同时给出作参照。
    """
    n = min(len(xs), len(ys))
    if n < 8:
        return None
    xs, ys = list(xs[:n]), list(ys[:n])

    def scan(a_ser: List[float], b_ser: List[float], L: int) -> List[Dict]:
        m = len(a_ser)
        out = []
        for lag in range(-L, L + 1):
            if lag >= 0:
                a, b = a_ser[:m - lag] if lag else a_ser, b_ser[lag:]
            else:
                a, b = a_ser[-lag:], b_ser[:m + lag]
            r = _pearson(list(a), list(b))
            if r is not None:
                out.append({'lag': lag, 'r': round(r, 4), 'n': len(a)})
        return out

    L = max_lag if max_lag is not None else min(n // 3, 12)
    L = max(1, min(L, n - 5))
    if use_diff:
        dx = [xs[i + 1] - xs[i] for i in range(n - 1)]
        dy = [ys[i + 1] - ys[i] for i in range(n - 1)]
        table = scan(dx, dy, min(L, len(dx) - 4))
        raw_table = scan(xs, ys, L)
    else:
        table = scan(xs, ys, L)
        raw_table = table
    if not table:
        return None
    best = max(table, key=lambda t: abs(t['r']))
    zero = next((t for t in table if t['lag'] == 0), None)
    raw_best = max(raw_table, key=lambda t: abs(t['r'])) if raw_table else None
    return {
        'max_lag': L,
        'basis': 'diff' if use_diff else 'raw',
        'best': best,
        'r_at_zero': zero['r'] if zero else None,
        'lead_gain': (round(abs(best['r']) - abs(zero['r']), 4)
                      if zero else None),  # 领先相关比同期强多少
        'raw_best': raw_best,
        'table': table,
    }


# ─── CLI ─────────────────────────────────────────────────────────────────────

def _cagr_between(v0: float, v1: float, n: int) -> Optional[float]:
    if v0 is None or v1 is None or v0 <= 0 or v1 <= 0 or n <= 0:
        return None
    return (v1 / v0) ** (1 / n) - 1


def rate_dynamics(keys: List[str], vals: List[float], period: str = 'Y',
                  recent: int = 5, max_changepoints: int = 3) -> Optional[Dict]:
    """速度本身的动态：水平一路上涨不代表没有放缓，拐点常常藏在增速序列里。

    输出的每个速率都带窗口和算法（单期增速 / 区间 CAGR / 区间内逐期增速均值），
    报告引用时照写口径，不把单期值和 CAGR 混用。"""
    n = len(vals)
    if n < 4:
        return None
    rates = []   # (期, 逐期增速 %, 逐期绝对变化)
    for i in range(1, n):
        p, c = vals[i - 1], vals[i]
        r = (c / p - 1) * 100 if p not in (None, 0) and c is not None and p > 0 else None
        rates.append((keys[i], r, None if p is None or c is None else c - p))
    rv = [(k, r) for k, r, _ in rates if r is not None]
    if len(rv) < 3:
        return None
    hi = max(rv, key=lambda x: x[1])
    lo = min(rv, key=lambda x: x[1])
    last_k, last_r = rv[-1]
    lo_idx = [k for k, _ in rv].index(lo[0])
    neg = [k for k, r in rv if r < 0]
    sign_changes = [rv[i][0] for i in range(1, len(rv))
                    if (rv[i][1] < 0) != (rv[i - 1][1] < 0)]
    ab = [(k, d) for k, _, d in rates if d is not None]
    ab_hi = max(ab, key=lambda x: x[1]) if ab else None
    lv_hi = max(range(n), key=lambda i: vals[i])
    lv_lo = min(range(n), key=lambda i: vals[i])

    def r3(x):
        return None if x is None else round(x, 3)

    out = {
        'method': {
            'rate': '逐期增速 = 本期 / 上期 − 1（%），单期值',
            'window_cagr': '区间 CAGR = (末期 / 首期)^(1/期数) − 1（%）；区间首尾都写明',
            'window_mean': '区间内逐期增速的算术平均（%），与 CAGR 不同，引用时注明',
        },
        'level': {
            'first': {'period': keys[0], 'value': vals[0]},
            'last': {'period': keys[-1], 'value': vals[-1]},
            'multiple': r3(vals[-1] / vals[0]) if vals[0] else None,
            'cagr_full_pct': r3(_cagr_between(vals[0], vals[-1], n - 1) * 100
                                if _cagr_between(vals[0], vals[-1], n - 1) is not None else None),
            'peak': {'period': keys[lv_hi], 'value': vals[lv_hi],
                     'is_last': lv_hi == n - 1},
            'trough': {'period': keys[lv_lo], 'value': vals[lv_lo]},
            'drop_from_peak_pct': r3((vals[-1] / vals[lv_hi] - 1) * 100) if vals[lv_hi] else None,
        },
        'rate': {
            'max': {'period': hi[0], 'pct': r3(hi[1])},
            'min': {'period': lo[0], 'pct': r3(lo[1])},
            'latest': {'period': last_k, 'pct': r3(last_r)},
            'since_min_pp': r3(last_r - lo[1]),
            'rebounded_after_min': lo_idx < len(rv) - 1 and last_r > lo[1],
            'n_negative': len(neg),
            'first_negative': neg[0] if neg else None,
            'sign_changes': sign_changes[:10],
        },
        'abs_change': ({'max': {'period': ab_hi[0], 'value': ab_hi[1]},
                        'latest': {'period': ab[-1][0], 'value': ab[-1][1]}} if ab else None),
    }
    # 近期窗口 CAGR（口径写进键名和 span）
    if n > recent:
        k0, k1 = keys[-1 - recent], keys[-1]
        c = _cagr_between(vals[-1 - recent], vals[-1], recent)
        out['recent'] = {'span': [k0, k1], 'periods': recent,
                         'cagr_pct': r3(c * 100 if c is not None else None)}
    # 分段：年度数据按年代（每段首尾写明），其他按约 6 段等长切
    blocks = []
    try:
        yrs = [int(float(k)) for k in keys]
        is_year = period == 'Y' and all(1000 < y < 3000 for y in yrs)
    except ValueError:
        is_year = False
    if is_year:
        by = {}
        for i, y in enumerate(yrs):
            by.setdefault(y // 10 * 10, []).append(i)
        idx_groups = [g for _, g in sorted(by.items())]
    else:
        size = max(2, math.ceil(n / 6))
        idx_groups = [list(range(i, min(n, i + size))) for i in range(0, n, size)]
    for g in idx_groups:
        # 区间 CAGR 以上一段末期为起点，使相邻区间首尾相接、覆盖全部增长
        s = g[0] - 1 if g[0] > 0 else g[0]
        e = g[-1]
        if e - s < 1:
            continue
        c = _cagr_between(vals[s], vals[e], e - s)
        inside = [r for k, r in rv if keys.index(k) > s and keys.index(k) <= e]
        blocks.append({'span': [keys[s], keys[e]], 'periods': e - s,
                       'cagr_pct': r3(c * 100 if c is not None else None),
                       'mean_rate_pct': r3(sum(inside) / len(inside)) if inside else None,
                       'abs_change': vals[e] - vals[s]})
    out['windows'] = blocks
    # 增速序列的变点：速度换挡发生在哪
    cp = changepoints([r for _, r in rv], max_changepoints=max_changepoints)
    if cp:
        rk = [k for k, _ in rv]
        out['rate_changepoints'] = {
            'periods': [rk[i] for i in cp['breakpoints']],
            'segments': [{'start_period': rk[sg['start']], 'end_period': rk[sg['end']],
                          'mean_rate_pct': r3(sg.get('mean'))} for sg in cp['segments']],
        }
    out['chart'] = {
        'labels': [k for k, _, _ in rates],
        'series': [{'name': '逐期增速 %', 'data': [r3(r) for _, r, _ in rates]}],
        'derived': 'pct_change', 'unit': '%',
        'marks': [{'period': hi[0], 'value': r3(hi[1]), 'kind': 'max'},
                  {'period': lo[0], 'value': r3(lo[1]), 'kind': 'min'},
                  {'period': last_k, 'value': r3(last_r), 'kind': 'last'}],
        'note': '逐期全量，未抽样；需要画图时用 chart_data.py growth --into 写进 facts.charts',
    }
    return out


def main():
    from result_store import add_out_arg, save_result, print_result
    import argparse
    from data_import import load_data

    p = argparse.ArgumentParser(description='小虎时序分析工具')
    p.add_argument('file', help='数据文件路径 (csv/xlsx/json/tsv)')
    p.add_argument('--encoding', default='utf-8')
    p.add_argument('--date-col', dest='date_col', default=None)
    p.add_argument('--value-col', dest='value_col', default=None)
    p.add_argument('--value-col-multi', dest='value_cols_multi',
                   action='append', default=[],
                   help='两列（用于 --leadlag），可重复')
    p.add_argument('--period', default=None, choices=['D', 'W', 'M', 'Q', 'Y'],
                   help='聚合粒度；缺省按日期列推断（纯年份列 → Y，其余 → M）')
    p.add_argument('--where', action='append', default=[],
                   help='只保留 COL=VALUE 的行，可重复（面板数据取单个实体的序列，'
                        '如 --where "Country Name=China"；不过滤会把所有实体加总）')
    p.add_argument('--agg', default='sum', choices=AGG_CHOICES,
                   help='期内聚合：sum（默认）/ mean / median / count / max / min / '
                        'first / last（期内最早 / 最晚一条，存量指标取期初 / 期末值）')
    p.add_argument('--period-len', dest='period_len', type=int, default=None,
                   help='季节周期长度（月度年周期=12、周内=7）')
    p.add_argument('--horizon', type=int, default=6, help='预测期数')
    p.add_argument('--max-lag', dest='max_lag', type=int, default=None)
    p.add_argument('--max-changepoints', dest='max_cp', type=int, default=5)
    p.add_argument('--keep-partial', dest='keep_partial', action='store_true',
                   help='保留不完整的首/末期（默认剔除，避免没过完的月份被误判为下滑）')
    p.add_argument('--changepoint', action='store_true', help='变点检测')
    p.add_argument('--compare',     action='store_true', help='同比/环比')
    p.add_argument('--anomaly',     action='store_true', help='季节性残差异常')
    p.add_argument('--forecast',    action='store_true', help='Holt-Winters 预测')
    p.add_argument('--streak',      action='store_true', help='连涨连跌')
    p.add_argument('--calendar',    action='store_true',
                   help='日历效应：星期几 / 上中下旬 / 小时（Kruskal-Wallis）')
    p.add_argument('--leadlag',     action='store_true', help='滞后相关')
    p.add_argument('--rate',        action='store_true',
                   help='速度动态：逐期增速的峰谷 / 最新值 / 谷底后回升 / 分段 CAGR / 增速变点')
    p.add_argument('--recent', type=int, default=5, help='--rate 近期窗口期数（默认 5）')
    add_out_arg(p)
    args = p.parse_args()

    def _die(msg: str, extra: Dict = None):
        # 错误必须同时进 stdout JSON：弱模型只读 stdout，
        # 只写 stderr 会被当成"分析成功但没数据"
        payload = {'file': args.file, 'error': msg}
        if extra:
            payload.update(extra)
        print(json.dumps(payload, ensure_ascii=False))
        print(f'[data_timeseries] {msg}', file=sys.stderr)
        sys.exit(2)

    try:
        records = load_data(args.file, encoding=args.encoding)
    except (ValueError, OSError) as e:
        _die(str(e))
    output: Dict[str, Any] = {'file': args.file}

    # 列名前置校验（键取前 500 行并集，JSONL 常异构）
    seen_keys = set()
    for r in records[:500]:
        seen_keys.update(r.keys())
    named = [c for c in [args.date_col, args.value_col,
                         *args.value_cols_multi] if c]
    where = []
    for w in args.where:
        col, sep, val = w.partition('=')
        if not sep:
            _die(f'--where 格式应为 COL=VALUE，收到: {w!r}')
        where.append((col.strip(), val.strip()))
        named.append(col.strip())
    missing = [c for c in dict.fromkeys(named) if c not in seen_keys]
    if missing:
        _die(f'列不存在: {missing}', {'available_columns': sorted(seen_keys)})
    for col, val in where:
        kept = [r for r in records if str(r.get(col, '')).strip() == val]
        if not kept:
            sample = list(dict.fromkeys(str(r.get(col, '')) for r in records))
            _die(f"--where {col}={val} 没有匹配的行",
                 {'available_values': sample[:50]})
        records = kept
    if where:
        output['where'] = [f'{c}={v}' for c, v in where]

    if args.period is None:
        args.period = infer_period(records, args.date_col)
        output['period'] = args.period
    else:
        args.period, warn = coerce_year_period(records, args.date_col, args.period)
        if warn:
            output['period'] = args.period
            output.setdefault('warnings', []).append(warn)

    # 日期解析率检查：格式不支持时明确报格式问题，
    # 而不是让下游折叠成"有效期数不足"（方向完全误导）
    if args.date_col:
        probe = [r.get(args.date_col) for r in records[:500]
                 if str(r.get(args.date_col, '')).strip()]
        if probe:
            order = col_date_order(records, args.date_col)
            parsed = sum(1 for v in probe if parse_date(v, order) is not None)
            if order:
                output['date_order'] = order
            if parsed == 0:
                _die(f"日期列 '{args.date_col}' 前 {len(probe)} 个非空值无一可解析，"
                     f'样例值: {[str(v) for v in probe[:3]]}。支持格式: '
                     'YYYY-MM-DD / YYYY/M/D / DD-MM-YYYY / MM/DD/YYYY / DD.MM.YYYY / YYYYMMDD / '
                     'YYYY-MM / YYYY年M月D日 / YYYY.M.D / YYYY（纯年份 1800–2100）')
            if parsed / len(probe) < 0.5:
                output.setdefault('warnings', []).append(
                    f"日期列 '{args.date_col}' 解析率仅 "
                    f'{parsed}/{len(probe)}，结果可能不完整')

    def need_series() -> Tuple[List[str], List[float]]:
        if not args.value_col:
            _die('该模式需要 --value-col')
        if not args.date_col:
            output.setdefault('warnings', []).append(
                '未提供 --date-col：按文件原始行序构建序列，'
                'period 键为行号；若原始数据未按时间排序，结果无意义')
        keys, vals = series_from_records(
            records, args.date_col, args.value_col, args.period, args.agg,
            not args.keep_partial)
        if LAST_SERIES_QUALITY:
            output['series_quality'] = dict(LAST_SERIES_QUALITY)
        if not vals:
            _die(f"序列为空：'{args.value_col}' 列没有可解析的数值"
                 '（检查 --date-col/--value-col 取值）')
        return keys, vals

    ran = False
    if args.changepoint:
        ran = True
        keys, vals = need_series()
        res = changepoints(vals, max_changepoints=args.max_cp)
        if res:
            res['breakpoint_periods'] = [keys[i] for i in res['breakpoints']]
            for seg in res['segments']:
                seg['start_period'] = keys[seg['start']]
                seg['end_period'] = keys[seg['end']]
        output['changepoint'] = res or {'note': '未检测到显著变点'}

    if args.compare:
        ran = True
        if not args.date_col or not args.value_col:
            print('[data_timeseries] --compare 需要 --date-col 与 --value-col',
                  file=sys.stderr)
            sys.exit(2)
        res = period_compare(records, args.date_col, args.value_col,
                             args.period, args.agg, not args.keep_partial)
        if LAST_SERIES_QUALITY:
            output['series_quality'] = dict(LAST_SERIES_QUALITY)
        output['compare'] = res or {'note': '有效期数不足（需 ≥3 期）'}

    if args.anomaly:
        ran = True
        keys, vals = need_series()
        plen = args.period_len or {'D': 7, 'W': 52, 'M': 12, 'Q': 4, 'Y': 1}.get(
            args.period, 12)
        res = stl_anomalies(vals, plen)
        if res:
            for a in res['anomalies']:
                a['period'] = keys[a['index']]
        output['anomaly'] = res or {'note': '未检测到显著异常（残差 |z|≤3）'}

    if args.forecast:
        ran = True
        keys, vals = need_series()
        plen = args.period_len or {'D': 7, 'W': 52, 'M': 12, 'Q': 4, 'Y': 1}.get(
            args.period, 12)
        res = holt_winters(vals, period_len=plen, horizon=args.horizon)
        if res:
            res['last_period'] = keys[-1]
        output['forecast'] = res or {'note': '序列过短（需 ≥6 期）'}

    if args.calendar:
        ran = True
        if not args.date_col:
            _die('--calendar 需要 --date-col')
        res = calendar_effects(records, args.date_col, args.value_col)
        output['calendar'] = res or {
            'note': '不适用：需要日级明细且覆盖 ≥28 天（月度 / 年度聚合表没有日历效应可测）'}

    if args.streak:
        ran = True
        keys, vals = need_series()
        res = streaks(vals)
        if res:
            lg = res['longest']
            lg['start_period'] = keys[lg['start_index']]
            lg['end_period'] = keys[lg['end_index']]
        output['streak'] = res or {'note': '序列过短（需 ≥5 期）'}

    if args.leadlag:
        ran = True
        cols = args.value_cols_multi
        if len(cols) != 2 or not args.date_col:
            print('[data_timeseries] --leadlag 需要 --date-col 与恰好两个 '
                  '--value-col-multi', file=sys.stderr)
            sys.exit(2)
        ka, va = series_from_records(records, args.date_col, cols[0],
                                     args.period, args.agg,
                                     not args.keep_partial)
        kb, vb = series_from_records(records, args.date_col, cols[1],
                                     args.period, args.agg,
                                     not args.keep_partial)
        if LAST_SERIES_QUALITY:
            output['series_quality'] = dict(LAST_SERIES_QUALITY)
        common = sorted(set(ka) & set(kb))
        da, db = dict(zip(ka, va)), dict(zip(kb, vb))
        xs = [da[k] for k in common]
        ys = [db[k] for k in common]
        res = lead_lag(xs, ys, args.max_lag)
        if res:
            res['cols'] = {'a': cols[0], 'b': cols[1]}
            res['n_common_periods'] = len(common)
        output['leadlag'] = res or {'note': '共同期数不足（需 ≥8 期）'}

    if args.rate:
        ran = True
        keys, vals = need_series()
        res = rate_dynamics(keys, vals, args.period, args.recent)
        output['rate'] = res or {'note': '有效期数不足（需 ≥4 期且取值为正）'}

    if not ran:
        p.print_help()
        sys.exit(2)
    path = save_result(output, 'data_timeseries', args, p)
    print_result(output, args, path)


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""
小虎图表数据生成 — 把"需要再算一步"的图表数组交给代码，模型只选画法

位置：<Base directory>/templates/algorithms/chart_data.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

为什么需要：报告里最常被编造的不是原始值，而是"再算一步"的数组——瀑布图的占位值、
外推到未来的序列、minichart 的中间年份、增速 / 占比 / 指数化序列。模型手算这些
几乎必错（累计值算错、序列比横轴长、中间年份凭印象填）。本脚本从数据文件或其他脚本的
JSON 输出直接算出数组，并可用 --into 写进 facts.json 的 charts，报告只从那里取数。

只产出数据层（labels / series / 标注候选），不产出 ECharts option：
图型、颜色、坐标轴、画哪几条、标注哪些点都由报告作者按分析目的决定。

子命令（数据文件为长表：实体列 × 时间列 × 数值列；单序列数据不给 --entity-col）：

  # 实体（或总计）的逐期全量序列，单位自动换算；两条以上时附交叉期
  python3 chart_data.py series <file> --date-col Year --value-col Value \\
      --entity-col "Country Name" --entity India --entity China [--total] [--unit auto]

  # 派生序列：逐期增速 % / 占比 %（分母=某实体或全部实体之和）/ 指数化（首期=100）
  python3 chart_data.py growth <file> ... --entity World
  python3 chart_data.py share  <file> ... --entity A --entity B --denominator World
  python3 chart_data.py index  <file> ... --entity A --entity B

  # 瀑布图：读 data_business.py --contribution 的输出，算好占位值
  python3 chart_data.py waterfall --from contribution.json [--start-label 1960 --end-label 2024]

  # 追赶外推：B 按近 N 期年均增速能否、何时超过 A；给出历史 + 外推序列
  python3 chart_data.py catchup <file> ... --entity-col C --a "South Asia" --b "Sub-Saharan Africa" \\
      --window 10 [--horizon 100]

  # 截面（实体 × 类别，无时间列）：构成 / 规模分档构成 / 簇构成；两列散点
  python3 chart_data.py composition crime.csv --entity-col id --by-scale 4 [--agg pooled|mean]
  python3 chart_data.py composition crime.csv --entity-col id --groups-from cluster.json
  python3 chart_data.py composition long.csv --entity-col id --var-col 类别 --value-col 数量 --top 5 --include-overall
  python3 chart_data.py scatter crime.csv --entity-col id --x 合计 --y THEFT --share
  （--into 时逐点数值另存 facts.composition / facts.scatter.<图名>.table，供 report_check 逐点核对）

  通用参数：--into facts.json --key 图表名 —— 结果写进 facts.json 的 charts[图表名]（文件不存在就新建）；
           同时打印到 stdout。--unit auto|亿|百万|万|千|none 控制显示单位（派生序列固定为 % 或指数）。

输出（写进 charts 的格式，report_check.py 能直接核对）：
  {"labels": [...], "series": [{"name", "data"}], "unit": "亿", "derived": "...",
   "marks": [{"series", "period", "value", "kind": "max|min|last|cross|..."}],   # 标注候选，用不用、用哪个自己定
   "source": "chart_data.py <子命令> ...",
   "provenance": {"tool": "chart_data.py", "subcommand", "input": 绝对路径, "params": {...}}}
"""

import argparse
import json
import math
import os
import re
import sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from data_import import load_data, parse_money, nice_scale  # noqa: E402

_UNITS = {'亿': 1e8, '千万': 1e7, '百万': 1e6, '万': 1e4, '千': 1e3, 'none': 1}


def _die(msg, **extra):
    payload = {'error': msg}
    payload.update(extra)
    print(json.dumps(payload, ensure_ascii=False))
    sys.exit(2)


def _period_sort_key(p):
    try:
        return (0, float(p), p)
    except ValueError:
        return (1, 0.0, p)


def _round(x, nd):
    return None if x is None or not math.isfinite(x) else round(x, nd)


def load_long(path, date_col, value_col, entity_col=None):
    """→ (periods 升序, {实体: {期: 值}})。无实体列时整表按期求和为一条序列（实体名 = value_col）。"""
    recs = load_data(os.path.expanduser(path))
    if not recs:
        _die(f'文件为空：{path}')
    cols = set(recs[0].keys())
    for c in (date_col, value_col, entity_col):
        if c and c not in cols:
            _die(f'列不存在: {c}', available_columns=sorted(cols))
    data = defaultdict(lambda: defaultdict(float))
    seen = defaultdict(set)
    for r in recs:
        v = parse_money(r.get(value_col))
        if v is None:
            continue
        k = str(r.get(date_col, '')).strip()
        if not k:
            continue
        e = str(r.get(entity_col, '')).strip() if entity_col else value_col
        data[e][k] += v
        seen[e].add(k)
    periods = sorted({k for e in data for k in data[e]}, key=_period_sort_key)
    return periods, {e: dict(s) for e, s in data.items()}


def pick(series, names, allow_missing=False):
    out = {}
    for n in names:
        if n in series:
            out[n] = series[n]
            continue
        low = {e.casefold(): e for e in series}
        if n.casefold() in low:
            out[low[n.casefold()]] = series[low[n.casefold()]]
        elif not allow_missing:
            close = sorted(e for e in series if n.casefold() in e.casefold())[:20]
            _die(f'实体不存在: {n}', similar=close,
                 hint='实体名要和数据里完全一致；汇总行（如 World、区域）在 split 出的 aggregates 文件里')
    return out


def resolve_unit(unit, max_abs):
    if unit == 'auto':
        div, u = nice_scale(max_abs)
        return div, u
    if unit not in _UNITS:
        _die(f'--unit 只支持 auto / {" / ".join(_UNITS)}')
    return _UNITS[unit], '' if unit == 'none' else unit


def decimals_for(max_disp):
    return 1 if max_disp >= 100 else 2 if max_disp >= 1 else 4


def extreme_marks(name, labels, data):
    pts = [(k, v) for k, v in zip(labels, data) if v is not None]
    if not pts:
        return []
    hi = max(pts, key=lambda p: p[1])
    lo = min(pts, key=lambda p: p[1])
    out = [{'series': name, 'period': hi[0], 'value': hi[1], 'kind': 'max'},
           {'series': name, 'period': lo[0], 'value': lo[1], 'kind': 'min'},
           {'series': name, 'period': pts[-1][0], 'value': pts[-1][1], 'kind': 'last'}]
    # 同一点既是极值又是末期时去重
    uniq, seen = [], set()
    for m in out:
        key = (m['period'], m['kind'] if m['kind'] != 'last' else 'x')
        if (m['period'], m['value']) in seen and m['kind'] == 'last':
            continue
        seen.add((m['period'], m['value']))
        uniq.append(m)
    return uniq


def crossing_marks(labels, sa, sb, na, nb):
    """两条序列逐期比较，记录每次领先方改变的那一期（逐期全量，不抽样）。"""
    marks, prev = [], None
    for k in labels:
        a, b = sa.get(k), sb.get(k)
        if a is None or b is None:
            continue
        lead = na if a > b else nb if b > a else prev
        if prev is not None and lead != prev:
            marks.append({'period': k, 'kind': 'cross', 'overtaker': lead,
                          'overtaken': nb if lead == na else na,
                          'values': {na: a, nb: b}})
        prev = lead
    return marks


# ─── 子命令 ──────────────────────────────────────────────────────────────

def cmd_series(a):
    periods, s = load_long(a.file, a.date_col, a.value_col, a.entity_col)
    chosen = pick(s, a.entity) if a.entity else ({} if a.total else s)
    if a.total:
        tot = defaultdict(float)
        for e in s.values():
            for k, v in e.items():
                tot[k] += v
        chosen = {**chosen, a.total_name: dict(tot)}
    if not chosen:
        _die('没有要画的序列：给 --entity（可重复）或 --total')
    if len(chosen) > 12:
        _die(f'{len(chosen)} 条序列太多，用 --entity 选出要画的（≤12）')
    mx = max(abs(v) for e in chosen.values() for v in e.values())
    div, unit = resolve_unit(a.unit, mx)
    nd = decimals_for(mx / div)
    out = {'labels': periods, 'series': [], 'unit': unit, 'divisor': div, 'marks': []}
    for name, e in chosen.items():
        data = [_round(e[k] / div, nd) if k in e else None for k in periods]
        out['series'].append({'name': name, 'data': data})
        out['marks'] += extreme_marks(name, periods, data)
    names = list(chosen)
    if len(names) == 2:
        sa = {k: e for k, e in zip(periods, out['series'][0]['data'])}
        sb = {k: e for k, e in zip(periods, out['series'][1]['data'])}
        out['marks'] += crossing_marks(periods, sa, sb, names[0], names[1])
    out['note'] = '逐期全量，未抽样；缺值为 null（画折线时保持断开或 connectNulls 由你决定）'
    return out


def _derived(a, kind):
    periods, s = load_long(a.file, a.date_col, a.value_col, a.entity_col)
    if a.total or not a.entity:
        tot = defaultdict(float)
        for e in s.values():
            for k, v in e.items():
                tot[k] += v
        base = {a.total_name: dict(tot)} if a.total or not a.entity_col else {}
    else:
        base = {}
    chosen = {**pick(s, a.entity or []), **base}
    if not chosen:
        # 没给 --entity 也没给 --total：默认全部实体（如 split 出的 7 个区域）
        chosen = dict(s)
    if not chosen:
        _die('没有要计算的序列：给 --entity 或 --total')
    if len(chosen) > 12:
        _die(f'{len(chosen)} 条序列太多，用 --entity 选出要算的（≤12）', entities=sorted(s)[:40])
    out = {'labels': periods, 'series': [], 'marks': []}
    if kind == 'growth':
        out.update(unit='%', derived='pct_change：本期 / 上期 − 1，×100')
        for name, e in chosen.items():
            data = []
            for i, k in enumerate(periods):
                prev = e.get(periods[i - 1]) if i else None
                cur = e.get(k)
                data.append(_round((cur / prev - 1) * 100, 3)
                             if prev not in (None, 0) and cur is not None else None)
            # 首期没有上期，去掉，保证 labels 与 data 等长且无前导空值
            out['series'].append({'name': f'{name} 逐期增速', 'data': data[1:]})
        out['labels'] = periods[1:]
    elif kind == 'share':
        if a.denominator == 'sum':
            den = defaultdict(float)
            for e in s.values():
                for k, v in e.items():
                    den[k] += v
            den_name = '全部实体之和'
        else:
            dn = pick(s, [a.denominator])
            den_name, den = next(iter(dn.items()))
        out.update(unit='%', derived=f'share：实体 / {den_name}，×100')
        for name, e in chosen.items():
            out['series'].append({'name': f'{name} 占比', 'data': [
                _round(e[k] / den[k] * 100, 3) if k in e and den.get(k) else None
                for k in periods]})
    elif kind == 'index':
        out.update(unit='指数', derived='index：本期 / 首个有值期 ×100')
        for name, e in chosen.items():
            first = next((e[k] for k in periods if e.get(k) not in (None, 0)), None)
            out['series'].append({'name': f'{name}（首期=100）', 'data': [
                _round(e[k] / first * 100, 2) if first and k in e else None
                for k in periods]})
    for sr in out['series']:
        out['marks'] += extreme_marks(sr['name'], out['labels'], sr['data'])
    return out


def _dig(obj, path):
    for part in [p for p in (path or '').split('.') if p]:
        if isinstance(obj, list):
            obj = obj[int(part)]
        else:
            obj = obj.get(part) if isinstance(obj, dict) else None
        if obj is None:
            _die(f'JSON 路径不存在: {path}（卡在 {part}）')
    return obj


def cmd_waterfall(a):
    with open(os.path.expanduser(a.from_), encoding='utf-8') as f:
        src = json.load(f)
    c = _dig(src, a.path) if a.path else (src.get('contribution') or src)
    if not isinstance(c, dict) or 'contributors' not in c:
        _die('需要 data_business.py --contribution 的输出（含 total_before / contributors / '
             'total_after），或用 --path 指到它')
    tb, ta = float(c['total_before']), float(c['total_after'])
    items = c['contributors']
    mx = max(abs(tb), abs(ta), *(abs(x['delta']) for x in items))
    div, unit = resolve_unit(a.unit, mx)
    nd = decimals_for(mx / div)
    start = a.start_label or str(c.get('period_before', '期初'))
    end = a.end_label or str(c.get('period_after', '期末'))
    labels = [start] + [str(x['name']) for x in items] + [end]
    base, up, down = [0.0], [None], [None]
    total = [_round(tb / div, nd)] + [None] * len(items) + [_round(ta / div, nd)]
    cum = tb
    # 占位值按"显示精度下的柱高"逐步累加（不是原始值累加后再取整）：
    # 图上占位 + 柱高 要和下一个占位严格对得上，核对脚本也按显示值逐步复算
    cum_disp = _round(tb / div, nd)
    for x in items:
        d = float(x['delta'])
        d_disp = _round(d / div, nd)
        lo_disp = min(cum_disp, round(cum_disp + d_disp, nd))
        base.append(round(lo_disp, nd))
        up.append(d_disp if d >= 0 else None)
        down.append(round(-d_disp, nd) if d < 0 else None)
        cum += d
        cum_disp = round(cum_disp + d_disp, nd)
    base.append(0.0)
    up.append(None)
    down.append(None)
    gap = ta - cum
    out = {
        'labels': labels,
        'series': [
            {'name': '_base', 'data': base, 'role': 'placeholder',
             'note': '透明占位：堆叠在最底层，itemStyle 设透明；不要改这些值'},
            {'name': '期初 / 期末', 'data': total},
            {'name': '增加', 'data': up},
            {'name': '减少', 'data': down},
        ],
        'unit': unit, 'divisor': div, 'kind': 'waterfall',
        'derived': 'waterfall：占位 = 该步之前的累计值（减少时为累计值 − 降幅）',
        'check': {'start': tb, 'sum_delta': round(cum - tb, 6), 'end': ta,
                  'residual': round(gap, 6),
                  'ok': abs(gap) <= max(1e-6, abs(ta) * 1e-9)},
    }
    if not out['check']['ok']:
        out['warning'] = (f'期初 + 各项增量 ≠ 期末，差 {gap:g}：分解没有覆盖全部成员，'
                          '把"其他"补上或换用覆盖全部成员的分解')
    return out


def cmd_topn(a):
    """排序条形图的数据：从脚本输出里的一份名单直接取前 N 名，不手挑、不跳项。
    名单所在对象若用 filtered 声明过门槛，门槛写进图表的 filter，标题要写明。"""
    with open(os.path.expanduser(a.from_), encoding='utf-8') as f:
        src = json.load(f)
    parts = [p_ for p_ in a.path.split('.') if p_]
    parent = _dig(src, '.'.join(parts[:-1])) if len(parts) > 1 else src
    items = _dig(src, a.path)
    if not isinstance(items, list) or not items:
        _die(f'{a.path} 不是非空名单')
    rows = []
    for it in items:
        if not isinstance(it, dict) or a.label_field not in it or a.value_field not in it:
            _die(f'名单元素要有 {a.label_field} 和 {a.value_field} 字段', sample=it)
        rows.append((str(it[a.label_field]), float(it[a.value_field]) * a.scale))
    warn = None
    if a.sort:
        before = [r[0] for r in rows]
        if a.sort == 'abs_desc':
            rows.sort(key=lambda r: abs(r[1]), reverse=True)
        else:
            rows.sort(key=lambda r: r[1], reverse=(a.sort == 'desc'))
        vals = [r[1] for r in rows]
        if before != [r[0] for r in rows] and (
                all(x >= y for x, y in zip(vals, vals[1:])) or all(x <= y for x, y in zip(vals, vals[1:]))):
            warn = (f'脚本名单本来就是排好序的，--sort {a.sort} 把顺序改了（原第一名 {before[0]}，'
                    f'现在 {rows[0][0]}）。负值名单（降幅、亏损）要"最深的在前"用 --sort abs_desc 或不传 --sort')
    rows = rows[:a.n]
    nd = a.decimals if a.decimals is not None else decimals_for(max(abs(v) for _, v in rows))
    out = {'labels': [r[0] for r in rows],
           'series': [{'name': a.series_name or a.value_field,
                       'data': [_round(v, nd) for _, v in rows]}],
           'derived': f'{a.path} 前 {a.n} 项的 {a.value_field}' + (f' × {a.scale:g}' if a.scale != 1 else '')}
    if warn:
        out['warning'] = warn
    fl = parent.get('filtered') if isinstance(parent, dict) else None
    if isinstance(fl, dict) and parts[-1] in fl:
        out['filter'] = fl[parts[-1]]
        out['warning'] = ('这份名单按门槛过滤过：图标题和引用它的结论要写明门槛，'
                          '或者改用同一对象里不设门槛的 *_all 名单')
    return out


def _cagr(e, k0, k1, n):
    a, b = e.get(k0), e.get(k1)
    if not a or b is None or a <= 0 or b <= 0 or n <= 0:
        return None
    return (b / a) ** (1 / n) - 1


def cmd_catchup(a):
    periods, s = load_long(a.file, a.date_col, a.value_col, a.entity_col)
    chosen = pick(s, [a.a, a.b])
    (na, sa), (nb, sb) = chosen.items()
    common = [k for k in periods if k in sa and k in sb]
    if len(common) < a.window + 1:
        _die(f'共同期数 {len(common)} 不足 window+1={a.window + 1}')
    k1, k0 = common[-1], common[-1 - a.window]
    ra, rb = _cagr(sa, k0, k1, a.window), _cagr(sb, k0, k1, a.window)
    if ra is None or rb is None:
        _die('增速无法计算（期初值 ≤ 0）')
    va, vb = sa[k1], sb[k1]
    try:
        last_num = float(k1)
        step = float(common[-1]) - float(common[-2])
    except ValueError:
        last_num, step = None, 1
    res = {'a': na, 'b': nb, 'window': [k0, k1], 'method':
           f'按 {k0}–{k1} 的年均增速（CAGR）不变外推；只是当前趋势的延长，不是预测',
           'rate_a_pct': round(ra * 100, 3), 'rate_b_pct': round(rb * 100, 3),
           'latest': {na: va, nb: vb}}
    leader, chaser = (na, nb) if va >= vb else (nb, na)
    rl, rc = (ra, rb) if leader == na else (rb, ra)
    vl, vc = max(va, vb), min(va, vb)
    if rc <= rl:
        res.update(crosses=False, note=f'{chaser} 增速不高于 {leader}，按当前增速不会追上')
        n = 0
    else:
        n = math.log(vl / vc) / math.log((1 + rc) / (1 + rl))
        res.update(crosses=True, chaser=chaser, leader=leader,
                   periods_to_cross=round(n, 2),
                   cross_period=(round(last_num + n * step, 1) if last_num is not None else None),
                   value_at_cross=vl * (1 + rl) ** n)
        if n > a.horizon:
            res['note'] = f'需要 {n:.1f} 期，超过 --horizon {a.horizon}，外推可信度很低'
    # 图表：历史（逐期全量）+ 外推（到交叉后一期，至多 horizon）
    h = min(a.horizon, math.ceil(n) + 1) if res.get('crosses') else min(a.horizon, 10)
    fut = []
    if last_num is not None:
        is_int = all(float(k).is_integer() for k in common[-2:])
        for i in range(1, int(h) + 1):
            x = last_num + i * step
            fut.append(str(int(x)) if is_int else str(round(x, 4)))
    mx = max(abs(v) for v in list(sa.values()) + list(sb.values()) +
             [vl * (1 + rl) ** h, vc * (1 + rc) ** h])
    div, unit = resolve_unit(a.unit, mx)
    nd = decimals_for(mx / div)
    labels = periods + fut
    ser = []
    for name, e, r in ((na, sa, ra), (nb, sb, rb)):
        hist = [_round(e[k] / div, nd) if k in e else None for k in periods] + [None] * len(fut)
        proj = [None] * (len(periods) - 1) + [_round(e[k1] / div, nd)] + \
               [_round(e[k1] * (1 + r) ** (i + 1) / div, nd) for i in range(len(fut))]
        ser.append({'name': name, 'data': hist})
        ser.append({'name': f'{name}（外推）', 'data': proj, 'projected': True})
    res['chart'] = {
        'labels': labels, 'series': ser, 'unit': unit, 'divisor': div,
        'derived': f'catchup：{k1} 之后按 {k0}–{k1} CAGR 外推（{na} {ra * 100:.2f}%，'
                   f'{nb} {rb * 100:.2f}%）',
        'future_from': fut[0] if fut else None,
        'marks': ([{'period': fut[min(len(fut) - 1, max(0, math.ceil(n) - 1))],
                    'kind': 'cross_projected', 'overtaker': chaser}]
                  if res.get('crosses') and fut else []),
        'note': '外推段画虚线并在标题或图注写明"按近 N 期增速外推"；历史段逐期全量',
    }
    return res


# ─── 截面子命令：composition / scatter（实体 × 类别，没有时间列）──────────────

_TOTAL_NAMES = {'合计', '总计', '小计', 'total', 'sum', 'all', '全部'}
_TOTAL_KEY = '合计'


def load_cross(a):
    """截面数据 → (实体顺序, {实体: {类别: 值}}, 类别顺序, {实体: 原始行})。

    宽表：--entity-col + 类别列（--cols 可重复；不给 = 全部数值列，去掉合计 / id / 年份列）。
    长表：--entity-col + --var-col + --value-col，按 实体 × 类别 求和透视。"""
    from data_import import is_id_col, is_year_col
    recs = load_data(os.path.expanduser(a.file))
    if not recs:
        _die(f'文件为空：{a.file}')
    cols_all = list(recs[0].keys())
    need = [a.entity_col] + ([a.var_col, a.value_col] if a.var_col else []) + list(a.cols or [])
    for c in need:
        if c and c not in cols_all:
            _die(f'列不存在: {c}', available_columns=cols_all)
    if not a.entity_col:
        _die('截面子命令要给 --entity-col（实体列：区域 / 门店 / 客户……）')
    data, raw, order = {}, {}, []
    if a.var_col:
        if not a.value_col:
            _die('长表要同时给 --var-col（类别列）和 --value-col（数值列）')
        tot = defaultdict(float)
        for r in recs:
            e = str(r.get(a.entity_col, '')).strip()
            v = str(r.get(a.var_col, '')).strip()
            x = parse_money(r.get(a.value_col))
            if not e or not v or x is None:
                continue
            if e not in data:
                data[e], raw[e] = {}, r
                order.append(e)
            data[e][v] = data[e].get(v, 0.0) + x
            tot[v] += x
        cats = list(a.cols) if a.cols else sorted(tot, key=lambda k: -tot[k])
    else:
        if a.cols:
            cats = list(a.cols)
        else:
            cats = []
            for c in cols_all:
                if c == a.entity_col or str(c).strip().lower() in _TOTAL_NAMES:
                    continue
                vals = [r.get(c) for r in recs[:2000]]
                nums = [parse_money(v) for v in vals if v not in (None, '')]
                if not nums or any(x is None for x in nums):
                    continue
                if is_id_col(c, vals) or is_year_col(c, vals):
                    continue
                cats.append(c)
        for r in recs:
            e = str(r.get(a.entity_col, '')).strip()
            if not e:
                continue
            if e not in data:
                data[e], raw[e] = {}, r
                order.append(e)
            for c in cats:
                x = parse_money(r.get(c))
                if x is not None:
                    data[e][c] = data[e].get(c, 0.0) + x
    if len(cats) < 1:
        _die('没有类别列：宽表用 --cols 指定（可重复），长表给 --var-col / --value-col')
    return order, data, cats, raw


def _row_total(row, cats):
    return sum(row.get(c, 0.0) for c in cats)


def _scale_bins(order, data, cats, k):
    """与 data_analyze.py --row-share 一致：按行合计等频分 k 档（同值按行序），Q1 = 最小。"""
    valid = [e for e in order if _row_total(data[e], cats) > 0]
    n = len(valid)
    if n < 2 * k:
        _die(f'有效实体 {n} 个，不足以分 {k} 档（每档 ≥2）')
    ranked = sorted(valid, key=lambda e: (_row_total(data[e], cats), order.index(e)))
    return {e: f'Q{i * k // n + 1}' for i, e in enumerate(ranked)}


def _groups_from_json(path, gpath):
    """data_analyze.py --cluster 的输出：points[].name 以实体名开头（"25 · 合计 7997"），
    points[].cluster 是簇号 → {实体: 簇X}。"""
    with open(os.path.expanduser(path), encoding='utf-8') as f:
        src = json.load(f)
    obj = _dig(src, gpath) if gpath else (src.get('cluster') or src.get('dbscan') or src)
    pts = obj.get('points') if isinstance(obj, dict) else obj
    if not isinstance(pts, list) or not pts or 'cluster' not in pts[0]:
        _die('--groups-from 需要 data_analyze.py --cluster / --dbscan 的输出（含 points[].cluster），'
             '或用 --groups-path 指到 points 名单')
    if isinstance(obj, dict) and obj.get('sampled'):
        _die('聚类输出是抽样后的点（sampled=1），不能还原全部实体的簇归属；'
             '把簇号写成数据列后用 --group-col')
    names = {}
    if isinstance(obj, dict):
        for p in obj.get('profile') or []:
            if 'cluster' in p:
                names[p['cluster']] = f"簇{p['cluster']}"
    out = {}
    for p in pts:
        nm = str(p.get('name', '')).split(' · ')[0].strip()
        if nm:
            out[nm] = names.get(p['cluster'], f"簇{p['cluster']}")
    if not out:
        _die('聚类 points 没有 name：跑 --cluster 时加 --label-col <实体列>')
    return out


def cmd_composition(a):
    """各实体 / 各分组的类别构成（占比 % 或计数）。

    分组：--entity（可重复，挑实体）/ --top N（合计前 N 个实体）/ --group-col（文件里的
    分组列，如 规模档、簇）/ --groups-from（--cluster 输出）/ --by-scale K（按合计等频分 K 档，
    口径同 data_analyze.py --row-share）。--include-overall 加一条"全部"。
    --agg pooled（默认：组内各类合计 / 组内总合计，与 --row-share 的 pooled_share 一致）
    或 mean（组内各实体占比的简单平均 = mean_row_share）。"""
    order, data, cats, raw = load_cross(a)
    if a.max_cats and len(cats) > a.max_cats:
        tot = {c: sum(data[e].get(c, 0.0) for e in order) for c in cats}
        keep = sorted(cats, key=lambda c: -tot[c])[:a.max_cats - 1]
        rest = [c for c in cats if c not in keep]
        for e in order:
            data[e][a.other_name] = sum(data[e].get(c, 0.0) for c in rest)
        cats = keep + [a.other_name]
    groups = None
    mode = 'entity'
    if a.by_scale:
        groups, mode = _scale_bins(order, data, cats, a.by_scale), 'scale_bins'
    elif a.group_col:
        if a.group_col not in raw[order[0]]:
            _die(f'列不存在: {a.group_col}', available_columns=list(raw[order[0]].keys()))
        groups = {e: str(raw[e].get(a.group_col, '')).strip() for e in order}
        groups, mode = {e: g for e, g in groups.items() if g}, 'group_col'
    elif a.groups_from:
        groups, mode = _groups_from_json(a.groups_from, a.groups_path), 'cluster'
        miss = [e for e in order if e not in groups]
        if len(miss) == len(order):
            _die('聚类输出里的实体名和 --entity-col 对不上', sample=list(groups)[:5])
    members = defaultdict(list)
    if groups is not None:
        for e in order:
            if e in groups:
                members[groups[e]].append(e)
        names = sorted(members, key=lambda g: [int(t) if t.isdigit() else t
                                               for t in re.split(r'(\d+)', g)])
    else:
        if a.entity:
            low = {e.casefold(): e for e in order}
            names = []
            for n in a.entity:
                if n in data:
                    names.append(n)
                elif n.casefold() in low:
                    names.append(low[n.casefold()])
                else:
                    _die(f'实体不存在: {n}', similar=[e for e in order if n.casefold() in e.casefold()][:20])
        else:
            ranked = sorted(order, key=lambda e: -_row_total(data[e], cats))
            names = ranked[:a.top] if a.top else ranked
            if len(names) > 12:
                _die(f'{len(names)} 个实体太多：用 --top N / --entity 选，或用 --by-scale / --group-col 分组',
                     entities_top=ranked[:20])
        for n in names:
            members[n] = [n]
    if a.include_overall:
        members[a.overall_name] = list(order)
        names = names + [a.overall_name]

    share = a.measure == 'share'
    vals, info = {}, {}
    for g in names:
        es = members[g]
        sums = {c: sum(data[e].get(c, 0.0) for e in es) for c in cats}
        tot = sum(sums.values())
        info[g] = {'n': len(es), 'total': round(tot, 6)}
        if not share:
            vals[g] = sums
        elif a.agg == 'mean' and len(es) > 1:
            rows = [(data[e], _row_total(data[e], cats)) for e in es]
            rows = [(r, t) for r, t in rows if t > 0]
            vals[g] = {c: (sum(r.get(c, 0.0) / t for r, t in rows) / len(rows) * 100
                           if rows else None) for c in cats}
        else:
            vals[g] = {c: (sums[c] / tot * 100 if tot > 0 else None) for c in cats}
    if share:
        unit, div, nd = '%', 1, a.decimals if a.decimals is not None else 2
    else:
        mx = max((abs(v) for g in vals.values() for v in g.values() if v is not None), default=0)
        div, unit = resolve_unit(a.unit, mx)
        nd = a.decimals if a.decimals is not None else decimals_for(mx / div)
    disp = {g: {c: _round(v / div, nd) if v is not None else None for c, v in row.items()}
            for g, row in vals.items()}
    if a.orient == 'category':
        out = {'labels': list(cats),
               'series': [{'name': g, 'data': [disp[g][c] for c in cats]} for g in names]}
    else:
        out = {'labels': list(names),
               'series': [{'name': c, 'data': [disp[g][c] for g in names]} for c in cats]}
    out.update(kind='composition', orient=a.orient, unit=unit, groups=info, group_mode=mode)
    if div != 1:
        out['divisor'] = div
    basis = ('组内各类合计 / 组内总合计（pooled）' if a.agg == 'pooled' or groups is None
             else '组内各实体占比的简单平均（mean）')
    if share:
        out['derived'] = f'composition_share：{basis} ×100'
    elif groups is not None or a.include_overall:
        out['derived'] = 'composition_count：组内各类别求和'
    if mode == 'scale_bins':
        out['bin_rule'] = (f'按行合计等频分 {a.by_scale} 档（同值按行序），Q1 = 合计最小；'
                           '与 data_analyze.py --row-share 的 bins 一致')
    out['note'] = ('orient=category：横轴是类别、每条系列是一个实体 / 分组（report_check 能按'
                   '（类别, 值）核对）；画"每组一根堆叠柱"时在 ECharts 里转置或用 --orient group')
    out['_table'] = [{'label': lb, **{s['name']: s['data'][i] for s in out['series']}}
                     for i, lb in enumerate(out['labels'])]
    return out


def cmd_scatter(a):
    """两列散点：每个实体一个点 [x, y]。--x / --y 是类别列名或"合计"（行合计）；
    --share 把类别列换成行占比 %（"合计"仍是计数）。附 Pearson / Spearman 与最偏离的点。"""
    order, data, cats, raw = load_cross(a)
    allowed = set(cats) | {_TOTAL_KEY}
    for c in (a.x, a.y):
        if c not in allowed and c not in raw[order[0]]:
            _die(f'列不存在: {c}', available_columns=sorted(allowed))

    def val(e, c):
        row = data[e]
        if c == _TOTAL_KEY:
            return _row_total(row, cats)
        if c in cats:
            x = row.get(c)
            if x is None:
                return None
            if a.share:
                t = _row_total(row, cats)
                return x / t * 100 if t > 0 else None
            return x
        return parse_money(raw[e].get(c))

    pts = [(e, val(e, a.x), val(e, a.y)) for e in order]
    pts = [(e, x, y) for e, x, y in pts if x is not None and y is not None]
    if len(pts) < 3:
        _die('有效点少于 3 个')
    nd = a.decimals if a.decimals is not None else 4
    labels = [e for e, _, _ in pts]
    data_xy = [[_round(x, nd), _round(y, nd)] for _, x, y in pts]

    def pearson(xs, ys):
        n = len(xs)
        mx, my = sum(xs) / n, sum(ys) / n
        sxx = sum((x - mx) ** 2 for x in xs)
        syy = sum((y - my) ** 2 for y in ys)
        if sxx == 0 or syy == 0:
            return None
        return sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / math.sqrt(sxx * syy)

    def ranks(v):
        idx = sorted(range(len(v)), key=lambda i: v[i])
        r = [0.0] * len(v)
        i = 0
        while i < len(idx):
            j = i
            while j + 1 < len(idx) and v[idx[j + 1]] == v[idx[i]]:
                j += 1
            for k in range(i, j + 1):
                r[idx[k]] = (i + j) / 2 + 1
            i = j + 1
        return r

    xs, ys = [p[1] for p in pts], [p[2] for p in pts]
    r = pearson(xs, ys)
    rho = pearson(ranks(xs), ranks(ys))
    # 偏离最大的点：x、y 各自 z 分数的较大者
    def z(v):
        m = sum(v) / len(v)
        sd = math.sqrt(sum((t - m) ** 2 for t in v) / len(v)) or 1
        return [(t - m) / sd for t in v]
    zx, zy = z(xs), z(ys)
    far = sorted(range(len(pts)), key=lambda i: -max(abs(zx[i]), abs(zy[i])))[:a.highlight]
    xn = f'{a.x} 占比' if a.share and a.x in cats else a.x
    yn = f'{a.y} 占比' if a.share and a.y in cats else a.y
    out = {'labels': labels,
           'series': [{'name': f'{xn} vs {yn}', 'data': data_xy}],
           'kind': 'scatter', 'x': xn, 'y': yn,
           'x_unit': '%' if a.share and a.x in cats else '',
           'y_unit': '%' if a.share and a.y in cats else '',
           'stats': {'n': len(pts), 'pearson_r': _round(r, 4) if r is not None else None,
                     'spearman_rho': _round(rho, 4) if rho is not None else None},
           'marks': [{'label': labels[i], 'value': data_xy[i], 'kind': 'extreme',
                      'z': [round(zx[i], 2), round(zy[i], 2)]} for i in far],
           'note': 'data[i] = [x, y]，对应 labels[i] 的实体；tooltip 用 labels 显示实体名'}
    if a.share or _TOTAL_KEY in (a.x, a.y):
        out['derived'] = ('scatter：' + ('类别列为行占比 %（类别 / 行合计 ×100）' if a.share else '')
                          + ('；' if a.share and _TOTAL_KEY in (a.x, a.y) else '')
                          + ('合计 = 行合计' if _TOTAL_KEY in (a.x, a.y) else ''))
    out['_table'] = [{'label': e, 'x': d[0], 'y': d[1]} for e, d in zip(labels, data_xy)]
    return out


def main():
    p = argparse.ArgumentParser(description='图表数据生成（只产出数据层，画法自定）')
    sub = p.add_subparsers(dest='cmd', required=True)

    def common(sp, need_file=True):
        if need_file:
            sp.add_argument('file')
            sp.add_argument('--date-col', dest='date_col', required=True)
            sp.add_argument('--value-col', dest='value_col', required=True)
            sp.add_argument('--entity-col', dest='entity_col')
        sp.add_argument('--unit', default='auto')
        sp.add_argument('--into', '--out', dest='into',
                        help='写进这个 facts.json 的 charts（--out 是它的别名；图表数据只写进 facts，不单独存文件）')
        sp.add_argument('--key', help='charts 里的图表名（配合 --into）')

    for name in ('series', 'growth', 'share', 'index'):
        sp = sub.add_parser(name)
        common(sp)
        sp.add_argument('--entity', action='append', default=[])
        sp.add_argument('--total', action='store_true', help='再加一条全部实体之和')
        sp.add_argument('--total-name', dest='total_name', default='合计')
        if name == 'share':
            sp.add_argument('--denominator', default='sum',
                            help='分母：某个实体名（如总计行 World），或 sum = 全部实体之和')
    sp = sub.add_parser('waterfall')
    common(sp, need_file=False)
    sp.add_argument('--from', dest='from_', required=True, help='data_business --contribution 的输出 JSON')
    sp.add_argument('--path', help='contribution 对象在 JSON 里的点路径（默认 contribution）')
    sp.add_argument('--start-label', dest='start_label')
    sp.add_argument('--end-label', dest='end_label')
    sp = sub.add_parser('topn')
    common(sp, need_file=False)
    sp.add_argument('--from', dest='from_', required=True, help='脚本输出 JSON（如 panel.json）')
    sp.add_argument('--path', required=True, help='名单的点路径，如 panel.peak.largest_drops_all')
    sp.add_argument('--label-field', dest='label_field', default='entity')
    sp.add_argument('--value-field', dest='value_field', required=True)
    sp.add_argument('--n', type=int, default=10)
    sp.add_argument('--scale', type=float, default=1.0, help='数值乘数，如比例转百分数用 100')
    sp.add_argument('--sort', choices=['asc', 'desc', 'abs_desc'],
                    help='名单不是按目标顺序排好时重排（脚本名单一般已排好，不用传）；abs_desc = 按绝对值从大到小，用于降幅 / 亏损这类负值名单')
    sp.add_argument('--decimals', type=int)
    sp.add_argument('--series-name', dest='series_name')
    sp = sub.add_parser('catchup')
    common(sp)
    sp.add_argument('--a', required=True)
    sp.add_argument('--b', required=True)
    sp.add_argument('--window', type=int, default=10, help='计算增速用的近 N 期')
    sp.add_argument('--horizon', type=int, default=100, help='最多外推多少期')

    def cross(sp):
        sp.add_argument('file')
        sp.add_argument('--entity-col', dest='entity_col', required=True,
                        help='实体列（区域 / 门店 / 客户……），一行一个实体（宽表）或长表的实体列')
        sp.add_argument('--cols', action='append', default=[],
                        help='宽表的类别列（可重复）；不给 = 全部数值列（去掉合计 / id / 年份列）')
        sp.add_argument('--var-col', dest='var_col', help='长表的类别列（配 --value-col）')
        sp.add_argument('--value-col', dest='value_col', help='长表的数值列')
        sp.add_argument('--decimals', type=int)
        sp.add_argument('--unit', default='auto')
        sp.add_argument('--into', '--out', dest='into',
                        help='写进这个 facts.json 的 charts（--out 是它的别名）')
        sp.add_argument('--key', help='charts 里的图表名（配合 --into）')

    sp = sub.add_parser('composition', help='截面：各实体 / 分组的类别构成（占比或计数）')
    cross(sp)
    sp.add_argument('--entity', action='append', default=[], help='挑选实体（可重复）')
    sp.add_argument('--top', type=int, default=0, help='合计前 N 个实体（不分组时）')
    sp.add_argument('--group-col', dest='group_col', help='文件里的分组列（如 规模档、簇号）')
    sp.add_argument('--groups-from', dest='groups_from',
                    help='data_analyze.py --cluster / --dbscan 的输出 JSON（按簇分组）')
    sp.add_argument('--groups-path', dest='groups_path', help='points 所在对象的点路径（默认 cluster）')
    sp.add_argument('--by-scale', dest='by_scale', type=int, default=0,
                    help='按行合计等频分 K 档（Q1 最小），口径同 data_analyze.py --row-share')
    sp.add_argument('--include-overall', dest='include_overall', action='store_true',
                    help='再加一条全部实体合并的构成')
    sp.add_argument('--overall-name', dest='overall_name', default='全部')
    sp.add_argument('--measure', choices=['share', 'count'], default='share')
    sp.add_argument('--agg', choices=['pooled', 'mean'], default='pooled',
                    help='分组占比口径：pooled = 组内合计 / 组内总合计；mean = 组内各实体占比平均')
    sp.add_argument('--orient', choices=['category', 'group'], default='category',
                    help='category：labels 是类别、每条系列一个实体 / 分组（默认，核对脚本可逐点核）；'
                         'group：labels 是实体 / 分组、每条系列一个类别')
    sp.add_argument('--max-cats', dest='max_cats', type=int, default=0,
                    help='类别太多时只留前 N-1 个，其余并成"其他"')
    sp.add_argument('--other-name', dest='other_name', default='其他')
    sp = sub.add_parser('scatter', help='截面：两列散点（每个实体一个点）')
    cross(sp)
    sp.add_argument('--x', required=True, help='横轴：类别列名，或"合计"（行合计）')
    sp.add_argument('--y', required=True, help='纵轴：类别列名，或"合计"')
    sp.add_argument('--share', action='store_true', help='类别列换成行占比 %')
    sp.add_argument('--highlight', type=int, default=5, help='标出偏离最大的 N 个点')
    a = p.parse_args()
    if bool(a.into) != bool(a.key):
        _die('--into（或 --out）和 --key 要一起给：--into ./facts.json --key <图表名>')

    if a.cmd == 'series':
        out = cmd_series(a)
    elif a.cmd in ('growth', 'share', 'index'):
        out = _derived(a, a.cmd)
    elif a.cmd == 'waterfall':
        out = cmd_waterfall(a)
    elif a.cmd == 'topn':
        out = cmd_topn(a)
    elif a.cmd == 'composition':
        out = cmd_composition(a)
    elif a.cmd == 'scatter':
        out = cmd_scatter(a)
    else:
        out = cmd_catchup(a)
    table = out.pop('_table', None)
    chart = out['chart'] if a.cmd == 'catchup' else out
    chart['source'] = 'chart_data.py ' + ' '.join(sys.argv[1:])
    # 结构化来源：核对脚本可据此找回输入文件与参数复算（source 是给人看的命令行）
    params = {k: v for k, v in vars(a).items()
              if k not in ('cmd', 'into', 'key', 'file', 'from_') and v not in (None, [], False, '')}
    chart['provenance'] = {'tool': 'chart_data.py', 'subcommand': a.cmd,
                           'input': os.path.abspath(os.path.expanduser(
                               getattr(a, 'file', None) or getattr(a, 'from_', '') or '')),
                           'params': params}

    if a.into:
        path = os.path.expanduser(a.into)
        facts = {}
        if os.path.exists(path):
            with open(path, encoding='utf-8') as f:
                facts = json.load(f)
        facts.setdefault('charts', {})[a.key] = chart
        if a.cmd == 'catchup':
            facts.setdefault('catchup', {})[a.key] = {k: v for k, v in out.items() if k != 'chart'}
        if table is not None:
            # 截面图的逐点数值另存一份在 charts 之外（同 catchup）：report_check --plan 不把
            # charts 自身当参考，这里的 (标签, 值) 配对让派生的占比 / 散点能逐点核对；
            # 手改 charts 里的数会和这份对不上
            facts.setdefault(a.cmd, {})[a.key] = {
                'table': table, 'source': chart['source'],
                **({'groups': out.get('groups')} if out.get('groups') else {}),
                **({'stats': out.get('stats')} if out.get('stats') else {})}
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(facts, f, ensure_ascii=False, indent=2)
        out['written'] = {'file': path, 'key': a.key}
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()

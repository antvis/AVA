#!/usr/bin/env python3
"""data_price.py — 价格类序列（股价 / 指数 / 净值 / 汇率）的口径转换与组合指标。

价格水平不能直接拿来做相关、排名、贡献分解：不同标的的价格高低没有可比性，价格水平之间的相关
是趋势伪相关。本脚本一次把正确口径的东西算全：

  python3 data_price.py <file> [--date-col Date] [--cols MSFT,IBM,AAPL] [--bench GSPC] [--rf 0.02]
                        [--window 2008-09-15,2009-03-09]... [--out ./analysis/price.json]

输入：宽表（一行一个日期，每列一个标的的收盘价）；长表请先用 data_import.py melt 或自行转宽。
输出 JSON（--out）+ 四个 CSV（和 --out 同目录，<stem> 为输入文件名）：
  <stem>.returns.csv   逐期简单收益率 %（相关 / β / 异常检测只在这份上算）
  <stem>.index.csv     指数化价格（基期 = 首行 = 100；跨标的比走势、画多标的折线只用它）
  <stem>.long.csv      长表：日期, 标的, 价格, 指数, 收益率%（chart_data.py series / index 的输入）
  <stem>.monthly.csv   月末长表：月份, 标的, 价格, 指数（指数基期仍是首行，和总收益同一基准；折线 ≤100 点用它）
JSON 字段：
  per_asset[标的].{start, end, start_date, end_date, total_return_pct, cagr_pct, index_end, ann_vol_pct, sharpe,
    max_drawdown{pct, peak_date, trough_date, recovered_date, months_to_recover}, peak_date_all, peak_value,
    drawdown_from_peak_at_end_pct, back_above_start_date, yearly_return_pct{年: %}, best_year, worst_year,
    beta, return_corr_vs_bench, excess_total_return_pp, excess_cagr_pp}
  return_correlation{columns, matrix}（日收益 Pearson，报告用这份）；price_correlation（价格水平，带 warning，禁止进报告）
  common_window（基准最大回撤的峰→谷同一窗口内各标的的跌幅与收复月数）、windows[]（--window 指定的窗口）
  ranks{by_total_return, by_cagr, by_ann_vol, by_max_drawdown, by_sharpe}、charts{...}、notes{...}、next[]
"""
import argparse
import csv
import json
import math
import os
import sys
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from result_store import add_out_arg, print_result, save_result  # noqa: E402
from stats_util import excess_kurtosis, skewness  # noqa: E402

BENCH_WORDS = ('gspc', 'spx', 'sp500', 's&p', 'ndx', 'ixic', 'dji', 'hsi', 'index', 'benchmark', 'bench',
               '指数', '大盘', '基准', '沪深300', '000300', '000001', 'csi', 'nasdaq', 'dow')
DATE_FORMATS = ('%Y-%m-%d', '%Y/%m/%d', '%Y%m%d', '%Y-%m-%d %H:%M:%S', '%Y/%m/%d %H:%M:%S',
                '%d-%m-%Y', '%d/%m/%Y', '%m/%d/%Y', '%Y-%m', '%Y/%m')


def _die(msg, **extra):
    print(json.dumps({'error': str(msg), **extra}, ensure_ascii=False, indent=2))
    sys.exit(2)


def _num(v):
    if v is None:
        return None
    s = str(v).strip().replace(',', '').replace('$', '').replace('¥', '').replace('%', '')
    if s in ('', 'NA', 'N/A', 'nan', 'NaN', 'null', 'None', '-', '—'):
        return None
    try:
        x = float(s)
    except ValueError:
        return None
    return x if math.isfinite(x) else None


def _date(v):
    s = str(v).strip().strip('"')
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            continue
    return None


def _mean(xs):
    return sum(xs) / len(xs) if xs else float('nan')


def _std(xs):
    if len(xs) < 2:
        return float('nan')
    m = _mean(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def _pearson(a, b):
    n = min(len(a), len(b))
    if n < 3:
        return None
    a, b = a[:n], b[:n]
    ma, mb = _mean(a), _mean(b)
    sa = math.sqrt(sum((x - ma) ** 2 for x in a))
    sb = math.sqrt(sum((y - mb) ** 2 for y in b))
    if sa == 0 or sb == 0:
        return None
    return sum((x - ma) * (y - mb) for x, y in zip(a, b)) / (sa * sb)


def _r(x, nd=2):
    return None if x is None or (isinstance(x, float) and not math.isfinite(x)) else round(x, nd)


def load_wide(path, date_col, cols):
    """→ (date_col, cols, rows)：rows = [(datetime, {col: float|None})]，按日期排序。"""
    try:
        from data_import import load_data
        records = load_data(path)
    except Exception:  # 退回朴素 CSV
        with open(path, encoding='utf-8-sig', newline='') as f:
            records = list(csv.DictReader(f))
    if not records:
        _die('文件为空')
    header = list(records[0].keys())
    if not date_col:
        for c in header:
            vals = [r.get(c) for r in records[:50]]
            if sum(1 for v in vals if v not in (None, '') and _date(v)) >= max(1, len(vals) * 0.8):
                date_col = c
                break
    if not date_col or date_col not in header:
        _die('找不到日期列，用 --date-col 指定', available_columns=header)
    if not cols:
        cols = []
        for c in header:
            if c == date_col:
                continue
            vals = [_num(r.get(c)) for r in records[:200]]
            if sum(1 for v in vals if v is not None) >= max(1, len(vals) * 0.8):
                cols.append(c)
    missing = [c for c in cols if c not in header]
    if missing:
        _die(f'列不存在: {missing}', available_columns=header)
    if not cols:
        _die('没有数值列', available_columns=header)
    rows = []
    for r in records:
        d = _date(r.get(date_col))
        if d is None:
            continue
        rows.append((d, {c: _num(r.get(c)) for c in cols}))
    rows.sort(key=lambda t: t[0])
    if len(rows) < 3:
        _die('有效日期行少于 3 行')
    return date_col, cols, rows


def periods_per_year(dates):
    gaps = sorted((b - a).days for a, b in zip(dates, dates[1:]) if (b - a).days > 0)
    if not gaps:
        return 252, 'D', 1
    med = gaps[len(gaps) // 2]
    if med <= 1.5:
        return 252, 'D', med
    if med <= 8:
        return 52, 'W', med
    if med <= 40:
        return 12, 'M', med
    if med <= 100:
        return 4, 'Q', med
    return 1, 'Y', med


def drawdown(dates, prices):
    peak_v, peak_i = prices[0], 0
    best = {'pct': 0.0, 'peak_i': 0, 'trough_i': 0}
    for i, p in enumerate(prices):
        if p > peak_v:
            peak_v, peak_i = p, i
        dd = (p / peak_v - 1) * 100
        if dd < best['pct']:
            best = {'pct': dd, 'peak_i': peak_i, 'trough_i': i}
    pi, ti = best['peak_i'], best['trough_i']
    rec = next((j for j in range(ti + 1, len(prices)) if prices[j] >= prices[pi]), None)
    # "收复"只有一种定义：从最大回撤的谷底回到回撤前的高点。字段名里写死起止，
    # 不叫 months_to_recover（和"回到危机前水平 / 回到期初"混在一起时模型分不清）
    out = {'pct': _r(best['pct'], 1), 'peak_date': dates[pi].date().isoformat(), 'peak_value': _r(prices[pi], 4),
           'trough_date': dates[ti].date().isoformat(), 'trough_value': _r(prices[ti], 4),
           'back_to_peak_date': dates[rec].date().isoformat() if rec is not None else None,
           'months_trough_to_peak': _r((dates[rec] - dates[ti]).days / 30.44, 1) if rec is not None else None,
           'months_peak_to_peak': _r((dates[rec] - dates[pi]).days / 30.44, 1) if rec is not None else None,
           'definition': '收复 = 从最大回撤谷底回到回撤前高点；months_trough_to_peak 谷底→收复、months_peak_to_peak 高点→收复'}
    return out, pi, ti


def asset_stats(dates, prices, ppy, rf, bench_ret=None, bench_aligned_idx=None):
    n = len(prices)
    rets = [(prices[i] / prices[i - 1] - 1) for i in range(1, n)]
    years = (dates[-1] - dates[0]).days / 365.25
    total = prices[-1] / prices[0] - 1
    cagr = (prices[-1] / prices[0]) ** (1 / years) - 1 if years > 0 else None
    sd = _std(rets)
    ann_vol = sd * math.sqrt(ppy) if sd == sd else None
    sharpe = ((_mean(rets) * ppy - rf) / ann_vol) if ann_vol else None
    dd, pi, ti = drawdown(dates, prices)
    gmax = max(range(n), key=lambda i: prices[i])
    back = next((j for j in range(ti + 1, n) if prices[j] >= prices[0]), None) if prices[ti] < prices[0] else None
    # 日历年收益：年末价 / 上年末价（首年用首行）。首尾年只要不是从 1 月初到 12 月末就是不完整年，
    # 单独列出：计数（"9 年里 6 年正收益"）、年度柱图都要把它们和完整年分开
    yearly, last_by_year, first_by_year = {}, {}, {}
    for d, p in zip(dates, prices):
        last_by_year[d.year] = p
        first_by_year.setdefault(d.year, d)
    prev = prices[0]
    for y in sorted(last_by_year):
        yearly[str(y)] = _r((last_by_year[y] / prev - 1) * 100, 1)
        prev = last_by_year[y]
    partial_years = {}
    y0, y1 = dates[0].year, dates[-1].year
    if dates[0].month > 1 or dates[0].day > 7:
        partial_years[str(y0)] = f'{y0} 年只从 {dates[0].month} 月 {dates[0].day} 日起'
    if dates[-1].month < 12 or dates[-1].day < 24:
        partial_years[str(y1)] = f'{y1} 年只到 {dates[-1].month} 月 {dates[-1].day} 日'
    full_years = {y: v for y, v in yearly.items() if y not in partial_years} or yearly
    best_y = max(full_years, key=full_years.get)
    worst_y = min(full_years, key=full_years.get)
    pos_full = sum(1 for v in full_years.values() if v is not None and v > 0)
    out = {
        'start': _r(prices[0], 4), 'end': _r(prices[-1], 4),
        'start_date': dates[0].date().isoformat(), 'end_date': dates[-1].date().isoformat(),
        'n_obs': n, 'years': _r(years, 2),
        'total_return_pct': _r(total * 100, 1), 'cagr_pct': _r(cagr * 100, 1) if cagr is not None else None,
        'index_end': _r((1 + total) * 100, 1), 'wealth_multiple': _r(1 + total, 2),
        'ann_vol_pct': _r(ann_vol * 100, 1) if ann_vol else None, 'sharpe': _r(sharpe),
        'return_skewness': _r(skewness(rets), 3) if len(rets) >= 3 else None,
        'return_excess_kurtosis': _r(excess_kurtosis(rets), 3) if len(rets) >= 4 else None,
        'max_drawdown': dd,
        'peak_date_all': dates[gmax].date().isoformat(), 'peak_value': _r(prices[gmax], 4),
        'drawdown_from_peak_at_end_pct': _r((prices[-1] / prices[gmax] - 1) * 100, 1),
        'back_above_start_date': dates[back].date().isoformat() if back is not None else None,
        'yearly_return_pct': yearly, 'partial_years': partial_years,
        'full_years': sorted(full_years), 'n_full_years': len(full_years),
        'n_positive_full_years': pos_full,
        'best_year': best_y, 'worst_year': worst_y,
        'best_day': {'date': dates[1 + max(range(len(rets)), key=lambda i: rets[i])].date().isoformat(),
                     'pct': _r(max(rets) * 100, 1)},
        'worst_day': {'date': dates[1 + min(range(len(rets)), key=lambda i: rets[i])].date().isoformat(),
                      'pct': _r(min(rets) * 100, 1)},
    }
    if bench_ret is not None and bench_aligned_idx is not None:
        a = [rets[i] for i in bench_aligned_idx if i < len(rets)]
        b = [bench_ret[i] for i in bench_aligned_idx if i < len(bench_ret)]
        n2 = min(len(a), len(b))
        a, b = a[:n2], b[:n2]
        corr = _pearson(a, b)
        vb = _std(b) ** 2 if n2 >= 3 else None
        beta = (corr * _std(a) / _std(b)) if (corr is not None and vb) else None
        out.update({'beta': _r(beta), 'return_corr_vs_bench': _r(corr, 3)})
    return out, rets


def main():
    ap = argparse.ArgumentParser(description='价格类序列：收益率 / 指数化 / 回撤 / 相关（正确口径一次算全）')
    ap.add_argument('file')
    ap.add_argument('--date-col', dest='date_col')
    ap.add_argument('--cols', help='标的列，逗号分隔；默认全部数值列')
    ap.add_argument('--bench', help='基准列（如 GSPC）；默认按列名猜（gspc / spx / index / 指数 / 大盘…），猜不到就不算 β')
    ap.add_argument('--rf', type=float, default=0.0, help='年化无风险利率，默认 0')
    ap.add_argument('--window', action='append', default=[], help='起,止 日期（可重复）：算各标的在该窗口内的涨跌')
    add_out_arg(ap)
    a = ap.parse_args()
    cols = [c.strip() for c in a.cols.split(',') if c.strip()] if a.cols else None
    date_col, cols, rows = load_wide(a.file, a.date_col, cols)
    bench = a.bench
    if bench and bench not in cols:
        _die(f'--bench {bench} 不在列里', available_columns=cols)
    if not bench:
        bench = next((c for c in cols if any(w in c.lower() for w in BENCH_WORDS)), None)
    dates_all = [d for d, _ in rows]
    ppy, freq, med_gap = periods_per_year(dates_all)

    # 每个标的自己的有效序列（跳过空值），并记录对齐到全表的行号
    series = {}
    for c in cols:
        ds, ps, idx = [], [], []
        for i, (d, r) in enumerate(rows):
            v = r.get(c)
            if v is not None and v > 0:
                ds.append(d); ps.append(v); idx.append(i)
        if len(ps) >= 3:
            series[c] = (ds, ps, idx)
    if not series:
        _die('没有可用的价格序列（需要 ≥3 个正数）')
    cols = [c for c in cols if c in series]

    # 对齐的收益率矩阵：只用所有标的都有值的相邻行
    full_idx = [i for i in range(1, len(rows))
                if all(rows[i][1].get(c) and rows[i - 1][1].get(c) for c in cols)]
    aligned = {c: [rows[i][1][c] / rows[i - 1][1][c] - 1 for i in full_idx] for c in cols}
    bench_ret = aligned.get(bench) if bench else None

    per = {}
    for c in cols:
        ds, ps, idx = series[c]
        st, _ = asset_stats(ds, ps, ppy, a.rf,
                            bench_ret=bench_ret if (bench and c != bench) else None,
                            bench_aligned_idx=list(range(len(full_idx))) if bench else None)
        if bench and c != bench:
            # β 用对齐矩阵重新算（asset_stats 里的下标是各自序列的，这里统一用 aligned）
            corr = _pearson(aligned[c], bench_ret)
            sb = _std(bench_ret)
            st['return_corr_vs_bench'] = _r(corr, 3)
            st['beta'] = _r(corr * _std(aligned[c]) / sb) if (corr is not None and sb) else None
        per[c] = st
    if bench and bench in per:
        for c in cols:
            if c == bench:
                continue
            per[c]['excess_total_return_pp'] = _r(per[c]['total_return_pct'] - per[bench]['total_return_pct'])
            if per[c].get('cagr_pct') is not None and per[bench].get('cagr_pct') is not None:
                per[c]['excess_cagr_pp'] = _r(per[c]['cagr_pct'] - per[bench]['cagr_pct'])

    def matrix(vectors):
        m = []
        for x in cols:
            m.append([_r(_pearson(vectors[x], vectors[y]), 3) if x != y else 1.0 for y in cols])
        return m

    ret_corr = {'columns': cols, 'matrix': matrix(aligned), 'basis': f'逐期简单收益率（{freq}），{len(full_idx)} 期',
                'note': '报告里"同涨同跌 / 联动 / 分散风险"只能用这份；|r| ≥ 0.7 写"几乎同步涨跌"，0.4–0.7 写"往往同向但例外不少"，<0.4 写"关系不大"'}
    strong = []
    for i, x in enumerate(cols):
        for j, y in enumerate(cols):
            if j > i and ret_corr['matrix'][i][j] is not None:
                strong.append({'a': x, 'b': y, 'r': ret_corr['matrix'][i][j]})
    strong.sort(key=lambda t: -abs(t['r']))
    ret_corr['pairs_sorted'] = strong
    level_vec = {c: [rows[i][1][c] for i in full_idx] for c in cols}
    price_corr = {'columns': cols, 'matrix': matrix(level_vec),
                  'warning': '价格水平之间的相关是共同趋势造成的伪相关（都在涨就都是 0.9），不说明同涨同跌，'
                             '禁止写进报告；要说联动看 return_correlation'}

    # 同窗口：基准（没有基准就取回撤最深的标的）最大回撤的峰→谷
    ref = bench if bench else min(cols, key=lambda c: per[c]['max_drawdown']['pct'])
    ref_dd = per[ref]['max_drawdown']
    windows_spec = [('common_window', ref_dd['peak_date'], ref_dd['trough_date'])]
    for w in a.window:
        try:
            s_, e_ = [x.strip() for x in w.split(',')]
            windows_spec.append((f'window {s_}~{e_}', s_, e_))
        except ValueError:
            _die(f'--window 写成 起,止：{w}')

    def win_stats(s_, e_):
        sd, ed = _date(s_), _date(e_)
        if not sd or not ed:
            return {'error': f'日期无法解析: {s_}, {e_}'}
        out = {}
        for c in cols:
            ds, ps, _ = series[c]
            i0 = next((i for i, d in enumerate(ds) if d >= sd), None)
            i1 = max((i for i, d in enumerate(ds) if d <= ed), default=None)
            if i0 is None or i1 is None or i1 <= i0:
                out[c] = None
                continue
            lo = min(range(i0, i1 + 1), key=lambda i: ps[i])
            rec = next((j for j in range(i1 + 1, len(ps)) if ps[j] >= ps[i0]), None)
            out[c] = {'start_date': ds[i0].date().isoformat(), 'end_date': ds[i1].date().isoformat(),
                      'pre_window_return_pct': _r((ps[i0] / ps[0] - 1) * 100, 1),
                      'return_pct': _r((ps[i1] / ps[i0] - 1) * 100, 1),
                      'min_in_window_date': ds[lo].date().isoformat(),
                      'min_in_window_pct': _r((ps[lo] / ps[i0] - 1) * 100, 1),
                      'back_to_window_start_level_date': ds[rec].date().isoformat() if rec is not None else None,
                      'months_window_end_to_start_level': _r((ds[rec] - ds[i1]).days / 30.44, 1) if rec is not None else None}
        out['definition'] = ('pre_window_return_pct = 数据起点→窗口起点的涨幅（"危机前涨了多少"）；'
                             'return_pct = 窗口起点→窗口终点；months_window_end_to_start_level = 窗口终点→回到窗口起点价位，'
                             '和 max_drawdown 的"谷底→回到回撤前高点"不是一回事，报告里二选一，或每次写清定语')
        return out

    windows = []
    common = None
    for name, s_, e_ in windows_spec:
        w = {'name': name, 'start': s_, 'end': e_, 'reference': ref if name == 'common_window' else None,
             'per_asset': win_stats(s_, e_)}
        if name == 'common_window':
            common = w
        else:
            windows.append(w)

    def rank(key, reverse=True, path=None):
        def get(c):
            v = per[c]
            for k in (path or [key]):
                v = v.get(k) if isinstance(v, dict) else None
            return v
        ok = [c for c in cols if get(c) is not None]
        return [{'rank': i + 1, 'asset': c, 'value': get(c)}
                for i, c in enumerate(sorted(ok, key=get, reverse=reverse))]

    ranks = {'by_total_return': rank('total_return_pct'), 'by_cagr': rank('cagr_pct'),
             'by_ann_vol': rank('ann_vol_pct'), 'by_sharpe': rank('sharpe'),
             'by_max_drawdown': rank('max_drawdown', reverse=False, path=['max_drawdown', 'pct']),
             'note': '排名只按收益 / 波动 / 回撤 / 风险收益比，禁止按价格高低给标的排位（不同标的的价格水平不可比）'}

    # 月末长表 + 月度指数（基期 = 首行，和总收益同一基准）
    monthly = {}
    for c in cols:
        ds, ps, _ = series[c]
        base = ps[0]
        by_m = {}
        for d, p in zip(ds, ps):
            by_m[d.strftime('%Y-%m')] = (p, p / base * 100)
        monthly[c] = by_m
    months = sorted({m for c in cols for m in monthly[c]})
    first_m, last_m = months[0], months[-1]
    first_cov = sum(1 for d in dates_all if d.strftime('%Y-%m') == first_m)
    last_cov = sum(1 for d in dates_all if d.strftime('%Y-%m') == last_m)
    partial = []
    if freq == 'D':
        if first_cov < 15:
            partial.append({'month': first_m, 'trading_days': first_cov, 'note': '首月不完整：月度环比从下一个月起算；指数化和总收益仍以首行为基期（不剔除）'})
        if last_cov < 15:
            partial.append({'month': last_m, 'trading_days': last_cov,
                            'note': f'末月只有 {last_cov} 个交易日：按月比较时不当作完整月；终值 / 总收益用最后一个交易日 {dates_all[-1].date().isoformat()}，数据说明里写明这一点，不要写"已剔除"'})

    stem = os.path.splitext(os.path.basename(a.file))[0]
    out_json = a.out or os.path.join('analysis', 'data_price.json')
    out_dir = os.path.dirname(os.path.expanduser(out_json)) or '.'
    os.makedirs(out_dir, exist_ok=True)
    f_ret = os.path.join(out_dir, f'{stem}.returns.csv')
    f_idx = os.path.join(out_dir, f'{stem}.index.csv')
    f_long = os.path.join(out_dir, f'{stem}.long.csv')
    f_month = os.path.join(out_dir, f'{stem}.monthly.csv')
    with open(f_ret, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f); w.writerow([date_col] + cols)
        for k, i in enumerate(full_idx):
            w.writerow([rows[i][0].date().isoformat()] + [round(aligned[c][k] * 100, 4) for c in cols])
    with open(f_idx, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f); w.writerow([date_col] + cols)
        base = {c: series[c][1][0] for c in cols}
        for d, r in rows:
            w.writerow([d.date().isoformat()] + [round(r[c] / base[c] * 100, 4) if r.get(c) else '' for c in cols])
    with open(f_long, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f); w.writerow(['日期', '标的', '价格', '指数', '收益率%'])
        for c in cols:
            ds, ps, _ = series[c]
            for k, (d, p) in enumerate(zip(ds, ps)):
                w.writerow([d.date().isoformat(), c, round(p, 4), round(p / ps[0] * 100, 4),
                            round((p / ps[k - 1] - 1) * 100, 4) if k else ''])
    with open(f_month, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.writer(f); w.writerow(['月份', '标的', '价格', '指数'])
        for c in cols:
            for m in months:
                if m in monthly[c]:
                    p, ix = monthly[c][m]
                    w.writerow([m, c, round(p, 4), round(ix, 4)])

    charts = {
        'index_monthly': {'labels': months, 'unit': '指数',
                          'series': [{'name': c, 'data': [_r(monthly[c][m][1]) if m in monthly[c] else None for m in months]}
                                     for c in cols],
                          'note': '基期 = 首行 = 100，和 total_return_pct 同一基准；纵轴标"指数（起点 = 100）"，不标货币'},
        'total_return_bars': {'labels': cols, 'unit': '%',
                              'series': [{'name': '全期总收益 %', 'data': [per[c]['total_return_pct'] for c in cols]}]},
        'max_drawdown_bars': {'labels': cols, 'unit': '%',
                              'series': [{'name': '最大回撤 %', 'data': [per[c]['max_drawdown']['pct'] for c in cols]}]},
        'ann_vol_bars': {'labels': cols, 'unit': '%',
                         'series': [{'name': '年化波动 %', 'data': [per[c]['ann_vol_pct'] for c in cols]}]},
        'risk_return_scatter': {'labels': cols, 'kind': 'scatter',
                                'series': [{'name': c, 'data': [[per[c]['ann_vol_pct'], per[c]['cagr_pct']]]} for c in cols],
                                'note': 'x = 年化波动 %，y = 年化收益 %'},
        'yearly_return': {'labels': [y + ('（不完整）' if any(y in per[c]['partial_years'] for c in cols) else '')
                                     for y in sorted({y for c in cols for y in per[c]['yearly_return_pct']})],
                          'unit': '%',
                          'series': [{'name': c, 'data': [per[c]['yearly_return_pct'].get(y) for y in
                                                          sorted({y for cc in cols for y in per[cc]['yearly_return_pct']})]}
                                     for c in cols],
                          'note': '首尾不完整年份标签带"（不完整）"，画图保留这个标记；"N 年里 K 年上涨"只数 full_years'},
        'return_correlation_heatmap': {'columns': cols, 'matrix': ret_corr['matrix'],
                                       'note': '相关性热力图只用这份（日收益），不用 price_correlation'},
    }

    notes = {
        'adjusted_price': '表里只有价格，无法判断是否已做分红 / 拆股复权。报告写"回报按表中价格计算，是否含分红未知"，'
                          '不写"没算分红 / 含分红"；若某标的价格远低于当年公开报价，多半是分红复权价，更不能说"没算分红"',
        'price_level': '不同标的的价格高低不可比：不排名、不算"整体均值"、不说"A 超过 B"（除非是同一标的的不同时期）。'
                       '跨标的比走势一律用指数（首行 = 100）或收益率',
        'index_vs_price': '指数值是无量纲的（起点 = 100），正文和图上一律写"指数 745"，禁止写成"745 美元"；'
                          '事实键名用 _idx 后缀（apple_index_2015_idx），美元价格用 _usd 后缀，两种值不混进同一条迷你图',
        'correlation': '相关、β、异常检测都在 .returns.csv（逐期收益率）上算；价格水平相关（price_correlation）是伪相关，不进报告',
        'base': f'指数化、总收益、月度指数都以首行 {dates_all[0].date().isoformat()} 为基期；'
                '不要另外用月末或别的日子做基期，否则"指数 852"和"总收益 807%"对不上',
        'benchmark': (f'基准 {bench} 是指数，不是可买卖的标的；多数价格指数不含分红，个股若是分红复权价，"跑赢大盘"会被放大一点，正文点一句'
                      if bench else '没有识别出基准列（--bench 指定），没算 β 和超额收益'),
        'causality': '收复快慢、波动大小和长期回报之间只是同时出现，不写"决定 / 导致"；写之前看 ranks 里有没有反例（如收复快但回报低的标的）',
        'recovery': '"收复 / 恢复"有三个不同的数：max_drawdown.months_trough_to_peak（谷底→回到回撤前高点）、'
                    'common_window.months_window_end_to_start_level（危机窗口末→回到危机前价位）、back_above_start_date（回到期初价位）。'
                    '报告全文只用一种并在第一次出现时说清定义；要同时用两种就各起名字（"收复前高用时""回到危机前价位用时"），不能都叫"恢复时间"',
        'partial_years': '首尾不完整年份见 per_asset[*].partial_years；年度柱图标签带"（不完整）"，'
                         '"N 年里 K 年上涨"用 n_full_years / n_positive_full_years，不把不完整年算进分母',
        'frequency': f'数据频率 {freq}（中位间隔 {med_gap} 天），年化按 {ppy} 期 / 年',
    }
    result = {
        'file': os.path.abspath(a.file), 'date_col': date_col, 'assets': cols, 'benchmark': bench,
        'n_rows': len(rows), 'date_range': [dates_all[0].date().isoformat(), dates_all[-1].date().isoformat()],
        'years': _r((dates_all[-1] - dates_all[0]).days / 365.25, 2), 'freq': freq, 'periods_per_year': ppy,
        'rf_annual': a.rf, 'partial_periods': partial,
        'per_asset': per, 'ranks': ranks, 'return_correlation': ret_corr, 'price_correlation': price_corr,
        'common_window': common, 'windows': windows, 'charts': charts, 'notes': notes,
        'files': {'returns': os.path.abspath(f_ret), 'index': os.path.abspath(f_idx),
                  'long': os.path.abspath(f_long), 'monthly': os.path.abspath(f_month)},
        'next': [
            f'相关性热力图 / 联动结论：直接用 return_correlation（或 data_analyze.py "{f_ret}" --correlation）',
            f'多标的走势图：chart_data.py series "{f_month}" --date-col 月份 --value-col 指数 --entity-col 标的 --into ./facts.json --key 指数走势'
            f'（或直接抄 charts.index_monthly）；单标的价格走势可用 --value-col 价格，但只画一个标的',
            f'异常 / 变点：data_timeseries.py "{f_ret}" --anomaly --date-col {date_col} --value-col <标的>（在收益率上）；'
            f'价格水平的变点用 data_timeseries.py "{f_long}" --changepoint --where "标的=<标的>" --date-col 日期 --value-col 指数',
            '报告数字：总收益 / 年化 / 回撤 / 收复月数 / β / 超额直接取 per_asset，键名带单位后缀写进 facts.json',
        ],
    }
    path = save_result(result, 'data_price', a)
    print_result(result, a, path)


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""
小虎数据导入工具 — 将数据文件统一加载为 list[dict]，并快速检查数据结构
XiaoHu Data Import — load CSV/Excel/JSON/JSONL/TSV and inspect schema

JSON/JSONL 支持嵌套记录（点路径展开为扁平列，如 evaluation.anchor）；
.json 顶层为 dict 时自动探测记录数组字段（如 {"scores": [...]}）。

位置：<Base directory>/templates/algorithms/data_import.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

CLI 用法：
  python3 data_import.py preview <file> [--rows 5] [--encoding utf-8]
  python3 data_import.py schema  <file> [--sample 50000] [--encoding utf-8]
      输出含 scene（场景）、quality（质量体检）、structure（粒度 / 冗余列 / 疑似汇总行）
  python3 data_import.py split   <file> --col <实体列> --exclude-file aggs.txt [--out-dir .]
      把汇总行拆到 <stem>.aggregates.csv，明细写到 <stem>.detail.csv；
      输出 reconcile（拆分后的权威对账 + 总计行逐期序列），可选 --value-col --date-col --total
  python3 data_import.py melt    <file> --id-col <实体列> [--cols A,B,C] [--add-total] --out ./analysis/long.csv
      截面宽表（一行 = 实体，每列 = 一个类别；structure.wide_table）转成长表 CSV，
      输出各类别 / 头部实体的合计与占比

模块导入：
  from data_import import load_data, get_schema, melt_wide
"""

import json
import os
import sys
import math
import re as _re
from collections import defaultdict
from typing import Optional

# 最近一次 load_data 的加载信息（total_rows 为文件真实行数，抽样时含 sampled 标记）。
# schema CLI 用它区分"文件行数"与"实际分析行数"，避免抽样后把 50000 当成总行数播报。
LAST_LOAD_INFO = {}


def _sample_rows(rows: list, sample) -> list:
    """均匀抽样并记录加载信息。步长向上取整，保证样本覆盖到文件尾部
    （地板除步长会永久丢掉文件末段，时序数据的最近区间会静默消失）。"""
    LAST_LOAD_INFO['total_rows'] = len(rows)
    if sample and len(rows) > sample:
        step = -(-len(rows) // sample)  # ceil
        rows = rows[::step]
        LAST_LOAD_INFO['sampled'] = True
        LAST_LOAD_INFO['returned_rows'] = len(rows)
        print(f'[data_import] 已均匀抽样 {len(rows)}/'
              f'{LAST_LOAD_INFO["total_rows"]} 行', file=sys.stderr)
    return rows


import re as _re_money

# 金额 / 数字：前后缀货币符号或代码、中文单位；数字主体允许 . , 空格 ' 作分隔符，
# 由 _split_number 判定哪个是小数点（欧式 184.036,98 € / 美式 1,234.56 / 法式 1 234,56）
_CUR_SYM = r'(?:CNY|RMB|USD|EUR|GBP|HKD|JPY|CHF|BRL|R\$|US\$|[¥￥$€£₩₹])'
_MONEY_RE = _re_money.compile(
    r'^\s*([-+－])?\s*' + _CUR_SYM + r'?\s*([-+－])?\s*'
    r'(\d[\d.,\'\u00a0\u202f ]*|[.,]\d+)\s*'
    r'(万元|亿元|千元|万|亿|千|元|k|K|w|W)?\s*' + _CUR_SYM + r'?\s*$', _re_money.I)
_MONEY_MULT = {'万': 1e4, '万元': 1e4, 'w': 1e4, 'W': 1e4,
               '亿': 1e8, '亿元': 1e8, '千': 1e3, '千元': 1e3, 'k': 1e3, 'K': 1e3}


def _grouped(body: str, sep: str) -> bool:
    """body 是否是"1-3 位 + (sep + 3 位)×N"的千分位写法。"""
    return bool(_re_money.match(r'^\d{1,3}(?:' + _re_money.escape(sep) + r'\d{3})+$', body))


def _split_number(core: str, decimal=None):
    """把数字主体（只含数字和 . , 空格 '）转成标准浮点字符串；判不了返回 None。

    decimal=None：只按写法本身判——两种分隔符都出现时最后出现的是小数点（184.036,98 /
    1,234.56）；同一分隔符出现多次是千分位（1.234.567 / 1,234,567）；单个逗号后恰好
    3 位按美式千分位（1,234 → 1234，与旧行为一致），否则是小数逗号（12,5 → 12.5）；
    单个点按小数点；多个点（1.234.567）不认（IP / 版本号也长这样）。
    decimal=','（列级判出欧式写法时传入）：点都是千分位（350.000 → 350000、
    1.234.567 → 1234567），单个逗号一律是小数点。"""
    core = core.replace('\u00a0', ' ').replace('\u202f', ' ').replace("'", ' ').strip()
    if ' ' in core:
        # 空格 / 撇号只能是千分位（1 234 567,89 / 1'234.5）
        parts = core.split(' ')
        head = parts[0]
        # 小数部分在最后一组里
        last = parts[-1]
        m = _re_money.match(r'^(\d{3})([.,]\d+)?$', last)
        if not (head.isdigit() and 1 <= len(head) <= 3 and m
                and all(len(x) == 3 and x.isdigit() for x in parts[1:-1])):
            return None
        core = ''.join(parts[:-1]) + m.group(1) + (('.' + m.group(2)[1:]) if m.group(2) else '')
        return core
    n_dot, n_com = core.count('.'), core.count(',')
    if n_dot and n_com:
        dec = '.' if core.rfind('.') > core.rfind(',') else ','
        th = ',' if dec == '.' else '.'
        if core.count(dec) != 1:
            return None
        body, frac = core.rsplit(dec, 1)
        if not frac.isdigit() or not _grouped(body, th):
            return None
        return body.replace(th, '') + '.' + frac
    if n_dot + n_com == 0:
        return core if core.isdigit() else None
    sep = '.' if n_dot else ','
    cnt = n_dot or n_com
    if core.startswith(sep):  # .5 / ,5
        return ('0.' + core[1:]) if cnt == 1 and core[1:].isdigit() else None
    body, frac = core.rsplit(sep, 1)
    if cnt > 1:
        # 多个点（1.234.567）只在列级判出欧式时才当千分位：IP / 版本号也长这样
        if sep == '.' and decimal != ',':
            return None
        return core.replace(sep, '') if _grouped(core, sep) else None
    if not body.isdigit() or not frac.isdigit():
        return None
    as_thousands = len(frac) == 3 and len(body) <= 3
    if sep == ',':
        if decimal == ',' or not as_thousands:
            return body + '.' + frac
        return body + frac
    # 单个点
    if decimal == ',' and as_thousands:
        return body + frac
    return body + '.' + frac


def parse_money(v, decimal=None):
    """金额归一：`¥1,234.50` / `￥-12` / `(1,000)` / `1.2万` / `－88元` / `CNY 3.5` /
    `184.036,98 €` / `1 234,56 EUR` → 带符号浮点；解析不了返回 None。账单/支付导出里的
    金额几乎都带符号或单位，直接 float() 会整列被判成文本。

    decimal：列级小数点（get_schema 的 columns[].decimal）。不传时按单个值的写法判，
    只有"350.000"这类单值看不出来的才需要列级提示（见 _split_number）。"""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        f = float(v)
        return f if math.isfinite(f) else None
    s = str(v).strip()
    if not s:
        return None
    neg = False
    if s.startswith('(') and s.endswith(')'):
        neg, s = True, s[1:-1]
    m = _MONEY_RE.match(s)
    if not m:
        return None
    sign = m.group(1) or m.group(2)
    core = _split_number(m.group(3).strip(), decimal)
    if core is None:
        return None
    try:
        val = float(core)
    except ValueError:
        return None
    val *= _MONEY_MULT.get(m.group(4) or '', 1)
    if neg or sign in ('-', '－'):
        val = -val
    return val if math.isfinite(val) else None


def number_style(values) -> dict:
    """列级判断数字写法：返回 {'decimal': '.'|',', 'eu': n, 'us': n, 'currency': [...]}。

    只统计单值就能看出写法的证据：欧式（184.036,98 / 12,5 / 1.234.567）与
    美式（1,234.56 / 1,234,567 / 12.5 但非 x.xxx）；两种都有时按多数，并在 'mixed' 标记。"""
    eu = us = eu_weak = 0
    curr = set()
    for v in values:
        s = str(v).strip()
        m = _MONEY_RE.match(s.strip('()'))
        if not m:
            continue
        cm = _re_money.findall(r'(CNY|RMB|USD|EUR|GBP|HKD|JPY|CHF|BRL|R\$|US\$|[¥￥$€£₩₹])', s)
        curr.update(cm)
        core = m.group(3).strip()
        if ' ' in core or '\u00a0' in core:
            if ',' in core:
                eu += 1
            elif '.' in core:
                us += 1
            continue
        nd, nc = core.count('.'), core.count(',')
        if nd and nc:
            if core.rfind(',') > core.rfind('.'):
                eu += 1
            else:
                us += 1
        elif nc == 1 and len(core.rsplit(',', 1)[1]) != 3:
            eu += 1
        elif nd > 1:
            eu_weak += 1
        elif nc > 1:
            us += 1
        elif nd == 1 and len(core.rsplit('.', 1)[1]) != 3:
            us += 1
    # 1.234.567 这类只有点的写法单独不算证据（IP / 版本号也长这样），有小数逗号佐证才计入
    if eu:
        eu += eu_weak
    out = {'decimal': ',' if eu > us else '.', 'eu': eu, 'us': us}
    if eu and us:
        out['mixed'] = True
    if curr:
        out['currency'] = sorted(curr)
    return out


# ─── 日期写法 ──────────────────────────────────
# 整值匹配（日期后只允许空格 / T 开头的尾巴，如时间、星期）并校验年月日，前缀匹配会把 CPV 编码
# 45231300-8、公告号 1480/2012 误认成日期。
_TIME_TAIL = r'(?:[ T]\s*(.*))?$'
_D_YMD = _re_money.compile(r'^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})' + _TIME_TAIL)
_D_YM = _re_money.compile(r'^(\d{4})([-/.])(\d{1,2})$')
_D_COMPACT = _re_money.compile(r'^(\d{4})(\d{2})(\d{2})$')
_D_CN = _re_money.compile(r'^(\d{4})年(\d{1,2})月(?:(\d{1,2})日?)?' + _TIME_TAIL)
_D_XY = _re_money.compile(r'^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})' + _TIME_TAIL)
_DATE_FMT_NAME = {'ymd': 'yyyy-mm-dd', 'ym': 'yyyy-mm', 'ymd_compact': 'yyyymmdd',
                  'cn': 'yyyy年m月d日', 'dmy': 'dd-mm-yyyy', 'mdy': 'mm-dd-yyyy'}


def _valid_ymd(y, m, d) -> bool:
    from datetime import date as _d
    if not 1800 <= y <= 2100:
        return False
    try:
        _d(y, m, d)
        return True
    except ValueError:
        return False


def _date_parts(s: str):
    """单值 → (fmt, y, m, d, sep, time) 或 None；dd-mm / mm-dd 两可时 fmt='xy'，
    y/m/d 存原始的 (第一段, 第二段)。"""
    s = str(s).strip()
    if not s:
        return None
    m = _D_YMD.match(s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(3)), int(m.group(4))
        return ('ymd', y, mo, d, m.group(2), m.group(5)) if _valid_ymd(y, mo, d) else None
    m = _D_YM.match(s)
    if m:
        y, mo = int(m.group(1)), int(m.group(3))
        return ('ym', y, mo, 1, m.group(2), None) if _valid_ymd(y, mo, 1) else None
    m = _D_COMPACT.match(s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        return ('ymd_compact', y, mo, d, '', None) if _valid_ymd(y, mo, d) else None
    m = _D_CN.match(s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3) or 1)
        return ('cn', y, mo, d, '年', m.group(4)) if _valid_ymd(y, mo, d) else None
    m = _D_XY.match(s)
    if m:
        a, b, y = int(m.group(1)), int(m.group(3)), int(m.group(4))
        if _valid_ymd(y, b, a) or _valid_ymd(y, a, b):
            return ('xy', y, a, b, m.group(2), m.group(5))
    return None


def date_format(values, min_share: float = 0.8):
    """列级日期写法：≥min_share 的非空值是合法日期才算日期列，否则返回 None。

    返回 {'format': ymd|ym|ymd_compact|cn|dmy|mdy, 'pattern': 'dd-mm-yyyy', 'sep',
          'share', 'ambiguous'?, 'has_time'?}。
    dd-mm 与 mm-dd 的判定：有第一段 >12 的值 → dmy；有第二段 >12 的 → mdy；
    两种都有按多数并标 mixed；全部 ≤12 看不出来时按分隔符取惯例（'-' / '.' → dmy，
    '/' → mdy，与下游 parse_date 一致）并标 ambiguous。"""
    vals = [str(v).strip() for v in values if v is not None and str(v).strip()]
    if not vals:
        return None
    if len(vals) > 5000:
        step = -(-len(vals) // 5000)
        vals = vals[::step]
    parsed = [_date_parts(v) for v in vals]
    hits = [p for p in parsed if p]
    if len(hits) / len(vals) < min_share:
        return None
    kinds = defaultdict(int)
    for p in hits:
        kinds[p[0]] += 1
    fmt = max(kinds, key=kinds.get)
    if kinds[fmt] / len(vals) < min_share:
        return None
    xs = [p for p in hits if p[0] == fmt]
    seps = defaultdict(int)
    for p in xs:
        seps[p[4]] += 1
    sep = max(seps, key=seps.get)
    out = {'sep': sep}
    if fmt == 'xy':
        first = sum(1 for p in xs if p[2] > 12)
        second = sum(1 for p in xs if p[3] > 12)
        if first and second:
            fmt = 'dmy' if first >= second else 'mdy'
            out['mixed'] = True
        elif first:
            fmt = 'dmy'
        elif second:
            fmt = 'mdy'
        else:
            fmt = 'mdy' if sep == '/' else 'dmy'
            out['ambiguous'] = True
        ok = sum(1 for p in xs if (_valid_ymd(p[1], p[3], p[2]) if fmt == 'dmy'
                                   else _valid_ymd(p[1], p[2], p[3])))
    else:
        ok = len(xs)
    share = ok / len(vals)
    if share < min_share:
        return None
    pat = _DATE_FMT_NAME[fmt]
    if sep and fmt not in ('ymd_compact', 'cn'):
        pat = pat.replace('-', sep)
    out.update({'format': fmt, 'pattern': pat, 'share': round(share, 4)})
    if any(p[5] for p in xs):
        out['has_time'] = True
    return {k: out[k] for k in ('format', 'pattern', 'sep', 'share', 'ambiguous',
                                'mixed', 'has_time') if k in out}


def parse_date_as(v, fmt: str):
    """按列级写法把单值解析成 date（dmy 列的 05-03-2020 是 3 月 5 日）；失败返回 None。"""
    from datetime import date as _d
    p = _date_parts(v)
    if not p:
        return None
    kind, y, a, b = p[0], p[1], p[2], p[3]
    if kind == 'xy':
        if fmt == 'dmy':
            a, b = b, a
        elif fmt != 'mdy':
            return None
    try:
        return _d(y, a, b)
    except ValueError:
        return None


def date_to_iso(v, fmt: str):
    """dmy / mdy / 点分隔等写法 → ISO（yyyy-mm-dd[ hh:mm:ss]，年月列 → yyyy-mm）；解析不了原样返回。"""
    p = _date_parts(v)
    d = parse_date_as(v, fmt)
    if not p or d is None:
        return v
    if p[0] == 'ym':
        return f'{d.year:04d}-{d.month:02d}'
    iso = d.isoformat()
    return f'{iso} {p[5].strip()}' if p[5] else iso


_HEADER_HINTS = ('时间', '日期', '金额', '名称', '编号', '类型', '对方', '商户',
                 'date', 'time', 'amount', 'name', 'id', 'type', 'price')


def _detect_header_index(text_lines: list, delimiter: str = ',') -> int:
    """账单导出 CSV（支付宝/微信/银行流水）前面常有十几行说明文字，真正的表头在中间；
    微信的说明行还会用逗号补齐到列数。取前 80 行：字段数取众数，第一行"字段数=众数、
    非空格比例 ≥0.6、命中 ≥2 个表头关键词"的行作表头；退化为第一行满足前两条的行；
    再不行返回 0（普通 CSV）。"""
    import csv
    import io
    head = text_lines[:80]
    if not head:
        return 0
    parsed = list(csv.reader(io.StringIO(''.join(head)), delimiter=delimiter))
    counts = [len(r) for r in parsed if len(r) >= 2]
    if not counts:
        return 0
    modal = max(set(counts), key=counts.count)
    if modal < 2:
        return 0

    def _score(row):
        nonempty = sum(1 for c in row if c.strip())
        if nonempty / len(row) < 0.6:
            return -1
        joined = '|'.join(c.strip().lower() for c in row)
        return sum(1 for h in _HEADER_HINTS if h in joined)

    fallback = None
    for i, row in enumerate(parsed):
        if len(row) != modal:
            continue
        sc = _score(row)
        if sc >= 2:
            return i
        if sc >= 0 and fallback is None:
            fallback = i
    return fallback or 0


def _read_lines(filepath: str, encodings: list) -> list:
    for enc in encodings:
        try:
            with open(filepath, encoding=enc, newline='') as f:
                return f.readlines()
        except (UnicodeDecodeError, LookupError):
            continue
    with open(filepath, encoding='utf-8', errors='replace', newline='') as f:
        return f.readlines()


def _note(kind: str, msg: str):
    """加载阶段的格式说明 / 警告：进 LAST_LOAD_INFO（schema / preview 的 stdout 会带出），同时打 stderr。"""
    LAST_LOAD_INFO.setdefault(kind, []).append(msg)
    print(f'[data_import] {msg}', file=sys.stderr)


_KV_PAIR_SEPS = (';', '|', '\t', '&')
_KV_SEPS = (',', ':', '=', '：')


def _detect_kv_lines(lines: list):
    """每行是"键,值;键,值;…"的键值对文本（如 `id,0;ARSON,3;ASSAULT,183;`）：
    当 CSV 读会变成"1 列 + 第一行当表头"，必须先识别。

    条件（取前 50 个非空行）：≥90% 的行能按某个"对分隔符"切成 ≥2 段、每段恰含一个
    键值分隔符；键大多不是数字（排除"12,5;3,4"这种欧式小数的分号 CSV）；
    第一行的键在 ≥80% 的行里重复出现。返回 (pair_sep, kv_sep) 或 None。"""
    sample = [ln.strip() for ln in lines[:200] if ln.strip()][:50]
    if len(sample) < 2:
        return None
    for ps in _KV_PAIR_SEPS:
        for ks in _KV_SEPS:
            ok, keysets = 0, []
            for ln in sample:
                parts = [x for x in ln.strip(ps).split(ps) if x.strip()]
                if len(parts) < 2 or any(x.count(ks) != 1 for x in parts):
                    continue
                ok += 1
                keysets.append([x.split(ks, 1)[0].strip() for x in parts])
            if ok / len(sample) < 0.9:
                continue
            keys = [k for ks_ in keysets for k in ks_]
            if not keys or sum(1 for k in keys if parse_money(k) is None) / len(keys) < 0.8:
                continue
            first = set(keysets[0])
            if sum(1 for ks_ in keysets if first & set(ks_)) / len(keysets) < 0.8:
                continue
            return ps, ks
    return None


def _parse_kv_lines(lines: list, ps: str, ks: str, limit: int = None) -> list:
    """键值对行 → 宽表记录：列 = 所有行键的并集（按首现顺序），某行缺的键留空。
    各行键不一致 / 有行解析失败时写进 LAST_LOAD_INFO['warnings']。"""
    rows, bad, dup_rows = [], 0, 0
    order = {}
    for ln in lines:
        ln = ln.strip()
        if not ln:
            continue
        parts = [x for x in ln.strip(ps).split(ps) if x.strip()]
        r = {}
        okline = True
        for x in parts:
            if ks not in x:
                okline = False
                continue
            k, v = x.split(ks, 1)
            k = k.strip()
            if k in r:
                dup_rows += 1
            r[k] = v.strip()
            order.setdefault(k, len(order))
        if not r:
            bad += 1
            continue
        if not okline:
            bad += 1
        rows.append(r)
        if limit is not None and len(rows) >= limit:
            break
    keys = sorted(order, key=order.get)
    present = {k: sum(1 for r in rows if k in r) for k in keys}
    partial = {k: c for k, c in present.items() if c < len(rows)}
    info = {'kind': 'kv_lines', 'pair_sep': ps, 'kv_sep': ks, 'n_keys': len(keys),
            'keys_consistent': not partial,
            'detail': f'每行是"键{ks}值{ps}键{ks}值{ps}…"的键值对文本，已按键展开成宽表'
                      f'（{len(keys)} 列 = 各行键的并集）'}
    if partial:
        info['keys_partial'] = partial
    LAST_LOAD_INFO['source_format'] = info
    print(f"[data_import] {info['detail']}", file=sys.stderr)
    if partial:
        _note('warnings', f'各行的键不一致：{len(partial)} 个键只在部分行出现'
                          f'（{dict(list(partial.items())[:5])}，共 {len(rows)} 行），缺的格留空')
    if bad:
        _note('warnings', f'{bad} 行有不含"{ks}"的片段，已跳过这些片段')
    if dup_rows:
        _note('warnings', f'{dup_rows} 处同一行里键重复，取最后一个值')
    return [{k: r.get(k, '') for k in keys} for r in rows]


def _sniff_delimiter(lines: list, ext: str) -> str:
    """分隔符：.csv 默认逗号；只有逗号切不出"表头与数据行列数一致"的表、而分号 / 制表符 / 竖线
    能稳定切出时才换（欧式 CSV 用分号，因为逗号是小数点：`01.01.2023;Lisboa;88.715,62 €`
    按逗号切每行 3 段、表头 1 段）。.tsv / .txt 依次试 制表符 , ; |。
    "稳定" = ≥2 列、≥80% 行字段数相同、第一行（表头）字段数也是这个数。"""
    import csv
    import io
    head = ''.join(lines[:50])

    def ok(d):
        rows = [r for r in csv.reader(io.StringIO(head), delimiter=d) if r]
        if not rows:
            return False
        cnts = [len(r) for r in rows]
        modal = max(set(cnts), key=cnts.count)
        return modal >= 2 and cnts.count(modal) / len(cnts) >= 0.8 and cnts[0] == modal

    order = (',', ';', '\t', '|') if ext == 'csv' else ('\t', ',', ';', '|')
    for d in order:
        if ok(d):
            return d
    return ',' if ext == 'csv' else '\t'


_DELIM_NAME = {',': '逗号', ';': '分号', '\t': '制表符', '|': '竖线'}


def _records_from_lines(lines: list, delimiter: str = ',', limit: int = None) -> list:
    """CSV 文本行 → list[dict]：自动跳过表头前的说明行，丢弃全空行（导出文件的页脚）。"""
    import csv
    import io
    import itertools
    start = _detect_header_index(lines, delimiter)
    if start:
        print(f'[data_import] 跳过 {start} 行表头前的说明文字（账单导出格式）',
              file=sys.stderr)
    reader = csv.DictReader(io.StringIO(''.join(lines[start:])),
                            delimiter=delimiter)
    it = reader if limit is None else itertools.islice(reader, limit * 2)
    rows = []
    for r in it:
        # None 键 = 该行字段数超过表头；页脚统计行（"共 N 笔记录" / 分隔线）
        # 只有 1 个非空格，非空比例 <30% 的行视为非数据行丢弃
        r = {k: v for k, v in r.items() if k is not None}
        nonempty = sum(1 for v in r.values() if v is not None and str(v).strip())
        if r and nonempty / len(r) >= 0.3:
            rows.append(r)
        if limit is not None and len(rows) >= limit:
            break
    return rows


def _check_single_column(rows: list):
    """兜底：只读出 1 列，但列名 / 取值里明显含分隔符——格式没认出来，不能静默往下走。"""
    if not rows or len(rows[0]) != 1:
        return
    name = next(iter(rows[0]))
    vals = [str(r.get(name, '')) for r in rows[:200]]
    for d in (',', ';', '\t', '|', ':', '='):
        if d in str(name) or (vals and sum(1 for v in vals if d in v) / len(vals) >= 0.5):
            _note('warnings', f'只读出 1 列（列名 "{str(name)[:60]}"），但列名 / 取值里含'
                              f'{_DELIM_NAME.get(d, repr(d))}：文件格式很可能没被正确识别'
                              '（分隔符不对，或每行是"键,值;键,值"这类非表格文本）。'
                              '不要在这个结果上分析：先看原文前几行，写个小脚本转成标准 CSV '
                              '（一行一条记录、逗号分隔、第一行是列名）再导入')
            return


def _read_text_table(filepath: str, encodings: list, ext: str, limit: int = None) -> list:
    """文本表格（csv / tsv / txt …）统一入口：键值对行 → 宽表；否则嗅探分隔符按 CSV 读。"""
    lines = _read_lines(filepath, encodings)
    kv = _detect_kv_lines(lines)
    if kv:
        return _parse_kv_lines(lines, kv[0], kv[1], limit)
    delim = _sniff_delimiter(lines, ext)
    default = ',' if ext == 'csv' else '\t'
    if delim != default:
        LAST_LOAD_INFO['source_format'] = {
            'kind': 'delimited', 'delimiter': delim,
            'detail': f'按{_DELIM_NAME.get(delim, repr(delim))}分隔读取'
                      f'（.{ext} 默认是{_DELIM_NAME[default]}）'}
        print(f'[data_import] 按{_DELIM_NAME.get(delim, repr(delim))}分隔读取', file=sys.stderr)
    rows = _records_from_lines(lines, delim, limit)
    _check_single_column(rows)
    return rows


def _flatten_record(obj: dict, prefix: str = '') -> dict:
    """嵌套 dict 按点路径展开为扁平列（evaluation.anchor）；list 序列化为 JSON 字符串。"""
    out = {}
    for k, v in obj.items():
        key = f'{prefix}{k}'
        if isinstance(v, dict):
            out.update(_flatten_record(v, f'{key}.'))
        elif isinstance(v, list):
            out[key] = json.dumps(v, ensure_ascii=False)
        else:
            out[key] = v
    return out


def _find_records_array(obj: dict) -> tuple:
    """顶层是 dict 时，探测其中最大的 list-of-dicts 字段作为记录数组。

    返回 (记录数组, 字段名)；找不到返回 (None, None)。
    """
    best, best_key = None, None
    for k, v in obj.items():
        if (isinstance(v, list) and v
                and all(isinstance(x, dict) for x in v[:20])
                and (best is None or len(v) > len(best))):
            best, best_key = v, k
    return best, best_key


def _normalize_json_records(data, filepath: str) -> list:
    """把 json/jsonl 解析结果统一为扁平 list[dict]（值转字符串，与 CSV 路径一致）。"""
    if isinstance(data, dict):
        records, key = _find_records_array(data)
        if records is None:
            # 库函数抛 ValueError 而非 sys.exit：SystemExit 不继承 Exception，
            # 会直接杀死导入方的自定义脚本且 try/except Exception 捕不到
            raise ValueError(f'[data_import] {filepath} 顶层 dict 中未找到记录数组'
                             f'（需要某个字段是对象数组）')
        print(f'[data_import] 检测到记录数组字段: "{key}"（{len(records)} 条），'
              f'顶层其余字段作为元信息忽略', file=sys.stderr)
        data = records
    if not isinstance(data, list):
        raise ValueError(f'[data_import] {filepath} 不是记录数组形态')
    flat = [_flatten_record(r) if isinstance(r, dict) else {'value': r}
            for r in data]
    _derive_list_cols(flat)
    # 统一为字符串值（None → ''），与 CSV/pandas 路径行为一致
    return [{k: ('' if v is None else str(v)) for k, v in r.items()}
            for r in flat]


# 对象数组字段（[{"nif": "501…", "description": "Município de X"}, …]）里的 ID / 名称键
_LIST_ID_KEYS = ('nif', 'nipc', 'vat', 'tax_id', 'taxid', 'tin', 'ein', 'cnpj', 'cpf', 'uscc',
                 'code', 'id')
_LIST_NAME_KEYS = ('description', 'name', 'nome', 'designation', 'designacao', 'title', 'label')
# 派生出来的 ID 列：取值是数字也按文本处理（税号不是指标，不进统计 / 相关）
_DERIVED_ID_COLS = set()


def _derive_list_cols(flat: list):
    """对象数组字段展开成派生列（原列保留）：
    - <列>.<ID 键>：数组里各对象的 ID（税号 / 编码），多个用 "; " 连接——实体按 ID 分组、去重靠它；
    - <列>.<名称键>：对应的名称，同样连接；
    - <列>.n：数组长度（投标人数、参与方数），空数组 [] 记为空值而不是 0——[] 表示"没有记录"。
    展开信息写进 LAST_LOAD_INFO['derived_columns']。"""
    if not flat:
        return
    cols = list(dict.fromkeys(k for r in flat for k in r))
    derived = []
    for col in cols:
        raw = [r.get(col) for r in flat]
        filled = [v for v in raw if v is not None and str(v).strip() != '']
        if not filled:
            continue
        parsed = {}
        for i, v in enumerate(raw):
            if isinstance(v, str) and v.startswith('['):
                try:
                    lst = json.loads(v)
                except ValueError:
                    continue
                if isinstance(lst, list):
                    parsed[i] = lst
        if len(parsed) < len(filled) * 0.9:
            continue
        items = [it for lst in parsed.values() for it in lst]
        if not items or not all(isinstance(it, dict) for it in items[:200]):
            continue
        key_cnt = {}
        for it in items:
            for k in it:
                key_cnt[str(k).lower()] = key_cnt.get(str(k).lower(), 0) + 1
        orig = {str(k).lower(): k for it in items[:200] for k in it}
        id_key = next((orig[k] for k in _LIST_ID_KEYS if key_cnt.get(k, 0) >= len(items) * 0.9), None)
        name_key = next((orig[k] for k in _LIST_NAME_KEYS if key_cnt.get(k, 0) >= len(items) * 0.9), None)
        multi = sum(1 for lst in parsed.values() if len(lst) >= 2)
        add_n = multi >= len(parsed) * 0.05
        if not (id_key or name_key or add_n):
            continue
        info = {'from': col}
        for key, tag in ((id_key, 'id_col'), (name_key, 'name_col')):
            if key and f'{col}.{key}' not in cols:
                info[tag] = f'{col}.{key}'
        if add_n and f'{col}.n' not in cols:
            info['n_col'] = f'{col}.n'
        for i, r in enumerate(flat):
            lst = parsed.get(i)
            for key, tag in ((id_key, 'id_col'), (name_key, 'name_col')):
                if tag in info:
                    vs = [str(it.get(key)).strip() for it in (lst or [])
                          if isinstance(it, dict) and it.get(key) not in (None, '')]
                    # ID 排序：联合体 "A; B" 与 "B; A" 是同一组合
                    r[info[tag]] = '; '.join(sorted(vs) if tag == 'id_col' else vs)
            if 'n_col' in info:
                r[info['n_col']] = str(len(lst)) if lst else ''
        if 'id_col' in info:
            _DERIVED_ID_COLS.add(info['id_col'])
        info['n_empty_lists'] = sum(1 for lst in parsed.values() if not lst)
        derived.append(info)
    if derived:
        LAST_LOAD_INFO['derived_columns'] = derived


def load_data(filepath: str, encoding: str = 'utf-8', sample: int = None,
              normalize: bool = False) -> list:
    """
    将 CSV / Excel / JSON / JSONL / TSV 文件加载为对象数组 list[dict]。

    参数：
      filepath  - 文件路径（支持 .csv / .xlsx / .xls / .json / .jsonl / .tsv）
      encoding  - 文件编码，默认 utf-8；GBK 编码文件传 'gbk'
      sample    - 超过此行数时均匀抽样，None 表示不抽样
      normalize - True 时把欧式数字（184.036,98 €）、dd-mm-yyyy 等日期转成
                  纯数字 / ISO 日期（与 schema 落盘的 normalized_file 一致）

    返回：list[dict]，每行为一个字典，键为列名，值均为字符串。
    嵌套 JSON 记录按点路径展开为扁平列（如 evaluation.anchor）；
    .json 顶层为 dict 时自动探测记录数组字段（如 {"scores": [...]}）。
    """
    rows = _load_raw(filepath, encoding, sample)
    if normalize:
        rows, plan = normalize_records(rows)
        if plan:
            LAST_LOAD_INFO['normalized'] = plan
    return rows


def _load_raw(filepath: str, encoding: str, sample) -> list:
    ext = filepath.rsplit('.', 1)[-1].lower() if '.' in os.path.basename(filepath) else ''
    LAST_LOAD_INFO.clear()
    # 默认编码升级为 utf-8-sig：无 BOM 时与 utf-8 等价，有 BOM 时剥掉 ﻿，
    # 避免首列列名带不可见 BOM、与 data_analyze（默认 utf-8-sig）看到的列名不一致
    if encoding == 'utf-8':
        encoding = 'utf-8-sig'

    if ext == 'jsonl':
        rows, bad = [], 0
        with open(filepath, encoding=encoding, errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    bad += 1
        if bad:
            print(f'[data_import] 跳过 {bad} 行无法解析的 JSONL', file=sys.stderr)
        rows = _normalize_json_records(rows, filepath)
        return _sample_rows(rows, sample)

    if ext == 'json':
        with open(filepath, encoding=encoding, errors='replace') as f:
            try:
                data = json.load(f)
            except json.JSONDecodeError as e:
                raise ValueError(f'[data_import] JSON 解析失败: {e}')
        rows = _normalize_json_records(data, filepath)
        return _sample_rows(rows, sample)

    if ext not in ('xlsx', 'xls', 'xlsm'):
        # csv / tsv / txt 等文本：依次尝试多种编码（支付宝账单是 GBK），自动跳过表头前
        # 说明行；识别"键,值;键,值"的键值对行；嗅探分隔符（欧式分号 CSV、逗号分隔的 .txt）
        rows = _read_text_table(filepath, [encoding, 'utf-8-sig', 'gbk'], ext)
        return _sample_rows(rows, sample)

    # Excel 需要 pandas
    try:
        import pandas as pd
    except ImportError:
        raise ValueError('[data_import] pandas 未安装，'
                         '请运行: pip install pandas openpyxl')

    try:
        df = pd.read_excel(filepath)
    except Exception as e:
        raise ValueError(f'[data_import] 文件读取失败: {e}')

    LAST_LOAD_INFO['total_rows'] = len(df)
    if sample and len(df) > sample:
        df = df.sample(sample, random_state=42).sort_index()
        LAST_LOAD_INFO['sampled'] = True
        LAST_LOAD_INFO['returned_rows'] = len(df)
        print(f'[data_import] 已随机抽样 {len(df)}/'
              f'{LAST_LOAD_INFO["total_rows"]} 行', file=sys.stderr)

    return df.fillna('').astype(str).to_dict('records')


def load_head(filepath: str, n: int, encoding: str = 'utf-8') -> list:
    """流式读取前 n 行（CSV/TSV/JSONL），避免 preview 为看 5 行把几 GB 文件全量载入。
    其余格式（Excel/JSON 顶层数组）回退 load_data 全量读取。"""
    if encoding == 'utf-8':
        encoding = 'utf-8-sig'
    ext = filepath.rsplit('.', 1)[-1].lower() if '.' in os.path.basename(filepath) else ''
    LAST_LOAD_INFO.clear()
    if ext == 'jsonl':
        rows = []
        with open(filepath, encoding=encoding, errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
                if len(rows) >= n:
                    break
        return _normalize_json_records(rows, filepath)
    if ext not in ('json', 'xlsx', 'xls', 'xlsm'):
        return _read_text_table(filepath, [encoding, 'utf-8-sig', 'gbk'], ext, limit=n)
    return load_data(filepath, encoding=encoding)[:n]


_PLAIN_NUM = _re.compile(r'^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$')


def get_schema(records: list) -> dict:
    """
    快速推断数据列的类型与基础统计（纯标准库，无需 pandas）。

    返回：
      {
        'total_rows': int,
        'columns': [
          {
            'name': str, 'type': 'numeric' | 'text',
            'non_null': int, 'null_rate': float,
            # numeric 列额外字段: 'min', 'max', 'mean', 'unique'；不是 float() 能直接读的
            #   写法时还有 'parse'（decimal_comma 欧式 / money 千分位货币）、'number_format'、
            #   'decimal'、'currency'
            # text 列额外字段:    'unique', 'sample'（前 5 个唯一值）；日期列带
            #   'date_format'（{'format': dmy|mdy|ymd|…, 'pattern': 'dd-mm-yyyy', …}）
          }, ...
        ]
      }
    """
    if not records:
        return {'total_rows': 0, 'columns': []}

    n = len(records)
    columns = []

    # 列集取全部记录键的并集（保持首现顺序）：只看首条记录会让
    # 异构 JSONL（评测数据常见）的后续列完全不可见，且与
    # data_analyze 走 DataFrame 的并集行为不一致
    col_names = []
    seen = set()
    for r in records:
        for k in r.keys():
            if k not in seen:
                seen.add(k)
                col_names.append(k)

    for col in col_names:
        raw_vals = [r.get(col) for r in records]
        non_null = [v for v in raw_vals if v is not None and str(v).strip() != '']
        null_rate = round((n - len(non_null)) / n, 4) if n else 0

        # 列级数字写法：欧式（184.036,98 € / 12,5）要整列一起判，"350.000"单看分不清
        style = number_style(non_null[:5000]) if non_null else {'decimal': '.'}
        dec = style['decimal']
        nums = []
        plain = 0
        for v in non_null:
            # parse_money 覆盖纯数字、千分位、欧式小数逗号、前后缀货币符号、括号负数、
            # 万/亿单位；字面量 NaN/inf 不匹配金额正则，自然被排除（否则整列统计变 NaN）
            f = parse_money(v, dec)
            if f is not None:
                nums.append(f)
                if _PLAIN_NUM.match(str(v).strip()):
                    plain += 1

        if len(nums) >= len(non_null) * 0.8 and nums and col not in _DERIVED_ID_COLS:
            col_info = {
                'name': col,
                'type': 'numeric',
                'non_null': len(non_null),
                'null_rate': null_rate,
                'min': round(min(nums), 4),
                'max': round(max(nums), 4),
                'mean': round(sum(nums) / len(nums), 4),
                'unique': len(set(nums)),
            }
            if plain < len(nums):
                # 不是 float() 能直接读的写法：写明按哪种规则解析的，下游用 normalized 文件
                ex = next((str(v) for v in non_null if not _PLAIN_NUM.match(str(v).strip())
                           and parse_money(v, dec) is not None), None)
                if dec == ',':
                    col_info['parse'] = 'decimal_comma'
                    desc = "欧式数字：'.' 或空格是千分位、',' 是小数点"
                else:
                    col_info['parse'] = 'money'
                    desc = '带千分位 / 货币符号 / 单位的金额'
                if ex is not None:
                    desc += f"（'{ex}' → {_fmt_num(parse_money(ex, dec))}）"
                col_info['number_format'] = desc
                col_info['decimal'] = dec
                if style.get('currency'):
                    col_info['currency'] = style['currency']
                if style.get('mixed'):
                    col_info['number_format_mixed'] = (
                        f"同一列里欧式 {style['eu']} 个、美式 {style['us']} 个写法并存，按多数"
                        f"（小数点 '{dec}'）解析，少数派可能被读错，核对一下")
            columns.append(col_info)
        else:
            unique_vals = list(dict.fromkeys(str(v) for v in non_null))
            col_info = {
                'name': col,
                'type': 'text',
                'non_null': len(non_null),
                'null_rate': null_rate,
                'unique': len(unique_vals),
                'sample': unique_vals[:5],
            }
            df_ = date_format(non_null)
            if df_:
                col_info['date_format'] = df_
            columns.append(col_info)

    return {'total_rows': n, 'columns': columns}


# ─── 标准化（欧式数字 / 非 ISO 日期 → 下游脚本能直接读的写法） ─────────────

def normalize_plan(schema: dict) -> list:
    """哪些列需要转写：numeric 列里 float() 读不了的写法（欧式小数逗号、千分位、货币符号），
    以及 dd-mm-yyyy / mm-dd-yyyy / 点分隔 / 带时间的点分隔日期列。
    下游脚本（data_timeseries.parse_date 把 dd-mm-yyyy 当 mm-dd、pandas 不认 184.036,98 €）
    读原文件会读错，所以 schema 把转写结果落一个 normalized CSV 给后续步骤用。"""
    plan = []
    for c in schema.get('columns', []):
        if c['type'] == 'numeric' and c.get('parse'):
            plan.append({'column': c['name'], 'kind': 'number', 'decimal': c.get('decimal', '.'),
                         'from': c.get('number_format', c['parse']), 'to': '纯数字（小数点 .，无千分位 / 货币符号）'})
        fmt = c.get('date_format')
        if c['type'] == 'text' and fmt and (fmt['format'] in ('dmy', 'mdy') or fmt.get('sep') == '.'):
            item = {'column': c['name'], 'kind': 'date', 'format': fmt['format'],
                    'from': fmt['pattern'], 'to': 'yyyy-mm-dd' if fmt['format'] != 'ym' else 'yyyy-mm'}
            if fmt.get('ambiguous'):
                item['ambiguous'] = True
            plan.append(item)
    return plan


def _fmt_num(f: float) -> str:
    return str(int(f)) if f == int(f) and abs(f) < 1e15 else format(f, '.15g')


def apply_normalize(records: list, plan: list) -> list:
    """按 normalize_plan 转写，返回新记录（不改原记录）；转不了的格保留原文。"""
    if not plan:
        return records
    out = []
    for r in records:
        r2 = dict(r)
        for p in plan:
            v = r2.get(p['column'])
            if v is None or str(v).strip() == '':
                continue
            if p['kind'] == 'number':
                f = parse_money(v, p['decimal'])
                if f is not None:
                    r2[p['column']] = _fmt_num(f)
            else:
                r2[p['column']] = date_to_iso(v, p['format'])
        out.append(r2)
    return out


def normalize_records(records: list, schema: dict = None):
    """records → (转写后的 records, plan)。自定义脚本里也可直接用：
    `recs, plan = normalize_records(load_data(path))`。"""
    schema = schema or get_schema(records)
    plan = normalize_plan(schema)
    return apply_normalize(records, plan), plan


# ─── 数据质量 ──────────────────────────────────

_PLACEHOLDER_TEXT = {'n/a', 'na', 'null', 'none', 'nan', 'nil', 'tbd', 'test',
                     'xxx', '-', '--', '/', '?', '未知', '无', '暂无', '待定',
                     '待补充', '测试', '空', '缺失'}
_PLACEHOLDER_NUM = {-999.0, -9999.0, 99999.0, 999999.0, 9999999.0, 99999999.0}
_ID_WORDS = ['id', '编号', '单号', '订单号', '流水号', '工号', 'no.', '_no', 'code']


_START_WORDS = ['start', 'begin', 'from', 'open', 'created', 'hire', 'onboard',
                '开始', '起始', '入职', '下单', '创建', '生效']
_END_WORDS = ['end', 'finish', 'close', 'until', 'resolved', 'complet', 'expire',
              'termination', 'resign', '结束', '截止', '离职', '完成', '关闭', '到期', '失效']
_CATEGORY_WORDS = ['type', 'status', 'category', 'class', 'level', 'tier', 'segment',
                   '类型', '状态', '类别', '分类', '等级', '级别', '渠道']
_DONE_WORDS = ['完成', '已完成', '结束', '关闭', '已关闭', 'done', 'completed',
               'complete', 'closed', 'finished', 'resolved']


# 变化率类列名：涨跌幅 / 增速 / 同比环比 / 偏离 / 收益率，可正可负、可超 100%
_CHANGE_NAME_RE = _re.compile(
    r'(chg|change|delta|diff|growth|grow|increase|decrease|var(iation|iance)?\b|_vs_|\bvs\b|'
    r'yoy|mom|qoq|wow|return|deviation|overrun|premium|uplift|lift|'
    r'涨|跌|增|降|变化|变动|同比|环比|偏离|差|收益|溢价|折价|超支|超额)', _re.I)


def _quality_extra(records: list, schema: dict, date_cols: list, add, parse_date):
    """补充质量检查：尾数堆积、跨列矛盾、基数与列名不符。只报问题，不改数据。"""
    import re as _r
    n = len(records)
    rate_re = _r.compile(r'(rate|ratio|pct|percent|率|占比|比例|百分比)', _r.I)
    meta = {c['name']: c for c in schema['columns']}

    for c in schema['columns']:
        name = c['name']
        low = str(name).lower()
        non_null = [r.get(name) for r in records
                    if r.get(name) is not None and str(r.get(name)).strip() != '']
        if not non_null:
            continue
        # 比 _ID_WORDS 严格：子串 'id' 会命中 paid / valid / width
        is_id = bool(_r.search(r'(^id$|[_\s]id$|^id[_\s]|编号|单号|订单号|流水号|工号|[_\s]no$|code$)',
                               low))
        # 尾数堆积：整数取值里以 0 / 5 结尾的比例远超随机的 20%
        if c['type'] == 'numeric' and not is_id and name not in date_cols \
                and not is_year_col(name, non_null[:200]):
            nums = [f for f in (parse_money(v, c.get('decimal')) for v in non_null) if f is not None]
            ints = [abs(f) for f in nums if f == int(f) and abs(f) >= 10]
            if len(ints) >= 50 and len(set(ints)) > 10 and len(ints) / len(nums) >= 0.5:
                m5 = sum(1 for f in ints if f % 5 == 0) / len(ints)
                m10 = sum(1 for f in ints if f % 10 == 0) / len(ints)
                if m5 >= 0.6 and m10 >= 0.4:
                    add('round_number', name, int(m5 * len(ints)),
                        f'{m5:.0%} 的整数值以 0 或 5 结尾（随机约 20%），'
                        '疑似估算 / 凑整而非实测，精细比较（如小幅差异）要谨慎')
        # 比率列越界：只查"占比 / 完成率"这类有界比率。变化率（涨幅、增速、同比、
        # 偏离基准 %）本来就可正可负、可超 100，列名像变化率或负值不是零星几个时不查
        if (c['type'] == 'numeric' and rate_re.search(str(name))
                and not _CHANGE_NAME_RE.search(str(name))):
            nums = [f for f in (parse_money(v, c.get('decimal')) for v in non_null)
                    if f is not None]
            neg_share = sum(1 for f in nums if f < 0) / len(nums) if nums else 0
            if nums and neg_share < 0.05:
                # 九成取值 ≤1 视为 0~1 口径，否则视为 0~100
                top = 1 if sorted(nums)[int(len(nums) * 0.9)] <= 1 else 100
                bad = [f for f in nums if f < 0 or f > top]
                if bad:
                    add('cross_column', name, len(bad),
                        f'比率列有 {len(bad)} 个值超出 0~{top} 的合理范围'
                        '（若是涨跌幅 / 增速这类变化率可忽略）', bad)
        # 基数与列名不符（numeric 列也有 unique：整数 id 列在 schema 里是 numeric）
        uniq = c.get('unique')
        if uniq is None:
            uniq = len({str(v).strip() for v in non_null})
        if n >= 200 and is_id and uniq <= 100 and uniq / len(non_null) < 0.1:
            add('cardinality', name, uniq,
                f'列名像 ID，却只有 {uniq} 个不同取值（共 {len(non_null)} 行），'
                '可能是分组编码或被截断 / 默认值填充，不能当唯一键用')
        if (c['type'] == 'text' and not is_id and uniq > 50
                and uniq / len(non_null) > 0.5
                and any(w in low for w in _CATEGORY_WORDS)):
            add('cardinality', name, uniq,
                f'列名像分类字段，却有 {uniq} 个不同取值，'
                '可能混入了自由文本 / 编号，直接分组会得到大量单行分组')

    # 起止日期颠倒
    starts = [d for d in date_cols if any(w in str(d).lower() for w in _START_WORDS)]
    ends = [d for d in date_cols if any(w in str(d).lower() for w in _END_WORDS)]
    for sc in starts:
        for ec in ends:
            if sc == ec:
                continue
            bad = []
            for r in records:
                a, b = parse_date(r.get(sc), sc), parse_date(r.get(ec), ec)
                if a and b and b < a:
                    bad.append(f'{r.get(sc)} → {r.get(ec)}')
            if bad:
                add('cross_column', f'{sc} / {ec}', len(bad),
                    f'{len(bad)} 行 {ec} 早于 {sc}（结束早于开始）', bad)
    # 状态已完成但完成时间为空
    status_cols = [c['name'] for c in schema['columns'] if c['type'] == 'text'
                   and any(w in str(c['name']).lower() for w in ('status', 'state', '状态'))]
    for st in status_cols:
        for ec in ends:
            miss = 0
            for r in records:
                sv = str(r.get(st, '')).strip().lower()
                if sv in _DONE_WORDS and not str(r.get(ec, '') or '').strip():
                    miss += 1
            if miss:
                add('cross_column', f'{st} / {ec}', miss,
                    f'{miss} 行 {st} 为已完成，但 {ec} 为空')


# 计数类列名 / 分母类列名（分母缺失提示用）
_COUNT_NAME_RE = _re.compile(
    r'(count|cnt|^n_|_n$|\bnum\b|events|cases|incidents|数量|件数|次数|起数|人数|笔数|个数|[件次起]$)',
    _re.I)
_DENOM_NAME_RE = _re.compile(
    r'(population|\bpop\b|人口|area|面积|\bbase\b|denominator|exposure|户数|人数|gdp|营收|revenue|'
    r'households|employees|员工数|用户数|客户数|规模|\bsize\b|km2|sq_?km|平方|常住)', _re.I)
_RATE_NAME_RE = _re.compile(r'(rate|ratio|pct|percent|share|率|占比|比例|百分比)', _re.I)


def _exposure_check(records: list, schema: dict, date_cols: list, add):
    """分母缺失：全表只有计数（非负整数为主，或列名含 count / 件 / 次 / 起），
    没有人口 / 面积 / 户数这类暴露量列。门店 × 品类销量、区域 × 事件计数的宽表是典型——计数高的实体
    不等于率高，报告不能写"率"。只在有可比较的实体维度（文本列 / id 列）时提示，
    单条时间序列不算。"""
    measures, counts, denoms = [], [], []
    has_dim = False
    for c in schema['columns']:
        name = c['name']
        low = str(name).lower()
        non_null = [r.get(name) for r in records
                    if r.get(name) is not None and str(r.get(name)).strip() != '']
        if not non_null or name in date_cols:
            continue
        if c['type'] == 'text':
            if c.get('unique', 0) >= 2:
                has_dim = True
            continue
        vals = non_null[:2000]
        # 列名是时间（面板宽表的 2015 / 2016 列）或取值是年份的列不是计数
        if is_year_col(name, vals) or _TIME_NAME_RE.search(str(name).strip()):
            continue
        if is_id_col(name, vals):
            has_dim = True
            continue
        if _DENOM_NAME_RE.search(low):
            denoms.append(name)
            continue
        if _RATE_NAME_RE.search(low) or _name_hits([name], _SCENE_WORDS['amount'] + _SCENE_WORDS['salary']):
            measures.append(name)
            continue
        measures.append(name)
        nums = [f for f in (parse_money(v, c.get('decimal')) for v in non_null) if f is not None]
        ints = sum(1 for f in nums if f >= 0 and f == int(f))
        if _COUNT_NAME_RE.search(low) or (nums and ints / len(nums) >= 0.95
                                          and len(set(nums)) > 1):
            counts.append(name)
    if not has_dim or denoms or not counts or len(counts) < len(measures):
        return
    add('exposure_missing', counts[0] if len(counts) == 1 else ', '.join(counts[:5]),
        len(counts),
        '只有计数、没有人口 / 面积等分母：计数高不等于率高，报告不能写"率"，要在局限里说明',
        severity='warn')


def get_quality(records: list, schema: dict, date_cols: list) -> dict:
    """数据质量体检：只报问题，不改数据。

    返回 {'issues': [{type, column, count, detail, examples}], 'date_range': {...}}。
    type ∈ null_rate / duplicate_rows / duplicate_key / placeholder / default_value /
           negative / future_date / format_variant / whitespace /
           partial_period / missing_period /
           round_number（尾数堆积，疑似估算） / cross_column（跨列矛盾） /
           cardinality（基数与列名不符） / exposure_missing（只有计数没有分母）。
    """
    from datetime import date as _date
    from data_timeseries import parse_date as _ts_parse, series_quality

    # 按列级日期写法解析：dd-mm-yyyy 列交给 data_timeseries.parse_date 会被当成 mm-dd
    col_fmt = {c['name']: c['date_format']['format'] for c in schema['columns']
               if c.get('date_format')}

    def parse_date(v, col=None):
        fmt = col_fmt.get(col)
        return parse_date_as(v, fmt) if fmt else _ts_parse(v)

    n = len(records)
    issues = []
    if not n:
        return {'issues': issues}

    def add(typ, col, count, detail, examples=None, severity=None):
        item = {'type': typ, 'column': col, 'count': count, 'detail': detail}
        if severity:
            item['severity'] = severity
        if examples:
            item['examples'] = list(dict.fromkeys(examples))[:3]
        issues.append(item)
        return item

    # 空值分级：>5% 提醒，>20% 警告（<80% 非空基本不可直接用）
    for c in schema['columns']:
        r = c['null_rate']
        if r > 0.05:
            level = 'alert' if r > 0.2 else 'warn'
            add('null_rate', c['name'], n - c['non_null'],
                f'空值率 {r:.0%}（{level}）')

    # 整行重复
    seen, dup = set(), 0
    for r in records:
        key = tuple(sorted((k, str(v)) for k, v in r.items()))
        if key in seen:
            dup += 1
        else:
            seen.add(key)
    if dup:
        add('duplicate_rows', None, dup, f'{dup} 行与其他行完全相同，疑似重复导入')

    for c in schema['columns']:
        name = c['name']
        vals = [r.get(name) for r in records]
        non_null = [v for v in vals if v is not None and str(v).strip() != '']
        if not non_null:
            continue
        low = str(name).lower()

        # 主键重复：ID 类列几乎唯一但有少量重复
        if (c['type'] == 'text' and any(w in low for w in _ID_WORDS)
                and 0.9 <= c['unique'] / len(non_null) < 1):
            cnt = {}
            for v in non_null:
                cnt[str(v)] = cnt.get(str(v), 0) + 1
            dups = [k for k, m in cnt.items() if m > 1]
            add('duplicate_key', name, len(non_null) - c['unique'],
                f'ID 列有 {len(dups)} 个值重复出现', dups)

        # 占位值
        ph = [v for v in non_null if str(v).strip().lower() in _PLACEHOLDER_TEXT]
        if c['type'] == 'numeric':
            nums = [parse_money(v, c.get('decimal')) for v in non_null]
            nums = [f for f in nums if f is not None]
            ph += [f for f in nums if f in _PLACEHOLDER_NUM]
            # 少量负值：列基本为正时出现负数，可能是退款 / 冲销，也可能是录入错误
            neg = [f for f in nums if f < 0]
            if neg and len(neg) / len(nums) < 0.05:
                add('negative', name, len(neg),
                    f'列以正数为主，出现 {len(neg)} 个负值', neg)
            # 单值占比过高：疑似缺省填充
            if len(nums) >= 20:
                cnt = {}
                for f in nums:
                    cnt[f] = cnt.get(f, 0) + 1
                top, m = max(cnt.items(), key=lambda kv: kv[1])
                if m / len(nums) >= 0.5 and len(cnt) > 5:
                    add('default_value', name, m,
                        f'值 {top:g} 占 {m / len(nums):.0%}，疑似缺省值填充')
        if ph:
            add('placeholder', name, len(ph),
                f'{len(ph)} 个占位值（N/A、999999 等），参与计算前应视为空值',
                list(dict.fromkeys(str(v) for v in ph)))

        if c['type'] != 'text' or name in date_cols:
            continue
        # 对象名单里的空列表：[] 可能是"没有记录"而不是 0 个（公开招标至少 1 家投标，[] 只能是没登记）——
        # 按列表长度数人数 / 参与方时当成 0 会把均值和趋势拉偏。标量列表（失败项、标签）的 [] 通常就是"没有"，不报
        lists = [str(v).strip() for v in non_null if str(v).strip().startswith('[')
                 and str(v).strip().endswith(']')]
        if len(lists) >= len(non_null) * 0.9:
            n_empty = sum(1 for v in lists if v == '[]')
            objs = [v for v in lists if v != '[]']
            if n_empty == len(non_null):
                add('empty_list', name, n_empty, '全部是空列表 []：字段没有填充，不能用于分析', severity='warn')
            elif n_empty >= len(non_null) * 0.02 and objs and \
                    sum(1 for v in objs if v.startswith('[{')) >= len(objs) * 0.9:
                big = n_empty >= len(non_null) * 0.1
                add('empty_list', name, n_empty,
                    f'{n_empty} 行（{n_empty / n:.1%}）是空列表 []：先判断 [] 是"0 个"还是"没有记录"——'
                    '业务上不可能为 0 时（公开招标至少有 1 家投标、订单至少 1 件商品）只能是没有记录。'
                    f'没有记录时按列表长度计数（投标人数、参与方数）把 [] 当缺失，只在有记录的 {len(non_null) - n_empty} 行上算，'
                    '报告写明覆盖率；派生的 <列>.n 已把 [] 记为空值（判断为 0 个时再补 0）',
                    severity='alert' if big else 'warn')
            continue
        # 首尾空格
        ws = [v for v in non_null if isinstance(v, str) and v != v.strip()]
        if ws:
            add('whitespace', name, len(ws), '值带首尾空格，分组时会被拆开',
                [repr(v) for v in ws])
        # 同一值多种写法（大小写 / 空格 / 连字符差异），只看低基数分类列
        if c['unique'] <= 100:
            groups = {}
            # 先 strip：纯空格差异已由 whitespace 报过
            for v in dict.fromkeys(str(x).strip() for x in non_null):
                k = _re.sub(r'[\s\-_]+', '', v).lower()
                groups.setdefault(k, []).append(v)
            variants = [g for g in groups.values() if len(g) > 1]
            if variants:
                add('format_variant', name, len(variants),
                    '同一取值有多种写法，分组时会被拆成多组',
                    [' / '.join(g[:3]) for g in variants])

    _quality_extra(records, schema, date_cols, add, parse_date)
    _exposure_check(records, schema, date_cols, add)

    # 日期：范围、未来日期、首末期不完整、中间缺期、dd-mm / mm-dd 歧义
    meta_cols = {c['name']: c for c in schema['columns']}
    today = _date.today()
    date_range = {}
    for dc in date_cols:
        ds = [d for d in (parse_date(r.get(dc), dc) for r in records) if d]
        if not ds:
            continue
        date_range[dc] = [min(ds).isoformat(), max(ds).isoformat()]
        dfmt = (meta_cols.get(dc) or {}).get('date_format') or {}
        if dfmt.get('format') in ('dmy', 'mdy') and (dfmt.get('ambiguous') or dfmt.get('mixed')):
            add('date_format', dc, len(ds),
                (f"日、月都 ≤12，看不出是 dd-mm 还是 mm-dd，按 {dfmt['pattern']} 解析（分隔符惯例）；"
                 '确认数据来源地区，不对就先转成 yyyy-mm-dd 再分析') if dfmt.get('ambiguous') else
                (f"同一列里 dd-mm 和 mm-dd 写法并存，按多数 {dfmt['pattern']} 解析，"
                 '少数派日期会被读错或丢弃，核对来源'), severity='warn')
        fut = [d for d in ds if d > today]
        if fut:
            add('future_date', dc, len(fut), f'{len(fut)} 个日期晚于今天',
                sorted({d.isoformat() for d in fut}))
        q = series_quality(ds, 'M', 'sum')
        for pp in q['partial_periods']:
            add('partial_period', dc, 1,
                f"{pp['period']} 只覆盖 {pp['coverage']:.0%}（数据边界 "
                f"{pp['data_edge']}），按月汇总会偏低，不能当作下滑")
        if q['n_missing_periods']:
            add('missing_period', dc, q['n_missing_periods'],
                f"首末月之间有 {q['n_missing_periods']} 个月没有任何记录",
                q['missing_periods'])
        _partial_years(dc, ds, add)

    out = {'issues': issues}
    sw = None
    if date_range:
        out['date_range'] = date_range
        sw = _sample_window(records, date_cols, date_range, parse_date)
        if sw:
            out['sample_window'] = sw
            add('sample_window', sw['column'], sw['n_in_window'], sw['hint'], severity='alert')
    # 空列表比例随时间变化：只在有记录的子集上看趋势，否则"人数下降"可能只是登记变全了
    trend_col = (sw or {}).get('widest_column') or (date_cols[0] if date_cols else None)
    if trend_col:
        for it in issues:
            if it['type'] == 'empty_list' and it['severity'] == 'alert':
                by = {}
                for r in records:
                    d = parse_date(r.get(trend_col), trend_col)
                    v = str(r.get(it['column']) or '').strip()
                    if d and v.startswith('['):
                        e = by.setdefault(d.year, [0, 0])
                        e[0] += 1
                        e[1] += v == '[]'
                share = {y: e[1] / e[0] for y, e in sorted(by.items()) if e[0] >= 30}
                if len(share) >= 3 and max(share.values()) - min(share.values()) >= 0.15:
                    it['by_year'] = {str(y): round(v, 3) for y, v in share.items()}
                    it['detail'] += (f'。空列表比例按 {trend_col} 年份从 {min(share.values()):.0%} 到 '
                                     f'{max(share.values()):.0%} 不等：按年比较数量 / 人数时只用有记录的行，'
                                     '并说明覆盖率在变')
    amt = _quality_amounts(records, schema, date_cols, add)
    if amt:
        out['amount_totals'] = amt
    return out


def _partial_years(dc: str, ds: list, add):
    """按年统计时首末年不完整（数据只到 8 月 / 从 7 月开始）：partial_period 只看月，整月齐全的
    "2022 年 1–8 月"查不出来，按年比会把 8 个月当成一整年。"""
    from datetime import date as _d
    years = sorted({d.year for d in ds})
    if len(years) < 3:
        return
    # 粒度：整数年份列（都是 1 月 1 日）没有"年内不完整"；按月的数据（都是 1 号）末期按月底算
    if all(d.day == 1 for d in ds):
        if all(d.month == 1 for d in ds):
            return
        import calendar as _cal
        ds = [_d(d.year, d.month, _cal.monthrange(d.year, d.month)[1]) if d == max(ds) else d for d in ds]
    lo, hi = min(ds), max(ds)
    n_hi = sum(1 for d in ds if d.year == hi.year)
    frac_hi = ((hi - _d(hi.year, 1, 1)).days + 1) / 365
    if frac_hi < 0.92:
        add('partial_year', dc, n_hi,
            f'{hi.year} 年只到 {hi.isoformat()}（约 {frac_hi * 12:.0f} 个月）：按年统计时 {hi.year} 年偏低，'
            f'不能和整年直接比（"{hi.year} 年回落 X%"是错的）；要比就用各年同期（1 月至 {hi.month} 月）或标明'
            f'"{hi.year} 年截至 {hi.month} 月"、不进同比 / 降幅计算', severity='alert')['year'] = hi.year
    n_lo = sum(1 for d in ds if d.year == lo.year)
    frac_lo = ((_d(lo.year, 12, 31) - lo).days + 1) / 365
    if frac_lo < 0.92:
        add('partial_year', dc, n_lo,
            f'{lo.year} 年从 {lo.isoformat()} 才开始（约 {frac_lo * 12:.0f} 个月）：按年统计时 {lo.year} 年偏低，'
            '不能当作整年的起点做增长 / 降幅比较', severity='warn')['year'] = lo.year


_AMOUNT_NAME_RE = _re.compile(
    r'(price|amount|value|valor|preco|preço|cost|budget|fee|total|paid|payment|revenue|sales|gmv|'
    r'金额|价|费|款|额|预算|成本|收入|支出)', _re.I)
_GROUP_KEY_RE = _re.compile(
    r'(id$|_id|\.id|code|number|numero|número|\bno\b|procedure|procedimento|announcement|anuncio|anúncio|'
    r'tender|lot|batch|project|编号|批次|项目|招标|公告|标段)', _re.I)


def _fmt_amt(v: float) -> str:
    a = abs(v)
    if a >= 1e8:
        return f'{v / 1e8:.2f} 亿'
    if a >= 1e4:
        return f'{v / 1e4:.1f} 万'
    return f'{v:,.0f}'


def _quality_amounts(records: list, schema: dict, date_cols: list, add) -> dict:
    """金额列之间的口径陷阱，返回 {列: {raw, clean, ...}}（report_check 用 clean 的最大值做"合计上限"）。
    - shared_value：一个整批金额挂在同一编号的每一行上（多标段招标共用的预算）→ 逐行求和重复计算、逐行比价不可比；
    - magnitude_error：两列本该同量级（结算价 ≈ 合同价），少数行差 10ⁿ 倍 → 小数点 / 千分位丢失的录入错误。"""
    n = len(records)
    if n < 30:
        return {}
    meta = {c['name']: c for c in schema['columns']}
    amount = []
    for c in schema['columns']:
        nm = c['name']
        if c['type'] != 'numeric' or nm in date_cols or nm in _DERIVED_ID_COLS:
            continue
        if is_id_col(nm, []) or _RATE_NAME_RE.search(str(nm)) or _COUNT_NAME_RE.search(str(nm)):
            continue
        if not (c.get('currency') or c.get('parse') or _AMOUNT_NAME_RE.search(str(nm))):
            continue
        amount.append(nm)
    if not amount:
        return {}
    vals = {}
    for nm in amount:
        dec = meta[nm].get('decimal')
        col = []
        for r in records:
            v = r.get(nm)
            col.append(parse_money(v, dec) if v is not None and str(v).strip() != '' else None)
        vals[nm] = col
    # 两列逐行相等（顶层字段与明细字段重复）只留第一个
    keep = []
    for nm in amount:
        dup = False
        for k in keep:
            both = [(a, b) for a, b in zip(vals[nm], vals[k]) if a is not None and b is not None]
            if both and sum(1 for a, b in both if abs(a - b) < 0.005) >= len(both) * 0.99:
                dup = True
                break
        if not dup:
            keep.append(nm)
    totals = {nm: {'raw': round(sum(v for v in vals[nm] if v is not None), 2)} for nm in keep}

    # ── 整批金额：同一编号下各行完全相同，而另一金额列各行不同
    excl = {nm: set() for nm in keep}
    key_cols = []
    for c in schema['columns']:
        nm = c['name']
        if nm in amount or nm in date_cols or not _GROUP_KEY_RE.search(str(nm)):
            continue
        col = [str(r.get(nm) or '').strip() for r in records]
        filled = [v for v in col if v]
        if len(filled) < n * 0.5:
            continue
        cnt = {}
        for v in filled:
            cnt[v] = cnt.get(v, 0) + 1
        rep = sum(m for m in cnt.values() if m > 1)
        if len(cnt) >= 10 and len(cnt) / len(filled) >= 0.3 and rep >= max(10, n * 0.01):
            key_cols.append((nm, col))
    for nm in keep:
        others = [o for o in keep if o != nm]
        best = None
        for g, col in key_cols:
            groups = {}
            for i, k in enumerate(col):
                if k and vals[nm][i] is not None:
                    groups.setdefault(k, []).append(i)
            multi = [ix for ix in groups.values() if len(ix) >= 2]
            if not multi:
                continue
            same = [ix for ix in multi if len({round(vals[nm][i], 2) for i in ix}) == 1]
            if len(same) < len(multi) * 0.8:
                continue
            rows = sum(len(ix) for ix in same)
            if rows < max(10, n * 0.01):
                continue
            # 另一金额列在这些组内各行不同：说明行是不同的合同 / 标段，不是整行重复
            if others:
                vary = sum(1 for ix in same if any(len({vals[o][i] for i in ix if vals[o][i] is not None}) >= 2
                                                   for o in others))
                if vary < len(same) * 0.5:
                    continue
            if best is None or rows > best[1]:
                best = (g, rows, same, groups)
        if best:
            g, rows, same, groups = best
            for ix in same:
                excl[nm].update(ix)
            # 按编号去重：每个编号取一次，没有编号的行照常计入
            keyed = {i for ix in groups.values() for i in ix}
            dedup = sum(ix and vals[nm][ix[0]] for ix in groups.values()) + \
                sum(v for i, v in enumerate(vals[nm]) if v is not None and i not in keyed)
            other = others[0] if others else None
            totals[nm]['clean'] = round(dedup, 2)
            totals[nm]['shared_by'] = g
            add('shared_value', nm, rows,
                f'{nm} 在同一个 {g} 下重复出现：{len(same)} 组共 {rows} 行（{rows / n:.1%}）组内 {nm} 完全相同'
                + (f'、而 {other} 各行不同' if other else '') +
                f'——{nm} 是整批（多标段 / 多合同共用）金额，不是每行自己的。逐行求和 {_fmt_amt(totals[nm]["raw"])}，'
                f'按 {g} 去重 {_fmt_amt(dedup)}；'
                + (f'逐行算 {other} 与 {nm} 的比值（折让率、完成率）在这些行上不可比：比值只用 {g} 下只有一行的记录，'
                   f'或先按 {g} 汇总 {other} 再比' if other else '求和先按编号去重'),
                severity='alert')

    # ── 量级错误：两列中位比值 ≈ 1，少数行差 8 倍以上（约 10ⁿ 倍是小数点 / 千分位丢失）
    import math as _m
    suspect = set()
    for ia, a in enumerate(keep):
        for b in keep[ia + 1:]:
            idx = [i for i in range(n) if vals[a][i] and vals[b][i] and vals[a][i] > 0 and vals[b][i] > 0
                   and i not in excl[a] and i not in excl[b]]
            if len(idx) < 30:
                continue
            rs = sorted(vals[b][i] / vals[a][i] for i in idx)
            med = rs[len(rs) // 2]
            if not 0.5 <= med <= 2:
                continue
            hi = [i for i in idx if vals[b][i] / vals[a][i] >= 8]
            lo = [i for i in idx if vals[b][i] / vals[a][i] <= 1 / 8]
            if not hi and not lo or len(hi) + len(lo) > len(idx) * 0.05:
                continue
            # 同一批错误行在别的列对上已经报过：不重复报
            if a in suspect or b in suspect:
                continue
            buckets, big, p10 = {}, 0, 0
            for i in hi + lo:
                lr = _m.log10(vals[b][i] / vals[a][i])
                k = round(lr)
                if abs(lr - k) < 0.12 and k:
                    lab = f'约 {10 ** k:g} 倍' if k > 0 else f'约 1/{10 ** -k:g}'
                    p10 += 1
                    big += abs(k) >= 2
                else:
                    lab = '8 倍以上的其他比值' if lr > 0 else '1/8 以下的其他比值'
                buckets[lab] = buckets.get(lab, 0) + 1
            # 够得上"录入错误模式"才报：≥3 行差 100 倍以上，或异常行 ≥0.5% 且多数是整 10ⁿ 倍
            n_bad = len(hi) + len(lo)
            if big < 3 and not (n_bad >= len(idx) * 0.005 and p10 >= n_bad * 0.5):
                continue
            suspect.add(b)
            for i in hi:
                excl[b].add(i)
            for i in lo:
                excl[a].add(i)
            raw_b = totals[b]['raw']
            clean_b = sum(v for i, v in enumerate(vals[b]) if v is not None and i not in excl[b])
            totals[b]['clean'] = round(clean_b, 2)
            totals[a]['clean'] = round(sum(v for i, v in enumerate(vals[a]) if v is not None and i not in excl[a]), 2)
            ex = [f'{vals[a][i]:.2f} → {vals[b][i]:.2f}' for i in hi[:3]]
            add('magnitude_error', f'{a} / {b}', len(hi) + len(lo),
                f'{b} 和 {a} 本该同量级（逐行比值中位 {med:.2f}），但 {len(hi)} 行 {b} 是 {a} 的 8 倍以上、'
                f'{len(lo)} 行不到 1/8（' + '、'.join(f'{k} {v} 行' for k, v in buckets.items()) + '）。'
                f'约 10ⁿ 倍是小数点 / 千分位丢失的录入错误：{b} 直接求和 {_fmt_amt(raw_b)}，剔除这些行后 '
                f'{_fmt_amt(clean_b)}（{a} 合计 {_fmt_amt(totals[a]["raw"])}）。对 {b} 求和、算 {b}/{a} 比值'
                '（超支、完成率、偏离）前必须剔除或修正这些行，并在数据说明写明条数；只剔除最大的一两条不够',
                ex, severity='alert')
    for nm, t in totals.items():
        t.setdefault('clean', t['raw'])
    return totals


def _sample_window(records: list, date_cols: list, date_range: dict, parse_date):
    """多个日期列时判断"记录是按哪一列筛出来的"。

    一张表有签约 / 关闭、下单 / 完成、注册 / 流失这类多个日期列时，数据往往是按其中一列的窗口导出的
    （文件名里的年份就是它）。按别的日期列看年度趋势会有右截断 / 幸存者偏差：早年只有周期长的记录
    才落进窗口、近年只有已经完成的短记录落进窗口，看起来像"规模逐年萎缩、单笔变小"。
    判定：某列的范围比最宽的日期列短 ≥ 2 年，且 ≥ 97% 的记录落在它范围的整年窗口里；
    只报告，不改数据。"""
    if len(date_cols) < 2:
        return None
    spans = {}
    for dc, (lo, hi) in date_range.items():
        try:
            y0, y1 = int(lo[:4]), int(hi[:4])
        except (ValueError, TypeError):
            continue
        spans[dc] = (y0, y1)
    if len(spans) < 2:
        return None
    widest = max(y1 - y0 for y0, y1 in spans.values())
    cands = []
    for dc, (y0, y1) in spans.items():
        if widest - (y1 - y0) < 2:
            continue
        ds = [d for d in (parse_date(r.get(dc), dc) for r in records) if d]
        if not ds:
            continue
        n_in = sum(1 for d in ds if y0 <= d.year <= y1)
        if n_in / len(records) >= 0.97:
            cands.append((y1 - y0, dc, y0, y1, n_in, len(ds)))
    if not cands:
        return None
    cands.sort()
    _, dc, y0, y1, n_in, n_ds = cands[0]
    others = [c for c in spans if c != dc and c not in dc and dc not in c]
    wide_col = max(others, key=lambda c: spans[c][1] - spans[c][0]) if others else None
    hint = (f'记录看起来是按 {dc} 的 {y0}–{y1} 年窗口筛出来的（{n_in} / {len(records)} 条落在窗口内，'
            f'而 {wide_col or "其他日期列"} 跨 {spans.get(wide_col, (y0, y1))[0]}–{spans.get(wide_col, (y0, y1))[1]} 年）。'
            f'按 {wide_col or "其他日期列"} 看年度数量 / 金额趋势会有右截断偏差：早年只有周期长（往往金额大）的记录'
            f'落进窗口、近年只有已经结束的短记录落进窗口，表现为"早年单笔大、近年数量金额断崖"——这是样本选择，'
            f'不是真实的萎缩或转型。报告：① 开头和数据说明写明样本口径（按 {dc} 收录）；'
            f'② 年度趋势优先按 {dc} 统计，按 {wide_col or "其他日期列"} 统计时只能看结构、不能读总量涨跌；'
            '③ 核对"周期（起→止天数）随起始年递减"这一截断特征并写进局限')
    return {'column': dc, 'window': [y0, y1], 'n_in_window': n_in, 'n_dated': n_ds,
            'widest_column': wide_col, 'widest_span': list(spans[wide_col]) if wide_col else None,
            'hint': hint}


# ─── 场景检测 ──────────────────────────────────

import re as _re


_SCENE_WORDS = {
    'amount': ['amount', 'gmv', 'revenue', 'sales', 'price', 'pay',
               '金额', '营收', '销售', '成交', '交易额', '支付', '收入'],
    'entity_id': ['order', 'user', 'customer', 'member', 'uid',
                  '订单', '用户', '客户', '会员'],
    'salary': ['salary', 'compensation', 'comp_', 'pay_grade',
               '薪资', '薪酬', '工资', '月薪', '年薪'],
    'hire': ['hire', 'onboard', 'entry_date', 'join_date', '入职'],
    'term': ['termination', 'resign', 'quit', 'leave_date', 'attrition',
             '离职', '离任'],
    'org': ['department', 'level', 'grade', 'title', 'employee', 'staff',
            '部门', '职级', '职位', '员工', '工号'],
    'ohlc': ['open', 'high', 'low', 'close', '开盘', '最高', '最低', '收盘'],
    # 评测场景信号（AI/模型评测为主，兼容通用评分）
    'eval_score': ['score', 'overall', 'rating', 'grade_point', 'points',
                   '得分', '评分', '分数', '总分'],
    'eval_pass': ['pass', 'passed', 'correct', 'success', 'gating', 'gate',
                  '通过', '正确', '成功', '门禁'],
    'eval_model': ['model', 'engine', 'version', 'variant', 'arm', 'system',
                   'baseline', 'treatment', '模型', '引擎', '版本'],
    'eval_case': ['case', 'task', 'question', 'prompt', 'query', 'item_id',
                  'sample', 'example', 'test', '用例', '题目', '任务', '样本'],
    'eval_rater': ['rater', 'judge', 'critic', 'annotator', 'labeler',
                   'reviewer', '评委', '标注', '评审'],
    'eval_label': ['label', 'cls', 'class', 'anchor', 'category', 'verdict',
                   'confidence', '标签', '类别', '置信', '锚点'],
    'eval_repeat': ['repeat', 'round', 'trial', 'run_id', 'attempt',
                    '重复', '轮次'],
    # 个人账单 / 支付流水信号（支付宝、微信、银行流水导出）
    'merchant': ['交易对方', '对方', '商户', '商家', '收款方', '付款方', '店铺',
                 'merchant', 'payee', 'counterparty'],
    'direction': ['收/支', '收支', '借/贷', '借贷', '收入/支出', 'direction',
                  'debit/credit'],
    'pay_method': ['支付方式', '付款方式', '收/付款方式', '收付款方式', '支付渠道',
                   'payment_method', 'pay_method', 'channel'],
    # 采购 / 对公支付信号
    # 承包方 / 中标方也是供应商（公共工程合同：contracting = 委托方，contracted = 承包方）
    'supplier': ['供应商', '供货商', '厂商', '承包', '承建', '中标', '乙方',
                 'supplier', 'vendor', 'contracted', 'contractor', 'awardee',
                 'adjudicat'],
    'purchase': ['采购', '采购单', '订单号', 'po_no', 'po_number', 'purchase',
                 '合同', '发票', '招标', '投标', '标段', 'contract', 'tender', 'procure',
                 'bidder', 'contestant'],
    'unit_price': ['单价', 'unit_price', 'unitprice', 'price_per'],
    'quantity': ['数量', 'qty', 'quantity'],
}


_YEAR_NAME = _re.compile(r'(year|^yr$|_yr$|^fy$|fiscal|年份|年度|^年$)', _re.I)


def is_year_col(name: str, values: list) -> bool:
    """整数年份列（1960、2024）：面板数据最常见的时间列，schema 里是 numeric，
    不识别就既不跑时序也会被当成指标算偏度。
    列名像年份，或取值基本连续（跨度 / 取值数 ≤ 2，排除恰好落在 1800–2100 的
    价格、编号），且全部是 1800–2100 的整数。"""
    ints = []
    for v in values:
        s = str(v).strip()
        if not s:
            continue
        m = _re.match(r'^(\d{4})(?:\.0+)?$', s)
        if not m:
            return False
        ints.append(int(m.group(1)))
    if len(ints) < 3 or not all(1800 <= y <= 2100 for y in ints):
        return False
    uniq = set(ints)
    if len(uniq) < 3:
        return False
    if _YEAR_NAME.search(str(name)):
        return True
    return len(uniq) <= 200 and (max(uniq) - min(uniq) + 1) / len(uniq) <= 2


_ID_NAME_RE = _re.compile(
    r'(^id$|[_\s]id$|^id[_\s]|_id\b|\bid\b|编号|单号|订单号|流水号|工号|序号|'
    r'[_\s]no$|^no$|^seq$|code$|^key$|_key$|uuid|guid|^index$)', _re.I)
_RANK_NAME_RE = _re.compile(r'(rank|排名|名次|位次)', _re.I)


def is_id_col(name: str, values: list) -> bool:
    """标识列（订单号、用户 id、行号）：不是指标，不能进相关矩阵、偏度、离群值。
    列名像 id / 编号 / 序号；或者取值是几乎全唯一（≥98%）且近似连续的整数序号
    （跨度 ≤ 取值数 × 1.2），并且从 0 / 1 起或按行递增（每行 +1）——逐期递减的
    计数列虽然也连续，不算。排名列虽然也是连续整数，但有分析含义，不算。"""
    low = str(name).strip().lower()
    if _RANK_NAME_RE.search(low):
        return False
    if _ID_NAME_RE.search(low):
        return True
    ints = []
    for v in values:
        if v is None:
            continue
        s = str(v).strip()
        if not s:
            continue
        m = _re.match(r'^-?(\d+)(?:\.0+)?$', s)
        if not m:
            return False
        ints.append(int(s.split('.')[0]))
    if len(ints) < 20:
        return False
    uniq = set(ints)
    if len(uniq) / len(ints) < 0.98:
        return False
    if (max(uniq) - min(uniq) + 1) > len(uniq) * 1.2:
        return False
    if min(uniq) in (0, 1):
        return True
    steps = [b - a for a, b in zip(ints, ints[1:])]
    return sum(1 for s in steps if s == 1) / len(steps) >= 0.95


def _year_cols(records: list, schema: dict) -> list:
    out = []
    for c in schema['columns']:
        if c['type'] != 'numeric':
            continue
        vals = [r.get(c['name']) for r in records[:2000]]
        if is_year_col(c['name'], vals):
            out.append(c['name'])
    return out


def _panel_shape(records: list, schema: dict, date_cols: list):
    """实体 × 时间的面板：某个文本列（实体）与时间列组合基本唯一，且大部分实体
    覆盖大部分期。订单明细（用户 × 日期）覆盖率极低，不会被误判。"""
    if not date_cols or not records:
        return None
    n = len(records)
    for tc in date_cols:
        periods = {str(r.get(tc, '')).strip() for r in records} - {''}
        # 每期平均至少 2 个实体：精确到秒的时间戳几乎每行一个"期"，
        # 2 个渠道 × 唯一时间戳的覆盖率恒为 0.5，会被误判成面板
        if len(periods) < 3 or n / len(periods) < 2:
            continue
        for c in schema['columns']:
            name = c['name']
            if c['type'] != 'text' or name in date_cols:
                continue
            u = c.get('unique', 0)
            if not (2 <= u <= 5000) or n / u < 3:
                continue
            pairs = {(str(r.get(name, '')), str(r.get(tc, ''))) for r in records}
            if len(pairs) / n < 0.99:
                continue
            coverage = n / (u * len(periods))
            if coverage >= 0.5:
                return {'entity_col': name, 'time_col': tc,
                        'n_entities': u, 'n_periods': len(periods),
                        'coverage': round(coverage, 3)}
    return None


# 收支方向列的取值（账单导出）；涨价 / 降价、上涨 / 下跌不是收支
_DIRECTION_VALUES = {'收入', '支出', '收', '支', '不计收支', '其他', '/', '转入', '转出', '存入',
                     '取出', '借', '贷', '借方', '贷方', '入账', '出账', '收款', '付款', '退款',
                     'income', 'expense', 'expenditure', 'in', 'out', 'inflow', 'outflow',
                     'debit', 'credit', 'dr', 'cr', 'deposit', 'withdrawal', 'refund'}
_PAY_METHOD_VALUES = ('支付宝', '微信', '零钱', '余额', '银行', '信用卡', '储蓄卡', '花呗', '借记卡',
                      '现金', '云闪付', 'alipay', 'wechat', 'cash', 'card', 'visa', 'master',
                      'paypal', 'apple pay', 'bank', 'transfer')


def _values_hit(records: list, col: str, vocab, substring: bool = False,
                min_share: float = 0.6) -> bool:
    """列取值是否基本落在词表里（≥min_share 的非空行）：列名撞词时用取值确认角色。"""
    vals = [str(r.get(col, '')).strip().lower() for r in records[:2000]]
    vals = [v for v in vals if v]
    if not vals:
        return False
    if substring:
        hit = sum(1 for v in vals if any(w in v for w in vocab))
    else:
        hit = sum(1 for v in vals if v in vocab)
    return hit / len(vals) >= min_share


def _name_hits(col_names: list, keys: list) -> list:
    out = []
    for name in col_names:
        low = str(name).lower()
        for k in keys:
            if k in low:
                out.append(name)
                break
    return out


def wide_scene(scene: dict, wide) -> dict:
    """generic 场景 + structure 判出截面宽表 → cross_section_wide。

    只替换 generic，其他场景（panel / transaction / eval …）优先级不变。
    main 里 scene 先于 structure 算，structure 算完后拿它的 wide_table 回填。
    """
    if not wide or scene.get('scene') != 'generic':
        return scene
    out = dict(scene)
    out.update({
        'scene': 'cross_section_wide', 'confidence': 0.7,
        'evidence': [f"实体列 {wide['entity_col']}：{wide['n_entities']} 个实体，一行一个，无时间列",
                     f"{wide['n_measures']} 个数值列是并列类别: {wide['measure_cols'][:10]}"],
        'suggested_modules': ['core'], 'wide_table': wide})
    return out


_TICKER_NAME_RE = _re.compile(r'^\^?[A-Z][A-Z0-9.\-_]{0,9}$|^\d{6}(\.[A-Z]{2})?$')
_PRICE_NAME_WORDS = ('close', 'price', 'adj', 'nav', 'index', '收盘', '价格', '股价', '净值', '指数', '点位', '汇率')
_METRIC_NAME_WORDS = ('amount', 'revenue', 'sales', 'gmv', 'count', 'cnt', 'num', 'qty', 'rate', 'ratio', 'pct', 'share',
                      'users', 'orders', 'cost', 'profit', 'avg', 'mean', 'total', 'sum',
                      '金额', '营收', '销售', '销量', '数量', '件数', '人数', '用户', '订单', '率', '占比', '成本', '利润', '均值',
                      '合计', '总计', '次数', '天数')
_BENCH_NAME_WORDS = ('gspc', 'spx', 'sp500', 'ndx', 'ixic', 'dji', 'hsi', 'index', 'benchmark', 'bench',
                     '指数', '大盘', '基准', '沪深300', '000300', '000001', 'csi')


def _price_series_shape(records: list, date_col: str, numeric: list, uniq_dates: int, n_rows: int):
    """一行一个日期、每列一个标的收盘价的宽表 → {price_cols, benchmark_col, median_gap_days, confidence}；不是则 None。
    条件：日期基本唯一；≥2 个数值列全部为正、非整数计数；列名像证券代码或含价格类词；相邻日期中位间隔 ≤ 8 天。"""
    if not n_rows or uniq_dates / n_rows < 0.95:
        return None
    sample = records[:3000]
    price_cols = []
    for c in numeric:
        vals = []
        for r in sample:
            v = parse_money(r.get(c))
            if v is not None:
                vals.append(v)
        if len(vals) < max(3, len(sample) * 0.8) or min(vals) <= 0:
            continue
        name = str(c).strip()
        namey = bool(_TICKER_NAME_RE.match(name)) or any(w in name.lower() for w in _PRICE_NAME_WORDS)
        metricy = any(w in name.lower() for w in _METRIC_NAME_WORDS)
        # 没有名字信号时看取值：绝大多数带小数（价格 / 净值），而不是整数计数；列名像业务指标的不算
        frac = sum(1 for v in vals if abs(v - round(v)) > 1e-9) / len(vals)
        if namey or (frac >= 0.6 and not metricy):
            price_cols.append(c)
    named_cols = [c for c in price_cols if _TICKER_NAME_RE.match(str(c).strip())
                  or any(w in str(c).lower() for w in _PRICE_NAME_WORDS)]
    # 至少一半的列要有名字信号（代码 / 价格词），否则"日期 + 几列带小数的指标"也会被当成价格表
    if len(price_cols) < 2 or len(named_cols) * 2 < len(price_cols):
        return None
    dates = []
    for r in sample:
        d = parse_date(r.get(date_col)) if 'parse_date' in globals() else None
        if d is None:
            fmt = date_format([r.get(date_col)], min_share=1.0)
            d = parse_date_as(r.get(date_col), fmt) if fmt else None
        if d is not None:
            dates.append(d)
    dates.sort()
    gaps = sorted((b - a).days for a, b in zip(dates, dates[1:]) if (b - a).days > 0)
    if len(gaps) < 3:
        return None
    med = gaps[len(gaps) // 2]
    if med > 8:
        return None
    named = sum(1 for c in price_cols if _TICKER_NAME_RE.match(str(c).strip())
                or any(w in str(c).lower() for w in _PRICE_NAME_WORDS))
    bench = next((c for c in price_cols if any(w in str(c).lower() for w in _BENCH_NAME_WORDS)), None)
    return {'price_cols': price_cols, 'benchmark_col': bench, 'median_gap_days': med,
            'confidence': 0.85 if named >= 2 else 0.7}


def detect_scene(records: list, schema: dict = None, structure: dict = None) -> dict:
    """启发式判定数据场景，供分析规划选择洞察模块。

    scene ∈ transaction | timeseries_metric | hr_roster | ohlc | eval | panel |
            personal_ledger | procurement | cross_section_wide | generic。
    宁可漏判（回落 generic 只跑自动档洞察），不误报。
    传入 detect_structure 的结果时，原本落到 generic 的截面宽表改判 cross_section_wide。
    返回 {scene, confidence, evidence, suggested_modules}。
    """
    if not records:
        return {'scene': 'generic', 'confidence': 0.0, 'evidence': [],
                'suggested_modules': [], 'date_cols': []}
    schema = schema or get_schema(records)
    cols = schema['columns']
    col_names = [c['name'] for c in cols]
    numeric = [c['name'] for c in cols if c['type'] == 'numeric']
    text_cols = [c for c in cols if c['type'] == 'text']
    n_rows = schema['total_rows']

    # 日期列：文本列 ≥80% 非空值整值是合法日期（年月日校验）。get_schema 已算好
    # date_format；外部传入的旧 schema 没有这个字段时现算
    date_cols = []
    for c in text_cols:
        fmt = c.get('date_format') if 'date_format' in c else date_format(
            [r.get(c['name']) for r in records])
        if fmt:
            date_cols.append(c['name'])
    # 整数年份列（数值型）也是时间列
    year_cols = _year_cols(records, schema)
    date_cols += [y for y in year_cols if y not in date_cols]
    numeric = [c for c in numeric if c not in year_cols]

    evidence = []

    # ① OHLC：open/high/low/close 数值列命中 ≥3
    ohlc_hits = _name_hits(numeric, _SCENE_WORDS['ohlc'])
    if len(set(ohlc_hits)) >= 3:
        evidence.append(f'OHLC 数值列: {ohlc_hits}')
        return {'scene': 'ohlc', 'confidence': 0.9, 'evidence': evidence,
                'suggested_modules': ['finance'],
                'date_cols': date_cols}

    # ② HR 名册：任职起止/组织/待遇类 列名信号 ≥2 类
    hr_signal = 0
    for key in ('salary', 'hire', 'term', 'org'):
        hits = _name_hits(col_names, _SCENE_WORDS[key])
        if hits:
            hr_signal += 1
            evidence.append(f'HR 信号[{key}]: {hits}')
    if hr_signal >= 2:
        return {'scene': 'hr_roster',
                'confidence': min(0.6 + 0.1 * hr_signal, 0.9),
                'evidence': evidence, 'suggested_modules': ['hr'],
                'date_cols': date_cols}
    evidence = []

    # ②.5 评测：eval/critic/benchmark 标记列，或多类评测角色列共现
    #   - 通用标记（列名含 eval/critic/benchmark/评测…）+ ≥1 类角色列 → eval
    #   - 无标记时需命中 ≥3 类角色列（如 model+case+repeat / score+pass+model）
    eval_marker = [c for c in col_names
                   if any(w in str(c).lower()
                          for w in ('eval', 'critic', 'benchmark', 'verdict',
                                    '评测', '评估'))]
    eval_cats = {}
    for key in ('eval_score', 'eval_pass', 'eval_model', 'eval_case',
                'eval_rater', 'eval_label', 'eval_repeat'):
        hits = _name_hits(col_names, _SCENE_WORDS[key])
        if hits:
            eval_cats[key] = hits
    n_cats = len(eval_cats)
    if (eval_marker and n_cats >= 1) or n_cats >= 3:
        if eval_marker:
            evidence.append(f'评测标记列: {eval_marker[:3]}')
        for key, hits in eval_cats.items():
            evidence.append(f'评测信号[{key[5:]}]: {hits[:3]}')
        return {'scene': 'eval',
                'confidence': min(0.6 + 0.1 * (n_cats + (1 if eval_marker else 0)), 0.9),
                'evidence': evidence, 'suggested_modules': ['eval'],
                'date_cols': date_cols}
    evidence = []

    # ②.7 个人账单：日期 + 金额 + （收支方向 或 支付方式 或 交易对方）列名信号
    #   必须排在交易明细之前——账单的"交易对方"是高基数文本，否则会被判成 transaction
    #   收支方向 / 泛称"channel"的支付方式列还要看取值：price_direction（涨价 / 降价）、
    #   营销 channel（抖音 / 门店）列名撞词但不是账单
    amount_hits = _name_hits(numeric, _SCENE_WORDS['amount'])
    ledger_sig = {}
    for key in ('merchant', 'direction', 'pay_method'):
        hits = _name_hits(col_names, _SCENE_WORDS[key])
        if key == 'direction':
            hits = [h for h in hits if _values_hit(records, h, _DIRECTION_VALUES)]
        elif key == 'pay_method':
            hits = [h for h in hits
                    if _name_hits([h], [w for w in _SCENE_WORDS[key] if w != 'channel'])
                    or _values_hit(records, h, _PAY_METHOD_VALUES, substring=True)]
        if hits:
            ledger_sig[key] = hits
    supplier_hits = _name_hits(col_names, _SCENE_WORDS['supplier'])
    if (date_cols and amount_hits and not supplier_hits
            and ('direction' in ledger_sig or 'pay_method' in ledger_sig
                 or ('merchant' in ledger_sig and n_rows >= 30))):
        evidence.append(f'日期列: {date_cols}')
        evidence.append(f'金额列: {amount_hits}')
        for key, hits in ledger_sig.items():
            evidence.append(f'账单信号[{key}]: {hits[:3]}')
        return {'scene': 'personal_ledger',
                'confidence': min(0.6 + 0.1 * len(ledger_sig), 0.9),
                'evidence': evidence, 'suggested_modules': ['ledger'],
                'date_cols': date_cols}

    # ②.8 采购 / 对公支付：供应商列 + （金额 或 单价×数量）
    unit_hits = _name_hits(col_names, _SCENE_WORDS['unit_price'])
    qty_hits = _name_hits(col_names, _SCENE_WORDS['quantity'])
    po_hits = _name_hits(col_names, _SCENE_WORDS['purchase'])
    if supplier_hits and (amount_hits or (unit_hits and qty_hits)):
        evidence.append(f'供应商列: {supplier_hits}')
        if amount_hits:
            evidence.append(f'金额列: {amount_hits}')
        if unit_hits and qty_hits:
            evidence.append(f'单价×数量: {unit_hits[:1]} × {qty_hits[:1]}')
        if po_hits:
            evidence.append(f'采购信号: {po_hits[:3]}')
        return {'scene': 'procurement',
                'confidence': min(0.6 + 0.1 * (1 + bool(po_hits)
                                                + bool(unit_hits and qty_hits)),
                                  0.9),
                'evidence': evidence, 'suggested_modules': ['procurement'],
                'date_cols': date_cols}
    evidence = []

    # ②.9 面板：实体 × 时间基本唯一、覆盖率高（国家 × 年、门店 × 月的指标表）。
    #   排在交易明细之前：门店 × 月销售额表有金额列，但每行已是聚合值，不是订单
    panel = _panel_shape(records, schema, date_cols) if numeric else None
    if panel:
        evidence.append(f"实体列 {panel['entity_col']} × 时间列 {panel['time_col']}："
                        f"{panel['n_entities']} 个实体 × {panel['n_periods']} 期，"
                        f"组合唯一，覆盖率 {panel['coverage']:.0%}")
        evidence.append(f'指标列: {numeric}')
        return {'scene': 'panel', 'confidence': 0.8, 'evidence': evidence,
                'suggested_modules': ['panel'], 'date_cols': date_cols,
                'panel': panel,
                'period': 'Y' if panel['time_col'] in year_cols else None}

    # ③ 交易明细：日期列 + 金额列 + 实体 ID 列（名称或高基数文本列）
    id_hits = [c for c in _name_hits(col_names, _SCENE_WORDS['entity_id'])
               if c not in date_cols]
    high_card = [c['name'] for c in text_cols
                 if c['name'] not in date_cols
                 and c.get('unique', 0) >= max(20, n_rows * 0.05)]
    if date_cols and amount_hits and (id_hits or high_card) and n_rows >= 100:
        evidence.append(f'日期列: {date_cols}')
        evidence.append(f'金额列: {amount_hits}')
        evidence.append(f'实体列: {id_hits or high_card}')
        return {'scene': 'transaction', 'confidence': 0.8,
                'evidence': evidence, 'suggested_modules': ['business'],
                'date_cols': date_cols}

    # ③.5 价格序列：日期列唯一 + ≥2 个全正的数值列，列名像代码（MSFT / GSPC / 000001.SZ）或含
    #   价格类词（close / price / 收盘 / 净值 / 指数），且频率是日 / 周（相邻日期中位间隔 ≤ 8 天）。
    #   价格水平不能做相关 / 排名 / 贡献分解，必须先用 data_price.py 转成收益率 / 指数化，所以单独成场景
    if date_cols and len(numeric) >= 2:
        c0 = date_cols[0]
        uniq_dates = len({str(r.get(c0, '')) for r in records})
        price = _price_series_shape(records, c0, numeric, uniq_dates, n_rows)
        if price:
            evidence.append(f'日期列 {c0} 唯一率 {uniq_dates}/{n_rows}，中位间隔 {price["median_gap_days"]} 天')
            evidence.append(f'价格列: {price["price_cols"]}（全正、列名像代码或价格）')
            return {'scene': 'price_series', 'confidence': price['confidence'], 'evidence': evidence,
                    'suggested_modules': ['finance'], 'date_cols': date_cols,
                    'price_cols': price['price_cols'], 'benchmark_col': price['benchmark_col'],
                    'next': ('价格水平不可直接比较 / 做相关：先跑 data_price.py <文件> --date-col '
                             f'{c0} [--bench {price["benchmark_col"] or "<基准列>"}] --out ./analysis/price.json，'
                             '之后相关 / 异常在 .returns.csv 上算，走势图用 .monthly.csv 的指数（基期 = 首行）')}

    # ④ 时序指标：日期列基本唯一（已聚合的指标表）+ 数值列
    if date_cols and numeric:
        c0 = date_cols[0]
        uniq_dates = len({str(r.get(c0, '')) for r in records})
        if n_rows and uniq_dates / n_rows >= 0.6:
            evidence.append(f'日期列 {c0} 唯一率 {uniq_dates}/{n_rows}')
            evidence.append(f'数值列: {numeric}')
            return {'scene': 'timeseries_metric', 'confidence': 0.7,
                    'evidence': evidence, 'suggested_modules': ['forecast'],
                    'date_cols': date_cols}

    generic = {'scene': 'generic', 'confidence': 0.5,
               'evidence': ['未命中特定场景信号'],
               'suggested_modules': [], 'date_cols': date_cols}
    # ⑤ 截面宽表：只在原本是 generic 时替换（需要 structure 的 wide_table）
    return wide_scene(generic, (structure or {}).get('wide_table'))


# ─── 粒度与汇总行 ──────────────────────────────

# 明确的"合计"词：高置信
_TOTAL_RE = _re.compile(
    r'(\b(world|total|totals|subtotal|grand total|overall|global|all)\b'
    r'|合计|总计|小计|汇总|总体|整体|全国|全球|全部|全省|全市|所有)', _re.I)
# 分组词：区域 / 收入组 / 组织成员等，中置信，需要人工确认
_GROUP_RE = _re.compile(
    r'(&|\b(income|countries|economies|excluding|members|region|regions|'
    r'area|zone|union|bloc|dividend|small states|ida|ibrd|oecd|hipc|'
    r'fragile|africa|asia|europe|america|americas|pacific|caribbean|baltics|'
    r'middle east)\b|地区|区域|大区|片区|分组|收入组|东部|西部|中部|东北)', _re.I)


# 公司 / 机构名后缀：实体列是供应商 / 客户名时，名称撞 global / & 不是汇总行
_COMPANY_RE = _re.compile(
    r'(\b(lda|ltda|ld\.?ª|s\.?\s?a|sarl|sas|gmbh|inc|llc|ltd|limited|corp|corporation|'
    r'co\.|plc|b\.?v|n\.?v|ag|s\.?p\.?a|s\.?r\.?l|s\.?l|l\.?da|limitada|sociedade|unipessoal|'
    r'consórcio|consorcio|filhos|irmãos|sons|& cia?)\b|ld\.?ª|& cª'
    r'|有限公司|有限责任|股份|集团|公司|商行|事务所|工作室)', _re.I)


def _pick_value_col(records: list, schema: dict, exclude: list):
    for c in schema['columns']:
        if c['type'] == 'numeric' and c['name'] not in exclude:
            return c['name']
    return None


# 时间类列名：year / 月份 / 日期 / 季度，以及 2019、2019-03、2019Q1、FY23 这类表头。
# 宽表识别用：列名是时间的数值列是"实体 × 年"的面板宽表，不是并列类别
_TIME_NAME_RE = _re.compile(
    r'(year|month|date|\bday\b|week|quarter|period|年份|年度|月份|日期|季度|'
    r'^\d{4}$|^\d{4}[-/_.年]\s*\d{1,2}月?$|^\d{4}年$|^(19|20)\d{2}\s*[qh][1-4]$|^fy\s*\d{2,4}$)',
    _re.I)
_WIDE_HINT = ('宽表：一行 = 实体，每列 = 一个类别；按类别做占比 / 集中度 / 相关之前，'
              '先用 melt 转成长表')


def _wide_table(records: list, schema: dict, date_cols: list, entity_col):
    """截面宽表：一行 = 实体，每个数值列 = 一个类别（门店 × 品类销量、区域 × 事件计数）。

    条件：某列几乎逐行唯一（文本实体名，或整数 id；优先用 structure 已识别的实体列）
    + ≥3 个数值列，且这些数值列的列名不是时间（列名是年份的是面板宽表，交给 panel）、
    不是 id / 排名。有随行变化的时间列就不是截面，不算。
    返回 {entity_col, n_entities, measure_cols, n_measures, hint}，不是宽表返回 None。
    """
    n = len(records)
    if n < 5:
        return None
    for dc in date_cols:
        if len({str(r.get(dc, '')).strip() for r in records} - {''}) >= 2:
            return None
    cols = schema['columns']

    def uniq_ratio(name):
        vals = [str(r.get(name, '')).strip() for r in records]
        vals = [v for v in vals if v]
        return len(set(vals)) / n if vals else 0.0

    ent = None
    if entity_col and uniq_ratio(entity_col) >= 0.95:
        ent = entity_col
    if ent is None:
        text_cands = [c['name'] for c in cols if c['type'] == 'text'
                      and c['name'] not in date_cols and c.get('unique', 0) >= n * 0.95]
        named = [c for c in text_cands if _ID_NAME_RE.search(str(c).lower())]
        ent = (named or text_cands or [None])[0]
    if ent is None:
        # 整数 id 列（区域 id、门店编号）在 schema 里是 numeric，单独找
        for c in cols:
            if c['type'] != 'numeric' or c['name'] in date_cols:
                continue
            vals = [r.get(c['name']) for r in records]
            if uniq_ratio(c['name']) >= 0.95 and is_id_col(c['name'], vals):
                ent = c['name']
                break
    if ent is None:
        return None

    measures, denoms = [], []
    for c in cols:
        name = c['name']
        if c['type'] != 'numeric' or name == ent or name in date_cols:
            continue
        if _TIME_NAME_RE.search(str(name).strip()):
            continue
        vals = [r.get(name) for r in records[:2000]]
        if is_year_col(name, vals) or is_id_col(name, vals):
            continue
        # 人口 / 面积这类分母列不是类别，不进 melt；单列出来给算率用
        (denoms if _DENOM_NAME_RE.search(str(name).lower()) else measures).append(name)
    if len(measures) < 3:
        return None
    out = {'entity_col': ent, 'n_entities': len({str(r.get(ent, '')) for r in records}),
           'measure_cols': measures, 'n_measures': len(measures), 'hint': _WIDE_HINT}
    if denoms:
        out['denominator_cols'] = denoms
        out['hint'] += f'；{denoms} 是分母列，不进 melt，各类别 ÷ 它算率'
    return out


def _not_entity_text(records: list, col: str) -> bool:
    """不适合当实体列的文本：长描述（平均 >60 字符）、JSON 数组 / 对象、链接 / 文件路径、
    布尔值。"""
    vals = [str(r.get(col, '')).strip() for r in records[:500]]
    vals = [v for v in vals if v]
    if not vals:
        return True
    if sum(len(v) for v in vals) / len(vals) > 60:
        return True
    odd = sum(1 for v in vals if v[:1] in '[{' or v.lower().startswith(('http://', 'https://', 'www.'))
              or _re.match(r'^[a-zA-Z]:\\', v) or v.lower() in ('true', 'false'))
    return odd / len(vals) >= 0.5


_PLACEHOLDER_CAT_RE = _re.compile(
    r'^(?:其他|其它|未知|不详|未确定|未分类|待定|无|空|暂无|不适用|未填|未提供|合计|总计|n/?a|none|null|unknown|other|others|'
    r'undetermined|not\s+determined|não\s+determinad[oa]|n[ãa]o\s+especificad[oa]|sin\s+determinar|-|—|\?)$'
    r'|(?:未确定|不详|未知|undetermined|not determined|não determinad|unknown)', _re.I)


def detect_structure(records: list, schema: dict, date_cols: list) -> dict:
    """数据粒度（一行 = 什么）、一一对应的冗余列、疑似汇总行。

    汇总行（World / 合计 / 区域 / 收入组）和明细混在同一列时，直接排名、求和、
    算占比都会重复计算——人口表把 48 个区域 / 收入组和 217 个国家放在一起，
    全表加总是世界人口的 10.8 倍。这里只报告，不改数据；排除用 split 子命令。
    """
    out = {}
    if not records:
        return out
    n = len(records)
    cols = schema['columns']
    text_cols = [c for c in cols if c['type'] == 'text'
                 and c['name'] not in date_cols and 2 <= c.get('unique', 0) <= 5000]

    # 一一对应的冗余列（国家名 ↔ 国家代码）：交叉分析、分组时只保留一个
    redundant = []
    maps = {}
    for c in text_cols:
        maps[c['name']] = [str(r.get(c['name'], '')) for r in records]
    names = [c['name'] for c in text_cols]
    for i in range(len(names)):
        for j in range(i + 1, len(names)):
            a, b = maps[names[i]], maps[names[j]]
            ab, ba = {}, {}
            ok = True
            for x, y in zip(a, b):
                if ab.setdefault(x, y) != y or ba.setdefault(y, x) != x:
                    ok = False
                    break
            if ok:
                redundant.append([names[i], names[j]])
    if redundant:
        out['redundant_pairs'] = redundant
    dup_of = {p[1] for p in redundant}

    # 名称 ↔ ID 多对一（一个税号 / 编码对应多种名称写法：'EP - Estradas de Portugal, S. A.' 与 'EP Estradas de Portugal, S.A.'）：
    # 按名称分组会把同一实体拆成几行、低估头部；报告按 ID 分组，显示名取该 ID 下最常见的写法
    alias = []
    free_text = {c['name'] for c in text_cols if _not_entity_text(records, c['name'])}

    def _letters(col):   # 名称列：多数取值含字母（文档编号、纯数字列不是名称）
        vs = [v for v in maps[col][:2000] if v]
        return bool(vs) and sum(1 for v in vs if _re.search(r'[^\W\d_]', v)) / len(vs) >= 0.8

    def _codes(col):     # ID 列：不带空格的短编码（"Artigo 19.º, alínea b)""180 dias"不是编码）
        vs = [v.replace('; ', '') for v in maps[col][:2000] if v]
        return bool(vs) and sum(1 for v in vs if not _re.search(r'\s', v) and len(v) <= 40) / len(vs) >= 0.9

    name_ok = {c for c in names if c not in _DERIVED_ID_COLS and _letters(c)}
    id_ok = {c for c in names if _codes(c)}
    for i in range(len(names)):
        for j in range(len(names)):
            if i == j or [names[i], names[j]] in redundant or [names[j], names[i]] in redundant:
                continue
            if names[i] in free_text or names[j] in free_text:   # 长描述 / 链接 / JSON 列不是实体名或 ID
                continue
            if names[i] not in name_ok or names[j] not in id_ok:
                continue
            a, b = maps[names[i]], maps[names[j]]     # 假设 b 是 ID、a 是名称：b → a 一对多、a → b 一对一
            pairs = {}
            for x, y in zip(a, b):
                if x and y:
                    pairs.setdefault(x, {}).setdefault(y, 0)
                    pairs[x][y] += 1
            # 同一名称对应多个 ID 的超过 2%：不是别名关系；零星几个（同名不同主体）按最常见的 ID 归
            if not pairs or sum(1 for d in pairs.values() if len(d) > 1) > len(pairs) * 0.02:
                continue
            ab = {x: max(d, key=d.get) for x, d in pairs.items()}
            ids = {}
            for x, y in ab.items():
                ids.setdefault(y, set()).add(x)
            multi = {y: xs for y, xs in ids.items() if len(xs) > 1}
            # 要有足够多的 ID 带多种写法，且 ID 列取值像编码（多数值含数字或全大写）
            if len(multi) >= max(3, len(ids) * 0.02) and len(ids) >= 10:
                idvals = list(ids)[:200]
                codey = sum(1 for y in idvals if _re.search(r'\d', y) or (y.isupper() and len(y) <= 12)) / len(idvals)
                if codey >= 0.6:
                    ex = next(iter(multi.items()))
                    alias.append({'name_col': names[i], 'id_col': names[j],
                                  'n_ids': len(ids), 'n_ids_with_variants': len(multi),
                                  'n_names': len(ab),
                                  'example': {ex[0]: sorted(ex[1])[:4]},
                                  # 全量 ID → 多种写法（schema CLI 落盘到 <stem>.aliases.json，report_check 用它查"同一实体被拆成两个"）
                                  'variants': {y: sorted(xs) for y, xs in multi.items()},
                                  'hint': (f'{names[i]} 有 {len(ab)} 种写法，对应 {len(ids)} 个 {names[j]}，'
                                           f'其中 {len(multi)} 个 {names[j]} 有多种写法：实体的分组 / 排名 / 集中度按 '
                                           f'{names[j]} 做（--group-col {names[j]}），显示名取该 ID 下最常见的写法写进 facts 的 names；'
                                           '按名称分组会把同一实体拆开、低估头部占比')})
    if alias:
        # 同一个 ID 列只留一对：优先原始名称列（不是从对象数组展开出来的）、写法多的
        derived_names = {c for c in names if any(c == f"{d.get('from')}.{k}" for d in
                                                   LAST_LOAD_INFO.get('derived_columns', [])
                                                   for k in _LIST_NAME_KEYS)}
        alias.sort(key=lambda a: (a['name_col'] in derived_names, -a['n_names']))
        seen_id = set()
        alias = [a for a in alias if not (a['id_col'] in seen_id or seen_id.add(a['id_col']))]
        # 两个 ID 列逐行基本相同（明细里的税号与公告里的税号）只留一个
        kept = []
        for a in alias:
            va = maps[a['id_col']]
            if any(sum(1 for x, y in zip(va, maps[k['id_col']]) if x and x == y)
                   >= 0.95 * sum(1 for x in va if x) for k in kept):
                continue
            kept.append(a)
        alias = kept
        out['alias_pairs'] = alias

    # 分类列：一个取值占 ≥ 95% 的"无区分度"列（程序类型 100% 是公开招标）不做结构分析、不画饼；
    # 取值像 未知 / 不详 / 未确定 / 其他 / N/A 的脏标签在分组时单列，不当成一个正常类别数进"N 个地区"
    cat_cols = [c for c in cols if c['type'] == 'text' and c['name'] not in date_cols
                and 2 <= c.get('unique', 0) <= 60]
    degenerate, placeholders = [], []
    for c in cat_cols:
        vals = [str(r.get(c['name'], '')).strip() for r in records]
        vals = [v for v in vals if v]
        if not vals:
            continue
        cnt = {}
        for v in vals:
            cnt[v] = cnt.get(v, 0) + 1
        top, topn = max(cnt.items(), key=lambda kv: kv[1])
        if topn / len(vals) >= 0.95 and len(cnt) >= 2:
            degenerate.append({'column': c['name'], 'value': top, 'share': round(topn / len(vals), 4),
                               'n_values': len(cnt)})
        bad = [v for v in cnt if _PLACEHOLDER_CAT_RE.search(v)]
        if bad:
            placeholders.append({'column': c['name'], 'values': bad[:6],
                                 'rows': sum(cnt[v] for v in bad)})
    if degenerate:
        out['degenerate_categories'] = degenerate
        out['degenerate_hint'] = ('这些列几乎只有一个取值，没有区分度：报告只写一句"X 几乎全部是 Y（占 Z%）"，'
                                  '不做占比 / 结构分析、不画饼图、不按它分组')
    if placeholders:
        out['placeholder_categories'] = placeholders
        out['placeholder_hint'] = ('这些取值是"未确定 / 其他 / 不详"类占位标签，不是真实类别：按该列分组时把它们单列为"未分类"，'
                                   '数类别个数（"N 个地区"）时不算它们，排名 / 占比里也不当成一个实体')

    # 粒度：单列唯一 → 该列；否则 实体列 × 时间列
    key = None
    for c in cols:
        if c.get('unique') == n and c['type'] == 'text':
            key = [c['name']]
            break
    entity_col = None
    if key is None:
        for tc in date_cols:
            for c in text_cols:
                if c['name'] in dup_of:
                    continue
                pairs = {(str(r.get(c['name'], '')), str(r.get(tc, '')))
                         for r in records}
                if len(pairs) == n:
                    key, entity_col = [c['name'], tc], c['name']
                    break
            if key:
                break
    if key:
        out['grain'] = '一行 = ' + ' × '.join(key)
        out['key_cols'] = key
    else:
        out['grain'] = '未找到唯一键（可能有重复行，或粒度比已有列更细）'
    if entity_col is None:
        # 实体列候选：排除日期形状（date_cols 漏判的也排除）、自由文本 / JSON / 链接列
        cands = [c for c in text_cols if c['name'] not in dup_of
                 and not c.get('date_format') and not _not_entity_text(records, c['name'])]
        entity_col = cands[0]['name'] if cands else None

    # 截面宽表（一行 = 实体，每个数值列 = 一个类别）：实体列可能是整数 id，
    # 上面只看文本列找不到，所以在 entity_col 判空之前算
    wide = _wide_table(records, schema, date_cols, entity_col)
    out['wide_table'] = wide
    if wide and key is None:
        key = [wide['entity_col']]
        out['grain'] = '一行 = ' + wide['entity_col']
        out['key_cols'] = key
    if entity_col is None:
        return out
    out['entity_col'] = entity_col
    time_col = key[1] if key and len(key) == 2 else None

    entities = list(dict.fromkeys(str(r.get(entity_col, '')) for r in records))
    out['n_entities'] = len(entities)
    if len(entities) <= 300:
        out['entities'] = entities

    # 名称信号
    cands = {}
    for e in entities:
        # 公司 / 机构名（Lda / S.A. / Inc / 有限公司）不是汇总行：
        # "Global Stadium, Lda"、"Pinto & Braz, Lda" 撞了 global / & 也不算
        if _COMPANY_RE.search(e):
            continue
        if _TOTAL_RE.search(e):
            cands[e] = {'value': e, 'confidence': 'high',
                        'reason': '名称含合计类词'}
        elif _GROUP_RE.search(e) and not (
                len(entities) > 500 and not _GROUP_RE.search(e.replace('&', ' '))):
            # 只靠 "&" 命中、且实体有上千个（供应商 / 客户名单）时不算：
            # "Pinto & Braz" 是合伙公司，"East Asia & Pacific" 另有区域词兜底
            cands[e] = {'value': e, 'confidence': 'medium',
                        'reason': '名称像区域 / 分组，需确认'}

    # 数值信号：取最新一期截面，某实体 ≈ 其余明细之和 → 总计行
    # （宽表的整数 id 列排在数值列最前，不能拿它当对账值）
    value_col = _pick_value_col(records, schema,
                                list(date_cols) + ([wide['entity_col']] if wide else []))
    if value_col:
        snap = records
        if time_col:
            latest = max((str(r.get(time_col, '')) for r in records), default='')
            snap = [r for r in records if str(r.get(time_col, '')) == latest]
            out['snapshot'] = f'{time_col}={latest}'
        vals = {}
        vdec = next((c.get('decimal') for c in cols if c['name'] == value_col), None)
        for r in snap:
            f = parse_money(r.get(value_col), vdec)
            if f is not None:
                e = str(r.get(entity_col, ''))
                vals[e] = vals.get(e, 0.0) + f
        detail = {e: v for e, v in vals.items() if e not in cands}
        # 没有名称信号的总计行：某实体 ≈ 其余明细之和
        for e, v in sorted(vals.items(), key=lambda kv: -kv[1])[:5]:
            if e in cands:
                continue
            rest = sum(x for k, x in detail.items() if k != e)
            if v > 0 and rest > 0 and abs(v - rest) / v <= 0.05:
                cands[e] = {'value': e, 'confidence': 'high',
                            'reason': f'数值 ≈ 其余明细之和（差 {(v - rest) / v:+.1%}）'}
                break
        # 总计行对账：用值最大的高置信候选，对比剔除全部候选后的明细之和
        highs = [c['value'] for c in cands.values() if c['confidence'] == 'high'
                 and c['value'] in vals]
        if highs:
            t = max(highs, key=lambda e: vals[e])
            tv = vals[t]
            rest = sum(v for e, v in vals.items() if e not in cands)
            # 总计行必须不小于任何一个明细；比明细最大值还小的"总计"是名称撞词，不对账
            max_detail = max((v for e, v in vals.items() if e not in cands), default=0)
            if tv > 0 and tv >= max_detail:
                gap_pct = (tv - rest) / tv
                if gap_pct < -0.05:
                    verdict = ('明细之和比总计行多 {:.0%}：entities 里还有未识别的汇总行'
                               '（区域 / 分组），逐个检查后补进排除清单').format(-gap_pct)
                elif abs(gap_pct) <= 0.02:
                    verdict = '明细之和与总计行基本一致，汇总行已识别完整'
                else:
                    verdict = ('明细之和比总计行少 {:.1%}：可能有未单列的成员'
                               '或口径差异，报告占比时分母用总计行').format(gap_pct)
                out['reconcile'] = {
                    'total_entity': t, 'value_col': value_col,
                    'total_value': round(tv, 4), 'detail_sum': round(rest, 4),
                    'gap_pct': round(gap_pct, 4), 'verdict': verdict,
                    'note': '按全部候选（含未确认的 medium）粗算，只用来判断有没有漏识别；'
                            '报告里的对账数字一律取 split 输出的 reconcile'}
        total_all = sum(vals.values())
        detail_all = sum(v for e, v in vals.items() if e not in cands)
        if cands and detail_all > 0:
            out['inflation'] = round(total_all / detail_all, 2)

    if cands:
        out['aggregate_candidates'] = list(cands.values())
        out['hint'] = (f'{entity_col} 列疑似混有 {len(cands)} 个汇总行'
                       + (f"，全表直接加总是明细的 {out['inflation']} 倍"
                          if out.get('inflation') else '')
                       + '。逐个确认 aggregate_candidates（并检查 entities 里'
                         '有没有漏掉的区域 / 分组名），再用 split 子命令拆出明细文件，'
                         '排名 / 求和 / 占比只在明细上做')
    return out


def split_aggregates(records: list, col: str, values: set) -> tuple:
    detail, agg = [], []
    for r in records:
        (agg if str(r.get(col, '')).strip() in values else detail).append(r)
    return detail, agg


def melt_wide(records: list, id_col: str, cols: list, var_name: str = '类别',
              value_name: str = '数量', top_entities: int = 10) -> dict:
    """宽表 → 长表：每行实体 × 每个类别列展开成一行 (实体, 类别, 数量)。

    返回 {'long': [...], 'totals': [...], 'summary': {...}}：
    long 是长表记录；totals 是每个实体的合计；summary 带各类别 / 头部实体的合计与占比
    （share_pct 为百分数）。解析不了的单元格在长表里留空，不计入合计。
    """
    def tidy(v):
        return int(v) if v == int(v) else round(v, 4)

    long_rows, empty = [], 0
    by_var = defaultdict(float)
    by_ent = defaultdict(float)
    ent_order = []
    for r in records:
        ent = str(r.get(id_col, '')).strip()
        if ent not in by_ent:
            ent_order.append(ent)
            by_ent[ent] = 0.0
        for c in cols:
            f = parse_money(r.get(c))
            if f is None:
                empty += 1
                long_rows.append({id_col: ent, var_name: c, value_name: ''})
                continue
            long_rows.append({id_col: ent, var_name: c, value_name: tidy(f)})
            by_var[c] += f
            by_ent[ent] += f
    grand = sum(by_var.values())

    def share(v):
        return round(v / grand * 100, 2) if grand else None

    totals_by_var = [{var_name: c, 'total': tidy(by_var[c]), 'share_pct': share(by_var[c])}
                     for c in sorted(cols, key=lambda c: -by_var[c])]
    ents_sorted = sorted(ent_order, key=lambda e: -by_ent[e])
    totals_by_entity = [{id_col: e, 'total': tidy(by_ent[e]), 'share_pct': share(by_ent[e])}
                        for e in ents_sorted]
    totals_rows = [{id_col: e, '合计': tidy(by_ent[e])} for e in ent_order]
    top = totals_by_entity[:top_entities]
    top_share = sum(x['share_pct'] or 0 for x in top)
    summary = {
        'rows': len(long_rows), 'columns': [id_col, var_name, value_name],
        'n_entities': len(ent_order), 'n_vars': len(cols), 'empty_cells': empty,
        'grand_total': tidy(grand),
        'totals_by_var': totals_by_var,
        'totals_by_entity_top': top,
        'top_entities_share_pct': round(top_share, 2),
    }
    return {'long': long_rows, 'totals': totals_rows, 'summary': summary}


def nice_scale(max_abs: float) -> tuple:
    """图表 / 报告用的显示单位：让最大值落在 10 以上，返回 (除数, 单位)。
    脚本直接给出换算后的数，报告照抄，不让模型自己除 1e6 / 1e8。"""
    # 只用中文读者熟悉的 万 / 亿（不用 百万 / 千万：报告里"781.9 百万欧元"读者要换算，
    # 模型换算时也常把 1.74 亿写成 174 万）；最大值不到 10 万时不换算
    for d, u in ((1e8, '亿'), (1e4, '万')):
        if max_abs / d >= 10:
            return d, u
    return 1, ''


def scaled(v, divisor: float, max_abs: float):
    if v is None:
        return None
    x = v / divisor
    return round(x, 2) if max_abs / divisor < 100 else round(x, 1)


def downsample_labels(labels: list, limit: int = 100, keep=()) -> list:
    """≤limit 个点原样返回；超出时均匀抽样，但首末期和 keep 里的事件期必须保留。"""
    if len(labels) <= limit:
        return list(labels)
    step = (len(labels) - 1) / (limit - 1 - len(keep))
    idx = {round(i * step) for i in range(limit - len(keep))}
    idx |= {0, len(labels) - 1}
    idx |= {labels.index(k) for k in keep if k in labels}
    return [labels[i] for i in sorted(idx)]


def reconcile_split(detail: list, agg: list, col: str, value_col: str,
                    time_col: Optional[str], total_entity: Optional[str] = None) -> dict:
    """split 之后的权威对账：报告里的"对账差 / 全表是明细的几倍 / 未分类占比"只取这里。"""
    def by_period(rows):
        m = defaultdict(lambda: defaultdict(float))
        for r in rows:
            v = parse_money(r.get(value_col))
            if v is None:
                continue
            k = str(r.get(time_col, '')).strip() if time_col else '_all'
            m[k][str(r.get(col, '')).strip()] += v
        return m
    dm, am = by_period(detail), by_period(agg)
    periods = sorted(set(dm) | set(am))
    if not periods:
        return {}
    last = periods[-1]
    a_last = am.get(last, {})
    if not a_last:
        return {}
    if total_entity is None:
        total_entity = max(a_last, key=lambda e: a_last[e])
    if total_entity not in a_last:
        return {'error': f'总计行 {total_entity} 在最新一期 {last} 没有值'}
    tv = a_last[total_entity]
    d_last = dm.get(last, {})
    dsum = sum(d_last.values())
    gaps = {}
    for p in periods:
        t = am.get(p, {}).get(total_entity)
        if t:
            gaps[p] = (t - sum(dm.get(p, {}).values())) / t * 100
    gp = list(gaps.values())
    out = {
        'total_entity': total_entity, 'value_col': value_col, 'period': last,
        'total_value': round(tv, 4), 'detail_sum': round(dsum, 4),
        'n_detail_entities': len(d_last), 'n_aggregate_entities': len(a_last),
        'gap': round(tv - dsum, 4),
        'gap_pct': round((tv - dsum) / tv * 100, 3),
        'gap_pct_range': [round(min(gp), 3), round(max(gp), 3)] if gp else None,
        'inflation': round((dsum + sum(a_last.values())) / tv, 2),
        'units': 'gap_pct 为百分数（0.29 即 0.29%）；inflation = 全表直接加总 ÷ 总计行',
    }
    if abs(out['gap_pct']) <= 0.01:
        out['verdict'] = '明细之和与总计行一致'
    elif out['gap_pct'] > 0:
        out['verdict'] = (f"明细之和比 {total_entity} 少 {out['gap_pct']}%：总计里有未单列的成员"
                          '或口径差异。占比分母用总计行，报告里写明差额，不要写"基本一致"了事')
    else:
        out['verdict'] = (f"明细之和比 {total_entity} 多 {-out['gap_pct']}%："
                          '明细里可能还混着汇总行，回到 entities 逐个检查')
    # 总计行的逐期序列（换好单位），世界 / 全国走势图直接照抄
    series = [(p, am.get(p, {}).get(total_entity)) for p in periods]
    series = [(p, v) for p, v in series if v is not None]
    mx = max(abs(v) for _, v in series)
    div, unit = nice_scale(mx)
    labels = downsample_labels([p for p, _ in series])
    sv = dict(series)
    out['total_series'] = {'entity': total_entity, 'unit': unit, 'divisor': div,
                           'labels': labels,
                           'data': [scaled(sv[p], div, mx) for p in labels]}
    return out


def check_groupings(agg: list, col: str, value_col: str, time_col: Optional[str],
                    total_entity: str, groupings: dict) -> list:
    """验证"这几个汇总行是一套划分"：成员逐期加总与总计行比，给出最大 / 最新一期差额。

    汇总行里常有几套平行的划分（区域、收入组、渠道……），它们就是 L2 结构 / L3 来源
    分析现成的维度。哪些汇总行是一套，按名称判断（数值上凑得上的组合很多是巧合），
    再用这里的对账确认。"""
    m = defaultdict(dict)
    for r in agg:
        v = parse_money(r.get(value_col))
        if v is None:
            continue
        k = str(r.get(time_col, '')).strip() if time_col else '_all'
        m[str(r.get(col, '')).strip()][k] = v
    tot = m.get(total_entity) or {}
    out = []
    for name, members in groupings.items():
        miss = [e for e in members if e not in m]
        item = {'name': name, 'members': members}
        if miss:
            item['error'] = f'这些成员不在汇总行里（名字写错或没拆出来）：{miss}'
            out.append(item)
            continue
        gaps = {}
        for p_, t in tot.items():
            if t and all(p_ in m[e] for e in members):
                gaps[p_] = (t - sum(m[e][p_] for e in members)) / t * 100
        if not gaps:
            item['error'] = '成员与总计行没有共同的期'
            out.append(item)
            continue
        last = max(gaps)
        worst = max(gaps.values(), key=abs)
        item.update({'max_gap_pct': round(worst, 3), 'last_gap_pct': round(gaps[last], 3),
                     'last_period': last})
        if abs(worst) <= 0.5:
            item['verdict'] = '逐期与总计行一致：是一套完整划分，占比可直接用这组成员'
        elif worst > 0:
            item['verdict'] = (f'成员之和比总计行少（最新一期差 {gaps[last]:.2f}%）：有成员没被归入这套划分。'
                               '占比分母用总计行，差额单列"未分类"')
        else:
            item['verdict'] = '成员之和超过总计行：成员之间有重叠，不是一套划分，不能拿来算占比'
        out.append(item)
    return out


MUST_HANDLE_HINT = ('must_handle 是决定口径的必处理项：每一项都要在 facts.json 的 data_handling 里写一条 '
                    '{"<id>": "怎么处理 + 影响多少行 / 金额"}，并写进报告的数据说明；'
                    'report_check.py --plan 逐项核对，缺一项就报错')


def build_must_handle(result: dict) -> list:
    """把 schema 里会让结论整体走样的口径陷阱汇总成必处理清单（id 稳定，facts.data_handling 按 id 回应）。"""
    q = result.get('quality') or {}
    st = result.get('structure') or {}
    items = []

    def put(id_, typ, col, what, do):
        items.append({'id': id_, 'type': typ, 'column': col, 'what': what, 'do': do})

    if st.get('aggregate_candidates'):
        put(f"aggregate_rows:{st.get('entity_col')}", 'aggregate_rows', st.get('entity_col'),
            f"{st.get('entity_col')} 里混有汇总行（{len(st['aggregate_candidates'])} 个候选）",
            '逐个确认候选是不是汇总行：是就用 split 拆出，排名 / 求和 / 占比只在明细上算并写明对账差额；'
            '不是就写明核对过、为什么不是')
    sw = q.get('sample_window')
    if sw:
        put(f"sample_window:{sw['column']}", 'sample_window', sw['column'],
            f"记录按 {sw['column']} 的 {sw['window'][0]}–{sw['window'][1]} 年窗口收录",
            f"年度趋势按 {sw['column']} 统计；按其他日期列只看结构、不读总量涨跌；数据说明写明样本口径")
    date_cols = (result.get('scene') or {}).get('date_cols') or []
    year_col = sw['column'] if sw else (date_cols[0] if date_cols else None)
    for it in q.get('issues', []):
        t, col = it['type'], it.get('column')
        if t == 'partial_year' and col == year_col and it.get('severity') == 'alert':
            put(f"partial_year:{col}:{it.get('year')}", t, col, it['detail'].split('：')[0],
                f"{it.get('year')} 年不和整年直接比：用同期比较或标明截至月份")
        elif t == 'magnitude_error':
            put(f'magnitude:{col}', t, col, it['detail'].split('。')[0],
                '求和 / 比值前剔除或修正这些行，写明条数和剔除前后的合计')
        elif t == 'shared_value':
            put(f'shared_value:{col}', t, col, it['detail'].split('——')[0],
                '求和按编号去重；比值只用编号下只有一行的记录（或先汇总再比），写明剔除了多少行')
        elif t == 'empty_list' and it.get('severity') == 'alert':
            put(f'empty_list:{col}', t, col, it['detail'].split('：')[0],
                '判断 [] 是"0 个"还是"未记录"；未记录时计数 / 均值 / 趋势只在有记录的行上算，写明覆盖率')
    for a in st.get('alias_pairs', []):
        put(f"alias:{a['id_col']}", 'alias', a['id_col'],
            f"{a['name_col']} 有 {a['n_names']} 种写法、对应 {a['n_ids']} 个 {a['id_col']}",
            f"实体分组 / 排名 / 集中度按 {a['id_col']} 做，显示名写进 names")
    return items


def _write_csv(path: str, rows: list):
    import csv
    keys = list(dict.fromkeys(k for r in rows for k in r.keys()))
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        w.writerows(rows)


# ─── CLI ──────────────────────────────────────

if __name__ == '__main__':
    import argparse

    parser = argparse.ArgumentParser(description='小虎数据导入工具')
    sub = parser.add_subparsers(dest='cmd')

    p_prev = sub.add_parser('preview', help='读取前 N 行，查看样本数据')
    p_prev.add_argument('file')
    p_prev.add_argument('--rows', type=int, default=5)
    p_prev.add_argument('--encoding', default='utf-8')

    p_schema = sub.add_parser('schema', help='推断列类型与基础统计（含场景检测）')
    p_schema.add_argument('file')
    p_schema.add_argument('--sample', type=int, default=50000)
    p_schema.add_argument('--encoding', default='utf-8')

    p_split = sub.add_parser('split', help='把汇总行（World / 合计 / 区域）与明细拆成两个文件')
    p_split.add_argument('file')
    p_split.add_argument('--col', required=True, help='实体列（structure.entity_col）')
    p_split.add_argument('--exclude-value', dest='exclude_value', action='append',
                         default=[], help='要拆出的汇总值，可重复（值里有逗号也没关系）')
    p_split.add_argument('--exclude-file', dest='exclude_file', default=None,
                         help='汇总值清单文件，每行一个')
    p_split.add_argument('--out-dir', dest='out_dir', default='.',
                         help='输出目录，默认当前工作目录')
    p_split.add_argument('--value-col', dest='value_col', default=None,
                         help='对账用的数值列，默认取第一个数值列')
    p_split.add_argument('--date-col', dest='date_col', default=None,
                         help='时间列，默认取 structure.key_cols 里的时间列')
    p_split.add_argument('--total', default=None,
                         help='总计行的值（如 World），默认取最新一期最大的汇总行')
    p_split.add_argument('--grouping-file', dest='grouping_file', default=None,
                         help='JSON {划分名: [成员汇总行...]}：逐期验证每套成员之和是否等于总计行')
    p_split.add_argument('--encoding', default='utf-8')

    from result_store import add_out_arg, save_result, print_result
    add_out_arg(p_schema)
    add_out_arg(p_split)

    p_melt = sub.add_parser('melt', help='把截面宽表（一行 = 实体，每列 = 一个类别）转成长表 CSV')
    p_melt.add_argument('file')
    p_melt.add_argument('--id-col', dest='id_col', required=True,
                        help='实体列（structure.wide_table.entity_col）')
    p_melt.add_argument('--cols', default=None,
                        help='要展开的类别列，逗号分隔；默认 structure.wide_table.measure_cols')
    p_melt.add_argument('--var-name', dest='var_name', default='类别',
                        help='长表里类别列的列名，默认 "类别"')
    p_melt.add_argument('--value-name', dest='value_name', default='数量',
                        help='长表里数值列的列名，默认 "数量"')
    p_melt.add_argument('--add-total', dest='add_total', action='store_true',
                        help='另写 <stem>.totals.csv（实体、合计）')
    p_melt.add_argument('--out', default=None,
                        help='长表 CSV 路径，默认 ./analysis/<输入文件名>.long.csv')
    p_melt.add_argument('--json-out', dest='json_out', default=None,
                        help='结果 JSON 保存路径（默认与长表 CSV 同名、扩展名 .json）')
    p_melt.add_argument('--encoding', default='utf-8')

    p_scene = sub.add_parser('scene', help='仅输出场景检测结果')
    p_scene.add_argument('file')
    p_scene.add_argument('--sample', type=int, default=50000)
    p_scene.add_argument('--encoding', default='utf-8')

    args = parser.parse_args()

    def _die(e):
        # 错误同时进 stdout JSON（弱模型只读 stdout）与非零退出码
        print(json.dumps({'error': str(e)}, ensure_ascii=False))
        print(str(e), file=sys.stderr)
        sys.exit(1)

    if args.cmd == 'preview':
        try:
            records = load_head(args.file, args.rows, encoding=args.encoding)
        except (ValueError, OSError) as e:
            _die(e)
        if LAST_LOAD_INFO.get('source_format') or LAST_LOAD_INFO.get('warnings'):
            # 文件不是标准 CSV（键值对行 / 非默认分隔符）或读法可疑：格式说明和警告
            # 跟样本一起进 stdout，不能只打 stderr
            out = {k: LAST_LOAD_INFO[k] for k in ('source_format', 'warnings')
                   if LAST_LOAD_INFO.get(k)}
            out['rows'] = records
            print(json.dumps(out, ensure_ascii=False, indent=2))
        else:
            print(json.dumps(records, ensure_ascii=False, indent=2))

    elif args.cmd == 'schema':
        try:
            records = load_data(args.file, encoding=args.encoding,
                                sample=args.sample)
        except (ValueError, OSError) as e:
            _die(e)
        load_info = dict(LAST_LOAD_INFO)
        result = get_schema(records)
        # 抽样时 get_schema 只见样本：total_rows 必须还原为文件真实行数，
        # 否则 >5 万行的文件一律被播报成"恰好 50000 行"
        if load_info.get('sampled'):
            result['analyzed_rows'] = len(records)
            result['total_rows'] = load_info['total_rows']
            result['sampled'] = True
        if load_info.get('source_format'):
            result['source_format'] = load_info['source_format']
        if load_info.get('warnings'):
            result['load_warnings'] = load_info['warnings']
        result['scene'] = detect_scene(records, result)
        date_cols = result['scene'].get('date_cols', [])
        result['quality'] = get_quality(records, result, date_cols)
        structure = detect_structure(records, result, date_cols)
        result['structure'] = structure
        # scene 先算、structure 后算：截面宽表要靠 structure.wide_table 回填
        # （只把 generic 改成 cross_section_wide，其他场景不动）
        result['scene'] = wide_scene(result['scene'], structure.get('wide_table'))
        issues = result['quality'].setdefault('issues', [])
        if structure.get('aggregate_candidates'):
            issues.insert(0, {
                'type': 'aggregate_rows', 'column': structure['entity_col'],
                'count': len(structure['aggregate_candidates']),
                'detail': structure['hint'],
                'examples': [c['value'] for c in
                             structure['aggregate_candidates'][:5]]})
        for a, b in structure.get('redundant_pairs', []):
            issues.append({
                'type': 'redundant_columns', 'column': a, 'count': 1,
                'detail': f'{a} 与 {b} 一一对应（同一实体的两种写法），'
                          '分组 / 交叉分析只用其中一列'})
        # 标准化文件：欧式数字 / dd-mm-yyyy 日期 / 键值对行 / 非默认分隔符的文件，
        # 下游脚本直接读原文件会读错（pandas 不认 184.036,98 €，parse_date 把 dd-mm 当 mm-dd，
        # data_analyze 按制表符读 .txt）。转写后落一个标准 CSV，第二步起一律用它
        plan = normalize_plan(result)
        sf = (load_info.get('source_format') or {}).get('kind')
        if plan or sf in ('kv_lines', 'delimited'):
            import os
            stem = os.path.splitext(os.path.basename(args.file))[0]
            out_dir = os.path.dirname(os.path.expanduser(args.out)) if args.out else 'analysis'
            norm_path = os.path.join(out_dir or '.', f'{stem}.normalized.csv')
            full = records
            if load_info.get('sampled'):
                full = load_data(args.file, encoding=args.encoding)
            if out_dir:
                os.makedirs(out_dir, exist_ok=True)
            _write_csv(norm_path, apply_normalize(full, plan))
            why = [f"{p['column']}：{p['from']} → {p['to']}" for p in plan[:8]]
            if len(plan) > 8:
                why.append(f'…共 {len(plan)} 列')
            if sf:
                why.insert(0, load_info['source_format']['detail'])
            result['normalized'] = {
                'file': os.path.abspath(norm_path), 'rows': len(full),
                'conversions': plan,
                'hint': ('原文件有下游脚本读不对的写法（' + '；'.join(why) + '）。'
                         '已转写成标准 CSV（列名不变，数字是纯数字、日期是 yyyy-mm-dd）：'
                         '第二步起 split / melt / data_analyze / data_timeseries / data_business / '
                         'data_insights / chart_data 一律读 normalized.file，不要再读原文件'),
            }
            result['quality'].setdefault('issues', []).insert(0, {
                'type': 'normalized', 'column': None, 'count': len(plan),
                'detail': result['normalized']['hint']})
        import os
        out_dir = os.path.dirname(os.path.expanduser(args.out)) if args.out else 'analysis'
        stem = os.path.splitext(os.path.basename(args.file))[0]
        if load_info.get('derived_columns'):
            result['derived_columns'] = load_info['derived_columns']
            result['derived_hint'] = ('对象数组字段已展开成派生列（原列保留，normalized.file 里也有）：<列>.<ID 键> 是税号 / 编码'
                                      '（多个用 "; " 连接），实体分组 / 去重 / 排名用它；<列>.n 是数组长度，空数组 [] 记为空值')
        # 别名全量对照落盘：stdout 只留例子，report_check 用全量查"同一实体被拆成两个"
        variants = {a['id_col']: a.pop('variants') for a in structure.get('alias_pairs', []) if 'variants' in a}
        if variants:
            os.makedirs(out_dir or '.', exist_ok=True)
            vpath = os.path.abspath(os.path.join(out_dir or '.', f'{stem}.aliases.json'))
            with open(vpath, 'w', encoding='utf-8') as f:
                json.dump(variants, f, ensure_ascii=False)
            for a in structure['alias_pairs']:
                a['variants_file'] = vpath
        mh = build_must_handle(result)
        if mh:
            # 放在最前面：stdout 一屏就能看到要处理的口径项
            result = {'total_rows': result['total_rows'], 'must_handle': mh,
                      'must_handle_hint': MUST_HANDLE_HINT, **result}
        path = save_result(result, 'data_import', args)
        print_result(result, args, path)

    elif args.cmd == 'split':
        try:
            records = load_data(args.file, encoding=args.encoding)
        except (ValueError, OSError) as e:
            _die(e)
        if args.col not in (records[0].keys() if records else []):
            _die(f"列不存在: {args.col}，可选: {list(records[0].keys()) if records else []}")
        values = {v.strip() for v in args.exclude_value if v.strip()}
        if args.exclude_file:
            with open(args.exclude_file, encoding='utf-8') as f:
                values |= {line.strip() for line in f if line.strip()}
        if not values:
            _die('需要 --exclude-value 或 --exclude-file 指定要拆出的汇总值')
        present = {str(r.get(args.col, '')).strip() for r in records}
        unmatched = sorted(values - present)
        detail, agg = split_aggregates(records, args.col, values)
        import os
        stem = os.path.splitext(os.path.basename(args.file))[0]
        out_dir = os.path.expanduser(args.out_dir)
        os.makedirs(out_dir, exist_ok=True)
        detail_path = os.path.join(out_dir, f'{stem}.detail.csv')
        agg_path = os.path.join(out_dir, f'{stem}.aggregates.csv')
        _write_csv(detail_path, detail)
        if agg:
            _write_csv(agg_path, agg)
        result = {
            'detail_file': detail_path,
            'aggregates_file': agg_path if agg else None,
            'detail_rows': len(detail), 'aggregate_rows': len(agg),
            'excluded_values': sorted(values & present),
            'unmatched_values': unmatched,
            'note': '后续排名 / 求和 / 占比 / 分布统计用 detail_file；'
                    '总计 / 区域对比用 aggregates_file，占比分母用总计行。'
                    '报告里的对账差、膨胀倍数、未分类占比只取本输出的 reconcile',
        }
        if agg:
            sch = get_schema(records)
            dcols = detect_scene(records, sch).get('date_cols', [])
            st = detect_structure(records, sch, dcols)
            keys = st.get('key_cols') or []
            time_col = args.date_col or (keys[1] if len(keys) == 2 else None)
            vcol = args.value_col or _pick_value_col(
                records, sch, dcols + ([time_col] if time_col else []))
            if vcol:
                rec = reconcile_split(detail, agg, args.col, vcol, time_col,
                                      args.total)
                if rec.get('error'):
                    _die(rec['error'])
                if rec:
                    result['reconcile'] = rec
                    if args.grouping_file:
                        with open(os.path.expanduser(args.grouping_file), encoding='utf-8') as f:
                            gdef = json.load(f)
                        result['groupings'] = check_groupings(agg, args.col, vcol, time_col,
                                                              rec['total_entity'], gdef)
                        # 每套划分的成员行单独落一个 CSV：第三步在它上面直接跑
                        # --contribution / --mix / chart_data share，不用再手工过滤汇总行
                        for g in result['groupings']:
                            if g.get('error'):
                                continue
                            members = set(g['members'])
                            rows = [r for r in agg if str(r.get(args.col, '')).strip() in members]
                            safe = ''.join(c if c.isalnum() or c in '_-' else '_' for c in g['name'])
                            gpath = os.path.join(out_dir, f'{stem}.group_{safe}.csv')
                            _write_csv(gpath, rows)
                            g['file'] = gpath
                            g['rows'] = len(rows)
                        result['grouping_files'] = {g['name']: g['file'] for g in result['groupings'] if g.get('file')}
                        result['grouping_files_note'] = (
                            '每套划分的成员逐期数据已单独落盘（只含这套划分的汇总行）：'
                            'L2 占比用 chart_data.py share <file> --denominator sum，'
                            'L3 用 data_business.py <file> --contribution / --mix，不用再从 aggregates 里手工过滤')
                    result['groupings_note'] = (
                        '汇总行里往往有几套平行的划分（地理：区域；非地理：收入组、渠道、产品线……），'
                        '每一套都是现成的结构维度。按名称把成套的汇总行挑出来写进 groups.json'
                        '（{"区域": [...], "收入组": [...]}），重跑 split 加 --grouping-file groups.json 对账；'
                        '第二步 L2 / L3 对每套通过对账的划分都做占比走势和增量来源')
        path = save_result(result, 'data_import', args)
        print_result(result, args, path)

    elif args.cmd == 'melt':
        try:
            records = load_data(args.file, encoding=args.encoding)
        except (ValueError, OSError) as e:
            _die(e)
        avail = list(records[0].keys()) if records else []
        if args.id_col not in avail:
            _die(f"列不存在: {args.id_col}，可选: {avail}")
        sch = get_schema(records)
        dcols = detect_scene(records, sch).get('date_cols', [])
        st = detect_structure(records, sch, dcols)
        wide = st.get('wide_table')
        note = None
        if args.cols:
            cols = [c.strip() for c in args.cols.split(',') if c.strip()]
            missing = [c for c in cols if c not in avail]
            if missing:
                _die(f"列不存在: {missing}，可选: {avail}")
        elif wide and wide['entity_col'] == args.id_col:
            cols = wide['measure_cols']
        else:
            # 不是 schema 判出的宽表（或实体列不同）：退而取全部非时间 / 非 id 的数值列
            cols = [c['name'] for c in sch['columns'] if c['type'] == 'numeric'
                    and c['name'] != args.id_col and c['name'] not in dcols
                    and not _TIME_NAME_RE.search(str(c['name']).strip())
                    and not is_year_col(c['name'], [r.get(c['name']) for r in records[:2000]])
                    and not is_id_col(c['name'], [r.get(c['name']) for r in records])]
            note = ('schema 没把这份数据判成宽表，--cols 缺省取了全部非时间 / 非 id 的数值列：'
                    f'{cols}；不对就用 --cols 明确指定')
        if not cols:
            _die(f"没有可展开的类别列，用 --cols 指定，可选: {avail}")
        import os
        stem = os.path.splitext(os.path.basename(args.file))[0]
        long_path = os.path.expanduser(args.out or os.path.join('analysis', f'{stem}.long.csv'))
        if long_path.lower().endswith('.json'):
            # --out 是长表 CSV；给成 .json 多半是把它当结果文件了：JSON 存这里，长表换成同名 .csv
            if not args.json_out:
                args.json_out = long_path
            long_path = os.path.splitext(long_path)[0] + '.long.csv'
            _note('warnings', f'--out 是长表 CSV 路径，给的是 .json：结果 JSON 存到 {args.json_out}，'
                              f'长表写到 {long_path}')
        out_dir = os.path.dirname(long_path)
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        melted = melt_wide(records, args.id_col, cols, args.var_name, args.value_name)
        _write_csv(long_path, melted['long'])
        totals_path = None
        if args.add_total:
            totals_path = os.path.splitext(long_path)[0] + '.totals.csv'
            _write_csv(totals_path, melted['totals'])
        result = {'long_file': long_path, 'totals_file': totals_path,
                  'id_col': args.id_col, 'var_cols': cols}
        result.update(melted['summary'])
        if note:
            result['note'] = note
        if LAST_LOAD_INFO.get('warnings'):
            result['warnings'] = LAST_LOAD_INFO['warnings']
        result['next'] = (
            f'下一步在长表 {long_path} 上跑：'
            f'data_analyze.py --groupby --group-col "{args.var_name}" --value-col "{args.value_name}"'
            f'（各类别合计 / 均值）、--group-col "{args.id_col}"（各实体合计）；'
            f'data_business.py --pareto --group-col "{args.var_name}" 或 "{args.id_col}" --value-col "{args.value_name}"'
            f'（集中度）。类别间关系用占比口径：先在原宽表上跑 data_analyze.py --row-share '
            f'--label-col "{args.id_col}"（产出 share.csv：实体、合计、规模档、<类别>_占比），'
            '再在 share.csv 上用 *_占比 列跑 --correlation / --cluster（直接拿计数做相关只会得到"大实体各类都多"）。'
            '数量是计数不是率：没有人口 / 面积分母时报告只能比"量"，不能比"率"')
        json_path = os.path.expanduser(args.json_out or (os.path.splitext(long_path)[0] + '.json'))
        result = {'_files': (f'长表 CSV：{long_path}'
                             + (f'；实体合计 CSV：{totals_path}' if totals_path else '')
                             + f'；本结果 JSON：{json_path}（--out 是长表 CSV，结果 JSON 用 --json-out 改位置）'),
                  'json_file': json_path, **result}
        save_result(result, 'data_import', argparse.Namespace(cmd='melt', out=json_path))
        print(json.dumps(result, ensure_ascii=False, indent=2))

    elif args.cmd == 'scene':
        try:
            records = load_data(args.file, encoding=args.encoding,
                                sample=args.sample)
        except (ValueError, OSError) as e:
            _die(e)
        sch = get_schema(records)
        sc = detect_scene(records, sch)
        if sc['scene'] == 'generic':
            # 与 schema 子命令一致：generic 时看 structure 有没有判出截面宽表
            sc = wide_scene(sc, detect_structure(records, sch, sc.get('date_cols', []))
                            .get('wide_table'))
        print(json.dumps(sc, ensure_ascii=False, indent=2))

    else:
        parser.print_help()

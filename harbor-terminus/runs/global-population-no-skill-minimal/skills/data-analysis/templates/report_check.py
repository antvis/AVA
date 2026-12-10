#!/usr/bin/env python3
"""
小虎报告自检 — 报告输出前核对图表数据；离线评测时核对整份报告

位置：<Base directory>/templates/report_check.py（分析脚本在同级的 algorithms/ 下，data_import 由 sys.path 追加引入）

为什么需要：规则写进 SKILL.md 以后，模型依然会凭印象填图表数组、心算倍数、
把没算过的数字写进正文（"翻了 1.7 倍"、迷你图终点值与正文矛盾、markPoint 标错年份）。
这些错误不靠自觉，靠机械核对。

核对内容：
  1. 图表数值（advchart series / minichart / advminichart）：横轴是数据里的期时，
     每个 (期, 值) 必须等于该期某个实体的真实值（允许常见单位换算）或事实清单里的数；
     其余图表数值必须能在数据或事实清单里找到
  2. 正文与 kpi-row 里带单位的数字（% / 倍 / 亿 / 万 / 百万……）和带小数的数字，
     必须能在事实清单（--facts，可传多份：3c 事实清单、各脚本的 JSON 输出）里找到
  3. 图表结构：横轴止于数据最新一期之前（截断）；markPoint / markLine 的坐标不在横轴上，
     或标注文字里的年份与坐标不一致；advchart 含 function / 顶层 title / 非法 JSON
  4. 歧义表述："翻了 X 倍" / "增长了 X 倍"

数据层与表现层分开核对：
  - 数据层（强约束）：每个 (横轴标签, 数值) 配对、markPoint 坐标与数值、排名名次，
    必须能在原始数据或事实清单里找到同一配对；系列长度必须等于横轴长度
  - 表现层（不核对）：图表类型、选哪几条系列、排序、坐标轴 / 颜色 / 图例 / 标签样式、
    用 series.data 还是 ECharts dataset + encode——都由模型按分析目的自由决定。
    因为按配对核对，重排、截取子集、换图型都不影响结果；改了数值或配错标签才会报错

两种用法：
  ① 技能第三步（可选，早发现早改）：核对事实清单里的 charts
     python3 report_check.py --plan facts.json --facts panel.json --facts split.json \\
         [--data 原始数据.csv --value-col Value --date-col Year --entity-col "Country Name"]
  ② 技能第四步：核对报告草稿（草稿不含 xiaohu-report 标记）——图表按 ① 的规则核对；正文数字必须在
     facts.json 或脚本输出里；句后的 <!--check {...}--> 断言逐条复算；名次 / 最高级 / 全称判断
     所在的行必须带断言；外部知识标 <!--external--> 且带推测语气；表格、标题、后续建议等表述规则
     python3 report_check.py report_draft.md --facts facts.json --facts panel.json ... \\
         [--data 明细.csv --value-col Value --date-col Year --entity-col "Country Name"]
     截面宽表：[--data 宽表.csv --entity-col 区域]（不传 --value-col / --date-col）
     第四步带 --title "<≤15 字短标题>"：核短标题格式；第五步模型把草稿删四种注释、包 start / end 块
     （title 用它）、建议放 end 之后直接输出
  ③ 离线评测已输出的报告（可选）：只核输出格式（标记围栏、title 一致、start 前后的过程文字、残留注释、
     建议的位置）和"正文 = 草稿删四种注释"；断言已按要求删掉，不再要求断言、不复算比较句
     python3 report_check.py 已输出的报告.md --final --draft report_draft.md [--facts ... 时图表 / 数字照常核]

行内断言（写在它验证的那句话后面，同一行；输出报告时连同注释一起删掉）：
  <!--check {"op": "rank", "entity": "Nigeria", "period": "1960", "expect": 14}-->
  引用写法："{panel.json:panel.growth.fastest_all[0].entity}" 取脚本输出；"{键}" 取 facts.json
  op 同 report_data.py 头部注释：> >= < <= == sign between sum argmax argmin topn cross trend
  count members all rank max_in

截面宽表（一行一个实体、每列一个类别计数，没有时间列）：--data 只传 --entity-col，列名充当 period，
  伪 period __total__ = 行合计；rank 用 "col" 指定列、省略按行合计排名；max_in 验证"实体在哪些列排第 N"

facts.json 的 charts 格式：
  "charts": {
    "印度与中国人口走势": {
      "labels": ["1960", ..., "2024"],
      "series": [{"name": "印度", "data": [...]}, {"name": "中国", "data": [...]}],
      "mark": {"period": "2021", "text": "印度超过中国"},   # 可选：markPoint / markLine
      "rank": false,                                      # 可选：排名序列（小整数）只查结构
      "derived": "逐年增速 = 当年 / 上年 - 1"               # 可选：数据里没有的派生序列，写明算法
    }
  }

输出 JSON：errors（必须修）/ warnings（逐条确认）/ stats；有 errors 时退出码 1。
找不到的数字只有两种处理：回第三步写进 facts.json（算出来），或从报告里删掉。
"""

import bisect
import hashlib
import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'algorithms'))  # 分析脚本（data_import 等）在 algorithms/ 下

# 图表 / 正文数字允许的单位换算：显示值 × scale = 原始值
_CHART_SCALES = (1, 1e3, 1e4, 1e6, 1e8, 1e9, 0.01)
_UNIT_SCALE = {'亿': 1e8, '万': 1e4, '百万': 1e6, '千万': 1e7, '千': 1e3,
               'k': 1e3, 'K': 1e3, 'M': 1e6, 'B': 1e9, 'bn': 1e9}
_APPROX = ('约', '近', '大约', '将近', '接近', '超过', '逾', '不足', '不到', '上下',
           '左右', '多', '余')
_NUM = r'[+\-−－]?\d[\d,]*(?:\.\d+)?'
_PROSE_RE = re.compile(
    r'(?P<pre>约|近|大约|将近|接近|超过|逾|不足|不到)?\s*'
    r'(?P<num>' + _NUM + r')\s*'
    r'(?P<unit>个百分点|百分点|%|％|倍|千万|百万|亿|万|千|pp)?')
_QUANTILE_DEF_RE = re.compile(r'(头部|尾部|底部|顶部|前|后)\s*$')
_AMBIG_RE = re.compile(r'(翻了\s*' + _NUM + r'\s*倍|(增长|增加|上涨|提高|扩大)了?\s*'
                       + _NUM + r'\s*倍)')
_YEAR_RE = re.compile(r'(?<!\d)(1[89]\d\d|20\d\d)(?!\d)')
_FENCE_RE = re.compile(r'```([\w-]*)\s*\n(.*?)\n```', re.S)
_INLINE_MINI_RE = re.compile(r'`minichart:(\{.*?\})`')
# 图表声明的单位（minichart.unit、yAxis.name 里的"（亿）"）→ 显示值 × scale = 原始值；长的先匹配
_AXIS_UNITS = (('千亿', 1e11), ('百亿', 1e10), ('十亿', 1e9), ('千万', 1e7), ('百万', 1e6), ('亿', 1e8),
               ('万', 1e4), ('千', 1e3))
_NON_CATEGORY = ('pie', 'sankey', 'graph', 'wordCloud', 'funnel', 'scatter',
                 'effectScatter', 'tree', 'treemap', 'sunburst', 'gauge', 'heatmap')


def _declared_scale(unit_text):
    """图表声明了单位时只允许这一种换算；没声明或是 % 等非量级单位时返回 None（不限制）。"""
    t = str(unit_text or '')
    for u, s in _AXIS_UNITS:
        if u in t:
            return (s,)
    for u in ('M', 'B', 'K', 'k', 'bn'):
        if re.search(r'(?<![A-Za-z])' + u + r'(?![A-Za-z])', t):
            return (_UNIT_SCALE[u],)
    return None


# 显示名 → 数据里的原名（底稿 names 登记，如 {"India": "印度"}）：图表和正文用读者熟悉的名字，
# 核对时换回原名再和数据比
_ALIAS = {}


def _label_key(v):
    s_ = str(v).strip()
    return _ALIAS.get(s_, s_)


def _walk_pairs(obj, out):
    """事实里的 (标签, 数值) 配对：charts 格式、dataset 格式、list[dict] 记录、{标签: 数值} 映射。
    派生序列（增速、占比、贡献……）按配对核对，报告里重排、截取、换图型都不影响。"""
    def add(label, v):
        x = _num(v) if not isinstance(v, bool) else None
        if label is not None and x is not None and math.isfinite(x):
            out.setdefault(_label_key(label), []).append(x)

    if isinstance(obj, dict):
        labels = obj.get('labels')
        if isinstance(labels, list):
            ser = obj.get('series')
            ser = [ser] if isinstance(ser, dict) else ser
            for s in ser if isinstance(ser, list) else []:
                data = s.get('data') if isinstance(s, dict) else s
                for lb, v in zip(labels, data if isinstance(data, list) else []):
                    add(lb, v.get('value') if isinstance(v, dict) else v)
            if isinstance(obj.get('data'), list):
                for lb, v in zip(labels, obj['data']):
                    add(lb, v)
        src = obj.get('source')
        if isinstance(src, list):
            dims = obj.get('dimensions')
            for lb, cols in _dataset_rows(src, dims)[1]:
                for v in cols.values():
                    add(lb, v)
        nums = {k: v for k, v in obj.items()
                if not isinstance(v, (dict, list, bool)) and _num(v) is not None}
        if len(nums) >= 3:
            for k, v in nums.items():
                add(k, v)
        for v in obj.values():
            if isinstance(v, (dict, list)):
                _walk_pairs(v, out)
    elif isinstance(obj, list):
        if len(obj) >= 2 and all(isinstance(x, dict) for x in obj):
            keys = [k for k in obj[0] if isinstance(obj[0][k], str)]
            for rec in obj:
                for k in keys:
                    for kk, v in rec.items():
                        if kk != k and not isinstance(v, (dict, list)):
                            add(rec.get(k), v)
        for v in obj:
            if isinstance(v, (dict, list)):
                _walk_pairs(v, out)


def _dataset_rows(source, dims=None):
    """ECharts dataset.source → (列名列表, [(类目, {列名: 值})])。首列（或第一个字符串列）是类目。"""
    rows = []
    if not source:
        return [], rows
    if all(isinstance(r, dict) for r in source):
        names = list(source[0].keys())
        cat = next((k for k in names if isinstance(source[0][k], str)), names[0])
        for r in source:
            rows.append((r.get(cat), {k: r.get(k) for k in names if k != cat}))
        return [cat] + [k for k in names if k != cat], rows
    if all(isinstance(r, list) for r in source):
        body = source
        if dims:
            names = [d.get('name') if isinstance(d, dict) else d for d in dims]
        elif all(isinstance(x, str) for x in source[0]):
            names, body = list(source[0]), source[1:]
        else:
            names = list(range(len(source[0])))
        for r in body:
            if r:
                rows.append((r[0], {names[i] if i < len(names) else i: r[i]
                                    for i in range(1, len(r))}))
        return names, rows
    return [], rows


def _num(s):
    try:
        return float(str(s).replace(',', '').replace('−', '-').replace('－', '-'))
    except (TypeError, ValueError):
        return None


def _decimals(s: str) -> int:
    s = str(s)
    return len(s.split('.')[1]) if '.' in s else 0


class Pool:
    """排好序的参考数值池，按单位换算 + 显示精度做区间查找。"""

    def __init__(self, values):
        vals = set()
        for v in values:
            if v is None or not math.isfinite(v):
                continue
            vals.add(v)
            vals.add(abs(v))
        self.vals = sorted(vals)

    def hit(self, x: float, tol: float, scales) -> bool:
        for s in scales:
            lo, hi = (x - tol) * s, (x + tol) * s
            if s < 0:
                lo, hi = hi, lo
            i = bisect.bisect_left(self.vals, min(lo, hi) - 1e-9 * abs(hi))
            if i < len(self.vals) and self.vals[i] <= max(lo, hi) + 1e-9 * abs(hi):
                return True
        return False

    def nearest(self, x: float, tol: float, scales):
        """区间内离 x 最近的池值（已除回显示单位）；没有命中返回 None。
        用来区分"精确命中"和"靠显示精度容差撞上"（整数 50 命中 49.6）。"""
        best = None
        for s in scales:
            lo, hi = sorted(((x - tol) * s, (x + tol) * s))
            i = bisect.bisect_left(self.vals, lo - 1e-9 * abs(hi))
            while i < len(self.vals) and self.vals[i] <= hi + 1e-9 * abs(hi):
                d = abs(self.vals[i] / s - x)
                if best is None or d < best[0]:
                    best = (d, self.vals[i] / s)
                i += 1
        return None if best is None else best[1]

    def __len__(self):
        return len(self.vals)


def _walk_numbers(obj, out):
    if isinstance(obj, bool):
        return
    if isinstance(obj, (int, float)):
        out.append(float(obj))
    elif isinstance(obj, str):
        v = _num(obj)
        if v is not None:
            out.append(v)
    elif isinstance(obj, dict):
        for v in obj.values():
            _walk_numbers(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _walk_numbers(v, out)


def _walk_sequences(obj, out):
    """事实里的数值数组（含 list[dict] 的逐列），派生图表序列应当原样来自其中之一。"""
    if isinstance(obj, dict):
        for v in obj.values():
            _walk_sequences(v, out)
    elif isinstance(obj, list):
        nums = [_num(x) if not isinstance(x, bool) else None for x in obj]
        if len(obj) >= 3 and all(v is not None for v in nums):
            out.append(nums)
        if len(obj) >= 3 and all(isinstance(x, dict) for x in obj):
            for k in obj[0]:
                col = [_num(x.get(k)) if not isinstance(x.get(k), bool) else None
                       for x in obj]
                if all(v is not None for v in col):
                    out.append(col)
        for v in obj:
            if isinstance(v, (dict, list)):
                _walk_sequences(v, out)


def load_facts(paths, pairs=None):
    """返回 (全部数值, 数值数组)；传入 pairs 字典时顺带收集 (标签, 数值) 配对。"""
    nums, seqs = [], []

    def take(obj):
        _walk_numbers(obj, nums)
        _walk_sequences(obj, seqs)
        if pairs is not None:
            _walk_pairs(obj, pairs)

    for p in paths:
        with open(os.path.expanduser(p), encoding='utf-8') as f:
            txt = f.read()
        try:
            take(json.loads(txt))
        except json.JSONDecodeError:
            # 容忍 stdout 里混了日志行：逐行找 JSON
            for line in txt.splitlines():
                line = line.strip()
                if line.startswith(('{', '[')):
                    try:
                        take(json.loads(line))
                    except json.JSONDecodeError:
                        pass
    return nums, seqs


TOTAL_KEY = '__total__'   # 宽表模式的伪 period：该行全部数值列之和，rank / max_in 省略列名时按它排


def _wide_numeric_cols(recs, entity_col, parse_money):
    """宽表里的数值列：parse_money 能解析、且多数行是数值的列（实体列除外）。"""
    cols = []
    for c in recs[0]:
        if c == entity_col:
            continue
        n_num = sum(1 for r in recs if parse_money(r.get(c)) is not None)
        n_fill = sum(1 for r in recs if str(r.get(c) or '').strip())
        if n_fill and n_num * 2 > n_fill:
            cols.append(c)
    return cols


def load_data_values(paths, value_col, date_col, entity_col=None):
    """长表 / 面板：value_col 为值，date_col 为期，entity_col 为实体。
    截面宽表（没有 date_col、没有 value_col、一行一个实体、每列一个类别）：列名充当 period，
    ent[实体][列名] = 值，再加伪 period __total__ = 行合计；by_period 也按列名建池。"""
    from data_import import load_data, parse_money
    by_period, allv, ent = {}, [], {}
    for p in paths:
        recs = load_data(os.path.expanduser(p))
        if not recs:
            continue
        if not value_col and not date_col:
            if not entity_col or entity_col not in recs[0]:
                raise ValueError(f'截面宽表要传 --entity-col（实体列）：{entity_col!r} 不在列里，'
                                 f'可选: {list(recs[0].keys())}')
            cols = _wide_numeric_cols(recs, entity_col, parse_money)
            if not cols:
                raise ValueError('宽表里没有数值列：截面模式要求每列一个类别计数 / 指标；'
                                 '长表请传 --value-col（面板再加 --date-col）')
            for r in recs:
                e = str(r.get(entity_col, '')).strip()
                row = ent.setdefault(e, {})
                tot = 0.0
                for c in cols:
                    v = parse_money(r.get(c))
                    if v is None:
                        continue
                    allv.append(v)
                    by_period.setdefault(c, []).append(v)
                    row[c] = row.get(c, 0.0) + v
                    tot += v
                row[TOTAL_KEY] = row.get(TOTAL_KEY, 0.0) + tot
                allv.append(tot)
                by_period.setdefault(TOTAL_KEY, []).append(tot)
            continue
        if value_col not in recs[0]:
            raise ValueError(f'列不存在: {value_col}，可选: {list(recs[0].keys())}')
        for r in recs:
            v = parse_money(r.get(value_col))
            if v is None:
                continue
            allv.append(v)
            if date_col:
                k = str(r.get(date_col, '')).strip()
                by_period.setdefault(k, []).append(v)
                if entity_col:
                    e = str(r.get(entity_col, '')).strip()
                    ent.setdefault(e, {})[k] = ent.setdefault(e, {}).get(k, 0.0) + v
    return by_period, allv, ent


class Checker:
    def __init__(self, facts, by_period, all_data, entities=None, seqs=None, pairs=None,
                 has_time=None):
        self.entities = entities or {}
        self.seqs = seqs or []
        self.pairs = {k: Pool(v) for k, v in (pairs or {}).items()}
        self.facts = Pool(facts)
        self.data_all = Pool(all_data)
        self.by_period = {k: Pool(v) for k, v in by_period.items()}
        # 数据有时间轴（传了 --date-col）才有"最新一期 / 截断 / 抽点 / 时间窗"这些概念；
        # 截面宽表的 by_period 键是列名，不是期
        self.has_time = bool(by_period) if has_time is None else bool(has_time)
        self.last_period = max(by_period) if by_period and self.has_time else None
        self._period_keys = sorted(by_period, key=len, reverse=True)
        self._rank_cache = {}
        self.n_claims = 0         # 草稿里执行过的行内断言数
        self.cjk_report = False   # 报告正文是中文时，图上的实体名也要是中文
        self.errors, self.warnings = [], []
        self.suggestions = []     # 文风 / 版式建议：不影响通过，酌情采纳
        self.n_checked = 0
        self._chart_arrays = []   # [(where, 系列名, 数值元组)]：advchart 各系列，用于查迷你图重复画同一组数据
        self._mini_arrays = []    # [(where, 数值元组)]

    # ── 图表去重 ──
    @staticmethod
    def _value_tuple(data):
        """系列 / 迷你图的数据数组 → 数值元组（dict 取 value，[x, y] 取 y），不足 3 个数值返回 None。"""
        out = []
        for d in data if isinstance(data, list) else []:
            if isinstance(d, dict):
                d = d.get('value')
            if isinstance(d, list):
                d = d[-1] if d else None
            x = _num(d)
            if x is None:
                return None
            out.append(round(x, 6))
        return tuple(out) if len(out) >= 3 else None

    def _remember_chart_series(self, where, series, ds_series):
        for s in series:
            if isinstance(s, dict):
                t = self._value_tuple(s.get('data'))
                if t:
                    self._chart_arrays.append((where, str(s.get('name', '')), t))
        for name, _ls, data in ds_series or []:
            t = self._value_tuple(data)
            if t:
                self._chart_arrays.append((where, str(name), t))

    def check_too_simple(self, where, opt, series, ds_series):
        """单系列、≤ 3 个值、没有标注的 advchart：信息量太小，该用行内迷你图。"""
        if ds_series:
            return
        real = [s for s in series if isinstance(s, dict)]
        if len(real) != 1:
            return
        s = real[0]
        if s.get('type') not in ('bar', 'line', 'pie', None):
            return
        if any(s.get(k) for k in ('markPoint', 'markLine', 'markArea')):
            return
        data = s.get('data')
        if not isinstance(data, list) or not 1 <= len(data) <= 3:
            return
        kind = '饼图' if s.get('type') == 'pie' else '柱 / 折线图'
        self.warn('advchart_too_simple', where,
                  f'单系列 {kind}只有 {len(data)} 个值、没有标注：信息量太小，占不起整行 advchart，'
                  '改成行内迷你图（`minichart:`）紧跟那句话；advchart 留给全部类目 / 全部期 / 多系列 / 带标注的内容')

    # 图表数量上限：超过就是"同一信息画了好几遍"或"每个 bullet 都塞图"
    MAX_ADVCHART = 10
    MAX_MINICHART = 10

    def check_duplicates(self):
        """迷你图的数值数组和某张 advchart 的一条系列完全相同：同一组数据画了两遍；
        两张 advchart 的某条系列完全相同：同一组数据画了两张图。两者都是 error（重复图是最常见的图表问题）。
        顺带查图表总数和实体颜色一致性。"""
        index, reported = {}, set()
        for where, name, t in self._chart_arrays:
            first = index.setdefault(t, (where, name))
            if first[0] != where and (first[0], where, t) not in reported:
                reported.add((first[0], where, t))
                self.err('chart_duplicate_series', where,
                         f'系列「{name}」的数值与 {first[0]}{"的「" + first[1] + "」系列" if first[1] else ""}'
                         f'完全相同（{len(t)} 个值）：同一组数据画了两张图，保留一张；'
                         '另一张要么换成这组数据的另一个切面（子集 / 占比 / 排名），要么删掉')
        # 迷你图 vs advchart：完全相同（容差 0.6%，8.97 和 9.0 这种四舍五入差异也算同一组数）→ error；
        # 迷你图 ≥ 3 个值全部落在同一条 advchart 系列里（子集）→ error：主图已经画了，迷你图只是把它缩小再画一遍
        def _same(x, y):
            return abs(x - y) <= max(abs(y) * 0.006, 0.05)

        for where, t in self._mini_arrays:
            hit = index.get(t)
            if not hit:
                for ct, (cw_, cn_) in index.items():
                    if len(ct) == len(t) and all(_same(x, y) for x, y in zip(t, ct)):
                        hit = (cw_, cn_)
                        break
            if hit:
                cw, cn = hit
                self.err('chart_duplicate_data', where,
                         f'数据与 {cw}{"的「" + cn + "」系列" if cn else ""}相同（{len(t)} 个值，含四舍五入）：'
                         '同一组数据不画两遍，迷你图改画句子里说到的局部（子集 / 两项对比 / 单实体），或删掉')
                continue
            # 子集只在"占了主图系列一半以上的点"时算重复：画主图里的一两个实体、一段短区间是规范允许的局部
            if len(t) >= 3:
                for ct, (cw_, cn_) in index.items():
                    if len(ct) > len(t) and len(t) * 2 >= len(ct) and all(any(_same(x, y) for y in ct) for x in t):
                        self.err('minichart_subset_of_chart', where,
                                 f'{len(t)} 个值全部来自 {cw_}{"的「" + cn_ + "」系列" if cn_ else ""}（{len(ct)} 个值）：'
                                 '这是把主图缩小再画一遍。主图已经画了就不配迷你图，直接写数字；要画就画主图没画的切面')
                        break
        n_adv = len({w for w, _, _ in self._chart_arrays} | set(getattr(self, '_advchart_wheres', ())))
        n_mini = getattr(self, '_n_minichart', 0)
        if n_adv > self.MAX_ADVCHART:
            self.err('too_many_charts', '全文',
                     f'{n_adv} 张 advchart，超过上限 {self.MAX_ADVCHART}：一条洞察一张图，通常 4–8 张；'
                     '把重复 / 相近的图合并，两三个值的对比改成行内迷你图或直接写数字')
        n_topic = getattr(self, '_n_topic_titles', 0)
        if n_adv >= 3 and n_topic * 2 > n_adv:
            self.err('chart_titles_mostly_topic', '全文',
                     f'{n_adv} 张 advchart 里 {n_topic} 张标题只是"XX 走势 / 对比 / 分布"：超过一半的图标题不是结论句。'
                     '逐张改成结论 + 关键数字（"苹果 9 年涨 8 倍，标普只涨四成"），读者只看标题也能抓住主线')
        if n_mini > self.MAX_MINICHART:
            self.err('too_many_minicharts', '全文',
                     f'{n_mini} 处迷你图，超过上限 {self.MAX_MINICHART}：只给开头 / 结尾 / bullet 里真正需要"这句有数据"提醒的关键数配迷你图，'
                     '紧跟主图的解读句、只有两个数的句子不配')
        self.check_colors()

    def check_palette(self, where, series):
        """advchart 各系列的颜色：登记"实体 → 颜色"，palette 里有这个实体时必须等于 palette 的色值。"""
        pal = getattr(self, 'palette', None) or {}
        if not hasattr(self, '_entity_colors'):
            self._entity_colors = {}
        for s in series:
            if not isinstance(s, dict) or not s.get('name'):
                continue
            name = str(s['name']).strip()
            color = (s.get('itemStyle') or {}).get('color') or (s.get('lineStyle') or {}).get('color') or s.get('color')
            if not isinstance(color, str) or not color.startswith('#'):
                continue
            color = color.lower()
            if self._is_placeholder(s):
                continue
            self._entity_colors.setdefault(name, []).append((where, color))
            if name in pal and pal[name] != color:
                self.err('palette_color_mismatch', where,
                         f'系列「{name}」用了 {color}，palette 里它是 {pal[name]}：同一实体全报告同色，改成 palette 的色值')

    def check_colors(self):
        """同一实体在不同图里颜色不同、palette 里一个色值对应多个含义。"""
        pal = getattr(self, 'palette', None) or {}
        by_color = {}
        for k, v in pal.items():
            by_color.setdefault(v, []).append(k)
        for color, keys in by_color.items():
            if len(keys) > 1:
                self.err('palette_color_reused', '<!--palette-->',
                         f'{color} 同时是 {" / ".join(keys)}：一个色值只能有一个含义（焦点 = 主角实体自己的颜色，'
                         '有正 / 负语义时实体色跳过 #fb8072 / #b3de69）')
        for name, uses in (getattr(self, '_entity_colors', None) or {}).items():
            colors = {c for _, c in uses}
            if len(colors) > 1 and name not in pal:
                self.err('entity_color_inconsistent', uses[0][0],
                         f'「{name}」在 {len(uses)} 张图里用了 {len(colors)} 种颜色（{", ".join(sorted(colors))}）：'
                         '同一实体全报告同色，把它写进 <!--palette--> 并统一')

    def period_of(self, label):
        """横轴标签对应的数据期。标签可以带修饰（"1988 峰值""2021年"），取开头的期；
        修饰是表现层的自由，但它指向的期和数值必须对得上。"""
        if label is None:
            return None
        s = _label_key(label)
        if s in self.by_period:
            return s
        for k in self._period_keys:
            if k and s.startswith(k) and not s[len(k):len(k) + 1].isdigit():
                return k
        return None

    def pair_hit(self, label, x, tol, scales=(1, 0.01)) -> bool:
        pool = self.pairs.get(_label_key(label)) if label is not None else None
        return bool(pool) and pool.hit(x, tol, scales)

    def err(self, kind, where, detail):
        self.errors.append({'type': kind, 'where': where, 'detail': detail})

    def suggest(self, kind, where, detail):
        """文风、版式、可读性建议：报告准不准确和它无关，不进 errors，不影响 check_line。"""
        self.suggestions.append({'type': kind, 'where': where, 'detail': detail})

    def warn(self, kind, where, detail):
        self.warnings.append({'type': kind, 'where': where, 'detail': detail})

    # ── 图表数值 ──
    def chart_value_ok(self, label, x, raw, scales=None) -> bool:
        self.n_checked += 1
        tol = 0.5 * 10 ** -_decimals(raw) + 1e-12
        sc = scales or _CHART_SCALES
        if self.pair_hit(label, x, tol, tuple(sc) + (1, 0.01)):
            return True
        p = self.period_of(label)
        if p is not None:
            if self.by_period[p].hit(x, tol, sc):
                return True
        elif self.data_all.hit(x, tol, sc):
            return True
        # 声明了单位（minichart.unit "百万欧元"、yAxis.name "（亿）"）时，原始数据按这一种换算查；
        # 事实清单里的值多半已经是显示单位（total_initial_mn = 3324.9），原值也接受
        return self.facts.hit(x, tol, sc if scales is None else tuple(sc) + (1,))

    def _series_points(self, labels, data, axis=-1):
        """→ [(期或原标签, 值, 容差)]；标签带修饰时归一到数据期。
        散点的 [x, y] 点默认取 y；axis=0 取 x（只返回 [x, y] 形式的点）。"""
        pts = []
        for i, item in enumerate(data):
            v = item.get('value') if isinstance(item, dict) else item
            if axis == 0 and not (isinstance(v, list) and len(v) >= 2):
                continue
            if isinstance(v, list):
                v = v[axis] if v else None
            x = _num(v)
            if x is None:
                continue
            raw = repr(v) if isinstance(v, float) else str(v)
            label = str(labels[i]) if labels and i < len(labels) else None
            label = self.period_of(label) or label
            pts.append((label, x, 0.5 * 10 ** -_decimals(raw) + 1e-12))
        return pts

    def _in_sequence(self, pts) -> bool:
        """整条序列按顺序出现在事实里的某个数组中（允许降采样跳点，不允许换单位）。"""
        for seq in self.seqs:
            if len(seq) < len(pts):
                continue
            for sc in (1, 0.01):
                j = 0
                for _, x, tol in pts:
                    while j < len(seq) and abs(seq[j] / sc - x) > tol:
                        j += 1
                    if j == len(seq):
                        break
                    j += 1
                else:
                    return True
        return False

    def _best_entity(self, pts, scales=None):
        """同一条折线应当是同一个实体、同一种单位：找匹配点数最多的 (实体, 单位)。
        图表声明了单位（minichart.unit / yAxis.name）时只试这一种。"""
        best = None
        for e, s_ in self.entities.items():
            for sc in scales or _CHART_SCALES[:-1]:
                n = sum(1 for lb, x, tol in pts if lb in s_
                        and abs(s_[lb] / sc - x) <= tol)
                if n and (best is None or n > best[2]):
                    best = (e, sc, n)
        return best

    def _pairs_all_hit(self, pts) -> bool:
        return bool(self.pairs) and all(
            lb is not None and self.pair_hit(lb, x, tol) for lb, x, tol in pts)

    def check_series(self, where, labels, data, name='', scales=None):
        pts = self._series_points(labels, data)
        xpts = self._series_points(labels, data, axis=0)   # 散点 [x, y] 的 x 也要核
        # 派生序列（增速、占比、贡献……）按 (标签, 值) 配对出现在事实清单里即可：
        # 排序、截取、换图型都是表现层的自由
        if self._pairs_all_hit(pts) and (not xpts or self._pairs_all_hit(xpts)):
            self.n_checked += len(pts) + len(xpts)
            return
        # 超出横轴的点（没有标签）已由 check_lengths 报错；这里只核对有横坐标的点，
        # 否则一个无标签的尾点会让整条序列退回到"数值在任意位置出现过即可"的宽松模式
        if labels and any(lb is None for lb, _, _ in pts):
            pts = [p for p in pts if p[0] is not None]
            data = data[:len(labels)]
        if (self.entities and len(pts) >= 3
                and all(lb in self.by_period for lb, _, _ in pts)):
            self.n_checked += len(pts)
            best = self._best_entity(pts, scales)
            # 过半的点落在同一实体上 → 这条线就是该实体，其余点必须也对得上它；
            # 否则视为派生序列（增速、合计……），逐点查事实清单
            strict = best is not None and best[2] * 2 >= len(pts)
            if not strict:
                if self._in_sequence(pts):
                    return
                self.err('chart_value_not_found', where,
                         f'系列「{name}」既不是某个实体的真实序列，也没有原样出现在事实清单的任何数组里'
                         + (f'（最接近 {best[0]}，{len(pts)} 个点只对上 {best[2]} 个）' if best else '')
                         + '。图表数组必须照抄脚本输出（如 panel.charts / split.reconcile.total_series），'
                           '派生序列先在第三步算成数组写进事实清单')
                return
            bad = []
            for lb, x, tol in pts:
                if best:
                    e, sc, _ = best
                    tv = self.entities[e].get(lb)
                    if tv is not None and abs(tv / sc - x) <= tol:
                        continue
                # 派生序列要原样照抄事实清单，不再允许任意单位换算
                # （小整数换个单位总能在几百个事实值里撞上一个）
                if self.entities[best[0]].get(lb) is None \
                        and self.facts.hit(x, tol, (1, 0.01)):
                    continue
                if best and self.entities[best[0]].get(lb) is not None:
                    bad.append(f'{lb}={x:g}（{best[0]} 实际 '
                               f'{self.entities[best[0]][lb] / best[1]:.4g}）')
                else:
                    bad.append(f'{lb}={x:g}')
            if bad:
                self.err('chart_value_not_found', where,
                         f'系列「{name}」有 {len(bad)} 个点对不上同一实体的真实序列，'
                         f'也不在事实清单里：{", ".join(bad[:8])}{" ……" if len(bad) > 8 else ""}。'
                         '图表数组必须照抄脚本输出（如 panel.charts / split.reconcile.total_series）')
            return
        bad = []
        for i, item in enumerate(data):
            v = item.get('value') if isinstance(item, dict) else item
            label = labels[i] if labels and i < len(labels) else None
            if isinstance(v, list) and len(v) >= 2:   # 散点 [x, y]：x 也要能在数据 / 事实里找到
                vx = v[0]
                xx = _num(vx)
                if xx is not None and not self.chart_value_ok(
                        label, xx, repr(vx) if isinstance(vx, float) else vx, scales):
                    bad.append(f'{label} 的 x={vx}' if label is not None else f'x={vx}')
            if isinstance(v, list):
                v = v[-1] if v else None
            x = _num(v)
            if x is None:
                continue
            if not self.chart_value_ok(label, x, repr(v) if isinstance(v, float) else v,
                                       scales):
                bad.append(f'{label}={v}' if label is not None else str(v))
        if bad:
            self.err('chart_value_not_found', where,
                     f'系列「{name}」有 {len(bad)} 个值在数据和事实清单里都找不到：'
                     f'{", ".join(bad[:8])}{" ……" if len(bad) > 8 else ""}。'
                     '图表数组必须照抄脚本输出（如 panel.charts / split.reconcile.total_series）')

    def check_uneven_axis(self, where, labels):
        """横轴是年份但间隔不等（1960、1965……2020、2021、2022）：类目轴把不同间隔
        画成等距，斜率被扭曲。常见于手挑点：前段每 5 年一个、后段逐年。"""
        ls = [str(x) for x in (labels or [])]
        if len(ls) < 4 or not all(_YEAR_RE.fullmatch(x) for x in ls):
            return
        steps = {int(b) - int(a) for a, b in zip(ls, ls[1:])}
        if len(steps) > 1:
            self.err('axis_uneven', where,
                     f'横轴年份间隔不一致（{sorted(steps)}），类目轴会画成等距、扭曲走势。'
                     '改用逐期全量 labels，或统一间隔（事件期另用 markPoint 标注）')

    def _partial_edges(self):
        """--data 的首末日期落在不完整的年 / 月里 → {'2022', '2022-07', …}：按年 / 月汇总的图把这些期画进去
        而不标注，读者会把"只到 7 月"读成断崖。只对日期形如 yyyy-mm-dd 的数据算一次。"""
        if hasattr(self, '_partial_cache'):
            return self._partial_cache
        out = set()
        keys = [k for k in self.by_period if re.fullmatch(r'\d{4}-\d{2}-\d{2}', str(k))]
        if keys and self.has_time:
            lo, hi = min(keys), max(keys)
            y, m, d = int(hi[:4]), int(hi[5:7]), int(hi[8:10])
            if m < 12 or d < 25:
                out.add(str(y))
            if d < 25:
                out.add(hi[:7])
            y, m, d = int(lo[:4]), int(lo[5:7]), int(lo[8:10])
            if m > 1 or d > 7:
                out.add(str(y))
            if d > 7:
                out.add(lo[:7])
        self._partial_cache = out
        return out

    def check_partial_period(self, where, labels, title):
        partial = self._partial_edges()
        if not partial or not labels:
            return
        ls = [str(x) for x in labels]
        hit = [x for x in ls if x in partial or any(x.startswith(p) for p in partial if len(x) <= len(p) + 2)]
        if not hit:
            return
        text = (title or '') + ' ' + ' '.join(ls)
        if re.search(r'至|截至|截止|不完整|只到|只有|YTD|部分|半年|个月', text):
            return
        self.err('partial_period_unmarked', where,
                 f'横轴的 {", ".join(hit[:3])} 是不完整的期（数据只覆盖了其中一段），图上没有标注：'
                 '这一期的合计天然偏低，读者会当成骤降。标签改成"2022（至 7 月）"，或在标题行写明，或不画这一期')

    def check_period_axis(self, where, labels, title):
        self.check_uneven_axis(where, labels)
        self.check_partial_period(where, labels, title)
        if not labels or not self.last_period:
            return
        ls = [str(x) for x in labels]
        if not all(x in self.by_period for x in ls):
            return
        t = title or ''
        end = max(ls)   # 倒序、按值排序都是表现层的自由，看覆盖到的最新一期，不看最后一个标签
        if end < self.last_period and (self.last_period in t or end not in t):
            self.err('axis_truncated', where,
                     f'横轴止于 {end}，数据到 {self.last_period}。补齐到最新一期，'
                     '或在图表标题行写明截止期')

    def check_marks(self, where, labels, series):
        ls = [str(x) for x in (labels or [])]
        for s in series:
            for key in ('markPoint', 'markLine'):
                for d in (s.get(key) or {}).get('data', []) or []:
                    items = d if isinstance(d, list) else [d]
                    for it in items:
                        if not isinstance(it, dict):
                            continue
                        if key == 'markLine' and it.get('type') in ('average', 'max', 'min', 'median'):
                            self.err('markline_average', where,
                                     f'markLine 用了 "type": "{it["type"]}"：ECharts 自算的均值 / 极值无法核对，'
                                     'Top-N 图上算出来的是前 N 的均值而不是全量均值；改为显式 '
                                     '{"yAxis": <facts 里的值>, "name": "全部 N 个实体的平均值 X"}，label 写明范围')
                            continue
                        x = None
                        if isinstance(it.get('coord'), list) and it['coord']:
                            x = str(it['coord'][0])
                        elif 'xAxis' in it:
                            x = str(it['xAxis'])
                        if x is None:
                            continue
                        if ls and x not in ls:
                            self.err('mark_off_axis', where,
                                     f'{key} 坐标 {x} 不在横轴上')
                            continue
                        self._check_mark_value(where, key, ls, s, x, it)
                        text = f"{it.get('name', '')} {it.get('value', '')}"
                        years = set(_YEAR_RE.findall(text))
                        if years and _YEAR_RE.fullmatch(x) and x not in years:
                            self.err('mark_label_mismatch', where,
                                     f'{key} 标注「{text.strip()}」放在了 {x}，'
                                     '坐标横坐标必须等于标注的那一期')

    def _check_mark_value(self, where, key, ls, s, x, it):
        """标注是数据层：coord 的纵坐标必须等于它所在系列在该期的值（标在哪、写什么、什么样式随意）。"""
        coord = it.get('coord')
        if not (isinstance(coord, list) and len(coord) >= 2 and ls):
            return
        y = _num(coord[1])
        data = s.get('data') or []
        i = ls.index(x)
        if y is None or i >= len(data):
            return
        v = data[i].get('value') if isinstance(data[i], dict) else data[i]
        v = _num(v)
        tol = 0.5 * 10 ** -_decimals(coord[1]) + 1e-12
        if v is not None and abs(v - y) > max(tol, abs(v) * 1e-9):
            self.err('mark_value_mismatch', where,
                     f"{key} 标在系列「{s.get('name', '')}」{x} 处，纵坐标写的是 {coord[1]}，"
                     f'该系列这一期的值是 {v:g}')

    def _rank_of(self, entity, period):
        """entity 在 period 的名次（1 = 最大），在 --data 的全部实体里算。"""
        if period not in self._rank_cache:
            vals = sorted((s_[period] for s_ in self.entities.values() if period in s_),
                          reverse=True)
            self._rank_cache[period] = vals
        s_ = self.entities.get(entity, {})
        if period not in s_:
            return None
        v = s_[period]
        vals = self._rank_cache[period]
        # 名次 = 严格大于它的实体数 + 1（按降序二分）
        lo, hi = 0, len(vals)
        while lo < hi:
            mid = (lo + hi) // 2
            if vals[mid] > v:
                lo = mid + 1
            else:
                hi = mid
        return lo + 1

    def _find_entity(self, name):
        n = _label_key(name)
        n = _ALIAS.get(n, n)          # 报告里写的中文显示名 → 数据原名（facts.json 的 names）
        if n in self.entities:
            return n
        low = {e.casefold(): e for e in self.entities}
        return low.get(n.casefold())

    def _find_col(self, name):
        """列名 / 期：接受数据原名或 facts.names 里的显示名（显示名 → 数据列名），找不到返回 None。"""
        n = _label_key(name)
        n = _ALIAS.get(n, n)
        cols = self._all_periods()
        if n in cols or n == TOTAL_KEY:
            return n
        low = {c.casefold(): c for c in cols}
        return low.get(n.casefold())

    @staticmethod
    def _disp(name):
        """数据原名 → 报告里的显示名（有别名时两者都给，便于作者对照）。"""
        rev = {v: k for k, v in _ALIAS.items()}
        return f'{rev[name]}（{name}）' if name in rev else str(name)

    def _entities_in(self, text):
        """句子里点到名的实体（数据原名）：编号型（门店 7 / 编号 12）或实体名、显示名直接出现。"""
        found = []
        t = _strip_code(text)
        for m in _ENTITY_NUM_RE.finditer(t):
            e = self._find_entity(re.search(r'\d+', m.group(0)).group(0))
            if e is not None:
                found.append(e)
        rev = {v: k for k, v in _ALIAS.items()}
        for e in self.entities:
            names = {str(e)} | ({rev[e]} if e in rev else set())
            for nm in names:
                if len(nm) >= 2 and not nm.isdigit() and nm in t:
                    found.append(e)
                    break
        return list(dict.fromkeys(found))

    def _cols_in(self, text):
        """句子里点到名的列 / 期（数据原名）及其出现位置 [(列, 起, 止)]：原名或显示名直接出现；
        年份型的期用 4 位年份匹配。"""
        t = _strip_code(text)
        rev = {v: k for k, v in _ALIAS.items()}
        found = []
        for c in self._all_periods():
            names = {str(c)} | ({rev[c]} if c in rev else set())
            for nm in names:
                if nm.isdigit():
                    m = re.search(r'(?<!\d)' + re.escape(nm) + r'(?!\d)', t)
                elif len(nm) >= 2:
                    m = re.search(re.escape(nm), t)
                else:
                    m = None
                if m:
                    found.append((c, m.start(), m.end()))
                    break
        return sorted(found, key=lambda x: x[1])

    def auto_rank(self, text, expect_rank=None, extreme=None, pos=None):
        """句中点了名的名次 / 最多最少判断，直接在 --data 上复算，不要求作者写断言。
        pos 是名次词在句中的位置："类别 A 排第 1 名，类别 B 排第 6 名"按离名次最近的前置列配对。
        返回 (是否成立, 说明)；句子里实体不唯一、列定不下来时返回 None（交给断言要求）。"""
        if not self.entities:
            return None
        ents = self._entities_in(text)
        if len(ents) != 1:
            return None
        e = ents[0]
        cols = self._cols_in(_COMMENT_RE.sub('', text))
        if pos is not None and cols:
            before = [c for c in cols if c[2] <= pos]
            per = before[-1][0] if before else None
            if per is None and len(cols) == 1:
                per = cols[0][0]
        elif len(cols) == 1:
            per = cols[0][0]
        elif not cols and TOTAL_KEY in self.entities.get(e, {}):
            per = TOTAL_KEY
        else:
            per = None
        if per is None:
            return None
        got = self._rank_of(e, per)
        if got is None:
            return None
        n_all = len([1 for s_ in self.entities.values() if per in s_])
        label = '按行合计' if per == TOTAL_KEY else f'在 {self._disp(per)} '
        if extreme == 'max':
            return got == 1, f'{self._disp(e)} {label}实际是第 {got} 名（共 {n_all} 个）'
        if extreme == 'min':
            return got == n_all, f'{self._disp(e)} {label}实际是第 {got} 名（共 {n_all} 个）'
        return got == expect_rank, f'{self._disp(e)} {label}实际是第 {got} 名'

    def _all_periods(self):
        """--data 里出现过的全部期 / 列名（按数据顺序去重，不含伪 period __total__）。"""
        seen = []
        for s_ in self.entities.values():
            for k in s_:
                if k != TOTAL_KEY and k not in seen:
                    seen.append(k)
        return seen

    def check_rank_series(self, where, labels, data, name=''):
        """排名序列（bump 图）：按 --data 逐期复算名次。--data 要传拆掉汇总行后的明细文件，
        否则汇总行会占名次。"""
        if not self.entities:
            return
        e = self._find_entity(name)
        if e is None:
            self.warn('rank_unverified', where,
                      f'排名系列「{name}」在数据里找不到同名实体，名次没有核对')
            return
        bad = []
        for lb, x, _ in self._series_points(labels, data):
            p = self.period_of(lb)
            if p is None:
                continue
            self.n_checked += 1
            r = self._rank_of(e, p)
            if r is not None and int(round(x)) != r:
                bad.append(f'{p}={x:g}（实际第 {r}）')
        if bad:
            self.err('rank_mismatch', where,
                     f'排名系列「{name}」有 {len(bad)} 期名次与数据不符：'
                     f'{", ".join(bad[:8])}{" ……" if len(bad) > 8 else ""}。'
                     '排名序列用代码从明细数据逐期算出（如 panel.charts.rank_series）')

    def check_lengths(self, where, labels, series):
        """类目轴上每个点要对应一个标签：data 比 labels 长，多出的点没有横坐标（ECharts 会截掉或画到轴外）；
        短了则后面的点错位。"""
        if not labels:
            return
        for s in series:
            if not isinstance(s, dict) or s.get('type') in _NON_CATEGORY:
                continue
            data = s.get('data')
            if not isinstance(data, list) or not data:
                continue
            if any(isinstance(d, list) for d in data):   # [x, y] 点，不按类目对齐
                continue
            if len(data) != len(labels):
                self.err('chart_length_mismatch', where,
                         f"系列「{s.get('name', '')}」有 {len(data)} 个值，横轴有 {len(labels)} 个标签。"
                         '系列必须和横轴逐期一一对应，数组用代码从事实清单取')

    @staticmethod
    def _is_placeholder(s):
        """瀑布图的透明占位系列：名字以 _ 开头、role=placeholder，或颜色透明 / 不透明度 0。"""
        if not isinstance(s, dict):
            return False
        if str(s.get('name', '')).startswith('_') or s.get('role') == 'placeholder':
            return True
        st = s.get('itemStyle') or {}
        color = str(st.get('color', '')).replace(' ', '').lower()
        return color in ('transparent', 'rgba(0,0,0,0)', 'none') or st.get('opacity') == 0

    def check_waterfall(self, where, labels, series):
        """瀑布图的占位值是数据层：必须等于"该步之前的累计值"（减少时为累计值 − 降幅）。
        逐步推算累计值核对，占位写成各组原值、写错一步都会被发现。"""
        ph = [s for s in series if self._is_placeholder(s) and s.get('stack')]
        if not ph:
            return set()
        base = ph[0]
        vis = [s for s in series if s is not base and s.get('stack') == base.get('stack')]
        bd = base.get('data') or []
        n = len(labels or bd)

        def val(s, i):
            d = s.get('data') or []
            v = d[i] if i < len(d) else None
            v = v.get('value') if isinstance(v, dict) else v
            return _num(v) or 0.0

        def raw(s, i):
            """第 i 项的原始数值（按项着色的 {"value": …, "itemStyle": …} 先取 value）；没有返回 None。"""
            d = s.get('data') or []
            v = d[i] if i < len(d) else None
            v = v.get('value') if isinstance(v, dict) else v
            if isinstance(v, list):
                v = v[-1] if v else None
            return v

        def dec(i):
            # 显示精度只看数值本身：对字典 str() 会把 itemStyle 里的文字也当成小数位，容差变成 0
            ds = [_decimals(repr(v) if isinstance(v, float) else v) for v in (raw(x, i) for x in [base] + vis)
                  if v is not None and _num(v) is not None]
            return max(ds) if ds else 2

        if n < 3:
            return {id(base)}
        cum = val(base, 0) + sum(val(s, 0) for s in vis)
        bad = []
        for i in range(1, n):
            b = val(base, i)
            v = sum(val(s, i) for s in vis)
            tol = 0.5 * 10 ** -dec(i) * (i + 2) + 1e-9
            if i == n - 1 and abs(b) <= tol:     # 期末柱：从 0 起，高度应等于累计值
                if abs(v - cum) > tol:
                    bad.append(f'{labels[i] if labels else i} 期末柱 {v:g}，逐步累计为 {cum:g}')
                break
            if abs(b - cum) <= tol:             # 增加：占位 = 之前的累计
                cum += v
            elif abs(b - (cum - v)) <= tol:     # 减少：占位 = 之前的累计 − 降幅
                cum -= v
            else:
                bad.append(f'{labels[i] if labels else i} 占位 {b:g}，应为 {cum:g}'
                           f'（增加）或 {cum - v:g}（减少）')
                break
        if bad:
            self.err('waterfall_base_mismatch', where,
                     '瀑布图占位值和逐步累计值对不上：' + '；'.join(bad) +
                     '。占位值用 chart_data.py waterfall 生成，不要手算')
        return {id(base)}

    def check_projection(self, where, name, data):
        """外推段必须是恒定增速的几何序列（从最后一个实际值出发）；手写的"外推"通常做不到。"""
        vs = [_num(v) for v in data if v is not None]
        vs = [v for v in vs if v is not None]
        if len(vs) < 3:
            return
        ratios = [b / a for a, b in zip(vs, vs[1:]) if a]
        if not ratios:
            return
        # 显示值已舍入：比值允许按末位精度浮动
        d = max(_decimals(v) for v in data if v is not None)
        slack = max(0.5 * 10 ** -d / min(abs(v) for v in vs if v) * 2, 1e-6)
        if max(ratios) - min(ratios) > 2 * slack:
            self.err('projection_not_constant_rate', where,
                     f'外推系列「{name}」各期增速不一致（{min(ratios) - 1:.4%} ~ {max(ratios) - 1:.4%}），'
                     '不是按一个增速外推的。外推序列用 chart_data.py catchup 或 forecast 生成')

    def check_growth_series(self, where, labels, data, name=''):
        """逐期增速序列：找到对应实体（系列名以实体名开头）就用原始数据复算；找不到退回配对核对。"""
        ent = None
        for e in sorted(self.entities, key=len, reverse=True):
            if str(name).startswith(e):
                ent = e
                break
        pts = self._series_points(labels, data)
        if ent is None:
            if self._pairs_all_hit(pts) or self._in_sequence(pts):
                return
            if not self.entities:
                self.warn('derived_series', where,
                          f'增速系列「{name}」找不到对应实体，无法复算；系列名写成"<实体名> 逐期增速"')
                return
            # 可能是全部实体之和（总计）的增速：按合计复算
            tot = {}
            for s_ in self.entities.values():
                for k, v in s_.items():
                    tot[k] = tot.get(k, 0.0) + v
            s_ = tot
        else:
            s_ = self.entities[ent]
        ks = sorted(s_, key=lambda k: (len(k), k))
        prev = {ks[i]: ks[i - 1] for i in range(1, len(ks))}
        bad = []
        for lb, x, tol in pts:
            p = prev.get(lb)
            if p is None or not s_.get(p):
                continue
            self.n_checked += 1
            tv = (s_[lb] / s_[p] - 1) * 100
            if abs(tv - x) > max(tol, 1e-9) and abs(tv / 100 - x) > max(tol, 1e-9):
                bad.append(f'{lb}={x:g}（实际 {tv:.3f}）')
        if bad:
            self.err('chart_value_not_found', where,
                     f'增速系列「{name}」有 {len(bad)} 期和原始数据复算不符：'
                     f'{", ".join(bad[:8])}{" ……" if len(bad) > 8 else ""}')

    def check_downsampled(self, where, labels):
        """数据本有逐期全量、且总期数 ≤100，却每隔几期抽一个点：峰值、谷值、拐点会被抽掉。"""
        ls = [str(x) for x in (labels or [])]
        if not self.has_time or len(ls) < 4 or not self.by_period \
                or not all(x in self.by_period for x in ls):
            return
        keys = sorted(self.by_period, key=lambda k: (len(k), k))
        try:
            i0, i1 = keys.index(min(ls, key=lambda k: (len(k), k))), \
                keys.index(max(ls, key=lambda k: (len(k), k)))
        except ValueError:
            return
        full = i1 - i0 + 1
        if full <= 100 and len(ls) < full:
            self.err('axis_downsampled', where,
                     f'数据在这段区间有 {full} 期，图上只画了 {len(ls)} 期。≤100 期的序列画逐期全量'
                     '（chart_data.py series / growth 直接给全量），否则峰值、谷值、拐点会被抽掉')

    def _dataset_series(self, opt, series):
        """ECharts dataset + encode → [(系列名, labels, data)]。只抽数据，不管怎么画。"""
        ds = opt.get('dataset')
        ds = ds[0] if isinstance(ds, list) and ds else ds
        if not isinstance(ds, dict) or not isinstance(ds.get('source'), list):
            return []
        names, rows = _dataset_rows(ds['source'], ds.get('dimensions'))
        if not rows:
            return []
        labels = [r[0] for r in rows]
        value_cols = names[1:] if names else []
        out = []
        for i, s in enumerate(series):
            if not isinstance(s, dict) or s.get('type') in ('pie', 'sankey', 'graph'):
                continue
            enc = s.get('encode') or {}
            col = None
            for k in ('y', 'x', 'value'):
                c = enc.get(k)
                c = c[0] if isinstance(c, list) and c else c
                if c is not None and (c in value_cols or isinstance(c, int)):
                    col = names[c] if isinstance(c, int) and c < len(names) else c
                    if col != (names[0] if names else None):
                        break
                    col = None
            if col is None and i < len(value_cols):
                col = value_cols[i]
            if col is None:
                continue
            out.append((s.get('name') or str(col), labels, [r[1].get(col) for r in rows]))
        return out

    def check_advchart(self, idx, body, title):
        where = f'advchart#{idx}' + (f'「{title}」' if title else '')
        if re.search(r'\bfunction\b|=>', body):
            self.err('chart_js', where, '含 function / 箭头函数，JSON.parse 会失败')
        try:
            opt = json.loads(body)
        except json.JSONDecodeError as e:
            self.err('chart_json', where, f'不是合法 JSON：{e}')
            return
        if not isinstance(opt, dict):
            return
        if 'title' in opt:
            self.err('chart_title', where, '禁止顶层 title，标题写在代码块上一行')
        if not title:
            self.warn('chart_no_title', where, '代码块上一行没有加粗标题')
        elif not re.search(r'\d', title) and _TOPIC_TITLE_RE.search(title.strip()):
            self.warn('chart_title_not_conclusion', where,
                      f'「{title}」只描述了画什么：标题写成这张图的结论，带关键数字'
                      '（如"印度 2021 年超过中国"而不是"印度与中国人口走势"）')
            self._n_topic_titles = getattr(self, '_n_topic_titles', 0) + 1
        self._advchart_wheres = getattr(self, '_advchart_wheres', []) + [where]
        self.check_title_count(where, title, opt)
        self.check_axis_and_names(where, opt, title)
        check_rank_bar_orientation(where, opt, title, self)
        self.check_heatmap(where, opt, title)
        self.check_pie(where, opt)
        xa = opt.get('xAxis')
        xa = xa[0] if isinstance(xa, list) and xa else xa
        labels = xa.get('data') if isinstance(xa, dict) else None
        if labels is None:   # 横向条形：类目在 y 轴
            ya = opt.get('yAxis')
            ya = ya[0] if isinstance(ya, list) and ya else ya
            labels = ya.get('data') if isinstance(ya, dict) else None
        series = opt.get('series') or []
        series = series if isinstance(series, list) else [series]
        ya = opt.get('yAxis')
        ya = ya[0] if isinstance(ya, list) and ya else ya
        # 排名图（bump）：数值型 y 轴倒置（第 1 名在顶部）。横向条形图把类目 y 轴倒置只是让第一项排在最上面，
        # 不是排名序列——y 轴是类目轴（type: category 或带 data）时不算
        is_rank = (isinstance(ya, dict) and bool(ya.get('inverse'))
                   and ya.get('type', 'value') != 'category' and not isinstance(ya.get('data'), list))
        # 纵轴名里声明的量级单位（"人口（亿）"）→ 只允许这一种换算
        scales = _declared_scale(ya.get('name')) if isinstance(ya, dict) else None
        ds_series = self._dataset_series(opt, series)
        self._remember_chart_series(where, series, ds_series)
        self.check_palette(where, series)
        self.check_too_simple(where, opt, series, ds_series)
        if ds_series:
            for name, ls, data in ds_series:
                self.check_period_axis(where, ls, title)
                if is_rank:
                    self.check_rank_series(where, ls, data, name)
                else:
                    self.check_series(where, ls, data, name, scales)
            return
        self.check_period_axis(where, labels, title)
        is_line = any(isinstance(s, dict) and s.get('type') in ('line', None) for s in series)
        if is_line:
            self.check_downsampled(where, labels)
        self.check_lengths(where, labels, series)
        self.check_marks(where, labels, series)
        skip = self.check_waterfall(where, labels, series)
        for s in series:
            if not isinstance(s, dict) or s.get('type') in ('pie', 'sankey', 'graph',
                                                            'wordCloud', 'funnel'):
                continue
            if id(s) in skip:   # 瀑布占位已按累计值核对，不再逐点查数据
                continue
            if is_rank:
                self.check_rank_series(where, labels, s.get('data') or [], s.get('name', ''))
                continue
            self.check_series(where, labels, s.get('data') or [], s.get('name', ''), scales)

    def check_heatmap(self, where, opt, title):
        """热力图标签错位的三个来源：格子索引超出轴标签数（轴上手删了一列、数据没重算）、
        轴标签重复、相关矩阵里混进 id / 编号列。"""
        series = opt.get('series') or []
        series = series if isinstance(series, list) else [series]
        hm = [s for s in series if isinstance(s, dict) and s.get('type') == 'heatmap']
        if not hm:
            return
        axes = {}
        for key in ('xAxis', 'yAxis'):
            ax = opt.get(key)
            ax = ax[0] if isinstance(ax, list) and ax else ax
            data = ax.get('data') if isinstance(ax, dict) else None
            if not isinstance(data, list):
                continue
            names = [x.get('value') if isinstance(x, dict) else x for x in data]
            axes[key] = [str(n) for n in names]
            dup = sorted({n for n in axes[key] if axes[key].count(n) > 1})
            if dup:
                self.err('heatmap_axis_duplicate', where,
                         f'{key} 标签重复 {dup[:3]}：同名标签会让格子落到错的行列')
        is_corr = bool(re.search(r'相关', title or ''))
        vm = opt.get('visualMap')
        vm = vm[0] if isinstance(vm, list) and vm else vm
        if isinstance(vm, dict) and _num(vm.get('min')) == -1 and _num(vm.get('max')) == 1:
            is_corr = True
        if is_corr:
            from data_import import _ID_NAME_RE
            idish = sorted({n for ax in axes.values() for n in ax if _ID_NAME_RE.search(n)})
            if idish:
                self.warn('heatmap_id_column', where,
                          f'相关矩阵里有 id / 编号列 {idish[:3]}：标识列和指标相关没有含义，'
                          '回第三步重跑 --correlation（脚本已自动剔除）后照抄 columns / heatmap_data')
            if 'xAxis' in axes and 'yAxis' in axes and axes['xAxis'] != axes['yAxis']:
                self.err('heatmap_axis_mismatch', where,
                         '相关性热力图的 x / y 轴标签必须是同一份 columns、同一顺序')
        for s in hm:
            bad = []
            for it in s.get('data') or []:
                pt = it.get('value') if isinstance(it, dict) else it
                if not isinstance(pt, list) or len(pt) < 2:
                    continue
                for key, v in (('xAxis', pt[0]), ('yAxis', pt[1])):
                    if key not in axes:
                        continue
                    if isinstance(v, bool):
                        continue
                    if isinstance(v, (int, float)):
                        if not float(v).is_integer() or not 0 <= int(v) < len(axes[key]):
                            bad.append(f'{key}[{v}]')
                    elif str(v) not in axes[key]:
                        bad.append(f'{key}「{v}」')
            if bad:
                self.err('heatmap_index_out_of_range', where,
                         f'格子坐标在轴标签里找不到 {bad[:4]}：热力图 data 是 [x索引, y索引, 值]，'
                         '索引按轴 data 的顺序从 0 数；轴标签与矩阵列数、顺序必须一致，'
                         '不要手删一列而不重算数据')

    def check_pie(self, where, opt):
        """饼图：多个 <1% 的扇区挤在一起只会糊成一道缝，合并成「其他」；扇区过多改条形。"""
        series = opt.get('series') or []
        series = series if isinstance(series, list) else [series]
        for s in series:
            if not isinstance(s, dict) or s.get('type') != 'pie':
                continue
            items = [d for d in (s.get('data') or []) if isinstance(d, dict)]
            vals = [_num(d.get('value')) for d in items]
            vals = [v for v in vals if v is not None and v >= 0]
            total = sum(vals)
            if not total:
                continue
            tiny = [d.get('name') for d, v in zip(items, vals) if v / total < 0.01]
            if len(tiny) >= 2:
                self.warn('pie_tiny_sectors', where,
                          f'有 {len(tiny)} 个占比不到 1% 的扇区 {tiny[:4]}：合并成「其他（N 项）」一个扇区，'
                          '正文点名其中值得说的那一个；小扇区本身就是要讲的点时保留并高亮')
            if len(items) > 8:
                self.warn('pie_too_many', where,
                          f'{len(items)} 个扇区超过 8 个：取前 N 名其余合并为「其他」，或改画排序条形')
            self.check_pie_composition(where, [d.get('name') for d in items], vals, s.get('name', ''))

    _NOT_PART_RE = re.compile(r'收益|涨幅|跌幅|回报|增速|增长率|变化率|同比|环比|指数|回撤|波动|率$|均值|平均|中位|价格|单价|分位|系数|评分|得分')

    def check_pie_composition(self, where, names, vals, series_name=''):
        """饼图 / 迷你饼图只能画"部分 → 整体"：各扇区之和是一个有意义的总量。
        画期末指数、累计收益、增速、均值、价格的饼图没有含义（907 + 372 + 220 不是任何东西），改排序条形。"""
        txt = ' '.join(str(x) for x in names if x) + ' ' + str(series_name or '') + ' ' + (where or '')
        if self._NOT_PART_RE.search(txt):
            self.err('pie_not_composition', where,
                     f'饼图画的是「{series_name or where}」这类指标（收益 / 指数 / 增速 / 均值 / 价格……），各扇区相加没有意义，'
                     '不是"部分占整体"：改成排序条形图（或迷你柱图）')
            return
        if any(v < 0 for v in vals):
            self.err('pie_not_composition', where, '饼图里有负值：负数不能当"占比"，改成排序条形图')
            return
        # 扇区之和既不是 100（百分比）也不像计数 / 金额（各项都 ≥ 100 且和 ≠ 100 时不好判断，交给前两条）
        total = sum(vals)
        if vals and 50 <= total <= 200 and abs(total - 100) > 3 and all(v <= 100 for v in vals):
            self.warn('pie_sum_not_100', where,
                     f'扇区像是百分比但合计 {total:.1f}%，不是 100%：漏了"其他"，或这些数不是同一分母的占比')

    _TITLE_COUNT_RE = re.compile(r'(?<![\d.])(\d{1,3})\s*(个|家|国|只|项|名|位|座|城市|国家|门店|品类|地区|标的|股票|公司|部门|区域|类)'
                                 r'(?!\s*(?:百分点|月|年|日|季|期|天|小时|倍|%|％|亿|万|千))')

    def check_title_count(self, where, title, opt):
        """标题里的"N 个 / 前 N 名"要等于图里的条目数（类目轴标签数）：
        "人口净减少的国家（8 个）"图里只有 6 根柱，是典型的名单与数字对不上。"""
        if not title:
            return
        xa = opt.get('xAxis')
        xa = xa[0] if isinstance(xa, list) and xa else xa
        ya = opt.get('yAxis')
        ya = ya[0] if isinstance(ya, list) and ya else ya
        cats = None
        for ax in (xa, ya):
            if isinstance(ax, dict) and isinstance(ax.get('data'), list) and ax.get('type', 'category') == 'category':
                cats = ax['data']
                break
        series = opt.get('series') or []
        series = series if isinstance(series, list) else [series]
        if cats is None:
            pies = [s for s in series if isinstance(s, dict) and s.get('type') == 'pie' and isinstance(s.get('data'), list)]
            if pies:
                cats = pies[0]['data']
        if cats is None:
            return
        # 类目是时间（年份 / 月份）时标题里的数字多半是年份或数值，不比
        if sum(1 for c in cats if self.period_of(str(c.get('value') if isinstance(c, dict) else c)) is not None) * 2 > len(cats):
            return
        n_items = len([c for c in cats if not (isinstance(c, str) and c.strip() in ('其他', '其它', '合计', '总计'))])
        for m in self._TITLE_COUNT_RE.finditer(title):
            n = int(m.group(1))
            if n != n_items and n != len(cats):
                self.err('title_count_mismatch', where,
                         f'标题写了「{m.group(0)}」，图里只有 {len(cats)} 个条目：标题的数量必须等于图里的条目数，'
                         '补齐缺的条目或改标题（Top-N 从排序结果连续截取，不跳项不漏项）')
                return

    def check_axis_and_names(self, where, opt, title):
        """表现层里会误导读者的两件事：柱状图纵轴不从 0 起；中文报告里图上是英文实体名。"""
        series = opt.get('series') or []
        series = series if isinstance(series, list) else [series]
        types = {s.get('type') for s in series if isinstance(s, dict)}
        # 瀑布图（透明占位柱 + 实际柱）：期初总量很大、各步变化很小时，从 0 起的纵轴会把分段压成一条线，
        # 允许 min 设在期初附近（标题 / 正文写明"纵轴从 X 起"），不按普通柱图报错
        is_waterfall = any(self._is_placeholder(s) and s.get('stack') for s in series)
        # 数值轴声明的上限比画出来的数据还小：超出的那段线被裁掉，读者看不到（如苹果 2014–2015 整段消失）
        vals = []
        for s in series:
            if not isinstance(s, dict) or s.get('type') in ('pie', 'heatmap', 'scatter', 'sankey', 'graph',
                                                            'wordCloud', 'funnel', 'gauge', 'treemap', 'sunburst'):
                continue
            if self._is_placeholder(s):
                continue
            for d in s.get('data') or []:
                v = d.get('value') if isinstance(d, dict) else d
                if isinstance(v, list):
                    v = v[-1] if v else None
                x = _num(v)
                if x is not None:
                    vals.append(x)
        for key in ('yAxis', 'xAxis'):
            ax = opt.get(key)
            for a in (ax if isinstance(ax, list) else [ax]):
                if not isinstance(a, dict) or a.get('type') == 'category' or isinstance(a.get('data'), list):
                    continue
                mx = _num(a.get('max')) if not isinstance(a.get('max'), bool) else None
                if mx is not None and vals and max(vals) > mx * (1 + 1e-9):
                    over = sum(1 for x in vals if x > mx)
                    self.err('axis_max_truncates', where,
                             f'{key}.max={mx:g} 小于数据最大值 {max(vals):g}：{over} 个点被裁出图外，'
                             '读者看不到那一段（标注也会消失）。删掉 max，或设成 ≥ 数据最大值')
                mn = _num(a.get('min')) if not isinstance(a.get('min'), bool) else None
                stacked = is_waterfall or any(isinstance(s, dict) and s.get('stack') for s in series)
                if mn is not None and vals and not stacked and min(vals) < mn * (1 - 1e-9) and not a.get('inverse'):
                    self.err('axis_min_truncates', where,
                             f'{key}.min={mn:g} 大于数据最小值 {min(vals):g}：低于它的点被裁出图外。删掉 min，或设成 ≤ 数据最小值')
                if mn is None or mn <= 0 or a.get('inverse'):
                    continue
                if 'bar' in types and not is_waterfall:
                    self.err('bar_axis_truncated', where,
                             f'柱状图数值轴从 {mn:g} 起：柱子长度会夸大差距，数值轴从 0 起')
                elif not re.search(r'纵轴|起|截断', title or ''):
                    self.warn('axis_truncated_unmarked', where,
                              f'数值轴从 {mn:g} 起：在标题或正文写明"纵轴从 {mn:g} 起"，或从 0 起')
        if not self.cjk_report:
            return
        names = []
        for key in ('xAxis', 'yAxis'):
            ax = opt.get(key)
            for a in (ax if isinstance(ax, list) else [ax]):
                if isinstance(a, dict) and isinstance(a.get('data'), list):
                    names += [x.get('value') if isinstance(x, dict) else x for x in a['data']]
        for sr in series:
            if isinstance(sr, dict):
                names.append(sr.get('name'))
                for d in sr.get('data') or []:
                    if isinstance(d, dict) and d.get('name'):
                        names.append(d['name'])
        eng = sorted({str(n) for n in names if isinstance(n, str) and _ENGLISH_NAME_RE.search(n)})
        if eng:
            self.suggest('label_not_localized', where,
                     f'中文报告的图上有英文名称 {eng[:5]}：换成读者熟悉的中文名，并在底稿用 '
                     'rd.names({"India": "印度", ...}) 登记对照，核对时会自动换回原名')

    def check_minichart(self, where, spec_txt, context):
        self._n_minichart = getattr(self, '_n_minichart', 0) + 1
        try:
            spec = json.loads(spec_txt)
        except json.JSONDecodeError as e:
            self.err('minichart_json', where, f'不是合法 JSON：{e}')
            return
        t = self._value_tuple(spec.get('items') if spec.get('type') == 'pie' else spec.get('data'))
        if t:
            self._mini_arrays.append((where, t))
        if spec.get('type') in ('line', 'bar') and not spec.get('color'):
            self.warn('minichart_no_color', where,
                      '迷你折 / 柱图没写 color，会落到渲染器默认色（折线红 / 柱图蓝）而和 palette 不一致：'
                      '补上该实体在 <!--palette--> 里的色值')
        if spec.get('type') == 'pie':
            items = [i for i in spec.get('items', []) if isinstance(i, dict)]
            self.check_numbers_in_text(where, ' '.join(f"{i.get('value')}%" for i in items))
            vals = [_num(i.get('value')) for i in items]
            vals = [v for v in vals if v is not None and v >= 0]
            total = sum(vals)
            tiny = [i.get('name') for i, v in zip(items, vals) if total and v / total < 0.01]
            if len(tiny) >= 2:
                self.warn('pie_tiny_sectors', where,
                          f'迷你饼图有 {len(tiny)} 个占比不到 1% 的扇区：合并成「其他」')
            if len(items) > 5:
                self.warn('pie_too_many', where, f'迷你饼图 {len(items)} 项超过 5 项：合并尾部为「其他」')
            self.check_pie_composition(where, [i.get('name') for i in items], vals, context[:30])
            return
        labels = spec.get('labels')
        data = spec.get('data') or []
        if labels and len(labels) != len(data):
            self.err('minichart_labels', where, 'labels 与 data 长度不一致')
        # 迷你图是"这句话有数据"的提醒：2 个点不如直接写数字，> 12 个点就是把主图缩小再画一遍
        n_pts = len([d for d in data if d is not None])
        if spec.get('type') in ('line', 'bar') and n_pts < 3:
            self.err('minichart_too_few_points', where,
                     f'迷你{"折线" if spec.get("type") == "line" else "柱"}图只有 {n_pts} 个值：两个数的对比直接写进句子或 kpi-row，不画图')
        if spec.get('type') in ('line', 'bar') and n_pts > 12:
            self.err('minichart_too_many_points', where,
                     f'迷你图有 {n_pts} 个点：迷你图只放句子里说到的几个数（≤ 12），整条序列用 advchart 画')
        if labels and spec.get('type') == 'line':
            # 时间标签要用标准写法（2013-05 / 2013 / 2013Q2），"13/3""3月"这类缩写既对不上数据期，也绕过来源核对
            odd = [str(x) for x in labels if not (self.period_of(str(x)) is not None or _YEAR_RE.search(str(x))
                                                 or re.fullmatch(r'\d{4}(?:[-/]\d{1,2}){0,2}|\d{4}Q[1-4]|[一-鿿]{1,6}', str(x)))]
            if odd and len(odd) * 2 >= len(labels):
                self.err('minichart_label_format', where,
                         f'时间标签 {odd[:3]} 不是标准期写法：写成 2013-05 / 2013 / 2013Q2，和 facts.charts 的 labels 一致')
        if labels:
            self.check_period_axis(where, labels, context)
        self.check_minichart_source(where, labels, data, _declared_scale(spec.get('unit')))
        self.check_series(where, labels, data, context[:20], _declared_scale(spec.get('unit')))

    def check_minichart_source(self, where, labels, data, scales=None):
        """时间轴迷你图的所有点必须落在 facts.charts 的**同一条**系列上。
        逐点在参考池里找值能通过"130.67 美元 → 1132 指数"这种把两种量纲连成一条线的图（每个值各自都存在），
        所以这里要求整条迷你图对得上某一条已登记的系列（标签 → 值），对不上报 minichart_mixed_source。"""
        charts = getattr(self, 'plan_charts', None) or {}
        if not charts or not labels or len(data) < 2:
            return
        pts = self._series_points(labels, data)
        if len(pts) < 2 or any(lb is None for lb, _, _ in pts):
            return
        # 只管时间轴迷你图：标签多数能归一成数据期（类目迷你图的标签是实体名，另有逐点核对）
        periods = [lb for lb, _, _ in pts if self.period_of(lb) is not None or _YEAR_RE.search(str(lb))]
        if len(periods) * 2 < len(pts):
            return
        scales = tuple(scales) if scales else (1, 0.01, 100, 1e4, 1e6, 1e8)
        best = None
        for cname, c in charts.items():
            if not isinstance(c, dict):
                continue
            clabels = [str(x) for x in (c.get('labels') or [])]
            lut = {}
            for i, lb in enumerate(clabels):
                p = self.period_of(lb) or lb
                lut.setdefault(p, i)
                lut.setdefault(lb, i)
            series = c.get('series') or []
            for sr in (series if isinstance(series, list) else [series]):
                if not isinstance(sr, dict):
                    continue
                sdata = sr.get('data') or []
                hit = 0
                for lb, x, tol in pts:
                    i = lut.get(lb)
                    if i is None or i >= len(sdata):
                        continue
                    v = sdata[i]
                    v = v.get('value') if isinstance(v, dict) else v
                    v = v[-1] if isinstance(v, list) and v else v
                    tv = _num(v)
                    if tv is None:
                        continue
                    if any(abs(tv / sc - x) <= max(tol, abs(x) * 0.005) for sc in scales):
                        hit += 1
                if best is None or hit > best[0]:
                    best = (hit, cname, sr.get('name', ''))
                if hit == len(pts):
                    self.n_checked += len(pts)
                    return
        if best is None or best[0] == 0:
            # 没有任何系列覆盖这些期：可能是 --data 之外的口径，交给逐点核对
            return
        self.err('minichart_mixed_source', where,
                 f'{len(pts)} 个点里只有 {best[0]} 个落在 facts.charts「{best[1]}」'
                 f'{"的「" + best[2] + "」系列" if best[2] else ""}上，其余点来自别的系列或别的量纲'
                 '（如把美元价格和指数值连成一条线、把两个实体的值拼在一起）。迷你图的点全部从同一条已登记系列里取，'
                 '不同口径的数不进同一条迷你图')

    # ── 正文数字 ──
    def check_numbers_in_text(self, where, text):
        for m in _AMBIG_RE.finditer(text):
            self.err('ambiguous_multiple', where,
                     f'「{m.group(0)}」有歧义，改成"是原来的 X 倍"或"增长 Y%"')
        for m in _PROSE_RE.finditer(text):
            raw, unit = m.group('num'), m.group('unit') or ''
            x = _num(raw)
            if x is None:
                continue
            start = m.start('num')
            prev = text[start - 1] if start else ''
            if prev.isalpha() and prev.isascii():   # 代码、列名里的数字
                continue
            if unit in ('%', '％') and _QUANTILE_DEF_RE.search(text[max(0, start - 4):start]):
                continue   # "头部 10%""前 20% 的门店"：分位定义，不是算出来的结果
            if not unit:
                if '.' not in raw and (abs(x) <= 12 or _YEAR_RE.fullmatch(raw.lstrip('+-'))):
                    continue   # 序号、小计数、年份
                nxt = text[m.end():m.end() + 1]
                if nxt in ('-', '–', '/', ':', '月', '日', '季', '期') or prev in ('/', '-'):
                    continue   # 日期、区间写法
            self.n_checked += 1
            tol = 0.5 * 10 ** -_decimals(raw)
            if m.group('pre') or any(text[max(0, start - 3):start].endswith(a)
                                     for a in _APPROX):
                tol = max(tol, abs(x) * 0.05)   # 约数：按 5% 容差
            if unit in ('%', '％', '个百分点', '百分点', 'pp'):
                scales = (1, 0.01)
            elif unit == '倍':
                scales = (1,)
            elif unit in _UNIT_SCALE:
                scales = (_UNIT_SCALE[unit], 1)
            else:
                scales = (1,)
            approx = bool(m.group('pre')) or any(text[max(0, start - 3):start].endswith(a)
                                                 for a in _APPROX)
            ok = self.facts.hit(x, tol, scales)
            pool = self.facts
            if not ok and unit in _UNIT_SCALE:
                ok = self.data_all.hit(x, tol, scales)
                pool = self.data_all
            if ok and unit in ('%', '％', '倍') and not approx:
                # 只靠显示精度容差撞上（"50%" 命中 49.6、"2 倍" 命中 1.6）：没写约数却不是精确值
                near = pool.nearest(x, tol, scales)
                if near is not None and abs(near - x) > 0.05:
                    ctx = text[max(0, m.start() - 18):m.end() + 6].replace('\n', ' ')
                    self.warn('number_rounded_hit', where,
                              f'「{ctx.strip()}」里的 {raw}{unit} 是靠显示精度容差命中的，事实里最近的值是 '
                              f'{near:.6g}：写精确值 {near:.6g}{unit}，或在事实脚本里登记四舍五入后的 {raw}'
                              f'（也可加"约 / 近"写成约数）')
            if not ok:
                ctx = text[max(0, m.start() - 18):m.end() + 6].replace('\n', ' ')
                msg = f'「{ctx.strip()}」里的 {raw}{unit} 在事实清单和数据里找不到'
                if not unit and '.' not in raw:
                    # 不带单位的整数多是计数、跨度（"64 年""8 个"），误报多：提示确认，不阻断
                    self.warn('number_not_in_facts', where, msg + '（整数计数请确认来自事实清单）')
                else:
                    self.err('number_not_in_facts', where, msg)


_CD_RECOMPUTE = ('series', 'growth', 'share', 'index', 'composition', 'scatter')
_CD_SOURCE_RE = re.compile(r'\s*(?:python3?\s+)?(?:\S*/)?chart_data\.py\s+(\w+)\s+(.*)$', re.S)
_CD_DROP_FLAGS = ('--into', '--out', '--key')


def _chart_data_argv(chart, base_dirs=()):
    """chart_data 写入的图 → (子命令, 重算用的命令行参数)；不能重算返回 (None, 说明)。
    优先用结构化的 provenance（输入文件绝对路径 + 参数）；旧图只有 source 命令行时按它解析
    （source 没有引号，实体名带空格时解析不了）。"""
    import shlex
    prov = chart.get('provenance')
    if isinstance(prov, dict) and prov.get('subcommand'):
        sub = prov['subcommand']
        if sub not in _CD_RECOMPUTE:
            return None, ''
        inp = str(prov.get('input') or '')
        if not os.path.exists(inp):
            # 工作目录挪过：按文件名在 facts.json 所在目录找
            alt = [os.path.join(d, os.path.basename(inp)) for d in base_dirs]
            inp = next((a for a in alt if os.path.exists(a)), None)
            if inp is None:
                return None, f'provenance 里的输入文件 {prov.get("input")} 找不到'
        argv = [sub, inp]
        for k, v in (prov.get('params') or {}).items():
            flag = '--' + k.rstrip('_').replace('_', '-')
            if flag in _CD_DROP_FLAGS:
                continue
            if v is True:
                argv.append(flag)
            elif isinstance(v, list):
                for x in v:
                    argv += [flag, str(x)]
            elif v is not False and v is not None:
                argv += [flag, str(v)]
        return sub, argv
    m = _CD_SOURCE_RE.match(str(chart.get('source') or ''))
    if not m or m.group(1) not in _CD_RECOMPUTE:
        return None, ''
    try:
        toks = shlex.split(m.group(2))
    except ValueError:
        return None, 'source 里的 chart_data 命令解析不了'
    argv, skip = [m.group(1)], False
    for t in toks:
        if skip:
            skip = False
            continue
        if t in _CD_DROP_FLAGS:
            skip = True
            continue
        argv.append(t)
    # 第一个位置参数是数据文件：相对路径按 facts.json 所在目录、再按 cwd 找
    if len(argv) > 1 and not argv[1].startswith('-') and not os.path.isabs(os.path.expanduser(argv[1])):
        cand = [os.path.join(d, argv[1]) for d in list(base_dirs) + [os.getcwd()]]
        hit = next((c for c in cand if os.path.exists(c)), None)
        if hit is None:
            return None, f'source 里的数据文件 {argv[1]} 找不到'
        argv[1] = hit
    return m.group(1), argv


def _chart_data_recompute(chart, base_dirs=()):
    """facts.charts 里由 chart_data.py（series / growth / share / index / composition / scatter）写入的图：
    按 provenance（或 source 命令）在同一份输入文件上重跑 chart_data，和写进 facts 的数组逐点比（散点的 x、y 都比）。
    → (True, 说明) 一致；(False, 说明) 不一致（数组被手改过，或来源与数组不配套）；
      (None, 说明) 不能重算（不是 chart_data 写的、输入文件找不到、命令解析或运行失败）。"""
    import subprocess
    sub, argv = _chart_data_argv(chart, base_dirs)
    if sub is None:
        return None, argv
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'algorithms', 'chart_data.py')
    try:
        r = subprocess.run([sys.executable, script] + argv, capture_output=True, text=True, timeout=120,
                           cwd=(list(base_dirs) or [None])[0])
        out = json.loads(r.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        return None, f'按来源重算失败：{e}'
    if r.returncode != 0 or not isinstance(out, dict) or 'error' in out:
        return None, f'按来源重算失败：{(out or {}).get("error") if isinstance(out, dict) else r.stderr[:80]}'
    out = out.get('chart', out) if sub == 'catchup' else out
    if [str(x) for x in out.get('labels') or []] != [str(x) for x in chart.get('labels') or []]:
        return False, '横轴 / 点标签和按来源重算的不一致'
    got = {str(sr.get('name')): sr.get('data') or [] for sr in out.get('series') or []}
    series = chart.get('series') or []

    def diff(x, y):
        """一个点不一致时返回说明；散点 [x, y] 逐个分量比。"""
        if isinstance(x, dict):
            x = x.get('value')
        if isinstance(x, list) or isinstance(y, list):
            if not (isinstance(x, list) and isinstance(y, list)) or len(x) != len(y):
                return f'写的是 {x}，重算是 {y}'
            for k, (a, b) in enumerate(zip(x, y)):
                d = diff(a, b)
                if d:
                    return f'{"xy"[k] if len(x) == 2 else k} {d}'
            return None
        if (x is None) != (y is None):
            return '一边是空值'
        if x is None:
            return None
        xv, yv = _num(x), _num(y)
        raw = repr(x) if isinstance(x, float) else str(x)
        if xv is None or yv is None or abs(xv - yv) > 0.5 * 10 ** -_decimals(raw) + 1e-9:
            return f'写的是 {x}，重算是 {y}'
        return None

    for sr in series if isinstance(series, list) else [series]:
        if not isinstance(sr, dict):
            continue
        ref = got.get(str(sr.get('name')))
        data = sr.get('data') or []
        if ref is None or len(ref) != len(data):
            return False, f'系列「{sr.get("name")}」在按来源重算的结果里没有，或长度不同'
        for lb, x, y in zip(chart.get('labels') or [None] * len(data), data, ref):
            d = diff(x, y)
            if d:
                return False, f'系列「{sr.get("name")}」{lb} {d}'
    return True, ''


def check_plan(charts: dict, ck: Checker, base_dirs=()):
    """第三步：核对事实清单里将要进报告的图表数组。
    base_dirs：解析 chart_data source 里相对路径的目录（facts.json 所在目录）。"""
    for name, c in (charts or {}).items() if isinstance(charts, dict) else []:
        if isinstance(c, dict) and c.get('filter') and _SUPER_RE.search(str(name)) \
                and not _THRESH_RE.search(str(name)):
            ck.err('superlative_on_filtered', f'charts「{name}」',
                   f'图名是最高级，但数据来自按门槛过滤过的名单（{c["filter"]}）：'
                   '图名写明门槛，或改用不设门槛的 *_all 名单')
    if not isinstance(charts, dict) or not charts:
        ck.err('plan_no_charts', 'facts.charts',
               '事实清单里没有 charts：报告要用的每个图表 / 迷你图数组都要先写进这里')
        return
    for name, c in charts.items():
        where = f'charts「{name}」'
        if not isinstance(c, dict):
            ck.err('plan_format', where, '应为 {labels, series:[{name, data}]}')
            continue
        labels = c.get('labels')
        series = c.get('series') or []
        if isinstance(series, dict):
            series = [series]
        for sr in series:
            data = (sr or {}).get('data') or []
            if labels and len(labels) != len(data):
                ck.err('plan_format', where,
                       f"系列「{sr.get('name', '')}」data 与 labels 长度不一致")
        # 截面图（构成 / 散点）的 labels 是类别或实体名，不是时间轴
        if c.get('kind') not in ('scatter', 'composition'):
            ck.check_period_axis(where, labels, c.get('title', ''))
        mark = c.get('mark')
        if isinstance(mark, dict) and mark.get('period') is not None:
            mp = str(mark['period'])
            if labels and mp not in [str(x) for x in labels]:
                ck.err('mark_off_axis', where,
                       f'标注期 {mp} 不在 labels 里，折线降采样时必须保留事件期')
            yrs = set(_YEAR_RE.findall(str(mark.get('text', ''))))
            if yrs and _YEAR_RE.fullmatch(mp) and mp not in yrs:
                ck.err('mark_label_mismatch', where,
                       f"标注「{mark.get('text')}」与标注期 {mp} 不一致")
        # chart_data.py（series / growth / share / index / composition / scatter）写入的图：按 provenance /
        # source 在原输入文件上重跑，一致即通过。这类序列常是 --data 之外的口径（按月计数、构成占比、散点），
        # 参考池里没有，逐点查会误报 chart_value_not_found；重跑结果对不上说明数组被手改过
        same, why = _chart_data_recompute(c, base_dirs)
        if same:
            ck.n_checked += sum((2 if isinstance(v, list) else 1) for sr in series if isinstance(sr, dict)
                                for v in (sr.get('data') or []) if v is not None)
            continue
        if same is False:
            ck.err('chart_source_mismatch', where,
                   f'{why}：facts 里的数组和来源（provenance / source）记录的 chart_data 命令重跑结果对不上，'
                   '数组被手改过。要改图就改命令重跑 chart_data.py --into，不要手改数组')
            continue
        if c.get('kind') == 'waterfall':
            ck.check_waterfall(where, labels,
                               [dict(sr, stack='wf') for sr in series if isinstance(sr, dict)])
            continue
        if c.get('rank'):
            for sr in series:
                if isinstance(sr, dict):
                    ck.check_rank_series(where, labels, sr.get('data') or [], sr.get('name', ''))
            continue
        proj = [sr for sr in series if isinstance(sr, dict) and sr.get('projected')]
        for sr in proj:
            ck.check_projection(where, sr.get('name', ''), sr.get('data') or [])
        series = [sr for sr in series if sr not in proj]
        if str(c.get('derived', '')).startswith('pct_change'):
            for sr in series:
                if isinstance(sr, dict):
                    ck.check_growth_series(where, labels, sr.get('data') or [], sr.get('name', ''))
            continue
        if c.get('derived') and proj:
            # 外推图的历史段是原始序列：按原始数据核对
            for sr in series:
                if isinstance(sr, dict):
                    ck.check_series(where, labels, sr.get('data') or [], sr.get('name', ''),
                                    (c['divisor'],) if c.get('divisor') else None)
            continue
        if c.get('derived'):
            # 派生序列能在脚本输出里按 (标签, 值) 或原样数组找到就算有来源；找不到才提示人工确认
            for sr in series:
                if not isinstance(sr, dict):
                    continue
                pts = ck._series_points(labels, sr.get('data') or [])
                xpts = ck._series_points(labels, sr.get('data') or [], axis=0)   # 散点的 x
                ok_y = ck._pairs_all_hit(pts) or ck._in_sequence(pts)
                ok_x = not xpts or ck._pairs_all_hit(xpts) or ck._in_sequence(xpts)
                if not (ok_y and ok_x):
                    ck.warn('derived_series', where,
                            f"派生序列「{sr.get('name', '')}」（{c['derived']}）在脚本输出里找不到对应配对，"
                            '未与原始数据逐点核对；确认它由代码从脚本输出算出，而不是手写')
            continue
        for sr in series:
            if isinstance(sr, dict):
                ck.check_series(where, labels, sr.get('data') or [], sr.get('name', ''))


# ── 第四步：报告数据底稿 ──
_RATE_WORD_RE = re.compile(r'增速|增长率|增幅|涨幅|降幅|跌幅|年均|CAGR|复合|同比|环比|变化率')
# 增量 / 贡献 / 份额这类"一段时间里的量"，同一个名字换个窗口数值差很多：label 必须写窗口
_SPAN_WORD_RE = re.compile(r'增量|贡献|份额|净增|净减|累计')
_RATE_METHOD_RE = re.compile(r'单期|单年|当年|当期|同比|环比|CAGR|复合|年均|逐期均值|平均|累计|全期')
_PERIOD_TOKEN_RE = re.compile(r'(?<!\d)(1[89]\d\d|20\d\d)(?!\d)|近\s*\d+\s*[期年月季周天]|最新一?期')
_ALL_WORD_RE = re.compile(r'全部|都是|都在|都属|均为|均属|均在|所有|无一|一律|清一色'
                          # "四只股票都腰斩过 / 都跌了 / 都经历了"：都 + 1–4 字动词 + 过 / 了
                          r'|都[一-鿿]{1,4}(?:过|了)(?![一-鿿]{0,3}(?:计算|统计|口径|取自|来自))')
# "唯一 / 只有一只 / 仅有一个"：全称判断的特例——必须有 count 断言证明满足条件的只有 1 个
_UNIQUE_RE = re.compile(r'唯一|只有一[个只家国位名项条]|仅有一[个只家国位名项条]|仅此一[个只家]')
# 计数判断："9 年里 6 年上涨""连续三年翻倍""有 41 个国家在减少""不超过 5%" 的"几乎不超过 / 从未超过"
_COUNT_CLAIM_RE = re.compile(
    r'(?:\d+|[一二两三四五六七八九十]{1,3})\s*(?:年|期|月|季|次|个|家|国|只|份|条|位|名)[^，。；]{0,8}?'
    r'(?:里|中|内|当中)?[^，。；]{0,6}?(?:有|录得|出现|实现)\s*(?:\d+|[一二两三四五六七八九十]{1,3})\s*(?:年|期|月|季|次|个|家|国|只|份|条|位|名)'
    r'|连续\s*(?:\d+|[一二两三四五六七八九十]{1,3})\s*(?:年|期|月|季|日|天|个交易日)[^，。；]{0,6}?(?:上涨|下跌|增长|下降|翻倍|为负|为正|超过|低于|减少|增加|连跌|连涨)'
    r'|(?:几乎|从未|从没|没有一[年期月]|无一[年期月])[^，。；]{0,4}?(?:超过|低于|高于|不到|跌破|突破)')
# 数据外归因的常见词：没标 <!--external--> 又没有推测语气时提醒
_EXTERNAL_HINT_RE = re.compile(r'产品|估值|业绩|泡沫|疫情|政策|市场情绪|利率|加息|降息|汇率|战争|选举|基建项目|经济周期|行业周期|'
                               r'竞争加剧|需求(?:疲软|旺盛)|供应链|技术(?:升级|变革)|管理层|战略|转型|监管|补贴|天气|季节原因')
_CAUSE_WORD_RE = re.compile(r'导致|决定了|造成|造就|带来了|来自于?|归功于|得益于|因为|由于|是.{0,6}?(?:主因|主要原因|根本原因)|源于|驱动')
# 百分比之比："807% 是 39.7% 的 20 倍""涨幅是大盘的 20 倍"
_PCT_RATIO_RE = re.compile(r'(\d[\d,]*\.?\d*)\s*[%％][^，。；]{0,12}?是[^，。；]{0,14}?(\d[\d,]*\.?\d*)\s*[%％]\s*的\s*(\d+\.?\d*)\s*倍'
                           r'|(?:涨幅|收益率|增速|回报率|跌幅)[^，。；]{0,10}?是[^，。；]{0,12}?的\s*(\d+\.?\d*)\s*倍')
# 区间 / 置信句：必须有事实键支撑
_INTERVAL_RE = re.compile(r'95\s*%\s*(?:区间|置信区间)|置信区间|正常(?:波动)?范围内|常见波动范围')
# "次之 / 第二 / 其次 / 领先 / 居首 / 最大的是"：等价于名次 2 或名次 1 的判断
_RANK2_RE = re.compile(r'次之|其次|紧随其后|排第二|位居第二|第二(?:名|位|高|大|多|深)')
_RANK1_RE = re.compile(r'领先|居首|位居第一|排第一|第一(?:名|位)|拔得头筹|夺冠|最大的是|最多的是|最高的是|最低的是|最少的是|最小的是')
# 名单句（不带全称词，但点了名或给了计数，名单错了没人能发现）：
#   "41 个国家……包括中国、泰国" / "前 10 名中有 4 个欧洲国家" / "印度 1960 年并不在前十" / "新进前十的是巴基斯坦……"
_CN_NUM = r'(?:\d+|[一二两三四五六七八九十]{1,3})'
_LIST_CLAIM_RE = re.compile(
    r'\d+\s*[个家国只项名位][^。；]{0,30}?(?:包括|其中有|其中就有|分别是|分别为)'
    r'|前\s*' + _CN_NUM + r'\s*(?:名|位|个|强|大)?[^，。；]{0,12}?(?:有|里有|中有|包括|只有)\s*' + _CN_NUM + r'\s*[个家国只]'
    r'|(?:不在|并不在|没进|未进|跌出|掉出|进入|进了|跻身|重回|回到|位列|位居|排在|排进|新进|跌出了)\s*前\s*' + _CN_NUM
    + r'(?!\s*(?:年|期|季|月|周|天|日|%|％|位小数))')
# "全部 80 个门店的均值""所有门店合计"：范围 + 统计量，是口径说明不是全称判断
_SCOPE_ALL_RE = re.compile(r'(全部|所有)\s*\d*\s*[个家国区类项条位名]?[^，。；]{0,10}?(均值|平均|中位数|合计|总计|总量|总和|之和)')
# "所有排名、求和、占比均在明细上计算""全部口径取自总计行"：方法 / 口径说明，不是对名单的判断
_METHOD_ALL_RE = re.compile(r'(全部|所有|均|都)[^，。；]{0,14}?(计算|统计|口径|取自|来自|基于|使用|采用|按|以|换算|剔除|排除|纳入|核对|取数)')
# "两国 / 三家 / 二者 / 两者 … 均 / 都"：点了名的两三个实体，句中通常带各自的数，不是名单概括
_SMALL_ALL_RE = re.compile(r'(两|二|三|俩)[国家者个地区省市店]?[^，。；]{0,6}?(均|都)')
# 比较句数字计数时剔除的"编号型实体名"：门店 7、编号 12、区域 3、id 25
_ENTITY_NUM_RE = re.compile(r'(地区|区域|编号|门店|分组|组|区|店|id|ID|No\.?)\s*\d+(?!\s*[%.,\d])')
# 最高级：只能在不设门槛的完整排序上成立（或句中写明门槛）
_SUPER_RE = re.compile(r'最(?:快|慢|大|小|高|低|多|少|深|浅|强|弱|严重|显著|突出|明显|早|晚|长|短)'
                       r'|首位|榜首|唯一|之最|垫底')
_THRESH_RE = re.compile(r'≥|>=|≤|<=|以上|以下|不低于|不少于|不高于|不超过|门槛|规模.{0,16}?(?:的|中)')
# 外部知识解释必须带推测语气
_HEDGE_RE = re.compile(r'可能|或许|也许|推测|疑似|大概|或与|与.{0,24}?有关|相关|据公开|一般认为|通常认为')
_EXTERNAL_RE = re.compile(r'外部|常识|背景知识|公开资料|历史事件|数据外')
_CN_DIGIT = {'一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
# 名次：第 N（名 / 位 / 大 / 高 / 低 …），排除 第 N 年 / 期 / 次 / 章 等序号
_ORDINAL_RE = re.compile(r'第\s*(\d+(?![\d.])|[一二两三四五六七八九十]{1,3}(?![一二两三四五六七八九十]))\s*'
                         r'(?!\s*(?:年|期|季|月|周|天|日|章|节|步|次|轮|批|个|条|项|部分|阶段|代|届|版|页|行|列|组|段|类|种|波|号))')


def _cn_int(t):
    if t.isdigit():
        return int(t)
    if t == '十':
        return 10
    if '十' in t:
        a, _, b = t.partition('十')
        return (_CN_DIGIT.get(a, 1) if a else 1) * 10 + (_CN_DIGIT.get(b, 0) if b else 0)
    return _CN_DIGIT.get(t)


def ordinals_in(text):
    """文本里的名次写法 → [(名次, 原文片段)]。{键名} 占位符里的不算（那是登记过的值）。"""
    text = _KEY_RE_STRIP.sub(' ', text)
    out = []
    for m in _ORDINAL_RE.finditer(text):
        n = _cn_int(m.group(1))
        if n is not None:
            out.append((n, text[max(0, m.start() - 12):m.end() + 4].replace('\n', ' ').strip(), m.start()))
    return out


def _filtered_note(files, src):
    """值的来源路径是否经过一份按门槛过滤过的名单：脚本在名单所在的对象里用
    filtered = {名单名: 口径说明} 声明过滤。返回口径说明或 None。"""
    from report_data import _SEG_RE
    fname, _, path = str(src or '').partition(':')
    cur = files.get(fname)
    if cur is None or not path:
        return None
    for m in _SEG_RE.finditer(path):
        seg = m.group(1)
        if seg is None:
            idx = m.group(2)
            if isinstance(cur, list):
                try:
                    cur = cur[int(idx)]
                except (ValueError, IndexError):
                    return None
                continue
            return None
        if not isinstance(cur, dict):
            return None
        fl = cur.get('filtered')
        if isinstance(fl, dict) and seg in fl:
            return f'{seg}：{fl[seg]}'
        cur = cur.get(seg)
    return None


def _close(claimed, actual):
    """底稿值与复算值按底稿的显示精度比较：字符串按文本，数组逐项。"""
    if isinstance(claimed, list) or isinstance(actual, list):
        if not (isinstance(claimed, list) and isinstance(actual, list)) \
                or len(claimed) != len(actual):
            return False
        return all(_close(a, b) for a, b in zip(claimed, actual))
    if isinstance(claimed, dict) or isinstance(actual, dict):
        return claimed == actual
    a, b = _num(claimed), _num(actual)
    if a is None or b is None or isinstance(claimed, bool) or isinstance(actual, bool):
        return str(claimed).strip() == str(actual).strip()
    raw = repr(claimed) if isinstance(claimed, float) else str(claimed)
    return abs(a - b) <= 0.5 * 10 ** -_decimals(raw) + 1e-9 * max(abs(a), abs(b), 1)


def _short(v):
    s = json.dumps(v, ensure_ascii=False) if not isinstance(v, str) else v
    return s if len(s) <= 60 else s[:57] + '…'


def make_runner(ck: Checker, plain: dict, charts: dict, files: dict):
    """断言执行器：run(check) → (是否成立, 说明)。plain = 事实清单 facts.json，
    charts = facts.json 的 charts，files = --facts 传入的全部 JSON（按文件名）。"""
    from report_data import resolve_path, chart_series, fmt

    def val(x, _where=''):
        """断言里的引用 → 值（保留原类型）：
        "{文件名.json:字段路径}" 取脚本输出；"{键}" / "{a.b[0]}" 取事实清单 facts.json；其余原样。"""
        if isinstance(x, str):
            m = _FILE_REF_RE.fullmatch(x.strip())
            if m:
                fname, path = m.group(1), m.group(2)
                if fname not in files:
                    raise KeyError(f'断言引用的 {fname} 没有用 --facts 传进来（已传：{list(files)}）')
                return resolve_path(files[fname], path)
            m = _FACT_REF_RE.fullmatch(x.strip())
            if m:
                return resolve_path(plain, m.group(1))
        return x

    def series(c):
        return chart_series(charts, c['chart'], c.get('series'))

    def cmp(a, op, b):
        a, b = _num(a), _num(b)
        if a is None or b is None:
            raise ValueError('比较的两边必须是数值')
        return {'>': a > b, '>=': a >= b, '<': a < b, '<=': a <= b,
                '==': abs(a - b) <= 1e-9 * max(abs(a), abs(b), 1)}[op]

    def run(c):
        """→ (是否成立, 说明)"""
        op = c.get('op')
        if op in ('>', '>=', '<', '<='):
            a, b = val(c['a'], ''), val(c['b'], '')
            return cmp(a, op, b), f'{_short(a)} {op} {_short(b)}'
        if op == '==':
            a, b = val(c['a'], ''), val(c['b'], '')
            return _close(a, b) or _close(b, a), f'{_short(a)} == {_short(b)}'
        if op == 'sign':
            a = _num(val(c['a'], ''))
            return (a > 0) if c.get('expect', '+') == '+' else (a < 0), f'值 {a:g}'
        if op == 'between':
            a = _num(val(c['a'], ''))
            lo, hi = _num(val(c['lo'], '')), _num(val(c['hi'], ''))
            return lo <= a <= hi, f'{a:g} 在 [{lo:g}, {hi:g}]'
        if op == 'sum':
            parts = [_num(val(p, '')) for p in c['parts']]
            tot = _num(val(c['total'], ''))
            s = sum(parts)
            return abs(s - tot) <= abs(tot) * float(c.get('tol_pct', 1)) / 100, \
                f'分项和 {s:g}，总计 {tot:g}'
        if op in ('argmax', 'argmin', 'topn', 'count', 'all', 'trend', 'cross'):
            if op == 'cross':
                ls, a = chart_series(charts, c['chart'], c['a'])
                _, b = chart_series(charts, c['chart'], c['b'])
                crosses = [ls[i] for i in range(1, min(len(a), len(b), len(ls)))
                           if None not in (a[i - 1], b[i - 1], a[i], b[i])
                           and _num(a[i - 1]) < _num(b[i - 1]) and _num(a[i]) >= _num(b[i])]
                got = crosses[0] if crosses else None
                exp = fmt(val(c['expect']))
                return got == exp, f'断言期望 {exp}，逐期序列上 {c["a"]} 追上 {c["b"]} 的期：{crosses or "无"}'
            ls, data = series(c)
            pts = [(ls[i], _num(x)) for i, x in enumerate(data)
                   if i < len(ls) and _num(x) is not None]
            if not pts:
                raise ValueError('系列没有数值')
            if op in ('argmax', 'argmin'):
                f = max if op == 'argmax' else min
                got = f(pts, key=lambda p: p[1])
                exp = fmt(val(c['expect']))
                return got[0] == exp, f'断言期望 {exp}，实际{"最大" if op == "argmax" else "最小"}值在 {got[0]}（{got[1]:g}）'
            if op == 'topn':
                desc = c.get('order', 'desc') == 'desc'
                top = [p[0] for p in sorted(pts, key=lambda p: p[1], reverse=desc)[:int(c['n'])]]
                exp = c['expect'] if isinstance(c['expect'], list) else val(c['expect'])
                exp = [fmt(x) for x in (exp if isinstance(exp, list) else [exp])]
                ok = top == exp if c.get('ordered') else set(top) == set(exp)
                return ok, f'实际前 {c["n"]}：{top}'
            if op in ('count', 'all'):
                hit = [p[0] for p in pts if cmp(p[1], c['cmp'], val(c['value'], ''))]
                if op == 'all':
                    return len(hit) == len(pts), f'{len(pts) - len(hit)} 期不满足'
                exp = _num(val(c['expect'], ''))
                return len(hit) == exp, f'满足条件的有 {len(hit)} 期：{hit[:12]}'
            if op == 'trend':
                lab = [p[0] for p in pts]
                def pos(key, default):
                    if c.get(key) is None:
                        return default
                    lb = fmt(val(c[key]))
                    if lb not in lab:
                        raise ValueError(f'{key}={lb} 不在图表横轴上')
                    return lab.index(lb)
                i0, i1 = pos('from', 0), pos('to', len(lab) - 1)
                seg = [p[1] for p in pts[i0:i1 + 1]]
                if len(seg) < 2:
                    raise ValueError('区间不足两期')
                up = c.get('expect', 'up') == 'up'
                ok = seg[-1] > seg[0] if up else seg[-1] < seg[0]
                if c.get('strict'):
                    steps = [y - x for x, y in zip(seg, seg[1:])]
                    bad = [lab[i0 + j + 1] for j, d in enumerate(steps) if (d <= 0 if up else d >= 0)]
                    ok = ok and not bad
                    return ok, f'{lab[i0]}→{lab[i1]}：{seg[0]:g}→{seg[-1]:g}，反向的期：{bad[:10] or "无"}'
                return ok, f'{lab[i0]}→{lab[i1]}：{seg[0]:g}→{seg[-1]:g}'
        if op in ('rank', 'max_in'):
            if not ck.entities:
                raise ValueError(f'{op} 断言要在原始数据上复算名次：核对时传 --data（拆掉汇总行的明细）'
                                 ' --entity-col，面板数据再加 --value-col --date-col；'
                                 '截面宽表（一行一个实体、每列一个类别）只传 --entity-col')
            e = ck._find_entity(str(val(c['entity'])))
            if e is None:
                raise ValueError(f'数据里没有实体 {c["entity"]}（可选：{list(ck.entities)[:8]}……）')
            cols = ck._all_periods()
        if op == 'rank':
            # period（面板的期）或 col（宽表的列名）二选一；都省略按行合计 __total__ 排。
            # 列名可以写报告里的中文显示名（facts.json 的 names），这里换回数据原名
            key = c.get('period', c.get('col'))
            per = (ck._find_col(fmt(val(key))) or fmt(val(key))) if key is not None else TOTAL_KEY
            got = ck._rank_of(e, per)
            if got is None:
                if per == TOTAL_KEY:
                    raise ValueError('省略 period / col 只适用于截面宽表（按行合计排名）；'
                                     f'面板数据要写 "period"，可选：{cols[:8]}')
                raise ValueError(f'{e} 在 {per} 没有数据：面板写 "period": 期，宽表写 "col": 列名，'
                                 f'可选：{cols[:8]}{"……" if len(cols) > 8 else ""}')
            exp = _num(val(c['expect'], ''))
            label = '按行合计' if per == TOTAL_KEY else f'在 {per} '
            return got == exp, f'{e} {label}实际是第 {got} 名'
        if op == 'max_in':
            # 实体在哪些列（期）上名次 ≤ rank：和 expect 名单比，或只比数量 expect_n
            r = int(_num(val(c.get('rank', 1), '')) or 1)
            ranks = {col: ck._rank_of(e, col) for col in cols}
            got = [col for col in cols if ranks[col] is not None and ranks[col] <= r]
            detail = '、'.join(f'{ck._disp(col)} 第 {ranks[col]}' for col in
                               sorted(cols, key=lambda k: (ranks[k] is None, ranks[k] or 0)))
            if 'expect_n' in c:
                exp_n = _num(val(c['expect_n'], ''))
                return len(got) == exp_n, (f'{e} 名次 ≤ {r} 的列实际有 {len(got)} 个：{got}；'
                                           f'各列实际名次：{detail}')
            exp = c['expect'] if isinstance(c['expect'], list) else val(c['expect'])
            # expect 里的列名可以写显示名，换回数据原名再比
            exp = {ck._find_col(fmt(x)) or fmt(x) for x in (exp if isinstance(exp, list) else [exp])}
            gs = set(got)
            ok = gs == exp if c.get('mode', 'equal') == 'equal' else exp <= gs
            return ok, (f'{e} 名次 ≤ {r} 的列实际是 {[ck._disp(g) for g in got]}'
                        f'（多出 {sorted(gs - exp)}，缺少 {sorted(exp - gs)}）；各列实际名次：{detail}')
        if op == 'members':
            a = val(c['a'], '')
            a = a if isinstance(a, list) else [a]
            got = {str(x) for x in a}
            exp = {str(x) for x in c['expect']}
            ok = got == exp if c.get('mode', 'equal') == 'equal' else exp <= got
            return ok, f'多出 {sorted(got - exp)[:8]}，缺少 {sorted(exp - got)[:8]}'
        raise ValueError(f'未知断言 op={op}')

    return run


_KEY_RE_STRIP = re.compile(r'\{[A-Za-z_][\w.\-]*\}')
# 比较词：这一行必须带 > / == 断言（"超过 / 不到 / 不足 / 逾"紧跟数字时是约数修饰，不算比较）
_COMPARE_RE = re.compile(r'远超|远高于|远低于|高于|低于|超过|不到|不足|多于|少于|大于|小于|'
                         r'是.{0,12}的\s*[\d.]+\s*倍|相差|高出|低出|领先|落后')
_APPROX_COMPARE = ('超过', '不到', '不足')
_INLINE_CODE_RE = re.compile(r'`[^`]*`')


def _strip_code(text):
    return _INLINE_CODE_RE.sub(' ', text)


_MARK_TAG_RE = re.compile(r'</?xiaohu-mark\b[^>]*>', re.I)


def strip_marks(text):
    """行内强调 <xiaohu-mark …>文字</xiaohu-mark> 只是样式：去壳只留字再核对（标签不跨行，行号不变）。"""
    return _MARK_TAG_RE.sub('', text)


_LIST_MARK_RE = re.compile(r'^\s*(?:[-*]\s+)?\*{0,2}\d{1,2}[.、．]?\*{0,2}(?=\s)')


def _strip_list_mark(text):
    """"1. ""**2.** ""- 3、"这类列表序号不是句子里的数，换成空格（保持位置）。"""
    return _LIST_MARK_RE.sub(lambda m: ' ' * len(m.group(0)), text)


def _has_compare_word(text):
    """行里第一个真正的比较词（原文），没有返回 None。"""
    t = _strip_code(text)
    for m in _COMPARE_RE.finditer(t):
        if m.group(0) in _APPROX_COMPARE and re.match(r'\s*[\d约近]', t[m.end():m.end() + 3]):
            continue   # "超过 1,900 起"：约数修饰，不是两个量在比
        return m.group(0)
    return None


# 比较句里不参与比较的数字：编号（"37 号区""36、37 号区"）、名次（"第 2"）——它们是名字不是量
_ID_SUFFIX_RE = re.compile(r'\d+(?:\s*[、和与及,，]\s*\d+)*\s*号')
# 前缀编号（"门店 7""区域 3"）；"75 号区 118 起"里"区"后面的 118 是数量，不是编号
_ID_PREFIX_RE = re.compile(r'(?<!号)(?<!号\s)(地区|区域|编号|门店|分组|组|区|店|id|ID|No\.?)\s*\d+(?!\s*[%.,\d])')
# "比 B 高 / 多 / 低 / 少 N 个百分点 / %"：没有"高于"这类比较词，也是比较句
#  只在"比"后面写了被比的数时才算（"比底价低 2.0%"只是一个算好的差值，不是两个数在比）
_BI_SENT_RE = re.compile(r'比\s*[^，。；\d]{0,12}?\d[\d,.]*\s*[^，。；\d]{0,8}?(高出|多出|低出|高|多|低|少)\s*[\d.]+\s*'
                         r'(个百分点|百分点|pp|%|％)')
_ORDINAL_NUM_RE = re.compile(r'第\s*\d+')


def _operand_text(text):
    """去掉行内代码、列表序号、编号型实体名（前缀"门店 7"、后缀"37 号区"）、名次"第 N"，按原长度留空格。"""
    blank = lambda m: ' ' * len(m.group(0))
    t = _ID_PREFIX_RE.sub(blank, _strip_list_mark(_strip_code(text)))
    t = _ID_SUFFIX_RE.sub(blank, t)
    return _ORDINAL_NUM_RE.sub(blank, t)


def _compare_numbers(text):
    """比较句里参与比较的数字（原文写法）：去掉行内代码；"2021 年"这类日期不算；
    "门店 7""37 号区"这类编号、"第 2 名"这类名次不算；行首的列表序号不算。"""
    t = _operand_text(text)
    out = []
    for m in re.finditer(_NUM, t):
        raw = m.group(0)
        nxt = t[m.end():].lstrip()[:1]   # "1960 年"：年份和"年"之间可以有空格
        if _YEAR_RE.fullmatch(raw.lstrip('+-')) and nxt in ('年', '-', '–', '/'):
            continue
        if nxt in ('月', '日', '季'):
            continue
        out.append(raw)
    return out


_GT_WORDS = ('远超', '远高于', '高于', '超过', '多于', '大于', '高出', '领先')
_LT_WORDS = ('远低于', '低于', '不到', '不足', '少于', '小于', '低出', '落后')
# 比较句数字的量级（显示值 × 量级 = 原值）；注意不要和文件头的 _UNIT_SCALE（正文数字核对用）重名
_CMP_MAGNITUDE = {'千万': 1e7, '百万': 1e6, '亿': 1e8, '万': 1e4, '千': 1e3, 'k': 1e3, 'K': 1e3}
# 数字后的量词 / 单位：两边量词不同（"11 家" vs "21.3 个百分点"、"33.32%" vs "7,318 起"）就不是同一种量，不配对
_CMP_UNIT_RE = re.compile(r'\s*(?P<mag>千万|百万|亿|万|千|k|K)?\s*'
                          r'(?P<meas>个百分点|百分点|pp|%|％|倍|欧元|美元|英镑|日元|元|小时|分钟|'
                          r'[家份起个人次件天周年名位项条户辆台套笔张篇岁国类期季月])?')


def _nums_with_pos(text):
    """[(数值, 原文, 起, 止, 单位, 量词)]：去掉行内代码、编号、名次、列表序号、日期后，句中的数字及其位置。
    单位是 '%' 或量级字（数值已按量级换算）；量词是"家 / 起 / 天 / 个百分点"等，用来判断两个数是不是同一种量。"""
    t = _operand_text(text)
    out = []
    for m in re.finditer(_NUM, t):
        raw = m.group(0)
        nxt = t[m.end():].lstrip()[:1]   # "1960 年"：年份和"年"之间可以有空格
        if _YEAR_RE.fullmatch(raw.lstrip('+-')) and nxt in ('年', '-', '–', '/'):
            continue
        if nxt in ('月', '日', '季'):
            continue
        x = _num(raw)
        if x is None:
            continue
        um = _CMP_UNIT_RE.match(t, m.end())
        mag, meas = um.group('mag') or '', um.group('meas') or ''
        if meas in ('%', '％'):
            unit, meas = '%', ''
        else:
            unit = mag
        if meas in ('百分点', 'pp'):
            meas = '个百分点'
        out.append((x * _CMP_MAGNITUDE.get(mag, 1), raw, m.start(), m.end(), unit, meas))
    return t, out


def _same_kind(a, b):
    """两个数是不是同一种量：都是 / 都不是百分比，且量词都写了时相同。"""
    if (a[4] == '%') != (b[4] == '%'):
        return False
    return not (a[5] and b[5] and a[5] != b[5])


# "是 B 的 N 倍"：和 _auto_compare 里倍数句的写法一致（"的"前最多 16 个字）
_RATIO_SENT_RE = re.compile(r'是\s*[^，。；]{0,16}?的\s*[\d.]+\s*倍')
_SENT_SPLIT_RE = re.compile(r'(?<=[。！？；!?;])')


def _sentences(text):
    """按句末标点切句（保留标点）；比较句只在同一句里找参与比较的数，不跨句配对。"""
    return [x for x in _SENT_SPLIT_RE.split(text) if x.strip()]


def _auto_compare(text):
    """比较句能从句中数字直接核的，直接核：
    "A 远超 / 高于 / 低于 … B"（比较词两侧最近的数字）、"A 是 B 的 N 倍"（N 按显示精度）、"A 与 B 相差 X"。
    返回 (是否成立, 说明)；句式解析不出来（谁和谁比不确定、单位不同）返回 None。"""
    t, nums = _nums_with_pos(text)
    if len(nums) < 2:
        return None
    pct = lambda n: n[4] in ('%', '％')
    # 倍数句：左边最近的数 ÷ "的"前面括号 / 短语里的数 = N
    m = re.search(r'是\s*([^，。；]{0,16}?)的\s*([\d.]+)\s*倍', t)
    if m:
        ratio_raw = m.group(2)
        ratio = float(ratio_raw)
        left = [n for n in nums if n[3] <= m.start()]
        inner = [n for n in nums if m.start(1) <= n[2] and n[3] <= m.end(1)]
        if not left or len(inner) != 1:
            return None
        a, b = left[-1], inner[0]
        if not _same_kind(a, b) or b[0] == 0:
            return None
        got = a[0] / b[0]
        tol = 0.5 * 10 ** -_decimals(ratio_raw) + 1e-9
        return abs(got - ratio) <= tol, f'{a[1]} ÷ {b[1]} = {got:.3g}，句中写 {ratio_raw} 倍'
    # "A 比 B 高出 / 低 N%（相对差）" 或 "高 N 个百分点（绝对差）"：主语的数在"比"前面，被比的数在"比"和方向词之间
    m = re.search(r'比\s*([^，。；]{0,20}?)(高出|多出|低出|高|多|低|少)\s*([\d.]+)\s*(个百分点|百分点|pp|%|％)', t)
    if m:
        left = [n for n in nums if n[3] <= m.start()]
        inner = [n for n in nums if m.start(1) <= n[2] and n[3] <= m.end(1)]
        if left and len(inner) == 1:
            a, b = left[-1], inner[0]
            x_raw, unit = m.group(3), m.group(4)
            x = float(x_raw)
            up = m.group(2) in ('高出', '多出', '高', '多')
            tol = 0.5 * 10 ** -_decimals(x_raw) + 1e-9
            if unit in ('%', '％'):
                if pct(a) or pct(b) or b[0] == 0:
                    return None   # 两个百分比再写"高 5%"：是百分点还是相对差说不清，要求改成"个百分点"
                got = (a[0] - b[0]) / abs(b[0]) * 100
                ok = abs(abs(got) - x) <= tol and ((got > 0) == up)
                return ok, f'({a[1]} − {b[1]}) ÷ {b[1]} = {got:+.3g}%，句中写{m.group(2)} {x_raw}%'
            if not _same_kind(a, b):
                return None
            got = a[0] - b[0]
            ok = abs(abs(got) - x) <= tol and ((got > 0) == up)
            return ok, f'{a[1]} − {b[1]} = {got:+g}，句中写{m.group(2)} {x_raw} 个百分点'
        return None
    # 相差 X：前面两个数之差 = X
    m = re.search(r'相差', t)
    if m:
        before = [n for n in nums if n[3] <= m.start()]
        after = [n for n in nums if n[2] >= m.end()]
        if len(before) >= 2 and after:
            a, b, x = before[-2], before[-1], after[0]
            # 差值和两边是同一种量："相差 X 个百分点"要两边都是百分比；"相差 X%"两边不是百分比时是相对差，说不清；
            # 量词不同（"1 家"和"11 家"相差"21.3 个百分点"）说明配错了数
            x_pp = x[5] == '个百分点'
            if _same_kind(a, b) and not (x_pp and not pct(a)) and not (pct(x) and not pct(a)) \
                    and not (pct(a) and x[5] and not x_pp) \
                    and not (a[5] and x[5] and not x_pp and a[5] != x[5]):
                got = abs(a[0] - b[0])
                tol = 0.5 * 10 ** -_decimals(x[1]) * _CMP_MAGNITUDE.get(x[4], 1) + 1e-9
                return abs(got - x[0]) <= tol, f'|{a[1]} − {b[1]}| = {got:g}，句中写相差 {x[1]} {x[4]}{x[5]}'
        return None
    # 方向词：两侧最近的数字
    for m in _COMPARE_RE.finditer(t):
        w = m.group(0)
        if w in _APPROX_COMPARE and re.match(r'\s*[\d约近]', t[m.end():m.end() + 3]):
            continue
        if w not in _GT_WORDS and w not in _LT_WORDS:
            return None
        left = [n for n in nums if n[3] <= m.start()]
        right = [n for n in nums if n[2] >= m.end()]
        if not left or not right:
            return None
        a, b = left[-1], right[0]
        if not _same_kind(a, b):
            return None
        # "比 B 高出 X%"：高出后面跟的是差值 / 百分比，不是被比较的量
        if w in ('高出', '低出') and (b[4] in ('%', '％') or re.match(r'\s*(个百分点|百分点|pp)', t[b[3]:b[3] + 5])):
            return None
        ok = a[0] > b[0] if w in _GT_WORDS else a[0] < b[0]
        return ok, f'{a[1]}{a[4]} {"＞" if w in _GT_WORDS else "＜"} {b[1]}{b[4]} 才能说"{w}"，实际 {a[0]:g} 与 {b[0]:g}'
    return None


_SIMPLE_SUPER_RE = re.compile(r'最(多|高|大|少|低|小)(?!\s*(?:的\s*)?(?:前|[三四五六七八九十\d]\s*[个位名家项]|几))')

_FILE_REF_RE = re.compile(r'\{([^{}:]+\.json):([^{}]+)\}')
_FACT_REF_RE = re.compile(r'\{([A-Za-z_][^{}:]*)\}')
_CHECK_RE = re.compile(r'<!--\s*check\s*(\{.*?\})\s*-->', re.S)
_EXT_MARK_RE = re.compile(r'<!--\s*external\s*-->')
_COMMENT_RE = re.compile(r'<!--.*?-->', re.S)
_CLOSING_RE = re.compile(r'意味|值得(继续)?(跟踪|关注)|接下来|下一步|需要关注|要盯|跟踪')
_TOPIC_TITLE_RE = re.compile(r'(走势|趋势|分布|对比|比较|排名|排行|变化|构成|占比|情况|概览|结构|一览|示意)(（[^）]*）)?$')
# 英文实体名：含 ≥3 个连续小写字母的词（India、Sub-Saharan）；GDP、IBM 这类全大写缩写不算
_ENGLISH_NAME_RE = re.compile(r'[A-Za-z]*[a-z]{3,}')

_CHECK_LINE_RE = re.compile(
    r'CHECK_OK\s+(?:(?:charts|numbers|values|claims|final)=\d+\s+)+sha=([0-9a-f]{12})(?![0-9a-zA-Z_])')


def check_claimed_check_line(text: str, ck: Checker, fact_paths=()):
    """step-summary 里声称的核对凭证必须是 report_check 真实输出的格式；
    sha 若和传入的任何事实文件都对不上，说明凭证不是这批文件核出来的。"""
    claims = [ln.strip() for ln in text.splitlines() if 'CHECK_OK' in ln]
    if not claims:
        return
    shas = set()
    for p in fact_paths:
        try:
            with open(os.path.expanduser(p), 'rb') as f:
                shas.add(hashlib.sha256(f.read()).hexdigest()[:12])
        except OSError:
            pass
    for ln in claims:
        m = _CHECK_LINE_RE.search(ln)
        if not m:
            ck.err('fake_check_line', 'step-summary',
                   f'「{ln[:80]}」不是 report_check 输出的凭证格式（sha 应为 12 位十六进制）：'
                   '核对没有真正执行，或凭证是手写的')
        elif shas and m.group(1) not in shas:
            ck.warn('check_line_unverified', 'step-summary',
                    f'凭证 sha={m.group(1)} 和传入的事实文件都对不上：可能核对的是另一份 facts')


_TABLE_SEP_RE = re.compile(r'^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$')
_CELL_NUM_RE = re.compile(r'^[约近~≈]?\s*[+\-−－]?\d[\d,]*(?:\.\d+)?\s*(?:%|％|倍|亿|万|千|pp|个百分点|百分点)?'
                          r'(?:\s*[（(].*[)）])?$')
_CELL_DATE_RE = re.compile(r'^\d{4}[-/年.]\d{1,2}|^\d{1,2}月\d{1,2}日|^\d{1,2}[-/]\d{1,2}$')
_CELL_RANK_RE = re.compile(r'^(第\s*)?\d{1,3}\s*(名|位)?$')


def _md_tables(prose):
    """正文里的 Markdown 表格 → [(起始行号, 表头, 数据行)]。"""
    lines = prose.splitlines()
    out, i = [], 0
    while i < len(lines) - 1:
        if '|' in lines[i] and _TABLE_SEP_RE.match(lines[i + 1]):
            head = [c.strip() for c in lines[i].strip().strip('|').split('|')]
            rows, j = [], i + 2
            while j < len(lines) and '|' in lines[j] and lines[j].strip():
                rows.append([c.strip() for c in lines[j].strip().strip('|').split('|')])
                j += 1
            out.append((i + 1, head, rows))
            i = j
        else:
            i += 1
    return out


def check_tables(prose, ck: Checker):
    """数值对比类表格（标签 + 数值列：排名、占比、贡献、两期对比）应当画成图。
    明细记录（带日期列）、文字为主的名单 / 样本 / 口径说明不算。"""
    for ln, head, rows in _md_tables(prose):
        if len(rows) < 3:
            continue
        ncol = max(len(r) for r in rows)
        kinds = []
        for k in range(ncol):
            cells = [r[k].strip('*').strip() for r in rows if k < len(r) and r[k].strip()]
            if not cells:
                kinds.append('empty')
            elif all(_CELL_DATE_RE.match(c) or _YEAR_RE.fullmatch(c) for c in cells):
                kinds.append('date')
            elif all(_CELL_RANK_RE.match(c) for c in cells) and k == 0:
                kinds.append('rank')
            elif sum(bool(_CELL_NUM_RE.match(c)) for c in cells) >= 0.8 * len(cells):
                # 同一列单位不一致（亿 / % 混排）是指标汇总，不是可比的一组数
                units = {re.sub(r'[\d.,+\-−－\s约近~≈]|[（(].*', '', c) for c in cells}
                kinds.append('num' if len(units) <= 1 else 'mixed')
            elif sum(len(c) for c in cells) / len(cells) > 12:
                kinds.append('prose')
            else:
                kinds.append('text')
        n_num, n_text = kinds.count('num'), kinds.count('text')
        if 'date' in kinds or 'mixed' in kinds or 'prose' in kinds \
                or n_num == 0 or n_text > max(2, n_num):
            continue
        ck.suggest('table_should_be_chart', f'正文第 {ln} 行的表格',
               f'表头 {head[:6]}：{len(rows)} 行「名称 + 数值」的对比表，读者要逐格比数字。'
               '改画图：排名 / 单期占比 → 排序横向条形；两期或两组对比 → 分组条形 / 哑铃图 / 斜率图；'
               '构成 → 100% 堆叠条形；逐期 → 折线。数据先在第三步写进 facts.charts、第四步登记后再画。'
               '只有明细记录、文字名单、口径说明才用表格')


_JARGON_RE = re.compile(r'`|[A-Za-z]+_[A-Za-z_]+|--[a-z]|贡献分解|结构效应|变点|残差|CAGR|复合增速|z\s*分数|z\s*值|'
                        r'聚类|回归分析|显著性|置信|分位|标准差|方差|相关系数|面板|panel|cohort|RFM|HHI|Gini|'
                        r'基尼|帕累托|下钻|归因|口径|维度|字段|模块')


_RUN_NUM_RE = re.compile(r'\d+(?:\.\d+)?\s*(?:%|％|个百分点|倍|万|亿|件|元|人|家|个)|(?<![\d.])\d{2,}(?![\d.])')


def check_prose_runs(text, ck: Checker, min_paras=3, min_numbers=2):
    """连续 ≥ min_paras 段带数字的正文之间没有任何图 / 迷你图 / kpi-row：大段文字没有图解释。
    标题、表格、注释、「建议的后续分析」之后不计；含行内 minichart 的段落算"有图"，会打断连续段。"""
    k = text.find('建议的后续分析')
    body = text[:k] if k >= 0 else text
    body = _COMMENT_RE.sub('', body)
    # 代码块（advchart / advminichart / kpi-row）换成分隔符，打断连续段
    body = _FENCE_RE.sub('\n\n@@CHART@@\n\n', body)
    run, run_numbers = [], 0

    def flush():
        nonlocal run, run_numbers
        if len(run) >= min_paras and run_numbers >= min_numbers:
            first = re.sub(r'\s+', ' ', run[0]).strip('*').strip()
            ck.warn('prose_run_no_chart', f'正文「{first[:24]}…」起',
                    f'连续 {len(run)} 段带数字的文字之间没有任何图、迷你图或 kpi-row：'
                    '给带数字的结论句句末加行内迷你图（`minichart:` 画句子里的那几个数），'
                    '或把这段的数据画成一张 advchart')
        run, run_numbers = [], 0

    for para in re.split(r'\n\s*\n', body):
        p = para.strip()
        if not p:
            continue
        if p == '@@CHART@@' or 'minichart:' in p:
            flush()
            continue
        if p.startswith('#'):
            flush()
            continue
        if p.startswith('|') or p.startswith('```'):
            continue
        plain = re.sub(r'`[^`]*`', ' ', p)
        n = len(_RUN_NUM_RE.findall(plain))
        if len(plain) < 40 and n == 0:
            continue   # 短引导句（"两个核心结论："）不计入
        run.append(p)
        run_numbers += n
    flush()


def check_followups(text, ck: Checker):
    """「建议的后续分析」：给业务读者看的 3 条左右白话短句。"""
    k = text.find('建议的后续分析')
    if k < 0:
        return
    items = [m.group(1).strip() for m in re.finditer(r'^\s*[-*]\s+(.+)$', text[k:], re.M)]
    if len(items) > 4:
        ck.suggest('followup_too_many', '建议的后续分析', f'{len(items)} 条，保留最值得做的 3 条（最多 4 条）')
    for it in items:
        n = len(re.sub(r'\s', '', it))
        if n > 30:
            ck.suggest('followup_too_long', '建议的后续分析', f'「{it[:40]}…」{n} 个字：压成一句 ≤25 字的白话')
        m = _JARGON_RE.search(it)
        if m:
            ck.suggest('followup_too_technical', '建议的后续分析',
                   f'「{it[:40]}」里有「{m.group(0)}」：不写列名、代码格式和术语，说"看什么、为什么"')


_OP_REQUIRED = {
    '>': ['a', 'b'], '>=': ['a', 'b'], '<': ['a', 'b'], '<=': ['a', 'b'], '==': ['a', 'b'],
    'sign': ['a'], 'between': ['a', 'lo', 'hi'], 'sum': ['parts', 'total'],
    'argmax': ['chart', 'expect'], 'argmin': ['chart', 'expect'], 'topn': ['chart', 'n', 'expect'],
    'cross': ['chart', 'a', 'b', 'expect'], 'trend': ['chart'], 'count': ['chart', 'cmp', 'value', 'expect'],
    'all': ['chart', 'cmp', 'value'], 'members': ['a', 'expect'], 'rank': ['entity', 'expect'],
    'max_in': ['entity'],
}
_OP_SHAPE = {
    '>': '{"op": ">", "a": "{键或引用}", "b": "{键或引用}"}（>= < <= == 同）',
    'members': '{"op": "members", "a": "{完整名单的键或 文件.json:路径}", "expect": ["成员1", "成员2", …]}',
    'rank': '{"op": "rank", "entity": "实体", "period": "期", "expect": N}',
    'max_in': '{"op": "max_in", "entity": "实体", "expect": ["列1", "列2"]} 或 "expect_n": N',
    'argmax': '{"op": "argmax", "chart": "图名", "series": "系列名", "expect": "期或实体"}',
    'topn': '{"op": "topn", "chart": "图名", "n": 3, "expect": ["…"]}',
    'cross': '{"op": "cross", "chart": "图名", "a": "A", "b": "B", "expect": "期"}',
    'trend': '{"op": "trend", "chart": "图名", "from": "期", "to": "期", "expect": "up|down", "strict": true}',
    'count': '{"op": "count", "chart": "图名", "cmp": "<", "value": 0, "expect": N}',
    'all': '{"op": "all", "chart": "图名", "cmp": ">", "value": 0}',
    'sum': '{"op": "sum", "parts": ["{a}", "{b}"], "total": "{t}", "tol_pct": 1}',
    'sign': '{"op": "sign", "a": "{键}", "expect": "+|-"}',
    'between': '{"op": "between", "a": "{键}", "lo": 1, "hi": 2}',
}


def check_claims_inline(prose: str, ck: Checker, run, files: dict, charts: dict) -> str:
    """草稿里紧跟在句子后面的 <!--check {...}--> 断言：逐条复算；名次、最高级、全称判断所在的
    那一行必须有对应断言。返回去掉注释后的正文，供后面的数字核对使用。"""
    out_lines = []
    ck.n_claims = 0
    for ln, line in enumerate(prose.splitlines(), 1):
        checks = []
        for m in _CHECK_RE.finditer(line):
            try:
                checks.append(json.loads(m.group(1)))
            except json.JSONDecodeError as e:
                ck.err('check_json', f'正文第 {ln} 行', f'check 注释不是合法 JSON：{e}')
        external = bool(_EXT_MARK_RE.search(line))
        vis = _COMMENT_RE.sub('', line)
        out_lines.append(vis)
        text = vis.strip()
        if not text:
            continue
        where = f'正文第 {ln} 行'
        heading = text.startswith('#')
        ops = {c.get('op') for c in checks if isinstance(c, dict)}
        for c in checks:
            if not isinstance(c, dict):
                continue
            op_ = c.get('op')
            if op_ in _OP_REQUIRED:
                missing = [k for k in _OP_REQUIRED[op_] if k not in c]
                if missing:
                    ck.err('claim_check_broken', where,
                           f'断言缺少字段 {missing}：{op_} 的写法是 {_OP_SHAPE.get(op_, "")}')
                    continue
            if op_ in ('>', '>=', '<', '<=', '==') and all(
                    not (isinstance(c.get(k), str) and '{' in c.get(k)) for k in ('a', 'b')):
                ck.err('claim_trivial', where,
                       f'断言 {json.dumps(c, ensure_ascii=False)} 两边都是写死的数字，什么也没验证。'
                       '至少一边要引用事实（"{键}" 或 "{文件.json:路径}"），让脚本去取真实值来比')
                continue
            try:
                ok, why = run(c)
            except (KeyError, ValueError, TypeError, IndexError) as ex:
                ck.err('claim_check_broken', where, f'断言无法执行：{ex}')
                continue
            ck.n_checked += 1
            ck.n_claims += 1
            if not ok:
                ck.err('claim_false', where, f'「{text[:50]}」不成立：{why}。改结论，不改数据')
        if heading:
            continue
        # 每个名次都要有断言：rank 的 expect 等于它，或 argmax / argmin（第 1）、topn（前 n 名内）
        covered = set()
        for c in checks:
            if not isinstance(c, dict):
                continue
            if c.get('op') == 'rank':
                x = _num(c.get('expect')) if not isinstance(c.get('expect'), str) \
                    or not c['expect'].startswith('{') else None
                if x is not None:
                    covered.add(int(x))
                else:
                    covered.add('any')
            elif c.get('op') in ('argmax', 'argmin'):
                covered.add(1)
            elif c.get('op') in ('topn', 'max_in'):
                # topn 覆盖前 n 名；max_in 覆盖 ≤ rank 的名次（默认只有第 1）
                n_ = _num(c.get('n') if c.get('op') == 'topn' else c.get('rank', 1))
                covered.update(range(1, int(n_ or 0) + 1))
        ords = ordinals_in(text)
        for n, ctx, opos in ords:
            if n not in covered and 'any' not in covered:
                # 句中点了名的名次（"门店 12 按合计排第 2 名""类别 A 排第 1 名，类别 B 排第 6 名"）直接在 --data 上复算
                auto = ck.auto_rank(text, expect_rank=n, pos=opos)
                if auto is not None:
                    ck.n_checked += 1
                    ck.n_claims += 1
                    if not auto[0]:
                        ck.err('claim_false', where, f'「{ctx}」不成立：{auto[1]}。改结论，不改数据')
                    continue
                ck.err('ordinal_unchecked', where,
                       f'「{ctx}」写了名次 {n}，句中没点出唯一的实体（和列），自动核不了，同一行也没有 rank 断言：在句后加 '
                       f'<!--check {{"op": "rank", "entity": …, "period": …, "expect": {n}}}-->'
                       f'（截面宽表用 "col": 列名，省略则按行合计；"在 K 列中排第 {n}"用 '
                       f'{{"op": "max_in", "entity": …, "rank": {n}, "expect": [列名…]}}），名次在明细数据上复算')
        superlative_reported = False
        if _SUPER_RE.search(text):
            sm = _SIMPLE_SUPER_RE.search(text) if not checks else None
            auto = None
            if sm and len(_SIMPLE_SUPER_RE.findall(text)) == 1 and not ords:
                # "类别 B 最多的是门店 7""门店 3 总量最少"：点了名的最多 / 最少直接复算
                auto = ck.auto_rank(text, extreme='max' if sm.group(1) in ('多', '高', '大') else 'min')
            if auto is not None:
                ck.n_checked += 1
                ck.n_claims += 1
                superlative_reported = True
                if not auto[0]:
                    ck.err('claim_false', where, f'「{text[:40]}」不成立：{auto[1]}。改结论，不改数据')
            elif not checks:
                superlative_reported = True
                ck.err('superlative_unchecked', where,
                       f'「{text[:40]}」是最高级判断，同一行没有断言：加 argmax / argmin / topn / rank / max_in，'
                       '在不设门槛的完整排序上验证')
            notes = []
            for c in checks:
                for v in (c.values() if isinstance(c, dict) else []):
                    m = _FILE_REF_RE.fullmatch(str(v).strip())
                    if m:
                        n = _filtered_note(files, f'{m.group(1)}:{m.group(2)}')
                        if n:
                            notes.append(n)
                ch = charts.get(c.get('chart')) if isinstance(c, dict) else None
                if isinstance(ch, dict) and ch.get('filter'):
                    notes.append(f"图表「{c['chart']}」：{ch['filter']}")
            if notes and not _THRESH_RE.search(text):
                ck.err('superlative_on_filtered', where,
                       f'「{text[:40]}」的依据来自按门槛过滤过的名单（{notes[0]}）。'
                       '改用不设门槛的完整名单（如 *_all），或在句中写明门槛（"期初规模 ≥ X 的实体中"）')
        # 全称词只在正文文字里找：行内代码（`minichart:{…"labels":["全部",…]}`）里的"全部"是图例，不是判断
        atext = _strip_code(text)
        # "全部实体中最……"是限定范围的最高级，不是名单概括
        scoped_super = bool(_SUPER_RE.search(atext) and checks
                            and re.search(r'(全部|所有)[^，。；]{0,12}中', atext))
        # "全部 N 个实体的均值 / 合计 / 中位数"是口径说明（说清分母范围），不是对名单的概括
        def _is_method(m):
            seg = atext[max(0, m.start() - 2):m.end() + 16]
            return bool(_METHOD_ALL_RE.search(seg))

        def _is_small(m):
            seg = atext[max(0, m.start() - 10):m.end()]
            return bool(_SMALL_ALL_RE.search(seg))

        all_hits = [m for m in _ALL_WORD_RE.finditer(atext)
                    if not _SCOPE_ALL_RE.match(atext, m.start())
                    and not _is_method(m) and not _is_small(m)]
        # 名单句："41 个国家……包括中国、泰国""前十里有 4 个欧洲国家""印度 1960 年不在前十"：
        # 点了名的成员 / 计数必须有 members / topn / rank / count 断言覆盖，否则名单与数据不符没人能发现
        lm = _LIST_CLAIM_RE.search(atext)
        if lm and not checks and not heading and not text.startswith('|'):
            ck.err('claim_list_unchecked', where,
                   f'「{text[:40]}」里的"{lm.group(0).strip()}"是对名单 / 名次范围的判断，同一行没有断言：'
                   '点名的成员用 <!--check {"op": "members", "a": "{完整名单键}", "expect": [...], "mode": "contains"}-->；'
                   '"前 N 里有 K 个 X"把名单算进 facts 再 members；"X 不在 / 在前 N"用 '
                   '<!--check {"op": "rank", "entity": X, "period": …, "expect": N}--> 或 topn。名单对不上就改句子')
        if not heading and not text.startswith('|'):
            # "唯一 / 只有一只"：必须有 count 断言证明满足条件的只有 1 个（argmax 只证明它最远，不证明只有它）
            um = _UNIQUE_RE.search(atext)
            if um and 'count' not in ops:
                ck.err('unique_unchecked', where,
                       f'「{text[:40]}」里的"{um.group(0)}"是"只有一个满足条件"的判断，同一行没有 count 断言：'
                       '加 <!--check {"op": "count", "chart": 图或 "a": "{名单键}", "cmp": "<", "value": 0, "expect": 1}-->'
                       '（满足条件的实体数 = 1）；argmax / rank 只证明它最极端，证明不了"唯一"。核不出 1 就删掉"唯一"')
            # 计数判断："9 年里 6 年上涨""连续三年翻倍""几乎不超过 5%"
            cm = _COUNT_CLAIM_RE.search(atext)
            if cm and not ops & {'count', 'members', 'trend', 'all'}:
                ck.err('count_unchecked', where,
                       f'「{text[:40]}」里的"{cm.group(0).strip()}"是计数 / 连续性判断，同一行没有断言：'
                       '加 <!--check {"op": "count", "chart": 图, "series": 系列, "cmp": ">", "value": 0, "expect": N}-->'
                       '（逐期在图表数组上数），"连续 N 期"用 trend + strict；不完整的首末期先排除再数')
            # "次之 / 其次 / 领先 / 居首 / 最大的是"：名次 2 / 名次 1 的判断，和"第 N"一样要核
            if not checks and not ords:
                r2 = _RANK2_RE.search(atext)
                r1 = _RANK1_RE.search(atext) if not r2 else None
                if r2 or r1:
                    w_ = (r2 or r1).group(0)
                    auto = ck.auto_rank(text, expect_rank=2 if r2 else 1) if ck.entities else None
                    if auto is not None:
                        ck.n_checked += 1
                        ck.n_claims += 1
                        if not auto[0]:
                            ck.err('claim_false', where, f'「{text[:40]}」不成立：{auto[1]}。改结论，不改数据')
                    elif not _SUPER_RE.search(text):
                        ck.err('ordinal_unchecked', where,
                               f'「{text[:40]}」里的"{w_}"等于说它排第 {2 if r2 else 1}，同一行没有 rank / argmax / topn 断言：'
                               f'加 <!--check {{"op": "rank", "entity": …, "period": …, "expect": {2 if r2 else 1}}}--> '
                               '或 topn，名次在完整排序上复算')
            # 数据外归因：句里有"导致 / 因为 / 主因"类词 + 产品 / 估值 / 疫情 / 政策这类数据里没有的因素，又没标 external
            if not external and _CAUSE_WORD_RE.search(atext) and _EXTERNAL_HINT_RE.search(atext) \
                    and not _HEDGE_RE.search(atext):
                ck.err('external_unmarked', where,
                       f'「{text[:40]}」把现象归因到数据里没有的因素（{_EXTERNAL_HINT_RE.search(atext).group(0)}），'
                       '没标 <!--external--> 也没有推测语气：要么标 external 并改成"可能与……有关"，'
                       '要么删掉这个原因（数据里没有的原因只能写"从这份数据里看不出来"）')
            # 百分比之比的"X 倍"：807% 是 39.7% 的 20 倍——收益率之比不是财富之比，读者会当成"多赚 20 倍"
            pm = _PCT_RATIO_RE.search(atext)
            if pm:
                ck.err('ratio_of_percent', where,
                       f'「{pm.group(0)[:40]}」是两个百分比相除得到的"倍"：涨幅 807% 和 40% 的财富倍数是 9.07 / 1.40 ≈ 6.5 倍，'
                       '不是 20 倍。改成期末财富（或期末 / 期初倍数）之比，或直接写两个百分比不写"倍"')
            # 区间 / "正常范围"：必须能在事实里找到区间两端或判定字段
            im = _INTERVAL_RE.search(atext)
            if im and not re.search(r'\d+\.?\d*\s*[%％]?\s*[~～到至\-–]\s*[+\-−]?\d', atext) \
                    and not any(k in atext for k in ('以内', '范围：')):
                ck.err('interval_unsupported', where,
                       f'「{text[:40]}」说了"{im.group(0)}"但没有给出区间的两端：区间两端从脚本输出'
                       '（ci95 / normal_range_pct）取并登记进 facts；脚本给的 within_normal_range 是 null（历史波动太大）时'
                       '不写"仍在正常范围内"，改为和历史最大 / 最小变化直接比')
        if all_hits and not scoped_super \
                and not ops & {'members', 'all', 'count', 'max_in'}:
            w = atext[all_hits[0].start():all_hits[0].end()]
            ck.err('claim_generalization', where,
                   f'「{text[:40]}」里的"{w}"是对一份名单的全称概括，同一行要有 members / all / max_in 断言覆盖整份名单。'
                   f'三种改法任选：① 名单在事实里 → 加 <!--check {{"op": "members", "a": "{{名单键或 文件.json:路径}}", "expect": [...]}}-->；'
                   f'② 数据里验证不了（如"全在欧洲"而数据没有地区列）→ 删掉"{w}"，改成具体数量或逐个点名（"8 国中 8 国在欧洲"→"这 8 国是 A、B、C…"）；'
                   '③ 这句只是口径说明 → 去掉全称词（"排名在明细上计算"）')
        # 比较句（A 远超 B、X 高于 Y 的 2 倍……）：方向写反了没有任何机制能发现，必须带断言
        if not checks and not superlative_reported and not text.startswith('|'):
            nums = _compare_numbers(text)
            word = _has_compare_word(text)
            # 逐句自动核：参与比较的数只在比较词所在的那一句里找，不跨句配对
            # （"从 1 家到 11 家以上……。两端相差 21.3 个百分点"不能拿 1 和 11 去算差）
            unresolved, n_auto = [], 0
            is_cmp = lambda x: bool(_has_compare_word(x) or _RATIO_SENT_RE.search(_strip_code(x))
                                    or _BI_SENT_RE.search(_strip_code(x)))
            if len(nums) >= 2 and is_cmp(text):
                for sent in _sentences(text):
                    if not is_cmp(sent):
                        continue
                    auto = _auto_compare(sent)
                    if auto is None:
                        unresolved.append(sent)
                        continue
                    n_auto += 1
                    # 句子里两个数都在，谁和谁比也清楚：直接核，不要求断言
                    ck.n_checked += 1
                    ck.n_claims += 1
                    if not auto[0]:
                        ck.err('claim_false', where,
                               f'「{sent.strip()[:40]}」与句中数字不符：{auto[1]}。改结论，不改数据')
            if n_auto:
                # 同一行已有比较句自动核过：不带数字的定性比较句（"高出一大截"）不再单独要求断言；
                # 带数字却核不了的照样要断言
                unresolved = [x for x in unresolved if _compare_numbers(x)]
            if unresolved:
                word = _has_compare_word(unresolved[0]) or '比……'
                sent_nums = _compare_numbers(unresolved[0])
                plain_nums = ([n.replace(',', '') for n in sent_nums] if len(sent_nums) >= 2
                              else ['"{键}"', '"{键}"'])
                if '倍' in word and re.search(r'([\d.]+)\s*倍', word):
                    # 倍数句：断言倍数本身（facts 里算好的比值 == 句中写的倍数）
                    ratio = re.search(r'([\d.]+)\s*倍', word).group(1)
                    example = f'<!--check {{"op": "==", "a": "{{倍数键}}", "b": {ratio}}}-->（倍数由事实脚本算出后登记）'
                else:
                    example = (f'<!--check {{"op": ">", "a": {plain_nums[0]}, "b": {plain_nums[1]}}}-->'
                               '（相等用 "op": "=="；两边尽量写 facts 的引用 "{键}"）')
                ck.err('comparison_unchecked', where,
                       f'「{unresolved[0].strip()[:40]}」是比较句（含"{word}"），这一行有 {len(nums)} 个数字，'
                       '但从这一句看不出谁和谁比（比较的两个数和比较词写在同一句、量词一致，或"A 是 B 的 N 倍"，'
                       f'会自动核；跨句比较、编号 / 名次 / 不同单位的数不配对）：在句后加 {example}；断言不成立就改结论')
        if external:
            ck.n_external = getattr(ck, 'n_external', 0) + 1
            if not _HEDGE_RE.search(text):
                ck.err('external_unhedged', where,
                       f'「{text[:40]}」依据是数据以外的知识，却写成了确定的事实：改成"可能与……有关"，或删掉')
        # 截面数据没有时间轴，"增速 / 份额没写时间窗"不成立
        if ck.has_time and (_RATE_WORD_RE.search(text) or _SPAN_WORD_RE.search(text)) \
                and re.search(r'\d\s*%', text) and not _PERIOD_TOKEN_RE.search(text):
            ck.warn('rate_without_window', where,
                    f'「{text[:40]}」里的增速 / 份额 / 贡献没写时间窗（起止期），读者看不出是哪一段')
    if getattr(ck, 'n_external', 0):
        ck.warn('claim_external', '正文',
                f'{ck.n_external} 处用了数据以外的知识：逐条再核一遍事实本身'
                '（实体属于哪个地区 / 类别、事件发生在哪一年、事件和现象的时间先后），拿不准的删掉')
    # 收束：最后一个二级章节要回扣主线
    secs = re.split(r'(?m)^##\s+', '\n'.join(out_lines))
    if len(secs) > 2:
        last = secs[-1]
        last = last.split('建议的后续分析')[0]
        if not _CLOSING_RE.search(last):
            ck.suggest('no_closing', '最后一节',
                   f'「{last.strip().splitlines()[0][:30] if last.strip() else ""}」没有收束：最后一节回扣开头的核心问题，'
                   '写"所以意味着什么"，再给 2–3 个值得继续跟踪的指标')
    return '\n'.join(out_lines)


_TITLE_TOPIC_END_RE = re.compile(r'(报告|分析|概览|探索|总结|研究|洞察)(（[^）]*）|\([^)]*\))?$')
_LEAD_ITEM_RE = re.compile(r'^\s*(\d+[.、．]|\*\*\d+)')


def check_lead(text, ck: Checker):
    """结论先行：主标题是结论句；标题后、第一个 ## 前有 ≥3 条编号结论；全文有 kpi-row。"""
    body = _COMMENT_RE.sub('', text)
    body = _FENCE_RE.sub('\n', body)
    lines = body.splitlines()
    h1 = next((i for i, ln in enumerate(lines) if re.match(r'^#\s+\S', ln)), None)
    if h1 is None:
        ck.suggest('title_is_topic', '主标题',
               '没有一级标题（`# `）：主标题要写主线结论句（含关键数字），不写"XX 数据分析报告"')
    else:
        t = lines[h1].lstrip('#').strip().strip('*').strip()
        plain = re.sub(r'\s', '', t)
        topic = (_TITLE_TOPIC_END_RE.search(t) or _TOPIC_TITLE_RE.search(t)
                 or (not re.search(r'\d', t) and len(plain) <= 12))
        if topic:
            ck.suggest('title_is_topic', '主标题',
                   f'「{t}」是话题词：主标题要写主线结论句（含关键数字），不写"XX 数据分析报告"'
                   '（如"门店 7 以 10,000 件居首，是平均的 5 倍"）')
    start = h1 + 1 if h1 is not None else 0
    end = next((i for i, ln in enumerate(lines) if i >= start and re.match(r'^##\s', ln)), len(lines))
    n_items = sum(1 for ln in lines[start:end] if _LEAD_ITEM_RE.match(ln))
    if n_items < 3:
        ck.suggest('no_lead_conclusions', '开头结论区',
               f'主标题之后、第一个 ## 之前只有 {n_items} 条编号结论（`1.` / `**1**` 开头）：'
               '开头先列 3–5 条编号结论，每条带关键数字和断言，章节在后面展开')
    if not re.search(r'```kpi-row', text):
        ck.suggest('no_kpi_row', 'kpi-row',
               '全文没有 ```kpi-row 代码块：开头结论之后放一行 kpi-row，列 3–5 个关键指标'
               '（值从 facts 里取），读者先看数字再看图')


_DRAFT_ONLY_COMMENT_RE = re.compile(r'<!--\s*(?:check|external|mainline|palette)\b.*?-->', re.S)
_MARKER_BLOCK_RE = re.compile(r'(?m)^```xiaohu-report-(start|end)[ \t]*\n(.*?)\n```[ \t]*$', re.S)
_FOLLOWUP_HEAD_RE = re.compile(r'(?m)^\s*\**\s*建议的后续分析\s*\**\s*[:：]?\s*$')


_PALETTE_RE = re.compile(r'<!--\s*palette\s*(\{.*?\})\s*-->', re.S)


def _load_palette(text):
    """草稿首行的 <!--palette {"实体": "#hex", "正": "#fb8072", …}--> → {名称: 小写色值}；没有或解析失败返回 {}。"""
    m = _PALETTE_RE.search(text)
    if not m:
        return {}
    try:
        p = json.loads(m.group(1))
    except json.JSONDecodeError:
        return {}
    return {str(k).strip(): str(v).strip().lower() for k, v in p.items()
            if isinstance(p, dict) and isinstance(v, str) and v.strip().startswith('#')}


def _normalize_body(text):
    """正文比对用：删四种草稿注释、去行尾空白、去空行（空行多一个少一个不影响渲染）。"""
    t = _DRAFT_ONLY_COMMENT_RE.sub('', text)
    return [ln.rstrip() for ln in t.splitlines() if ln.strip()]


def _split_followups(text):
    """→ (「建议的后续分析」之前的部分, 建议部分；没有建议时为 '')。"""
    m = _FOLLOWUP_HEAD_RE.search(text)
    return (text, '') if not m else (text[:m.start()], text[m.start():])


def check_final_format(text: str, ck: Checker):
    """第五步最终输出的格式：一对带围栏的边界标记、标题一致、start 之前没有过程文字、
    start 之后紧跟 # 主标题、正文里没有残留的草稿注释、「建议的后续分析」在 end 之后。
    返回 (start 与 end 之间的正文, end 之后的部分)；标记残缺时返回 (None, None)。"""
    for m in re.finditer(r'(?m)^(?!```)[^\n]*xiaohu-report-(start|end)[^\n]*$', text):
        ck.err('marker_unfenced', f'xiaohu-report-{m.group(1)}',
               f'「{m.group(0)[:40]}」不是代码块，会直接显示在报告里：前后加三反引号围栏，'
               '围栏单独成行、块内一行 JSON')
    blocks = {'start': [], 'end': []}
    for m in _MARKER_BLOCK_RE.finditer(text):
        blocks[m.group(1)].append(m)
    for kind in ('start', 'end'):
        if not blocks[kind]:
            # 写在同一行（```xiaohu-report-start```）或块内没有 JSON 也算没有合法的块
            ck.err('marker_missing', f'xiaohu-report-{kind}',
                   f'没有合法的 xiaohu-report-{kind} 代码块（一行 ```xiaohu-report-{kind}、一行 JSON、一行 ```）：'
                   '渲染端识别不到报告范围')
        elif len(blocks[kind]) > 1:
            ck.err('marker_duplicate', f'xiaohu-report-{kind}',
                   f'有 {len(blocks[kind])} 个 xiaohu-report-{kind}：一份报告只有一对标记')
    if not blocks['start'] or not blocks['end']:
        return None, None
    ms, me = blocks['start'][0], blocks['end'][0]
    if me.start() < ms.end():
        ck.err('marker_order', 'xiaohu-report-end', 'end 块在 start 块之前')
        return None, None
    titles = {}
    for kind, m in (('start', ms), ('end', me)):
        try:
            j = json.loads(m.group(2))
            titles[kind] = j.get('title') if isinstance(j, dict) else None
            if not titles[kind]:
                raise ValueError('缺 title')
        except (json.JSONDecodeError, ValueError) as e:
            ck.err('marker_json', f'xiaohu-report-{kind}',
                   f'块内应为一行 {{"title": "…"}}：{e}')
    if titles.get('start') and titles.get('end') and titles['start'] != titles['end']:
        ck.err('marker_title_mismatch', 'xiaohu-report-end',
               f'start 的 title「{titles["start"]}」和 end 的「{titles["end"]}」不一致：两块 JSON 一字不差')
    before = text[:ms.start()]
    if re.search(r'(?m)^(```+|````+)\s*(markdown|md)?\s*$', _FENCE_RE.sub('', before)):
        ck.err('report_wrapped', 'report-start 之前',
               '整份报告被包进了 ```markdown 代码块：去掉外层围栏，图表块才会生效')
    else:
        # step-summary 代码块可以在 start 之前；其余文字都会被复制进报告页
        rest = _FENCE_RE.sub('', before).strip()
        if rest:
            ck.err('process_text', 'report-start 之前',
                   f'「{rest[:40]}」会被复制进报告页，删掉；step-summary 之后直接接 start 块')
    body = text[ms.end():me.start()]
    h1 = re.search(r'(?m)^#\s+\S', body)
    lead = _FENCE_RE.sub('', body[:h1.start()]).strip() if h1 else ''
    if lead:
        ck.err('process_text', 'report-start 之后',
               f'「{lead[:40]}」：start 块之后紧跟 # 主标题，中间不加说明文字')
    for m in _DRAFT_ONLY_COMMENT_RE.finditer(text):
        ln = text[:m.start()].count('\n') + 1
        ck.err('comment_left', f'第 {ln} 行', f'「{m.group(0)[:40]}」：最终输出要删掉 check / external / '
                                                 'mainline / palette 四种注释，读者会看到')
    pre_fu, fu = _split_followups(body)
    if fu:
        ck.err('followup_inside_report', '建议的后续分析',
               '「建议的后续分析」在 xiaohu-report-end 之前，会被当成报告正文：移到 end 块之后')
    stray, after_fu = _split_followups(text[me.end():])
    stray = stray.strip()
    if stray:
        ck.err('text_after_end', 'xiaohu-report-end 之后',
               f'「{stray[:40]}」：end 块之后只放「建议的后续分析」，正文要在 end 之前')
    # 建议的 bullet 之后不能再有别的话："分析已完成""报告已通过数据核对（32 条断言全部验证）""已写入工作区 …"
    # 这类过程文字会直接显示在用户的报告页里
    if after_fu:
        lines = [ln for ln in after_fu.splitlines()[1:] if ln.strip()]
        tail = [ln for ln in lines if not re.match(r'^\s*(?:[-*•]|\d+[.、．])\s*\S', ln)]
        if tail:
            ck.err('text_after_followups', '建议的后续分析之后',
                   f'「{tail[0].strip()[:40]}」：建议的 3 条 bullet 之后不再输出任何文字（"分析已完成""已通过核对""写入了工作区"'
                   '都是过程文字，会进报告页）；回复到最后一条建议就结束')
    return body, after_fu


_TITLE_MAX = 15


def check_final_vs_draft(body, followups, draft_text, ck: Checker):
    """最终输出的正文 = 已通过核对的草稿删掉四种注释。逐行比对，有差异就报错——
    第五步不能再改数字或句子，要改先改草稿、重跑核对。
    追问模式只输出片段（不以 # 主标题开头）：片段的每一行都必须出现在草稿里。"""
    import difflib
    d_body, d_fu = _split_followups(draft_text)
    want, got = _normalize_body(d_body), _normalize_body(body)
    want_fu, got_fu = _normalize_body(d_fu), _normalize_body(followups or '')
    if got and not any(re.match(r'#\s+\S', ln) for ln in got):
        pool = set(want)
        bad = [ln for ln in got if ln.strip() and ln not in pool]
        if bad:
            ck.err('final_body_mismatch', '正文（片段）',
                   f'{len(bad)} 行在草稿里找不到，如「{bad[0][:60]}」：片段也要照抄已核对的草稿，'
                   '要改先 Edit 草稿、重跑核对')
        return
    for name, a, b in (('正文', want, got), ('建议的后续分析', want_fu, got_fu)):
        if name == '建议的后续分析' and not b:
            continue   # 追问模式可以不再输出建议
        if a == b:
            continue
        diffs = []
        for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
            if tag == 'equal':
                continue
            da = a[i1] if i1 < i2 else ''
            db = b[j1] if j1 < j2 else ''
            k = next((i for i, (x, y) in enumerate(zip(da, db)) if x != y), min(len(da), len(db)))
            k0 = max(0, k - 15)
            cut = lambda s_: ('…' if k0 else '') + s_[k0:k + 35] if s_ else '（无此行）'
            diffs.append(f'草稿「{cut(da)}」→ 输出「{cut(db)}」')
        ck.err('final_body_mismatch', name,
               f'和草稿（删掉四种注释后）有 {len(diffs)} 处不同：' + '；'.join(diffs[:3])
               + ('……' if len(diffs) > 3 else '')
               + '。正文必须原样照抄已核对的草稿；要改先 Edit 草稿、重跑核对，再输出')


_FIELD_NAME_RE = re.compile(r'(?<![\w/.-])[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z_][A-Za-z0-9_]*|_[A-Za-z0-9]+)+(?![\w/.-])')
_SCRIPT_WORD_RE = re.compile(r'导入脚本|展开嵌套|normalized|标准化文件|脚本输出|按脚本|核对脚本|事实清单|facts\.json|advchart|minichart|kpi-row|'
                             r'step-summary|--[a-z]+-col|data_[a-z]+\.py|chart_data|lookup\.py')
_LATIN_WORD_RE = re.compile(r'[A-Za-z]{3,}')
_DATA_NOTE_HEAD_RE = re.compile(r'(?m)^\s*(?:#{1,4}\s*|\*\*)?\s*(?:\d+[.、．]\s*)?\s*数据说明')


def check_hygiene(text: str, ck: Checker):
    """正文卫生：字段名 / 脚本提示语进正文、中文标题夹英文单词、结尾段放在「数据说明」之后、排名用竖柱。"""
    body, _fu = _split_followups(text)
    prose = _FENCE_RE.sub('\n', _COMMENT_RE.sub('', body))
    names = set()
    try:
        names = {str(k).strip().lower() for k in (ck.palette or {})} | {str(v).strip().lower() for v in _ALIAS.values()} \
            | {str(k).strip().lower() for k in _ALIAS}
    except Exception:
        pass
    for ln, line in enumerate(prose.splitlines(), 1):
        s = re.sub(r'`[^`]*`', ' ', line)
        if not s.strip():
            continue
        for m in _FIELD_NAME_RE.finditer(s):
            w = m.group(0)
            if w.lower() in names or re.fullmatch(r'[A-Z]{2,6}(?:\.[A-Z]{1,3})?', w):
                continue
            ck.err('field_name_in_prose', f'正文第 {ln} 行',
                   f'「{w}」是字段名 / 代码标识，读者看不懂：换成白话名称（"增项合同""结算价"），'
                   '对照关系写进 facts.json 的 names')
            break
        sm = _SCRIPT_WORD_RE.search(s)
        if sm:
            ck.err('process_word_in_prose', f'正文第 {ln} 行',
                   f'「{sm.group(0)}」是过程 / 工具用语，不该出现在报告正文（数据说明也不行）：'
                   '只写对读者有意义的处理结果（"金额按欧式写法转成数字""嵌套字段已展开"）')
        if ck.cjk_report and re.match(r'^\s*#{1,4}\s', line):
            for m in _LATIN_WORD_RE.finditer(s):
                w = m.group(0)
                if w.lower() in names or w.isupper() or re.fullmatch(r'[A-Z][a-z]+', w) and len(w) <= 12 and w.lower() in names:
                    continue
                if w.isupper() or re.fullmatch(r'[A-Z][A-Za-z]*', w):
                    continue   # 代码 / 专有名词（IBM、Alqueva）不算
                ck.warn('mixed_language_title', f'正文第 {ln} 行',
                        f'标题里夹了英文单词「{w}」（如"IBM crisis后掉队"）：中文报告的标题只用中文，实体名除外')
                break
    # 结尾收束必须在「数据说明」之前：数据说明是最后一节，之后不再有章节
    dn = _DATA_NOTE_HEAD_RE.search(prose)
    if dn:
        after = prose[dn.end():]
        later_heads = [h for h in re.findall(r'(?m)^\s*##\s+(.+)$', after) if not re.search(r'数据说明|建议', h)]
        if later_heads:
            ck.err('closing_after_data_note', '数据说明',
                   f'「数据说明」之后还有章节「{later_heads[0][:20]}」：数据说明是正文的最后一节，'
                   '结尾收束、补充发现都要放在它前面')


def check_rank_bar_orientation(where, opt, title, ck: Checker):
    """排名 / 对比类柱图：类目 ≥ 6 且横轴标签需要旋转时，横向条形更易读（suggestion）。"""
    xa = opt.get('xAxis')
    xa = xa[0] if isinstance(xa, list) and xa else xa
    if not isinstance(xa, dict) or not isinstance(xa.get('data'), list):
        return
    cats = xa['data']
    if len(cats) < 6:
        return
    if any(ck.period_of(str(c.get('value') if isinstance(c, dict) else c)) is not None for c in cats[:3]):
        return   # 时间轴不算
    series = opt.get('series') or []
    series = series if isinstance(series, list) else [series]
    if not any(isinstance(s, dict) and s.get('type') == 'bar' for s in series):
        return
    rot = (xa.get('axisLabel') or {}).get('rotate')
    long_lbl = any(len(str(c.get('value') if isinstance(c, dict) else c)) >= 5 for c in cats)
    if rot or long_lbl:
        ck.suggest('ranking_should_be_horizontal', where,
                   f'{len(cats)} 个类目的竖柱、标签{"旋转" if rot else "较长"}：排名 / 对比改成横向条形（yAxis 放类目、'
                   'inverse: true 让第一名在最上），标签不用歪着读')


def check_report(text: str, ck: Checker, run=None, files=None, charts=None, final=False):
    check_lead(text, ck)
    if not final:
        # 草稿只写报告内容，边界标记在第五步输出时才加
        for m in re.finditer(r'(?m)^.*xiaohu-report-(start|end).*$', text):
            ck.err('marker_in_draft', f'xiaohu-report-{m.group(1)}',
                   '草稿里不写边界标记：删掉这一行，第五步输出时再加带围栏的代码块')
    blocks = []
    for i, m in enumerate(_FENCE_RE.finditer(text)):
        lang, body = m.group(1), m.group(2)
        head = text[:m.start()].rstrip().splitlines()
        # 标题行可以带 <!--check--> 断言（比较 / 最高级标题也要核），取标题时去掉注释
        title = _COMMENT_RE.sub('', head[-1]).strip().strip('*').strip() if head else ''
        title = title if head and head[-1].strip().startswith('**') else ''
        blocks.append((m.start(), m.end()))
        if lang == 'advchart':
            ck.check_advchart(i + 1, body, title)
        elif lang == 'advminichart':
            ck.check_minichart(f'advminichart#{i + 1}', body, title)
        elif lang == 'kpi-row':
            try:
                cards = json.loads(body)
            except json.JSONDecodeError as e:
                ck.err('kpi_json', f'kpi-row#{i + 1}', f'不是合法 JSON：{e}')
                continue
            for c in cards if isinstance(cards, list) else []:
                if isinstance(c, dict):
                    ck.check_numbers_in_text(f"kpi-row「{c.get('label', '')}」",
                                             f"{c.get('value', '')} {c.get('trend', '')}")
    # 正文：去掉代码块，行内 minichart 单独核
    prose = text
    for s, e in reversed(blocks):
        # 用同样多的换行占位，让"正文第 N 行"和草稿文件的行号一致
        prose = prose[:s] + '\n' * text[s:e].count('\n') + prose[e:]
    if run is not None:
        prose = check_claims_inline(prose, ck, run, files or {}, charts or {})
    else:
        prose = _COMMENT_RE.sub('', prose)
    check_tables(prose, ck)
    check_followups(prose, ck)
    check_prose_runs(text, ck)
    check_hygiene(text, ck)
    for ln, line in enumerate(prose.splitlines(), 1):
        for m in _INLINE_MINI_RE.finditer(line):
            ctx = re.sub(r'`[^`]*`', '', line).strip()
            ck.check_minichart(f'minichart（{ctx[:24]}…）', m.group(1), ctx)
        plain = re.sub(r'`[^`]*`', ' ', line)
        plain = _ENTITY_NUM_RE.sub(lambda m: m.group(1) + ' ' * (len(m.group(0)) - len(m.group(1))), plain)
        if plain.strip():
            ck.check_numbers_in_text(f'正文第 {ln} 行', plain)
    ck.check_duplicates()


# ─── 口径必处理项（data_import schema 的 must_handle / amount_totals / alias_pairs）──────────
# 核对的是"口径对不对"，不是"数字和脚本一致不一致"：脚本按错口径算出来的数，逐条断言也会通过

def _find_schema(files: dict):
    """--facts 目录里第一步 schema 的输出（data_import schema --out 的 JSON）。"""
    for d in files.values():
        if isinstance(d, dict) and ('must_handle' in d or
                                    ('quality' in d and 'structure' in d and 'columns' in d)):
            return d
    return None


def check_data_handling(plan, schema, ck):
    """schema.must_handle 的每一项都要在 facts.data_handling 里有一句处理说明（快速模式第三步也跑）。"""
    items = schema.get('must_handle') or []
    if not items:
        return
    dh = plan.get('data_handling') if isinstance(plan, dict) else None
    dh = dh if isinstance(dh, dict) else {}
    for it in items:
        v = dh.get(it['id'])
        where = f"facts.data_handling「{it['id']}」"
        if not isinstance(v, str) or len(v.strip()) < 6:
            ck.err('data_handling_missing', where,
                   f"{it['what']}。要做：{it['do']}。处理后在 facts.json 的 data_handling 用这个 id 写一句"
                   '怎么处理的（带条数 / 金额），报告数据说明照写')
        elif it['type'] in ('magnitude_error', 'shared_value', 'empty_list') and not re.search(r'\d', v):
            ck.err('data_handling_vague', where, '处理说明里写明涉及多少行、剔除 / 去重前后合计各是多少')


def _amount_limit(schema):
    tot = (schema.get('quality') or {}).get('amount_totals') or {}
    vals = [t.get('clean') for t in tot.values() if isinstance(t, dict) and t.get('clean')]
    return max(vals) if vals else None


_RAW_KEY_RE = re.compile(r'(raw|原始|未清洗|未修正|uncleaned|before|错误|error|bad)', re.I)
_NOT_AMOUNT_KEY_RE = re.compile(r'(id$|_id\b|nif|code|编号|count|_n$|^n_|rows|行数|件数|份数|pct|share|'
                                r'ratio|rate|占比|比例|率|year|年份|days|天|_idx)', re.I)


def check_amount_facts(plan, schema, ck):
    """facts 里的金额不能超过数据里任何金额列清洗后的合计：超过了多半是把量级错误行、
    重复挂在每行上的整批金额一起加了进去（曾算出"超支合计 49.9 亿"，比全部合同额 33 亿还多）。"""
    lim = _amount_limit(schema)
    if not lim or not isinstance(plan, dict):
        return

    def walk(o, path):
        if isinstance(o, dict):
            for k, v in o.items():
                if k not in ('data_handling', 'names'):
                    walk(v, path + [str(k)])
        elif isinstance(o, list):
            for v in o:
                walk(v, path)
        elif isinstance(o, (int, float)) and not isinstance(o, bool) and abs(o) > lim * 1.02:
            p = '.'.join(path)
            if not _RAW_KEY_RE.search(p) and not _NOT_AMOUNT_KEY_RE.search(path[-1] if path else ''):
                ck.err('exceeds_total', f'facts「{p}」',
                       f'{o:,.0f} 超过数据里任何金额列清洗后的合计（最大 {lim:,.0f}）：多半把录入错误行或'
                       '重复挂在每行上的整批金额算进去了，按 data_handling 剔除 / 去重后重算；'
                       '确实要引用原始错误总额（数据说明里讲"直接求和会虚高到 X"）时键名带 raw')
    walk(plan, [])


_AMT_TXT_RE = re.compile(r'(\d[\d,]*(?:\.\d+)?)\s*(亿|百万|万|千|billion|million|bn)?\s*'
                         r'(欧元|美元|英镑|日元|港元|人民币|元|€|EUR|USD|RMB|CNY)')
_AMT_UNIT = {'亿': 1e8, '百万': 1e6, '万': 1e4, '千': 1e3, 'billion': 1e9, 'bn': 1e9, 'million': 1e6}
_RAW_TXT_RE = re.compile(r'(原始|未清洗|未修正|录入错误|直接求和|直接加总|虚高|含错误|小数点|错误值)')


def check_amount_text(text, schema, ck):
    """草稿正文里的金额同样不能超过清洗后的最大合计（讲"直接求和会虚高到 X"的句子除外）。"""
    lim = _amount_limit(schema)
    if not lim:
        return
    for sent in _sentences(_strip_code(text)):
        if _RAW_TXT_RE.search(sent):
            continue
        for m in _AMT_TXT_RE.finditer(sent):
            v = _num(m.group(1))
            if v is None:
                continue
            v *= _AMT_UNIT.get(m.group(2) or '', 1)
            if v > lim * 1.02:
                ck.err('exceeds_total', '正文', f'「{m.group(0)}」超过数据里任何金额列清洗后的合计'
                       f'（最大约 {lim / 1e8:.2f} 亿）：口径错了（量级错误行 / 重复的整批金额），'
                       f'回第三步按 data_handling 重算。原句：{sent[:80]}')


def _name_key(s):
    return re.sub(r'\s+', ' ', str(s)).strip().casefold()


def check_entity_split(plan, schema, ck, base_dirs=()):
    """同一个 ID（税号 / 编码）的两种名称写法出现在同一张图 / 同一份名单里 = 一个实体被拆成两个，
    排名和集中度都错（曾把 DST 和 Domingos da Silva Teixeira 当成母子两家公司）。"""
    if not isinstance(plan, dict):
        return
    for a in (schema.get('structure') or {}).get('alias_pairs') or []:
        vf = a.get('variants_file') or ''
        cands = [vf] + [os.path.join(d, os.path.basename(vf)) for d in base_dirs] + \
            [os.path.join(d, 'analysis', os.path.basename(vf)) for d in base_dirs]
        variants = None
        for pth in cands:
            if pth and os.path.exists(pth):
                try:
                    with open(pth, encoding='utf-8') as f:
                        variants = json.load(f).get(a['id_col'])
                except (OSError, ValueError):
                    pass
                break
        if not variants:
            continue
        name2id = {_name_key(nm): i for i, ns in variants.items() for nm in ns}

        def scan(names, where):
            seen = {}
            for x in names:
                i = name2id.get(_name_key(x)) if isinstance(x, str) else None
                if i:
                    seen.setdefault(i, []).append(x)
            for i, xs in seen.items():
                if len(set(xs)) > 1:
                    ck.err('entity_split', where,
                           f"「{'」「'.join(sorted(set(xs)))}」是同一个 {a['id_col']}（{i}）的不同写法，被当成了不同实体："
                           f"分组 / 排名 / 集中度改按 {a['id_col']} 算，显示名写进 facts 的 names")

        def walk(o, path):
            if isinstance(o, dict):
                chart = isinstance(o.get('series'), list)
                if chart:   # 图表：标签 + 各系列名一起看
                    scan(list(o.get('labels') or []) +
                         [s.get('name') for s in o['series'] if isinstance(s, dict)], '.'.join(path))
                for k, v in o.items():
                    if k not in ('names', 'data_handling') and not (chart and k == 'labels'):
                        walk(v, path + [str(k)])
            elif isinstance(o, list):
                if o and all(isinstance(x, str) for x in o):
                    scan(o, '.'.join(path))
                else:
                    for v in o:
                        walk(v, path)
        walk(plan, ['facts'])


def main():
    import argparse
    ap = argparse.ArgumentParser(description='报告图表 / 数字 / 结论核对')
    ap.add_argument('report', nargs='?',
                    help='第四步：报告草稿 report_draft.md（也用于离线评测已生成的报告）')
    ap.add_argument('--plan', help='第三步：事实清单 facts.json，核对其中的 charts')
    ap.add_argument('--facts', action='append', default=[],
                    help='事实清单 facts.json 及各脚本的 JSON 输出（可重复）')
    ap.add_argument('--data', action='append', default=[],
                    help='原始数据文件（面板数据传拆掉汇总行后的明细，名次按它复算；可重复）')
    ap.add_argument('--final', action='store_true',
                    help='核对第五步的最终输出：只查输出格式（标记围栏、标题一致、过程文字、残留注释、'
                         '建议的位置），不再要求断言、不复算比较句；传 --facts 时图表 / 数字照常核对')
    ap.add_argument('--title',
                    help=f'第四步：报告短标题（≤ {_TITLE_MAX} 字、单行），第五步 start / end 块的 title 用它')
    ap.add_argument('--draft',
                    help='配合 --final：已通过核对的草稿，最终正文必须等于它删掉四种注释后的内容')
    ap.add_argument('--value-col', dest='value_col')
    ap.add_argument('--date-col', dest='date_col')
    ap.add_argument('--entity-col', dest='entity_col',
                    help='实体列（面板数据）：按"整条序列 = 同一实体"核对折线')
    ap.add_argument('--verbose', action='store_true',
                    help='打印全量输出（默认 warnings / suggestions 按类型归并、detail 截短，一屏看全）')
    args = ap.parse_args()

    def die(msg):
        print(json.dumps({'error': msg}, ensure_ascii=False))
        sys.exit(2)

    if bool(args.plan) == bool(args.report):
        die('二选一：--plan facts.json（第三步）/ 报告草稿文件（第四步）')
    if args.report and not args.facts and not args.final:
        die('核对草稿要传 --facts：facts.json 和第三步保存的各脚本 JSON')
    if args.title is not None and (args.final or args.plan):
        die('--title 只用于第四步核对草稿')
    if args.draft and not args.final:
        die('--draft 只和 --final 一起用：核对最终输出的正文是否等于草稿')
    # --facts 可以给目录（如 ./analysis）：取其中全部 .json
    expanded = []
    for p_ in args.facts:
        p_ = os.path.expanduser(p_)
        if os.path.isdir(p_):
            expanded += sorted(os.path.join(p_, n) for n in os.listdir(p_) if n.endswith('.json'))
        else:
            expanded.append(p_)
    args.facts = expanded
    if args.data and not args.value_col and not args.entity_col:
        die('--data 需要 --value-col（时序 / 面板数据再加 --date-col）；'
            '截面宽表（一行一个实体、每列一个类别，没有时间列）只传 --entity-col')
    if args.data and args.date_col and not args.value_col:
        die('--date-col 要和 --value-col 一起传；截面宽表不传 --date-col，只传 --entity-col')
    pairs = {}
    try:
        from report_data import load_json_tolerant
        files = {os.path.basename(p_): load_json_tolerant(p_) for p_ in args.facts}
        if args.plan:
            with open(os.path.expanduser(args.plan), encoding='utf-8') as f:
                plan = json.load(f)
            # charts 自身不进参考池（否则每条序列都"找得到自己"）；其余事实值照常参与
            plan_rest = {k: v for k, v in plan.items() if k != 'charts'} \
                if isinstance(plan, dict) else {}
            facts, seqs = load_facts(args.facts, pairs)
            _walk_numbers(plan_rest, facts)
            _walk_pairs(plan_rest, pairs)
        else:
            with open(os.path.expanduser(args.report), encoding='utf-8') as f:
                text = strip_marks(f.read())
            facts, seqs = load_facts(args.facts, pairs)
        by_period, all_data, ents = (
            load_data_values(args.data, args.value_col, args.date_col, args.entity_col)
            if args.data else ({}, [], {}))
    except (OSError, ValueError) as e:
        die(str(e))
    ck = Checker(facts, by_period, all_data, ents, seqs, pairs,
                 # 传了 --data 却没有 --date-col 的是截面数据；没传 --data 时按有时间轴处理（保留 rate_without_window 等检查）
                 has_time=(not args.data) or bool(args.date_col))
    if args.plan:
        charts = plan.get('charts') if isinstance(plan, dict) else None
        plan_dir = os.path.dirname(os.path.abspath(os.path.expanduser(args.plan)))
        check_plan(charts, ck, [plan_dir])
        schema = _find_schema(files)
        if schema:
            check_data_handling(plan, schema, ck)
            check_amount_facts(plan, schema, ck)
            check_entity_split(plan, schema, ck, [plan_dir])
        else:
            ck.warn('schema_not_found', '--facts',
                    '--facts 里没有第一步 schema 的输出（data_import schema --out 的 JSON），口径必处理项没有核对：'
                    '--facts 传 ./analysis 目录')
    else:
        # 事实清单：带 charts 的那个 JSON（第三步的 facts.json）；实体显示名对照取自它的 names
        fact_doc = next((d for d in files.values() if isinstance(d, dict) and 'charts' in d), {})
        for d in files.values():
            for orig, disp in ((d.get('names') or {}) if isinstance(d, dict) else {}).items():
                _ALIAS[str(disp).strip()] = str(orig).strip()
        body = re.sub(r'```.*?```', '', text, flags=re.S)
        ck.cjk_report = len(re.findall(r'[\u4e00-\u9fff]', body)) > len(re.findall(r'[A-Za-z]', body))
        charts = fact_doc.get('charts') or {}
        ck.plan_charts = charts if isinstance(charts, dict) else {}
        ck.palette = _load_palette(text)
        if args.final:
            # 最终输出：断言注释已按第五步删掉，名次 / 最高级 / 比较句已在草稿上核过，不再要求断言、
            # 不再从句中数字复算；这里只核输出格式和"正文 = 草稿"，图表 / 数字有 --facts 时照常核
            body, fu = check_final_format(text, ck)
            if args.draft:
                try:
                    with open(os.path.expanduser(args.draft), encoding='utf-8') as f:
                        draft_text = strip_marks(f.read())
                except OSError as e:
                    die(str(e))
                if body is not None:
                    check_final_vs_draft(body, fu, draft_text, ck)
            else:
                ck.warn('final_no_draft', '--draft',
                        '没传 --draft：正文是否与已核对的草稿一致没有比对')
            if args.facts:
                check_report(text, ck, None, files, charts, final=True)
        else:
            run = make_runner(ck, fact_doc, charts, files)
            check_report(text, ck, run, files, charts, final=False)
            schema = _find_schema(files)
            if schema:
                check_amount_text(text, schema, ck)
            check_claimed_check_line(text, ck, args.facts)
            if args.title is None:
                ck.warn('title_missing', '--title',
                        '没传 --title：第五步 start / end 块的短标题没经过核对。第四步核对时带上 --title "<≤15 字短标题>"')
            else:
                title = args.title.strip()
                if not title or '\n' in title or len(title) > _TITLE_MAX:
                    ck.err('title_invalid', '--title',
                           f'短标题「{title[:30]}」{len(title)} 字：要 1–{_TITLE_MAX} 字、单行')
    out = {'ok': not ck.errors, 'check_line': None}
    if not ck.errors:
        # 核对通过的凭证：step-summary 只能原样引用这一行，不能自己写"已通过"
        target = args.plan or args.report
        with open(os.path.expanduser(target), 'rb') as f:
            sha = hashlib.sha256(f.read()).hexdigest()[:12]
        if args.plan:
            n = len(charts) if isinstance(charts, dict) else 0
            out['check_line'] = f'CHECK_OK charts={n} sha={sha}'
        elif args.final:
            out['check_line'] = f'CHECK_OK final=1 numbers={ck.n_checked} sha={sha}'
        else:
            out['check_line'] = f'CHECK_OK numbers={ck.n_checked} claims={ck.n_claims} sha={sha}'
            if args.title is not None:
                out['title'] = args.title.strip()
    elif 'check_line' in out:
        del out['check_line']
    if args.verbose:
        out.update({'errors': ck.errors, 'warnings': ck.warnings, 'suggestions': ck.suggestions})
    else:
        out.update(_compact(ck))
    out.update({
        'stats': {'numbers_checked': ck.n_checked, 'claims_checked': ck.n_claims,
                  'fact_values': len(ck.facts), 'data_values': len(ck.data_all),
                  'last_period': ck.last_period},
        'next': ('逐条修正事实脚本后重跑，直到 errors 为空：图表的每个 (标签, 数值) 用代码从脚本输出里取'
                 '（panel.charts、split.reconcile.total_series……），不要手敲数字'
                 if args.plan else
                 ('最终输出格式通过：照这份原样输出' if args.final and not ck.errors else
                  '按 errors 改输出格式；正文和草稿不一致时先 Edit 草稿、重跑草稿核对，再按草稿重新组装输出'
                  if args.final else
                  '有 check_line 就是通过了：warnings 最多成批改一轮（可以不改），suggestions 不必改；'
                  '定稿后第五步把草稿删四种注释、包 start / end 块、建议放 end 之后直接输出，不改一个字、前后不加任何文字' if not ck.errors else
                  'errors 先核实再改：数字找不到就算出来写进 facts.json；判断没验证就补断言；'
                  '断言不成立就改结论（不改数据）。所有 errors 和要改的 warnings 一次用 Edit 改齐再重跑，'
                  '不整份重写草稿'))})
    print(json.dumps(out, ensure_ascii=False, indent=2))
    sys.exit(1 if ck.errors else 0)


def _compact(ck):
    """默认输出：errors 全量（每条都要改）；warnings 按类型归并、每处一行短 detail；
    suggestions 只给类型、处数和一条代表说明。全量用 --verbose。"""
    def short(d, n=110):
        d = str(d).replace('\n', ' ')
        return d if len(d) <= n else d[:n - 1] + '…'
    warns = {}
    for w in ck.warnings:
        warns.setdefault(w['type'], []).append(f"{w['where']}：{short(w['detail'])}")
    for k, v in warns.items():
        if len(v) > 6:
            warns[k] = v[:6] + [f'…同类共 {len(v)} 处']
    sugg = {}
    for x in ck.suggestions:
        e = sugg.setdefault(x['type'], {'n': 0, 'example': short(f"{x['where']}：{x['detail']}", 90)})
        e['n'] += 1
    return {'errors': ck.errors, 'warnings': warns, 'suggestions': sugg,
            'note': 'warnings 按类型归并、说明截短，suggestions 只列类型；全量加 --verbose'}


if __name__ == '__main__':
    main()

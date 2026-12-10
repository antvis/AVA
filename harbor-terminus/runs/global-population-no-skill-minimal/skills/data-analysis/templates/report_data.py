#!/usr/bin/env python3
"""
report_check.py 的取值工具：字段路径解析、图表系列读取、宽松 JSON 读取

位置：<Base directory>/templates/report_data.py（被 report_check.py 导入，不单独运行）

字段路径（草稿里行内断言的 "{文件名.json:路径}" / "{键}" 引用都用这套写法）：
  a.b[0].c        对象字段 / 数组下标
  [-1]            倒数第一个
  [entity=India]  在对象数组里按字段匹配
  [#]             取数组长度

行内断言 op（写在草稿句后：<!--check {...}-->，数值可写数字或引用）：
  {"op": ">", "a": ..., "b": ...}                  比较：> >= < <= ==（== 按显示精度）
  {"op": "sign", "a": ..., "expect": "+" | "-"}
  {"op": "between", "a": ..., "lo": ..., "hi": ...}
  {"op": "sum", "parts": [...], "total": ..., "tol_pct": 1}      分项之和 ≈ 总计
  {"op": "argmax" | "argmin", "chart": 名, "series": 系列名(可省), "expect": 标签}
  {"op": "topn", "chart": 名, "series": ..., "n": 3, "expect": [标签...], "order": "desc"}
  {"op": "cross", "chart": 名, "a": 系列, "b": 系列, "expect": 标签}   a 首次追上 b 的标签
  {"op": "trend", "chart": 名, "series": ..., "from": 标签, "to": 标签, "expect": "up" | "down",
   "strict": false}                               strict=true 要求逐期单调
  {"op": "count", "chart": 名, "series": ..., "cmp": "<", "value": 0, "expect": 8}
  {"op": "members", "a": "{名单引用}", "expect": [...], "mode": "equal" | "contains"}
  {"op": "all", "chart": 名, "series": ..., "cmp": ">", "value": 0}   全部满足
  {"op": "rank", "entity": 实体, "period": 期, "expect": N}      在原始明细上复算名次（核对时要传 --data）
      截面宽表（--data 只传 --entity-col，列名充当期）："period" 可写成 "col": 列名；
      period / col 都省略时按行合计（伪 period __total__）排名
  {"op": "max_in", "entity": 实体, "expect": [列名...], "rank": 1, "mode": "equal" | "contains"}
      实体在哪些列（期）上名次 ≤ rank（默认 1），名单和 expect 比；"在 K 类中排第一"只比数量：
      {"op": "max_in", "entity": 实体, "expect_n": K}。说明里给出实际名单和每列名次，可直接抄进句子
rank / max_in 里的实体名、列名可以写 facts.json `names` 里的显示名，核对时换回数据原名。
chart 指 facts.json 的 charts 里的图表名。

不用写断言的句子（核对脚本自动核）：比较句两边的数都在句中（"1,200 低于 1,500""6,000 是均值（1,500）的 4.0 倍"
"A 与 B 相差 X"）按句中数字核方向 / 倍数 / 差值；点了唯一实体的名次和最多 / 最少（"门店 12 排第 2 名"
"类别 A 排第 1 名，类别 B 排第 15 名""类别 B 最多的是门店 7"）在 --data 上复算。核不成立报 claim_false。
"""

import ast
import json
import math
import os
import re

_KEY_RE = re.compile(r'\{([A-Za-z_][\w.\-]*)\}')
_SEG_RE = re.compile(r'([^.\[\]]+)|\[([^\]]*)\]')


# ── 取值 ──
def load_json_tolerant(path):
    """读 JSON；stdout 里混了日志行时逐行找第一个能解析的 JSON。"""
    with open(os.path.expanduser(path), encoding='utf-8') as f:
        txt = f.read()
    try:
        return json.loads(txt)
    except json.JSONDecodeError:
        for line in txt.splitlines():
            line = line.strip()
            if line.startswith(('{', '[')):
                try:
                    return json.loads(line)
                except json.JSONDecodeError:
                    pass
    raise ValueError(f'{path} 不是 JSON')


def resolve_path(obj, path):
    """字段路径：a.b[0].c、[-1]（倒数）、[entity=India]（list[dict] 里按字段匹配第一个）、
    [#]（列表长度）。取不到时抛 KeyError，信息里带可选键。"""
    cur = obj
    for m in _SEG_RE.finditer(path):
        name, idx = m.group(1), m.group(2)
        if name is not None:
            if not isinstance(cur, dict) or name not in cur:
                opts = list(cur.keys())[:20] if isinstance(cur, dict) else type(cur).__name__
                raise KeyError(f'「{name}」不存在，可选：{opts}')
            cur = cur[name]
            continue
        if isinstance(cur, dict):
            # dict 也可以用方括号取键：{region_contrib[East Asia & Pacific].share}（键里可以有点和空格）
            key = idx.strip()
            if key == '#':
                cur = len(cur)
                continue
            if key in cur:
                cur = cur[key]
                continue
            raise KeyError(f'「{key}」不存在，可选：{list(cur.keys())[:20]}')
        if not isinstance(cur, list):
            raise KeyError(f'[{idx}] 需要列表或字典，实际是 {type(cur).__name__}')
        if idx == '#':
            cur = len(cur)
        elif '=' in idx:
            k, v = idx.split('=', 1)
            hit = [x for x in cur if isinstance(x, dict) and str(x.get(k.strip())) == v.strip()]
            if not hit:
                raise KeyError(f'[{idx}] 没有匹配项')
            cur = hit[0]
        else:
            try:
                cur = cur[int(idx)]
            except (ValueError, IndexError):
                raise KeyError(f'[{idx}] 越界（长度 {len(cur)}）')
    return cur


def chart_series(charts, name, series=None):
    """(labels, data) —— series 省略时取第一条。"""
    c = (charts or {}).get(name)
    if not isinstance(c, dict):
        raise KeyError(f'图表「{name}」不存在，可选：{list((charts or {}).keys())}')
    ss = c.get('series') or []
    if isinstance(ss, dict):
        ss = [ss]
    ss = [s for s in ss if isinstance(s, dict)]
    if not ss:
        raise KeyError(f'图表「{name}」没有系列')
    if series is None:
        s = ss[0]
    else:
        hit = [s for s in ss if str(s.get('name')) == str(series)]
        if not hit:
            raise KeyError(f'图表「{name}」没有系列「{series}」，可选：{[s.get("name") for s in ss]}')
        s = hit[0]
    return [str(x) for x in (c.get('labels') or [])], list(s.get('data') or [])


# ── 公式 ──
_FUNCS = {'abs': abs, 'round': round, 'min': min, 'max': max, 'sum': sum, 'len': len,
          'pow': pow, 'log': math.log, 'sqrt': math.sqrt, 'exp': math.exp}
_OK_NODES = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Constant, ast.Name, ast.Call,
             ast.Load, ast.List, ast.Tuple, ast.Subscript, ast.Slice,
             ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.Mod, ast.FloorDiv,
             ast.USub, ast.UAdd) + ((ast.Index,) if hasattr(ast, 'Index') else ())


def eval_expr(expr, values):
    """算 calc 公式：{键名} 换成已登记的值，只允许四则、幂、下标和 _FUNCS 里的函数。"""
    names = {}

    def sub(m):
        k = m.group(1)
        if k not in values:
            raise KeyError(f'公式引用了未登记的值 {{{k}}}')
        nm = f'_v{len(names)}'
        names[nm] = values[k]
        return nm

    py = _KEY_RE.sub(sub, expr)
    tree = ast.parse(py, mode='eval')
    for node in ast.walk(tree):
        if not isinstance(node, _OK_NODES):
            raise ValueError(f'公式里不允许 {type(node).__name__}：{expr}')
        if isinstance(node, ast.Name) and node.id not in names and node.id not in _FUNCS:
            raise ValueError(f'公式里的 {node.id} 未定义：值用 {{键名}} 引用')
    return eval(compile(tree, '<calc>', 'eval'), {'__builtins__': {}}, {**_FUNCS, **names})


def render(text, values):
    """{键名} → 值（整数去掉 .0）；未登记的键抛 KeyError。"""
    def sub(m):
        k = m.group(1)
        if k not in values:
            raise KeyError(f'引用了未登记的值 {{{k}}}')
        return fmt(values[k])
    return _KEY_RE.sub(sub, str(text))


def fmt(v):
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, float) and v.is_integer() and abs(v) < 1e15:
        return str(int(v))
    if isinstance(v, (list, tuple)):
        return '、'.join(fmt(x) for x in v)
    return str(v)


def keys_in(text):
    return _KEY_RE.findall(str(text))


# ── 写底稿 ──

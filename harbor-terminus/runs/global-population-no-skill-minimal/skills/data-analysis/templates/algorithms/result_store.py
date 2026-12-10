"""计算结果落盘：各分析脚本的完整 JSON 输出都存成文件，事实脚本和第四步核对从文件取数。

  --out <路径>  指定保存位置；不给时存到 ./analysis/<脚本>_<模式>.json（同一模式重跑会覆盖）
  --full        stdout 打印全量 JSON（默认折叠长数组：数值数组显示前 6 项、对象数组前 10 项，
                字段名和结构完整保留，够看懂输出里有什么、从哪取数；完整值在文件里）
保存路径打印到 stderr。
"""
import argparse
import json
import math
import os
import sys

DEFAULT_DIR = 'analysis'
_NUM_HEAD = 6     # 数值 / 字符串数组折叠后保留的项数
_OBJ_HEAD = 10    # 对象数组折叠后保留的项数


def add_out_arg(p):
    p.add_argument('--out', default=None,
                   help=f'结果保存路径（默认 ./{DEFAULT_DIR}/<脚本>_<模式>.json）')
    p.add_argument('--full', action='store_true',
                   help='stdout 打印全量 JSON（默认折叠长数组，完整结果看 --out 文件）')


def _sanitize(o):
    if isinstance(o, float) and (math.isnan(o) or math.isinf(o)):
        return None
    if isinstance(o, dict):
        return {k: _sanitize(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_sanitize(v) for v in o]
    return o


def _default_name(tool, parser, args):
    parts = [tool]
    if getattr(args, 'cmd', None):
        parts.append(str(args.cmd))
    if parser is not None:
        for a in parser._actions:
            if isinstance(a, argparse._StoreTrueAction) and getattr(args, a.dest, False) \
                    and a.dest != 'full':
                parts.append(a.dest)
    mods = getattr(args, 'modules', None)
    if mods and tool == 'data_insights':
        parts.append(str(mods).replace(',', '-'))
    name = '_'.join(parts[:5])
    return ''.join(c if c.isalnum() or c in '_-' else '-' for c in name) + '.json'


def save_result(output, tool, args, parser=None):
    """把完整结果写入 --out（或默认路径），返回保存路径；写失败只告警不中断。"""
    path = getattr(args, 'out', None) or os.path.join(DEFAULT_DIR, _default_name(tool, parser, args))
    path = os.path.expanduser(path)
    try:
        d = os.path.dirname(path)
        if d:
            os.makedirs(d, exist_ok=True)
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(_sanitize(output), f, ensure_ascii=False, indent=2, default=str)
    except OSError as e:
        print(f'[{tool}] 结果保存失败：{e}', file=sys.stderr)
        return None
    print(f'[{tool}] 结果已保存：{path}', file=sys.stderr)
    return path


def compact(o, stats=None):
    """折叠长数组：数值 / 字符串数组留前 _NUM_HEAD 项，对象数组留前 _OBJ_HEAD 项，
    末尾加一个 "…共 N 项" 的字符串说明。字段名和嵌套结构全部保留。"""
    if stats is None:
        stats = {'folded': 0}
    if isinstance(o, dict):
        return {k: compact(v, stats) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        o = list(o)
        head = _OBJ_HEAD if any(isinstance(x, (dict, list, tuple)) for x in o) else _NUM_HEAD
        if len(o) > head + 1:
            stats['folded'] += 1
            return [compact(x, stats) for x in o[:head]] + [f'…共 {len(o)} 项（完整见文件）']
        return [compact(x, stats) for x in o]
    return o


def print_result(output, args, path=None):
    """stdout：--full 打印全量；否则折叠长数组，并在最前面说明完整结果在哪个文件。"""
    output = _sanitize(output)
    if getattr(args, 'full', False) or not isinstance(output, dict):
        print(json.dumps(output, ensure_ascii=False, indent=2, default=str))
        return
    stats = {'folded': 0}
    body = compact(output, stats)
    if stats['folded']:
        note = (f'已折叠 {stats["folded"]} 处长数组（数值数组留前 {_NUM_HEAD} 项、对象数组留前 {_OBJ_HEAD} 项）；'
                '取数一律读文件' + (f'：{path}' if path else '') + '；要看全量加 --full')
        body = {'_stdout': note, **body}
    print(json.dumps(body, ensure_ascii=False, indent=2, default=str))

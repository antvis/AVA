#!/usr/bin/env python3
"""算法说明查询：一次打印多个算法的参数 / 示例 / 输出字段（按需读取，不整本读）。

用法：
  python3 lookup.py rate contribution mix        # 按名字：参数名去掉 --，或子命令名（series / split / schema）
  python3 lookup.py timeseries                   # 整个脚本的说明（文件名：import analyze advanced timeseries
                                                 #   business eval ledger insights chart_data）
  python3 lookup.py eval:compare                 # 同名算法（timeseries / eval 都有 --compare）限定脚本
  python3 lookup.py --list                       # 列出全部可查名字
  python3 lookup.py --check-catalog              # 比对 SKILL.md 第二步算法目录、INDEX.md 目录表、各脚本的 argparse 模式，
                                                 #   三者不一致就列出来（改脚本后跑一次，保证规划阶段看到的目录是全的）

匹配规则：先按标题里的完整词精确匹配（`--rate` → rate），没有再按子串匹配；
标题是 ## 时打印整节（含它下面的 ###）。
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = ['import', 'analyze', 'advanced', 'timeseries', 'business', 'eval', 'ledger', 'insights', 'chart_data', 'price']
SCRIPT_OF = {
    'price': 'templates/algorithms/data_price.py',
    'import': 'templates/algorithms/data_import.py', 'analyze': 'templates/algorithms/data_analyze.py',
    'advanced': 'templates/algorithms/data_analyze.py', 'timeseries': 'templates/algorithms/data_timeseries.py',
    'business': 'templates/algorithms/data_business.py', 'eval': 'templates/algorithms/data_eval.py',
    'ledger': 'templates/algorithms/data_ledger.py', 'insights': 'templates/algorithms/data_insights.py',
    'chart_data': 'templates/algorithms/chart_data.py',
}
HEAD_RE = re.compile(r'^(#{2,4})\s+(.*\S)\s*$')
TOKEN_RE = re.compile(r'[A-Za-z0-9_][A-Za-z0-9_\-]*')


def load_sections(stem):
    path = os.path.join(HERE, stem + '.md')
    if not os.path.exists(path):
        return []
    lines = open(path, encoding='utf-8').read().split('\n')
    heads = []
    in_fence = False
    for i, line in enumerate(lines):
        if line.startswith('```'):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        m = HEAD_RE.match(line)
        if m:
            heads.append((i, len(m.group(1)), m.group(2)))
    secs = []
    for idx, (start, level, title) in enumerate(heads):
        end = len(lines)
        for nstart, nlevel, _ in heads[idx + 1:]:
            if nlevel <= level:
                end = nstart
                break
        tokens = {t.lower().lstrip('-') for t in TOKEN_RE.findall(title)}
        secs.append({'stem': stem, 'level': level, 'title': title, 'tokens': tokens,
                     'start': start, 'end': end, 'lines': lines})
    return secs


def whole_file(stem):
    path = os.path.join(HERE, stem + '.md')
    return open(path, encoding='utf-8').read().rstrip('\n')


def match(query, all_secs):
    stem_filter = None
    if ':' in query:
        stem_filter, query = query.split(':', 1)
    q = query.strip().lower().lstrip('-')
    pool = [s for s in all_secs if stem_filter is None or s['stem'] == stem_filter]
    hits = [s for s in pool if q in s['tokens']]
    if not hits:
        hits = [s for s in pool if any(q in t for t in s['tokens'])]
    # 命中的节如果已被另一个命中的更高层节包含，去掉内层
    out = []
    for s in hits:
        contained = any(o is not s and o['stem'] == s['stem'] and o['start'] <= s['start'] and s['end'] <= o['end']
                        for o in hits)
        if not contained:
            out.append(s)
    return out


def render(sec):
    body = '\n'.join(sec['lines'][sec['start']:sec['end']]).rstrip('\n')
    header = f"===== {sec['stem']}.md › {sec['title']}   [{SCRIPT_OF[sec['stem']]}]"
    return header + '\n' + body


def list_names(all_secs):
    for stem in FILES:
        flags, words = [], []
        for s in all_secs:
            if s['stem'] != stem:
                continue
            m = re.match(r'^--([\w\-]+)', s['title'])
            if m:
                flags.append(m.group(1))
            else:
                words.extend(t for t in sorted(s['tokens'])
                             if not t.startswith('data_') and t not in ('py', 'cli', 'api', 'python', 'json', 'jsonl', 'numpy', 'modules'))
        print(f"{stem:<11} {SCRIPT_OF[stem]}")
        if flags:
            print('   ' + '  '.join(dict.fromkeys(flags)))
        if words:
            print('   （章节词）' + '  '.join(dict.fromkeys(words)))


# ── 目录一致性：SKILL.md 2.2 / INDEX.md / 脚本 argparse ──
# 只看"分析模式"开关（--describe、--rate、--contribution……）和子命令（schema / split / melt / series……），
# 列参数（--value-col）和调参（--k、--top）不算模式，不进比对。
_SKIP_FLAGS = {
    'encoding', 'sample', 'out', 'json-out', 'rows', 'top', 'bins', 'k',
    # chart_data composition / scatter 的调参项
    'by-scale', 'groups-from', 'groups-path', 'highlight', 'include-overall', 'max-cats', 'measure', 'orient',
    'other-name', 'overall-name', 'share', 'x', 'y', 'eps', 'min-samples', 'max-points', 'max-groups',
    'max-nodes', 'max-lag', 'max-changepoints', 'keep-partial', 'period', 'period-len', 'horizon', 'recent', 'window',
    'window-days', 'freq', 'rf', 'where', 'agg', 'split-date', 'compare-periods', 'stages', 'baseline', 'target',
    'delta', 'tail-threshold', 'cv-threshold', 'low-conf', 'category-dict', 'threshold', 'tol', 'asof', 'last-days',
    'terms-days', 'min-amount', 'principal', 'payment', 'periods', 'fee-rate', 'total-interest', 'periods-per-year',
    'final-value', 'into', 'key', 'unit', 'entity', 'total', 'total-name', 'denominator', 'from', 'path',
    'start-label', 'end-label', 'label-field', 'value-field', 'n', 'scale', 'sort', 'decimals', 'series-name',
    'a', 'b', 'add-total', 'var-name', 'value-name', 'cols', 'exclude-file', 'grouping-file', 'modules',
    'max-per-subtype', 'ordinal-levels', 'col', 'exclude-value', 'out-dir', 'bench', 'full',
}
_SCRIPT_FILES = ['data_import.py', 'data_analyze.py', 'data_timeseries.py', 'data_business.py',
                 'data_eval.py', 'data_ledger.py', 'chart_data.py', 'data_price.py']


def _script_modes():
    """各脚本的模式名：argparse 里不以 -col 结尾、不在 _SKIP_FLAGS 的 --flag，加上 add_parser 的子命令。"""
    modes = {}
    for fn in _SCRIPT_FILES:
        path = os.path.join(HERE, fn)
        if not os.path.exists(path):
            continue
        src = open(path, encoding='utf-8').read()
        names = set()
        for m in re.finditer(r"add_argument\(\s*'--([a-z][a-z0-9\-]*)'", src):
            f = m.group(1)
            if f.endswith('-col') or f.endswith('-col-multi') or f in _SKIP_FLAGS:
                continue
            names.add('--' + f)
        for m in re.finditer(r"add_parser\(\s*'([a-z_]+)'", src):
            names.add(m.group(1))
        # chart_data.py 用循环注册子命令：for name in ('series', 'growth', …): sub.add_parser(name)
        for m in re.finditer(r"for name in \(([^)]*)\):\s*\n\s*sp = sub\.add_parser\(name\)", src):
            names.update(re.findall(r"'([a-z_]+)'", m.group(1)))
        # data_ledger.py 用 for 循环批量注册模式：for flag, hlp in (('categorize', '…'), …): add_argument(f'--{flag}')
        if "add_argument(f'--{flag}'" in src:
            blk = re.search(r"for flag, hlp in \((.*?)\):\n", src, re.S)
            for m in re.finditer(r"\(\s*'([a-z][a-z\-]+)'\s*,\s*'[^']*'\s*\)", blk.group(1) if blk else ''):
                names.add('--' + m.group(1))
        modes[fn] = names
    return modes


def _catalog_names(text):
    """Markdown 表格第一列里反引号包着的名字：`--rate`、`schema` / `split`、`--ks` / `--crosstab`。"""
    out = set()
    for line in text.split('\n'):
        # 表格行整行扫（名字可能在"关键参数"列，如 chart_data 的子命令）；列参数 / 调参在 _SKIP_FLAGS 里过滤
        if not line.startswith('| ') or re.match(r'^\|\s*-{3,}', line):
            continue
        first = line
        for m in re.finditer(r'`([^`]+)`', first):
            # 一个反引号里可能写了几个名字：`series / growth / share`
            for tok in re.split(r'\s*/\s*', m.group(1)):
                words = tok.strip().split()
                if not words:
                    continue
                # `data_analyze.py --describe` 这种"脚本名 + 模式"写法：模式在后面的词里
                flags = [w for w in words if re.fullmatch(r'--[a-z][a-z0-9\-]*', w)]
                for w in flags:
                    f = w[2:]
                    if f.endswith('-col') or f.endswith('-col-multi') or f in _SKIP_FLAGS:
                        continue
                    out.add(w)
                if not flags:
                    bare = [w for w in words if re.fullmatch(r'[a-z_]+', w)]
                    if bare and not words[0].endswith('.py'):
                        out.add(bare[0])
                    elif bare and words[0].endswith('.py'):
                        out.update(bare)
    return out


def check_catalog():
    skill_path = os.path.normpath(os.path.join(HERE, '..', '..', 'SKILL.md'))
    index_path = os.path.join(HERE, 'INDEX.md')
    skill = open(skill_path, encoding='utf-8').read()
    m = re.search(r'### 算法目录.*?(?=\n\*\*选模块\*\*)', skill, re.S)
    if not m:
        print('SKILL.md 里找不到「### 算法目录」到「**选模块**」这一段', file=sys.stderr)
        return 2
    in_skill = _catalog_names(m.group(0))
    in_index = _catalog_names(open(index_path, encoding='utf-8').read())
    in_scripts = set().union(*_script_modes().values())
    # 'scene' 子命令是 schema 的子集、'load_data' 等是库函数，不要求出现在 2.2
    ignore = {'scene', 'preview'}
    problems = []
    for name in sorted(in_scripts - in_skill - ignore):
        problems.append(f'脚本有模式 {name}，SKILL.md 算法目录没列：规划阶段看不到它')
    for name in sorted(in_scripts - in_index - ignore):
        problems.append(f'脚本有模式 {name}，INDEX.md 目录表没列：第三步 lookup 查不到参数')
    for name in sorted((in_skill | in_index) - in_scripts):
        if name.startswith('--') or name in {'schema', 'split', 'melt', 'series', 'growth', 'share', 'index',
                                              'waterfall', 'topn', 'catchup'}:
            problems.append(f'目录里有 {name}，脚本里没有这个模式：删掉或改名')
    if problems:
        print('\n'.join(problems))
        return 1
    print(f'目录一致：脚本 {len(in_scripts)} 个模式，SKILL.md 算法目录与 INDEX.md 都已覆盖')
    return 0


def main(argv):
    if not argv or argv == ['-h'] or argv == ['--help']:
        print(__doc__.strip())
        return 0
    if argv == ['--check-catalog']:
        return check_catalog()
    all_secs = []
    for stem in FILES:
        all_secs.extend(load_sections(stem))
    if argv == ['--list']:
        list_names(all_secs)
        return 0
    found_any = False
    printed = set()
    for query in argv:
        key = query.strip().lower().lstrip('-')
        if key in FILES:
            if key not in printed:
                print(f"===== {key}.md（整个文件）   [{SCRIPT_OF[key]}]")
                print(whole_file(key))
                print()
                printed.add(key)
            found_any = True
            continue
        hits = match(query, all_secs)
        if not hits:
            print(f"----- 未找到「{query}」：名字用去掉 -- 的参数名或子命令名，python3 lookup.py --list 查全部", file=sys.stderr)
            continue
        found_any = True
        for sec in hits:
            tag = (sec['stem'], sec['start'])
            if tag in printed:
                continue
            printed.add(tag)
            print(render(sec))
            print()
    return 0 if found_any else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))

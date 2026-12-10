#!/usr/bin/env python3
"""
小虎数据分析工具 — 统计分析、时序、分组、相关性、异常检测
XiaoHu Data Analyze — pre-built statistical analysis CLI and library

位置：<Base directory>/templates/algorithms/data_analyze.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

CLI 用法（基础）：
  python3 data_analyze.py <file> --describe
  python3 data_analyze.py <file> --timeseries --date-col date --value-col amount --period M
  python3 data_analyze.py <file> --groupby --group-col region --value-col revenue --top 10 [--sort sum|mean|median|count|group]
  python3 data_analyze.py <file> --correlation [--value-col a --value-col b ...]
  python3 data_analyze.py <file> --outliers --value-col amount
  python3 data_analyze.py <file> --distribution --value-col price
  python3 data_analyze.py <file> --group-test --group-col region --value-col revenue
  python3 data_analyze.py <file> --ks --value-col price --group-col channel
  python3 data_analyze.py <file> --ks --value-col price --date-col date   # 前后半段漂移
  python3 data_analyze.py <file> --crosstab --dim-col region --dim-col category
  # 截面宽表行构成（实体 × 类别计数）：占比表 CSV + 行合计 + 四分位规模档
  python3 data_analyze.py crime.csv --row-share --label-col id [--bins 4] --out ./analysis/crime_share.json   # 占比表 → ./analysis/crime_share.csv
  # 模式可组合：
  python3 data_analyze.py <file> --describe --correlation

CLI 用法（进阶，需 numpy；--tsne 缺 sklearn 自动回退 PCA）：
  python3 data_analyze.py <file> --kde --value-col price
  python3 data_analyze.py <file> --cluster --value-col a --value-col b --k 4
  python3 data_analyze.py <file> --tsne --value-col f1 --value-col f2 --value-col f3 --k 3
  python3 data_analyze.py <file> --pca --value-col f1 --value-col f2 --value-col f3
  python3 data_analyze.py <file> --decompose --date-col date --value-col amount --period-len 12
  python3 data_analyze.py <file> --dbscan --value-col x --value-col y --eps 0.8 --min-samples 5

CLI 用法（图表数据准备，纯标准库/pandas）：
  # 分组箱线图数据：五数概括（1.5IQR 触须）+ 离群点，直接喂 ECharts boxplot
  python3 data_analyze.py <file> --boxplot --value-col score --group-col model

  # 词频统计（词云数据）：有 jieba 用 jieba，缺失回退 n-gram + 内置停用词
  python3 data_analyze.py <file> --wordfreq --text-col note [--top 60]

  # 关系网络：边聚合、度数、连通分量、社区（标签传播）、hub、层次布局坐标
  # 同时输出 graph nodes/links 与邻接矩阵（热力图）两种形态
  python3 data_analyze.py <file> --network --source-col from --target-col to \
    [--weight-col amount] [--max-nodes 50]

模块导入（轻量函数，无需 pandas，与 data_import 配合使用）：
  from data_analyze import groupby_agg, timeseries_agg, correlate

  from data_import import load_data
  records = load_data('sales.csv')
  result  = groupby_agg(records, group_col='region', value_col='revenue', agg='sum', top=5)
"""

import sys
import json
import math
import warnings
warnings.filterwarnings('ignore')


# ─── 轻量库函数（标准库，可在自定义脚本中直接导入） ─────────────────────────

def groupby_agg(records: list, group_col: str, value_col: str,
                agg: str = 'sum', top: int = None) -> list:
    """
    分组聚合，按值降序返回 [{group_col: k, value_col: v, '_count': n}, ...]。

    参数：
      agg - 聚合方式：'sum' | 'mean' | 'count' | 'max' | 'min'
      top - 只取前 N 组，None 表示全部
    """
    groups: dict = {}
    for r in records:
        k = str(r.get(group_col, ''))
        try:
            v = float(r.get(value_col, 0))
        except (ValueError, TypeError):
            continue
        groups.setdefault(k, []).append(v)

    result = []
    for k, vals in groups.items():
        if agg == 'sum':
            metric = sum(vals)
        elif agg == 'mean':
            metric = sum(vals) / len(vals)
        elif agg == 'count':
            metric = len(vals)
        elif agg == 'max':
            metric = max(vals)
        elif agg == 'min':
            metric = min(vals)
        else:
            metric = sum(vals)
        result.append({group_col: k, value_col: round(metric, 4), '_count': len(vals)})

    result.sort(key=lambda x: x[value_col], reverse=True)
    return result[:top] if top else result


def _period_key(raw, period: str):
    """把日期值归到聚合桶键；解析失败返回 None。
    支持 YYYY-MM-DD / YYYY/M/D / YYYY-MM / YYYYMMDD / YYYY 及带时间后缀的形态。"""
    s = str(raw).strip().replace('/', '-')
    if not s:
        return None
    s = s.split(' ')[0].split('T')[0]
    parts = s.split('-')
    try:
        if len(parts) >= 3:
            y, m, d = int(parts[0]), int(parts[1]), int(parts[2])
        elif len(parts) == 2:
            y, m, d = int(parts[0]), int(parts[1]), 1
        elif len(s) == 8 and s.isdigit():
            y, m, d = int(s[:4]), int(s[4:6]), int(s[6:8])
        elif len(s) == 4 and s.isdigit():
            y, m, d = int(s), 1, 1
        else:
            return None
    except ValueError:
        return None
    if not (1 <= m <= 12 and 1 <= d <= 31):
        return None
    p = period.upper()
    if p == 'Y':
        return f'{y:04d}'
    if p == 'Q':
        return f'{y:04d}-Q{(m - 1) // 3 + 1}'
    if p == 'M':
        return f'{y:04d}-{m:02d}'
    if p == 'W':
        import datetime as _dt
        try:
            iso = _dt.date(y, m, d).isocalendar()
        except ValueError:
            return None
        return f'{iso[0]:04d}-W{iso[1]:02d}'
    return f'{y:04d}-{m:02d}-{d:02d}'


def timeseries_agg(records: list, date_col: str, value_col: str,
                   period: str = 'M') -> list:
    """
    时序聚合，返回 [{'period': '2024-01', 'total': 12345.0, 'count': 42}, ...]。

    参数：
      period - 聚合粒度：'Y'（年）| 'Q'（季度）| 'M'（月）| 'W'（周）| 'D'（日）
    """
    from collections import defaultdict
    buckets: dict = defaultdict(lambda: {'total': 0.0, 'count': 0})

    for r in records:
        key = _period_key(r.get(date_col, ''), period)
        if key is None:
            continue
        try:
            v = float(r.get(value_col, 0))
        except (ValueError, TypeError):
            continue
        buckets[key]['total'] += v
        buckets[key]['count'] += 1

    return [{'period': k, 'total': round(v['total'], 4), 'count': v['count']}
            for k, v in sorted(buckets.items())]


def correlate(records: list, col_a: str, col_b: str) -> float:
    """计算两列的 Pearson 相关系数，返回 [-1, 1] 之间的浮点数。"""
    pairs = []
    for r in records:
        try:
            pairs.append((float(r.get(col_a, '')), float(r.get(col_b, ''))))
        except (ValueError, TypeError):
            pass
    if len(pairs) < 2:
        return 0.0
    n = len(pairs)
    mean_a = sum(p[0] for p in pairs) / n
    mean_b = sum(p[1] for p in pairs) / n
    cov = sum((p[0] - mean_a) * (p[1] - mean_b) for p in pairs) / n
    std_a = math.sqrt(sum((p[0] - mean_a) ** 2 for p in pairs) / n)
    std_b = math.sqrt(sum((p[1] - mean_b) ** 2 for p in pairs) / n)
    if std_a == 0 or std_b == 0:
        return 0.0
    return round(cov / (std_a * std_b), 4)


def _avg_ranks(xs: list) -> list:
    """平均秩（并列取平均），Spearman 用。"""
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    ranks = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        avg = (i + j) / 2 + 1
        for k in range(i, j + 1):
            ranks[order[k]] = avg
        i = j + 1
    return ranks


def spearman(records: list, col_a: str, col_b: str) -> float:
    """Spearman 秩相关（单调非线性关系比 Pearson 敏感）。"""
    pairs = []
    for r in records:
        try:
            pairs.append((float(r.get(col_a, '')), float(r.get(col_b, ''))))
        except (ValueError, TypeError):
            pass
    if len(pairs) < 3:
        return 0.0
    ra = _avg_ranks([p[0] for p in pairs])
    rb = _avg_ranks([p[1] for p in pairs])
    fake = [{'a': ra[i], 'b': rb[i]} for i in range(len(pairs))]
    return correlate(fake, 'a', 'b')


def theil_sen(ys: list, max_n: int = 100) -> dict:
    """Theil-Sen 稳健斜率（对 index 0..n-1）：点对斜率的中位数，
    异常点不会带歪趋势。序列超过 max_n 时对索引等距抽样（点对数 O(max_n²)）。"""
    n = len(ys)
    if n < 3:
        return {'slope': 0.0, 'intercept': ys[0] if ys else 0.0, 'n': n}
    if n > max_n:
        stride = (n - 1) / (max_n - 1)
        idx = sorted({int(round(i * stride)) for i in range(max_n)})
    else:
        idx = list(range(n))
    slopes = []
    for a in range(len(idx) - 1):
        for b in range(a + 1, len(idx)):
            i, j = idx[a], idx[b]
            slopes.append((ys[j] - ys[i]) / (j - i))
    slopes.sort()
    slope = slopes[len(slopes) // 2]
    resid = sorted(ys[i] - slope * i for i in range(n))
    intercept = resid[len(resid) // 2]
    return {'slope': round(slope, 6), 'intercept': round(intercept, 4), 'n': n}


def _norm_sf(z: float) -> float:
    """标准正态右尾概率（erf 实现，供无 scipy 时近似 p 值）。"""
    return 0.5 * math.erfc(z / math.sqrt(2))


# ─── pandas 分析函数（CLI 内部用） ───────────────────────────────────────────

# CLI 运行中的错误同时进 stderr 与输出 JSON 的 errors 字段：
# 弱模型往往只读 stdout，只写 stderr 的失败原因会被当成"分析成功但没数据"
_ERRORS: list = []


def _err(msg: str):
    print(f'[data_analyze] {msg}', file=sys.stderr)
    _ERRORS.append(msg)


def _json_sanitize(obj):
    """递归把 NaN/Inf 替换为 None：json.dumps 会把它们原样输出成裸 NaN/Infinity，
    产物不是合法 JSON，下游任何严格解析（JSON.parse / json.loads strict）都会失败。"""
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {k: _json_sanitize(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_json_sanitize(v) for v in obj]
    return obj


def _load_df(filepath: str, encoding: str = 'utf-8-sig', sample: int = None):
    try:
        import pandas as pd
    except ImportError:
        _err('pandas 未安装，请运行: pip install pandas openpyxl scipy')
        sys.exit(1)

    ext = filepath.rsplit('.', 1)[-1].lower()
    try:
        if ext == 'csv':
            # 账单导出 CSV（支付宝/微信/银行流水）表头前有说明行：复用 data_import
            # 的表头探测决定 skiprows，再丢掉页脚统计行；普通 CSV offset=0 行为不变
            import os as _os
            sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
            from data_import import _detect_header_index as _dhi
            enc_used, lines = None, []
            for enc in (encoding, 'utf-8-sig', 'gbk'):
                try:
                    with open(filepath, encoding=enc, newline='') as f:
                        lines = [next(f) for _ in range(80)]
                except StopIteration:
                    pass
                except (UnicodeDecodeError, LookupError):
                    continue
                enc_used = enc
                break
            offset = _dhi(lines) if lines else 0
            enc_used = enc_used or encoding
            try:
                df = pd.read_csv(filepath, encoding=enc_used, low_memory=False,
                                 skiprows=offset or None)
            except UnicodeDecodeError:
                df = pd.read_csv(filepath, encoding='gbk', low_memory=False,
                                 skiprows=offset or None)
            if offset:
                _err(f'跳过 {offset} 行表头前的说明文字（账单导出格式）')
                df = df.dropna(thresh=max(1, int(len(df.columns) * 0.3)))
                df = df.loc[:, ~df.columns.astype(str).str.startswith('Unnamed')]
        elif ext in ('xlsx', 'xls', 'xlsm'):
            df = pd.read_excel(filepath)
        elif ext in ('json', 'jsonl'):
            # 复用 data_import 的 jsonl / 嵌套展开 / 记录数组探测
            import os as _os
            sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
            from data_import import load_data as _ld
            df = pd.DataFrame(_ld(filepath, encoding=encoding))
            # data_import 统一输出字符串值，这里把数值列还原为数值
            for col in df.columns:
                ser = df[col].replace('', None)
                num = pd.to_numeric(ser, errors='coerce')
                if num.notna().sum() >= ser.notna().sum() * 0.8 and num.notna().any():
                    df[col] = num
        elif ext in ('tsv', 'txt'):
            try:
                df = pd.read_csv(filepath, sep='\t', encoding=encoding, low_memory=False)
            except UnicodeDecodeError:
                df = pd.read_csv(filepath, sep='\t', encoding='gbk', low_memory=False)
        else:
            print(json.dumps({'file': filepath,
                              'error': f'不支持的文件格式: {ext}'},
                             ensure_ascii=False))
            _err(f'不支持的文件格式: {ext}')
            sys.exit(1)
    except Exception as e:
        print(json.dumps({'file': filepath, 'error': f'文件读取失败: {e}'},
                         ensure_ascii=False))
        _err(f'文件读取失败: {e}')
        sys.exit(1)

    # 带货币符号 / 括号负数 / 万亿单位的金额列（账单导出常见）还原为数值：
    # 只对 object 列且 ≥80% 可按金额规则解析、且至少有一个值 float() 解析不了的列生效
    import os as _os2
    sys.path.insert(0, _os2.path.dirname(_os2.path.abspath(__file__)))
    from data_import import parse_money as _pm
    for col in df.select_dtypes(include='object').columns:
        ser = df[col].replace('', None).dropna()
        if ser.empty:
            continue
        parsed = ser.map(_pm)
        plain = pd.to_numeric(ser, errors='coerce')
        if (parsed.notna().sum() >= len(ser) * 0.8
                and plain.notna().sum() < parsed.notna().sum()):
            df[col] = df[col].map(_pm)

    # ID 列（税号 / 编码，含对象数组展开的 <列>.nif）带空值时 pandas 读成 float（503450189.0）：
    # 还原成整数文本，分组标签才能和 names / 别名对照表对上
    from data_import import is_id_col as _is_id, _LIST_ID_KEYS as _idk
    for col in df.select_dtypes(include='float').columns:
        tail = str(col).rsplit('.', 1)[-1].lower()
        if tail in _idk or _is_id(col, []):
            ser = df[col].dropna()
            if len(ser) and (ser % 1 == 0).all():
                df[col] = df[col].map(lambda v: None if pd.isna(v) else str(int(v)))

    if sample and len(df) > sample:
        df = df.sample(n=sample, random_state=42)

    return df


def _run_describe(df):
    result = {
        'shape': {'rows': len(df), 'cols': len(df.columns)},
        'columns': [],
        'numeric_summary': {},
        'categorical_summary': {},
        'missing': {},
        'duplicates': int(df.duplicated().sum()),
    }

    for col in df.columns:
        null_count = int(df[col].isnull().sum())
        null_pct = round(null_count / max(len(df), 1) * 100, 1)
        result['columns'].append({
            'name': col, 'dtype': str(df[col].dtype),
            'null_count': null_count, 'null_pct': null_pct,
        })
        if null_count > 0:
            result['missing'][col] = {'count': null_count, 'pct': null_pct}

    num_cols = df.select_dtypes(include='number').columns.tolist()
    if num_cols:
        desc = df[num_cols].describe().round(4)
        for col in num_cols:
            result['numeric_summary'][col] = {
                'count':  int(desc.loc['count', col]),
                'mean':   round(float(desc.loc['mean', col]), 4),
                'std':    round(float(desc.loc['std', col]), 4),
                'min':    round(float(desc.loc['min', col]), 4),
                'q25':    round(float(desc.loc['25%', col]), 4),
                'median': round(float(desc.loc['50%', col]), 4),
                'q75':    round(float(desc.loc['75%', col]), 4),
                'max':    round(float(desc.loc['max', col]), 4),
            }
            ser = df[col].dropna()
            if len(ser):
                qs = ser.quantile([0.01, 0.05, 0.9, 0.95, 0.99])
                ns = result['numeric_summary'][col]
                ns.update({'p1': round(float(qs[0.01]), 4), 'p5': round(float(qs[0.05]), 4),
                           'p90': round(float(qs[0.9]), 4), 'p95': round(float(qs[0.95]), 4),
                           'p99': round(float(qs[0.99]), 4),
                           'skewness': round(float(ser.skew()), 4) if len(ser) > 2 else None})
                if ns['median']:
                    ns['mean_vs_median_pct'] = round(
                        (ns['mean'] - ns['median']) / abs(ns['median']) * 100, 2)
                if float(ser.min()) >= 0 and float(ser.sum()) > 0:
                    k = max(1, len(ser) // 10)
                    ns['top10_share'] = round(
                        float(ser.nlargest(k).sum() / ser.sum()), 4)

    cat_cols = df.select_dtypes(include='object').columns.tolist()
    for col in cat_cols[:8]:
        vc = df[col].value_counts().head(10)
        result['categorical_summary'][col] = {
            'unique': int(df[col].nunique()),
            'top10': [{'value': str(k), 'count': int(v)} for k, v in vc.items()],
        }

    return result


_YEAR_ONLY_PAT = r'^\d{4}(?:\.0+)?$'


def _is_year_only(ser) -> bool:
    """整数年份列（2021 / 2021.0）：只表示"哪一年"。"""
    s = ser.dropna().astype(str).str.strip()
    s = s[s != '']
    if s.empty or not s.str.match(_YEAR_ONLY_PAT).all():
        return False
    y = s.str.slice(0, 4).astype(int)
    return bool(((y >= 1800) & (y <= 2100)).all())


def _to_datetime(ser):
    """日期列 → datetime。整数年份列 / YYYYMMDD 整数按文本格式解析：
    pd.to_datetime 直接吃整数会当成纳秒时间戳，2021 变成 1970-01-01 00:00:00.000002021，
    所有年份落进同一个"1970"桶。"""
    import pandas as pd
    if _is_year_only(ser):
        txt = ser.astype(str).str.strip().str.slice(0, 4)
        return pd.to_datetime(txt.where(ser.notna()), format='%Y', errors='coerce')
    if pd.api.types.is_numeric_dtype(ser):
        txt = ser.astype('Int64').astype(str) if (ser.dropna() % 1 == 0).all() \
            else ser.astype(str)
        if txt[ser.notna()].str.match(r'^\d{8}$').all():
            return pd.to_datetime(txt.where(ser.notna()), format='%Y%m%d',
                                  errors='coerce')
        return pd.to_datetime(txt.where(ser.notna()), errors='coerce')
    # dd-mm-yyyy / mm/dd/yyyy 这类 a-b-yyyy 文本：pandas 默认按月在前猜，dd-mm 列会被读成
    # mm-dd（13 号以后直接 NaT）。按整列判定日月顺序（data_timeseries.date_order，
    # 与 data_import.date_format 同规则）后逐值解析
    import os as _os
    sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
    from data_timeseries import _XY_RE, date_order, parse_date
    sample = ser.dropna().astype(str).str.strip()
    sample = sample[sample != ''].head(5000)
    if len(sample) and sample.map(lambda v: bool(_XY_RE.match(v))).mean() >= 0.5:
        order = date_order(sample.tolist())
        return pd.to_datetime(ser.map(lambda v: parse_date(v, order)), errors='coerce')
    return pd.to_datetime(ser, errors='coerce')


def _run_timeseries(df, date_col, value_cols, period=None):
    import pandas as pd

    if date_col not in df.columns:
        _err(f"日期列 '{date_col}' 不存在，可用列: {df.columns.tolist()}")
        return None
    warns = []
    year_only = _is_year_only(df[date_col])
    if period is None:
        period = 'Y' if year_only else 'M'
    elif year_only and period.upper() != 'Y':
        warns.append(f"日期列 '{date_col}' 是整数年份列，只能按年聚合："
                     f'--period {period} 已改为 Y')
        period = 'Y'
    try:
        df = df.copy()
        df['_dt'] = _to_datetime(df[date_col])
        df = df.dropna(subset=['_dt']).sort_values('_dt')
    except Exception as e:
        _err(f'日期解析失败: {e}')
        return None
    if df.empty:
        return {'error': f"日期列 '{date_col}' 没有可解析的日期", 'period': period}

    freq_map = {'D': 'D', 'W': 'W', 'M': 'ME', 'Q': 'QE', 'Y': 'YE'}
    freq = freq_map.get(period.upper(), 'ME')
    # ME/QE/YE 是 pandas ≥2.2 的别名，旧版会抛 ValueError 并被静默吞成空序列
    try:
        pd.tseries.frequencies.to_offset(freq)
    except Exception:
        freq = {'ME': 'M', 'QE': 'Q', 'YE': 'Y'}.get(freq, freq)
    result = {'period': period, 'date_col': date_col, 'series': {}}
    if warns:
        result['warnings'] = warns

    for vcol in value_cols:
        if vcol not in df.columns:
            _err(f"数值列 '{vcol}' 不存在")
            continue
        try:
            grp = df.groupby(pd.Grouper(key='_dt', freq=freq))[vcol].agg(
                ['sum', 'mean', 'count']
            ).dropna()
            if period.upper() == 'Q':
                # strftime 没有季度指令（%q 非法，会原样输出字面 q）
                grp.index = [f'{ts.year}-Q{ts.quarter}' for ts in grp.index]
            else:
                grp.index = grp.index.strftime(
                    '%Y-%m-%d' if period in ('D', 'W') else
                    '%Y-%m'    if period == 'M' else '%Y'
                )
            result['series'][vcol] = {
                'x':              grp.index.tolist(),
                'sum':            [round(v, 4) for v in grp['sum'].tolist()],
                'mean':           [round(v, 4) for v in grp['mean'].tolist()],
                'count':          [int(v)      for v in grp['count'].tolist()],
                'sum_total':      round(float(grp['sum'].sum()), 4),
                'sum_mean':       round(float(grp['sum'].mean()), 4),
                'sum_max':        round(float(grp['sum'].max()), 4),
                'sum_max_period': str(grp['sum'].idxmax()),
                'sum_min':        round(float(grp['sum'].min()), 4),
                'sum_min_period': str(grp['sum'].idxmin()),
            }
        except Exception as e:
            _err(f'时序聚合失败 {vcol}: {e}')

    return result


GROUPBY_SORT_CHOICES = ['sum', 'mean', 'median', 'count', 'group']


def _run_groupby(df, group_col, value_cols, top=None, sort_by='sum'):
    """各组 mean / median / sum / std / count。sort_by：sum（默认，规模 Top N）/
    mean / median（均值型指标、比率列）/ count / group（按组名升序，分档 Q1..Q4 用）。"""
    import pandas as pd
    if group_col not in df.columns:
        _err(f"分组列 '{group_col}' 不存在，可用列: {df.columns.tolist()}")
        return None
    sort_by = sort_by or 'sum'
    result = {'group_col': group_col, 'sort_by': sort_by, 'top': top,
              'groups': {}}
    for vcol in value_cols:
        if vcol not in df.columns:
            _err(f"数值列 '{vcol}' 不存在")
            continue
        try:
            df = df.copy()
            # object 型数值列（千分位金额等）不强转会 agg 失败并静默返回空 groups
            df[vcol] = pd.to_numeric(df[vcol], errors='coerce')
            grp = df.groupby(group_col)[vcol].agg(
                ['mean', 'median', 'sum', 'std', 'count']
            ).round(4)
            n_groups = len(grp)
            if sort_by == 'group':
                grp = grp.sort_index()
            else:
                grp = grp.sort_values(sort_by, ascending=False, kind='mergesort')
            if top:
                grp = grp.head(int(top))
            result['groups'][vcol] = {
                'categories':     grp.index.astype(str).tolist(),
                'mean':           [round(v, 4) for v in grp['mean'].tolist()],
                'median':         [round(v, 4) for v in grp['median'].tolist()],
                'sum':            [round(v, 4) for v in grp['sum'].tolist()],
                'std':            [round(v, 4) for v in grp['std'].tolist()],
                'count':          [int(v)      for v in grp['count'].tolist()],
                'overall_mean':   round(float(df[vcol].mean()), 4),
                'overall_median': round(float(df[vcol].median()), 4),
                'n_groups':       int(n_groups),
            }
        except Exception as e:
            _err(f'分组聚合失败 {vcol}: {e}')

    return result


# 编码 / 证件 / 分类代码类列名（取值是整数但不是可比较的量）：税号、CPV / NACE 行业代码、
# 邮编、电话、SKU 等。只在列取值全为整数时生效，避免误伤 "tax_amount" 之类的指标
_CODE_NAME_RE = __import__('re').compile(
    r'((^|[_\s\-.])(nif|nipc|vat|cnpj|cpf|ssn|cpv|nace|naics|isic|sic|hs|cnae|ateco|'
    r'fips|geoid|ubigeo|zip|zipcode|postal|postcode|phone|tel|mobile|sku|isbn|ean|upc)'
    r'($|[_\s\-.])|code|编码|代码|税号|纳税人|识别号|邮编|电话|手机|身份证|卡号|账号|区号|区划)',
    __import__('re').I)


def _code_like_reason(name, ser):
    """数值列是否是编码 / 标识（不是指标）。返回原因串或 None。规则保守：
    - 取值全为整数，且列名像编码（nif / cpv / code / 编码 / 税号 / 邮编 …）→ code_name
    - 取值全为整数、位数全相同且 ≥9 位、取值数 ≥10（税号、电话、证件号）→ fixed_width_code
    - 只有一个取值 → constant（相关系数无定义）"""
    import pandas as pd
    v = pd.to_numeric(ser, errors='coerce').dropna()
    if v.empty:
        return None
    if v.nunique() <= 1:
        return 'constant'
    if not (v % 1 == 0).all():
        return None
    if _CODE_NAME_RE.search(str(name)):
        return 'code_name'
    digits = v.abs().astype('int64').astype(str).str.len()
    if digits.nunique() == 1 and int(digits.iloc[0]) >= 9 and v.nunique() >= 10:
        return 'fixed_width_code'
    return None


def _run_correlation(df, value_cols=None):
    """value_cols 给了就只用这些列（≥2）；不给时取全部数值列，自动剔除
    id / 年份 / 编码 / 常数列（excluded_cols 列出每列及原因）。"""
    import pandas as pd
    from data_import import is_id_col, is_year_col
    warns = []
    excluded, num_cols = [], []
    if value_cols:
        cols = list(dict.fromkeys(value_cols))
        for c in cols:
            conv = pd.to_numeric(df[c], errors='coerce')
            if conv.notna().sum() < 3:
                excluded.append({'col': c, 'reason': 'not_numeric'})
                continue
            vals = df[c].dropna().head(2000).tolist()
            if (is_id_col(c, vals) or is_year_col(c, vals)
                    or _code_like_reason(c, df[c]) in ('code_name', 'fixed_width_code')):
                warns.append(f"'{c}' 看起来是 id / 年份 / 编码列，按 --value-col 指定保留；"
                             '标识列的相关系数没有业务含义')
            num_cols.append(c)
        df = df.assign(**{c: pd.to_numeric(df[c], errors='coerce') for c in num_cols})
        selection = 'explicit'
    else:
        all_num = df.select_dtypes(include='number').columns.tolist()
        # id / 编号 / 序号列、年份列、编码列（税号、行业代码）不是指标：进了相关矩阵
        # 只会画出无意义的格子，还会把热力图的轴标签挤歪。自动剔除并在输出里说明。
        for c in all_num:
            vals = df[c].dropna().head(2000).tolist()
            if is_id_col(c, vals):
                excluded.append({'col': c, 'reason': 'id_like'})
            elif is_year_col(c, vals):
                excluded.append({'col': c, 'reason': 'year'})
            else:
                why = _code_like_reason(c, df[c])
                if why:
                    excluded.append({'col': c, 'reason': why})
                else:
                    num_cols.append(c)
        selection = 'auto'
    if len(num_cols) < 2:
        return {'error': '数值列不足 2 列，无法计算相关性',
                'selection': selection, 'excluded_cols': excluded}

    corr = df[num_cols].corr().round(4)
    corr_s = df[num_cols].corr(method='spearman').round(4)
    # matrix 为 2D 数组，行对应 y_cats，列对应 x_cats，可直接用于 heatmap chart
    matrix = [[round(float(corr.loc[r, c]), 4) for c in num_cols] for r in num_cols]
    matrix_s = [[round(float(corr_s.loc[r, c]), 4) for c in num_cols]
                for r in num_cols]

    strong, nonlinear = [], []
    for i, row_name in enumerate(num_cols):
        for j, col_name in enumerate(num_cols):
            if i < j:
                v = float(corr.loc[row_name, col_name])
                vs = float(corr_s.loc[row_name, col_name])
                if abs(v) >= 0.5:
                    strong.append({'cols': [row_name, col_name],
                                   'r': round(v, 4), 'spearman': round(vs, 4)})
                # Spearman 明显强于 Pearson → 存在单调非线性关系
                if abs(vs) >= 0.5 and abs(vs) - abs(v) >= 0.15:
                    nonlinear.append({'cols': [row_name, col_name],
                                      'pearson': round(v, 4),
                                      'spearman': round(vs, 4)})
    strong.sort(key=lambda x: abs(x['r']), reverse=True)
    nonlinear.sort(key=lambda x: abs(x['spearman']) - abs(x['pearson']),
                   reverse=True)

    # heatmap_data：只保留下三角（不含对角线），r 预 round 2 位，
    # 直接作为「相关性热力图专用模板」的 series.data（[xIdx, yIdx, r]）
    heatmap_data = []
    for yi in range(1, len(num_cols)):
        for xi in range(yi):
            heatmap_data.append([xi, yi, round(matrix[yi][xi], 2)])

    out = {'columns': num_cols, 'selection': selection, 'matrix': matrix,
           'spearman_matrix': matrix_s,
           'heatmap_data': heatmap_data,
           'excluded_cols': excluded,
           'strong_pairs': strong[:10], 'nonlinear_pairs': nonlinear[:5]}
    if warns:
        out['warnings'] = warns
    return out


def _run_outliers(df, value_cols):
    import pandas as pd
    try:
        from scipy import stats
    except ImportError:
        _err('scipy 未安装，请运行: pip install scipy')
        return {'error': 'scipy 未安装，请运行: pip install scipy'}

    result = {}
    for vcol in value_cols:
        if vcol not in df.columns:
            continue
        # object 型数值列（千分位金额等）直接 zscore 会 TypeError，先强转
        s = pd.to_numeric(df[vcol], errors='coerce').dropna()
        if len(s) < 4:
            continue
        z = stats.zscore(s)
        mask = abs(z) > 3
        outlier_count = int(mask.sum())
        result[vcol] = {
            'total':          len(s),
            'outlier_count':  outlier_count,
            'outlier_pct':    round(outlier_count / len(s) * 100, 2),
            'threshold':      '|z| > 3',
            'outlier_values': s[mask].round(4).tolist()[:20],
        }
    return result


def _run_group_test(df, group_col, value_col, max_groups=10):
    """组间差异显著性：2 组 Welch t（scipy 缺失时正态近似 p），
    >2 组一元 ANOVA F + eta²；同时给最大/最小组的 Cohen's d 效应量。"""
    import pandas as pd
    if group_col not in df.columns or value_col not in df.columns:
        return {'error': f'列不存在: {group_col}/{value_col}'}
    d = df[[group_col, value_col]].copy()
    d[value_col] = pd.to_numeric(d[value_col], errors='coerce')
    d = d.dropna()
    counts = d[group_col].value_counts()
    keep = counts[counts >= 5].index.tolist()[:max_groups]
    if len(keep) < 2:
        return {'error': '有效分组不足（每组 ≥5 条、至少 2 组）'}
    groups = {str(g): d.loc[d[group_col] == g, value_col].tolist() for g in keep}
    stats_out = sorted(
        ({'group': g, 'n': len(v), 'mean': round(sum(v) / len(v), 4),
          'median': round(sorted(v)[len(v) // 2], 4)}
         for g, v in groups.items()),
        key=lambda x: -x['mean'])

    def _var(v):
        m = sum(v) / len(v)
        return sum((x - m) ** 2 for x in v) / max(len(v) - 1, 1)

    top, bot = stats_out[0], stats_out[-1]
    va, vb = groups[top['group']], groups[bot['group']]
    var_a, var_b = _var(va), _var(vb)
    pooled = math.sqrt(((len(va) - 1) * var_a + (len(vb) - 1) * var_b)
                       / max(len(va) + len(vb) - 2, 1))
    cohens_d = (top['mean'] - bot['mean']) / pooled if pooled > 0 else 0.0

    result = {'group_col': group_col, 'value_col': value_col,
              'groups': stats_out,
              'extreme_pair': {'high': top['group'], 'low': bot['group'],
                               'cohens_d': round(cohens_d, 3)}}
    if len(keep) == 2:
        se = math.sqrt(var_a / len(va) + var_b / len(vb))
        t = (top['mean'] - bot['mean']) / se if se > 0 else 0.0
        try:
            from scipy import stats as _st
            p = float(_st.ttest_ind(va, vb, equal_var=False).pvalue)
            p_method = 'welch_t'
        except ImportError:
            p = 2 * _norm_sf(abs(t))
            p_method = 'normal_approx'
        result['test'] = {'method': 'welch_t', 't': round(t, 3),
                          'p_value': round(p, 6), 'p_method': p_method}
    else:
        all_vals = [x for v in groups.values() for x in v]
        grand = sum(all_vals) / len(all_vals)
        ss_between = sum(len(v) * (sum(v) / len(v) - grand) ** 2
                         for v in groups.values())
        ss_within = sum((x - sum(v) / len(v)) ** 2
                        for v in groups.values() for x in v)
        df_b, df_w = len(keep) - 1, len(all_vals) - len(keep)
        f = (ss_between / df_b) / (ss_within / df_w) if ss_within > 0 else 0.0
        eta2 = ss_between / (ss_between + ss_within) \
            if (ss_between + ss_within) > 0 else 0.0
        try:
            from scipy import stats as _st
            p = float(_st.f.sf(f, df_b, df_w))
            p_method = 'f_dist'
        except ImportError:
            p, p_method = None, 'unavailable_without_scipy'
        result['test'] = {'method': 'anova_f', 'f': round(f, 3),
                          'df': [df_b, df_w], 'eta_squared': round(eta2, 4),
                          'p_value': round(p, 6) if p is not None else None,
                          'p_method': p_method}
    _add_robust_tests(result, groups, va, vb, top['group'], bot['group'])
    return result


def _add_robust_tests(result, groups, va, vb, hi, lo):
    """按指标形态补充更合适的检验，写 recommended_test 指明报告该引用哪一个：
    二值（0/1）→ 两比例 z（2 组）/ 卡方（>2 组）；偏态（|偏度| ≥ 1）→ Mann-Whitney（2 组）/
    Kruskal-Wallis（>2 组）；其余沿用 Welch t / ANOVA。最高 vs 最低组差值附 bootstrap 95% 区间。"""
    from stats_util import (two_prop_z, mann_whitney, kruskal, chi2_sf,
                            bootstrap_ci, skewness, is_binary, median)
    all_vals = [x for v in groups.values() for x in v]
    skew = skewness(all_vals)
    result['shape'] = {'skewness': round(skew, 3), 'binary': is_binary(all_vals)}
    if is_binary(all_vals):
        if len(groups) == 2:
            r = two_prop_z(sum(va), len(va), sum(vb), len(vb))
            if r:
                result['test_proportion'] = {
                    'method': 'two_proportion_z', 'rate_high': round(r['p1'], 4),
                    'rate_low': round(r['p2'], 4), 'diff_pp': round(r['diff'] * 100, 2),
                    'ci95_pp': [round(c * 100, 2) for c in r['ci95']],
                    'z': round(r['z'], 3), 'p_value': r['p'],
                    'cohens_h': round(r['cohens_h'], 3)}
        else:
            tot_n = len(all_vals)
            tot_x = sum(all_vals)
            chi = 0.0
            for v in groups.values():
                for obs, share in ((sum(v), tot_x / tot_n),
                                   (len(v) - sum(v), 1 - tot_x / tot_n)):
                    e = len(v) * share
                    if e > 0:
                        chi += (obs - e) ** 2 / e
            result['test_proportion'] = {
                'method': 'chi_square', 'chi2': round(chi, 3),
                'df': len(groups) - 1, 'p_value': chi2_sf(chi, len(groups) - 1),
                'rates': {g: round(sum(v) / len(v), 4) for g, v in groups.items()}}
        result['recommended_test'] = 'test_proportion'
        return
    if abs(skew) >= 1:
        if len(groups) == 2:
            r = mann_whitney(va, vb)
            if r:
                result['test_rank'] = {
                    'method': 'mann_whitney_u', 'u': round(r['u'], 2),
                    'z': round(r['z'], 3), 'p_value': r['p'],
                    'rank_biserial': round(r['rank_biserial'], 4)}
        else:
            r = kruskal(list(groups.values()))
            if r:
                result['test_rank'] = {
                    'method': 'kruskal_wallis', 'h': round(r['h'], 3),
                    'df': r['df'], 'p_value': r['p'],
                    'epsilon_sq': round(r['epsilon_sq'], 4)}
        ci = bootstrap_ci(lambda a, b: median(a) - median(b), [va, vb])
        result['extreme_pair']['median_diff'] = round(median(va) - median(vb), 4)
        result['extreme_pair']['median_diff_ci95'] = (
            [round(ci[0], 4), round(ci[1], 4)] if ci else None)
        result['recommended_test'] = 'test_rank'
        result['note'] = ('指标偏态（|偏度| ≥ 1），均值受极端值影响大，'
                          '报告引用 test_rank 与中位数差')
    else:
        ci = bootstrap_ci(lambda a, b: sum(a) / len(a) - sum(b) / len(b), [va, vb])
        result['extreme_pair']['mean_diff_ci95'] = (
            [round(ci[0], 4), round(ci[1], 4)] if ci else None)
        result['recommended_test'] = 'test'


def _ks_p_value(d_stat, n1, n2):
    """两样本 KS 渐近 p 值（Kolmogorov 分布级数近似）。"""
    n_eff = n1 * n2 / (n1 + n2)
    lam = (math.sqrt(n_eff) + 0.12 + 0.11 / math.sqrt(n_eff)) * d_stat
    if lam <= 0:
        return 1.0
    s = 0.0
    for j in range(1, 101):
        s += (-1) ** (j - 1) * math.exp(-2 * j * j * lam * lam)
    return max(0.0, min(1.0, 2 * s))


def _run_ks(df, value_col, group_col=None, date_col=None):
    """两样本 KS 分布对比：group_col 给定 → 样本量最大的两组；
    否则 date_col 给定 → 按时间排序前半 vs 后半（分布漂移检测）。"""
    import pandas as pd
    if value_col not in df.columns:
        return {'error': f'列不存在: {value_col}'}
    d = df.copy()
    d[value_col] = pd.to_numeric(d[value_col], errors='coerce')
    if group_col and group_col not in d.columns:
        # 不能落进下面的 else——那会报"需要 --group-col"，用户明明传了、只是列名不对
        return {'error': f"分组列 '{group_col}' 不存在，可用列: {d.columns.tolist()}"}
    if group_col:
        counts = d.dropna(subset=[value_col])[group_col].value_counts()
        if len(counts) < 2:
            return {'error': '分组不足 2 个'}
        ga, gb = counts.index[0], counts.index[1]
        a = d.loc[d[group_col] == ga, value_col].dropna().tolist()
        b = d.loc[d[group_col] == gb, value_col].dropna().tolist()
        labels = [str(ga), str(gb)]
        basis = f'group:{group_col}'
    elif date_col and date_col in d.columns:
        d['_dt'] = _to_datetime(d[date_col])
        d = d.dropna(subset=['_dt', value_col]).sort_values('_dt')
        vals = d[value_col].tolist()
        mid = len(vals) // 2
        a, b = vals[:mid], vals[mid:]
        labels = ['前半段', '后半段']
        basis = f'time_split:{date_col}'
    else:
        return {'error': '--ks 需要 --group-col 或 --date-col'}
    if len(a) < 10 or len(b) < 10:
        return {'error': '两样本各需 ≥10 条'}

    sa, sb = sorted(a), sorted(b)
    all_v = sorted(set(sa) | set(sb))
    import bisect
    d_stat = 0.0
    for v in all_v:
        fa = bisect.bisect_right(sa, v) / len(sa)
        fb = bisect.bisect_right(sb, v) / len(sb)
        d_stat = max(d_stat, abs(fa - fb))
    p = _ks_p_value(d_stat, len(a), len(b))
    med_a, med_b = sa[len(sa) // 2], sb[len(sb) // 2]
    return {
        'value_col': value_col, 'basis': basis, 'samples': labels,
        'n': [len(a), len(b)],
        'ks_d': round(d_stat, 4),
        'p_value': round(p, 6),
        'significant': p < 0.05,
        'median': [round(med_a, 4), round(med_b, 4)],
        'median_shift_pct': (round((med_b - med_a) / abs(med_a) * 100, 2)
                             if med_a != 0 else None),
        'mean': [round(sum(a) / len(a), 4), round(sum(b) / len(b), 4)],
    }


def _run_crosstab(df, dim_a, dim_b, value_col=None, max_cats=15):
    """双维交叉表卡方检验 + 调整标准化残差，找显著偏离期望的格子。
    value_col 给定时按金额加权（对"数量结构"以外的钱口径慎用）。"""
    import pandas as pd
    for c in (dim_a, dim_b):
        if c not in df.columns:
            return {'error': f'列不存在: {c}'}
    d = df.copy()
    top_a = d[dim_a].value_counts().index.tolist()[:max_cats]
    top_b = d[dim_b].value_counts().index.tolist()[:max_cats]
    d = d[d[dim_a].isin(top_a) & d[dim_b].isin(top_b)]
    if value_col and value_col in d.columns:
        d[value_col] = pd.to_numeric(d[value_col], errors='coerce')
        pivot = d.pivot_table(index=dim_a, columns=dim_b, values=value_col,
                              aggfunc='sum', fill_value=0)
    else:
        pivot = pd.crosstab(d[dim_a], d[dim_b])
    if pivot.shape[0] < 2 or pivot.shape[1] < 2:
        return {'error': '交叉表维度不足 2×2'}
    obs = pivot.to_numpy(dtype=float)
    total = obs.sum()
    if total <= 0:
        return {'error': '交叉表为空'}
    row_sum = obs.sum(axis=1, keepdims=True)
    col_sum = obs.sum(axis=0, keepdims=True)
    expected = row_sum @ col_sum / total
    chi2 = float(((obs - expected) ** 2 / (expected + 1e-12)).sum())
    dof = (obs.shape[0] - 1) * (obs.shape[1] - 1)
    try:
        from scipy import stats as _st
        p = float(_st.chi2.sf(chi2, dof))
        p_method = 'chi2'
    except ImportError:
        # Wilson–Hilferty 正态近似
        x = chi2 / dof
        z = ((x ** (1 / 3)) - (1 - 2 / (9 * dof))) / math.sqrt(2 / (9 * dof))
        p = _norm_sf(z)
        p_method = 'wilson_hilferty_approx'
    # 调整标准化残差
    rp = row_sum / total
    cp = col_sum / total
    denom = (expected * (1 - rp) * (1 - cp)) ** 0.5
    resid = (obs - expected) / (denom + 1e-12)
    cells = []
    rows = pivot.index.astype(str).tolist()
    cols = pivot.columns.astype(str).tolist()
    for i in range(obs.shape[0]):
        for j in range(obs.shape[1]):
            if abs(resid[i][j]) >= 2:
                cells.append({
                    dim_a: rows[i], dim_b: cols[j],
                    'observed': round(float(obs[i][j]), 4),
                    'expected': round(float(expected[i][j]), 4),
                    'adj_residual': round(float(resid[i][j]), 2),
                })
    cells.sort(key=lambda c: -abs(c['adj_residual']))
    return {
        'dim_a': dim_a, 'dim_b': dim_b,
        'value_col': value_col,
        'chi2': round(chi2, 2), 'dof': dof,
        'p_value': round(p, 6), 'p_method': p_method,
        'significant': p < 0.05,
        'rows': rows, 'cols': cols,
        'matrix': [[round(float(v), 4) for v in row] for row in obs],
        'significant_cells': cells[:10],
    }


def _run_row_share(df, value_cols, label_col=None, bins=4, share_out=None,
                   src_file=None, out_path=None):
    """截面宽表（一行 = 实体，每列 = 一个类别的计数 / 金额）→ 行构成占比表。

    每行除以行合计得各列占比（%），加行合计与按行合计等频分档的「规模档」列，
    落盘 CSV（share_csv），供 S3（--cluster / --correlation 用占比口径）和
    S4（--groupby --group-col 规模档）直接在上面跑。JSON 里另给：
      overall_share  全表合并构成（列合计 / 总合计）
      bins[]         每档实体数、合计范围、合并构成（pooled_share）与行占比均值（mean_row_share）
      bin_contrast[] 最小档 vs 最大档合并构成之差（pp，按 |差| 降序）——"规模大的实体构成有何不同"
    """
    import os
    import pandas as pd
    from data_import import is_id_col, is_year_col
    excluded = []
    if label_col is None:
        obj = [c for c in df.columns if not pd.api.types.is_numeric_dtype(df[c])]
        label_col = obj[0] if obj else None
    if value_cols:
        cols = [c for c in dict.fromkeys(value_cols) if c != label_col]
    else:
        cols = []
        for c in df.select_dtypes(include='number').columns:
            if c == label_col:
                continue
            vals = df[c].dropna().head(2000).tolist()
            if is_id_col(c, vals):
                excluded.append({'col': c, 'reason': 'id_like'})
            elif is_year_col(c, vals):
                excluded.append({'col': c, 'reason': 'year'})
            elif _code_like_reason(c, df[c]) in ('code_name', 'fixed_width_code'):
                excluded.append({'col': c, 'reason': 'code_like'})
            else:
                cols.append(c)
    if label_col is None:
        ids = [e['col'] for e in excluded if e['reason'] == 'id_like']
        label_col = ids[0] if ids else None
    if len(cols) < 2:
        return {'error': '构成占比需要 ≥2 个类别列（--value-col 可重复指定）',
                'excluded_cols': excluded}
    X = df[cols].apply(lambda s: pd.to_numeric(s, errors='coerce'))
    warns = []
    n_na = int(X.isna().sum().sum())
    if n_na:
        warns.append(f'{n_na} 个空 / 非数值格按 0 计入行合计')
    X = X.fillna(0.0)
    if (X < 0).any().any():
        return {'error': '类别列含负值，构成占比无意义（只适用于非负的计数 / 金额）',
                'negative_cols': [c for c in cols if (X[c] < 0).any()]}
    total = X.sum(axis=1)
    n_zero = int((total <= 0).sum())
    if n_zero:
        warns.append(f'{n_zero} 行合计为 0，占比为空，不参与分档')
    share = X.div(total.where(total > 0), axis=0) * 100
    share_cols = [f'{c}_占比' for c in cols]
    labels = (df[label_col].astype(str) if label_col
              else pd.Series([str(i) for i in range(len(df))], index=df.index))
    out = pd.DataFrame({(label_col or '行号'): labels.values})
    out['合计'] = total.values
    bin_col = '规模档'
    bins = int(bins or 0)
    valid = total > 0
    n_valid = int(valid.sum())
    if bins >= 2 and n_valid < bins * 2:
        warns.append(f'有效实体 {n_valid} 个，不足以分 {bins} 档（每档 ≥2），未分档')
        bins = 0
    if bins >= 2:
        # 等频分档：按合计排名（同值按行序）切 bins 份，Q1 = 合计最小
        rk = total[valid].rank(method='first')
        idx = ((rk - 1) * bins // n_valid).astype(int) + 1
        tier = pd.Series([None] * len(df), index=df.index, dtype=object)
        tier[valid] = [f'Q{i}' for i in idx]
        out[bin_col] = tier.values
    for c, sc in zip(cols, share_cols):
        out[sc] = share[c].round(4).values
    if not share_out:
        # 占比表与 JSON 同名同目录（--out ./analysis/crime_share.json → crime_share.csv）；
        # 不给 --out 时 ./analysis/<数据文件名>.row_share.csv
        if out_path and not out_path.lower().endswith('.csv'):
            share_out = os.path.splitext(out_path)[0] + '.csv'
        else:
            stem = os.path.splitext(os.path.basename(src_file or 'data'))[0]
            share_out = os.path.join('analysis', f'{stem}.row_share.csv')
    d = os.path.dirname(share_out)
    if d:
        os.makedirs(d, exist_ok=True)
    out.to_csv(share_out, index=False, encoding='utf-8')

    grand = float(total[valid].sum())
    col_sum = X[valid].sum()
    overall = {c: round(float(col_sum[c]) / grand * 100, 4) if grand else None
               for c in cols}
    result = {
        'share_csv': share_out, 'label_col': label_col or '行号',
        'value_cols': cols, 'share_cols': share_cols, 'excluded_cols': excluded,
        'total_col': '合计', 'bin_col': bin_col if bins >= 2 else None,
        'share_unit': '%（每行各列占比之和 = 100）',
        'n_rows': int(len(df)), 'n_zero_total': n_zero,
        'grand_total': round(grand, 4),
        'overall_share': overall,
    }
    if bins >= 2:
        tiers = []
        for i in range(1, bins + 1):
            m = (out[bin_col] == f'Q{i}').values
            t = total[m]
            cs = X[m].sum()
            ts = float(t.sum())
            tiers.append({
                'bin': f'Q{i}', 'n': int(m.sum()),
                'total_min': round(float(t.min()), 4),
                'total_max': round(float(t.max()), 4),
                'total_sum': round(ts, 4),
                'total_share_of_all': round(ts / grand * 100, 4) if grand else None,
                'pooled_share': {c: round(float(cs[c]) / ts * 100, 4) if ts else None
                                 for c in cols},
                'mean_row_share': {c: round(float(share[c][m].mean()), 4)
                                   for c in cols},
            })
        lo, hi = tiers[0]['pooled_share'], tiers[-1]['pooled_share']
        contrast = [{'col': c, f'Q1_pct': lo[c], f'Q{bins}_pct': hi[c],
                     'diff_pp': round(hi[c] - lo[c], 4)}
                    for c in cols if lo[c] is not None and hi[c] is not None]
        contrast.sort(key=lambda x: -abs(x['diff_pp']))
        result['bins'] = tiers
        result['bin_rule'] = (f'按行合计等频分 {bins} 档（同值按行序），Q1 = 合计最小，'
                              f'Q{bins} = 最大；每档 pooled_share = 档内各列合计 / 档内总合计，'
                              'mean_row_share = 档内各实体占比的简单平均')
        result['bin_contrast'] = contrast
    vc = ' '.join(f'--value-col "{c}"' for c in share_cols)
    lab = label_col or '行号'
    result['next_commands'] = {
        'S3_cluster': f'python3 <Base directory>/templates/algorithms/data_analyze.py "{share_out}" '
                      f'--cluster {vc} --label-col "{lab}" --k 3',
        'S3_correlation': f'python3 <Base directory>/templates/algorithms/data_analyze.py "{share_out}" '
                          f'--correlation {vc}',
    }
    if bins >= 2:
        result['next_commands']['S4_groupby'] = (
            f'python3 <Base directory>/templates/algorithms/data_analyze.py "{share_out}" '
            f'--groupby --group-col {bin_col} {vc} --sort group')
    if warns:
        result['warnings'] = warns
    return result


def _run_distribution(df, value_cols):
    import numpy as np
    import pandas as pd
    result = {}
    for vcol in value_cols:
        if vcol not in df.columns:
            continue
        # object 型数值列直接进 histogram 会 TypeError，先强转
        s = pd.to_numeric(df[vcol], errors='coerce').dropna()
        if len(s) < 5:
            continue
        counts, bin_edges = np.histogram(s, bins=20)
        result[vcol] = {
            'quantiles': {
                'p10': round(float(np.percentile(s, 10)), 4),
                'p25': round(float(np.percentile(s, 25)), 4),
                'p50': round(float(np.percentile(s, 50)), 4),
                'p75': round(float(np.percentile(s, 75)), 4),
                'p90': round(float(np.percentile(s, 90)), 4),
                'p99': round(float(np.percentile(s, 99)), 4),
            },
            'histogram': {
                'counts':     counts.tolist(),
                'bin_edges':  [round(v, 4) for v in bin_edges.tolist()],
                'bin_labels': [f'{round(bin_edges[i], 2)}-{round(bin_edges[i+1], 2)}'
                               for i in range(len(counts))],
            },
        }
    return result


# ─── 高级分析（numpy 自实现；t-SNE 可选 scikit-learn） ────────────────────────
# data-analysis 的「护城河」方法：KDE 密度估计、KMeans 聚类、PCA / t-SNE 降维、
# 季节性分解、DBSCAN 密度聚类。
# 均以 numpy 自实现为主，不强依赖 scikit-learn；t-SNE 优先用 sklearn，缺失时回退 PCA。
# 这些函数可在自定义脚本中直接导入（需 numpy；CLI 内部亦复用）。

def _require_numpy():
    try:
        import numpy as np
        return np
    except ImportError:
        _err('numpy 未安装，请运行: pip install numpy')
        return None


def _standardize(np, X):
    """逐列 z-score 标准化，返回 (Z, mean, std)；std=0 的列置 1 避免除零。"""
    mu = X.mean(axis=0)
    sd = X.std(axis=0)
    sd = np.where(sd == 0, 1.0, sd)
    return (X - mu) / sd, mu, sd


def _round_list(np, arr, ndigits=4):
    """numpy 数组 → 四舍五入的 Python list，NaN/Inf → None（保证 JSON 合法）。"""
    out = []
    for v in np.asarray(arr).ravel().tolist():
        out.append(round(float(v), ndigits) if v is not None and math.isfinite(v) else None)
    return out


def kde_1d(values, n_points=128, bandwidth=None, max_n=5000):
    """一维高斯核密度估计（Silverman 经验带宽）。返回密度曲线网格与峰值位置。"""
    np = _require_numpy()
    if np is None:
        return None
    x = np.asarray([v for v in values if v is not None], dtype=float)
    x = x[np.isfinite(x)]
    if x.size < 5:
        return None
    if x.size > max_n:
        x = np.random.default_rng(42).choice(x, size=max_n, replace=False)
    n = x.size
    std = float(x.std(ddof=1)) if n > 1 else 0.0
    q75, q25 = np.percentile(x, [75, 25])
    iqr = float(q75 - q25)
    sigma = min(std, iqr / 1.349) if iqr > 0 and std > 0 else (std or 1.0)
    bw = bandwidth or 0.9 * sigma * n ** (-0.2)  # Silverman's rule of thumb
    if not bw or bw <= 0:
        bw = 1.0
    lo, hi = float(x.min()), float(x.max())
    if lo == hi:
        lo, hi = lo - 1.0, hi + 1.0
    grid = np.linspace(lo, hi, n_points)
    u = (grid[:, None] - x[None, :]) / bw
    dens = np.exp(-0.5 * u * u).sum(axis=1) / (n * bw * math.sqrt(2 * math.pi))
    peak = int(np.argmax(dens))
    return {
        'n': n,
        'bandwidth': round(float(bw), 6),
        'x': _round_list(np, grid),
        'density': _round_list(np, dens, 6),
        'peak_x': round(float(grid[peak]), 4),
        'mean': round(float(x.mean()), 4),
        'median': round(float(np.median(x)), 4),
    }


def silhouette_score(Z, labels, max_n=1000, seed=42):
    """平均轮廓系数（[-1,1]，越高聚类越分离）。n 较大时抽样以控 O(n²)。"""
    np = _require_numpy()
    if np is None:
        return None
    Z = np.asarray(Z, dtype=float)
    labels = np.asarray(labels)
    uniq = np.unique(labels)
    if len(uniq) < 2:
        return None
    n = Z.shape[0]
    if n > max_n:
        sel = np.random.default_rng(seed).choice(n, size=max_n, replace=False)
        Z, labels, n = Z[sel], labels[sel], max_n
    D = np.sqrt(((Z[:, None, :] - Z[None, :, :]) ** 2).sum(axis=2))
    sil = np.zeros(n)
    for i in range(n):
        same = labels == labels[i]
        same[i] = False
        if same.sum() == 0:
            continue
        a = D[i, same].mean()
        b = np.inf
        for lab in uniq:
            if lab == labels[i]:
                continue
            other = labels == lab
            if other.any():
                b = min(b, D[i, other].mean())
        sil[i] = (b - a) / max(a, b) if max(a, b) > 0 else 0.0
    return float(sil.mean())


def kmeans(X, k=3, max_iter=100, seed=42, standardize=True):
    """KMeans 聚类（k-means++ 初始化 + Lloyd 迭代）。返回标签、簇心、惯性、轮廓系数。"""
    np = _require_numpy()
    if np is None:
        return None
    X = np.asarray(X, dtype=float)
    if X.ndim == 1:
        X = X.reshape(-1, 1)
    n = X.shape[0]
    if n < k or k < 2:
        return None
    Z, mu, sd = (_standardize(np, X) if standardize else (X, None, None))
    rng = np.random.default_rng(seed)
    centers = [Z[rng.integers(n)]]
    for _ in range(1, k):  # k-means++
        d2 = np.min([np.sum((Z - c) ** 2, axis=1) for c in centers], axis=0)
        total = d2.sum()
        idx = rng.choice(n, p=d2 / total) if total > 0 else rng.integers(n)
        centers.append(Z[idx])
    C = np.array(centers)
    labels = np.full(n, -1)
    for it in range(max_iter):
        dists = np.sqrt(((Z[:, None, :] - C[None, :, :]) ** 2).sum(axis=2))
        new_labels = dists.argmin(axis=1)
        if it > 0 and np.array_equal(new_labels, labels):
            labels = new_labels
            break
        labels = new_labels
        for j in range(k):
            pts = Z[labels == j]
            if len(pts) > 0:
                C[j] = pts.mean(axis=0)
    inertia = float(((Z - C[labels]) ** 2).sum())
    centers_orig = (C * sd + mu) if standardize else C
    sil = silhouette_score(Z, labels)
    return {
        'k': k,
        'labels': labels.tolist(),
        'centers': [_round_list(np, row) for row in centers_orig],
        'cluster_sizes': [int((labels == j).sum()) for j in range(k)],
        'inertia': round(inertia, 4),
        'silhouette': round(sil, 4) if sil is not None else None,
        'standardized': standardize,
    }


def pca(X, n_components=2, standardize=True):
    """主成分分析（SVD）。返回投影坐标、各主成分方差解释率（碎石图）与载荷。"""
    np = _require_numpy()
    if np is None:
        return None
    X = np.asarray(X, dtype=float)
    if X.ndim == 1:
        X = X.reshape(-1, 1)
    n, d = X.shape
    comps = max(1, min(n_components, d, n))
    Z = (_standardize(np, X)[0] if standardize else X - X.mean(axis=0))
    U, S, Vt = np.linalg.svd(Z, full_matrices=False)
    var = (S ** 2) / max(n - 1, 1)
    ratio = var / var.sum() if var.sum() > 0 else var
    proj = U[:, :comps] * S[:comps]
    return {
        'n_components': comps,
        'explained_variance_ratio': _round_list(np, ratio[:comps]),
        'cumulative_ratio': _round_list(np, np.cumsum(ratio)[:comps]),
        'scree_ratio': _round_list(np, ratio),
        'projection': [_round_list(np, row) for row in proj],
        'loadings': [_round_list(np, row) for row in Vt[:comps]],
        'standardized': standardize,
    }


def tsne_embed(X, dims=2, perplexity=None, seed=42, standardize=True):
    """t-SNE 非线性降维（优先 scikit-learn；缺失时回退 PCA）。返回 2D 嵌入坐标。"""
    np = _require_numpy()
    if np is None:
        return None
    X = np.asarray(X, dtype=float)
    if X.ndim == 1:
        X = X.reshape(-1, 1)
    n = X.shape[0]
    if n < 5:
        return None
    Z = (_standardize(np, X)[0] if standardize else X)
    method = 'tsne'
    try:
        from sklearn.manifold import TSNE
        perp = perplexity or min(30, max(5, (n - 1) // 3))
        perp = float(min(perp, max(2, (n - 1) / 3)))
        coords = TSNE(n_components=dims, perplexity=perp, init='pca',
                      learning_rate='auto', random_state=seed).fit_transform(Z)
    except Exception:
        method = 'pca_fallback'
        p = pca(Z, n_components=dims, standardize=False)
        if p is None:
            return None
        coords = np.asarray(p['projection'], dtype=float)
    return {
        'method': method,
        'dims': dims,
        'n': int(n),
        'coords': [_round_list(np, row) for row in coords],
    }


def dbscan(X, eps=0.5, min_samples=5, standardize=True, max_n=3000):
    """DBSCAN 密度聚类（标准化空间内 eps 邻域）。标签 -1 为噪声点。"""
    np = _require_numpy()
    if np is None:
        return None
    X = np.asarray(X, dtype=float)
    if X.ndim == 1:
        X = X.reshape(-1, 1)
    n = X.shape[0]
    if n < min_samples or n > max_n:
        if n > max_n:
            _err(f'dbscan: 样本 {n} 超过 {max_n}，请先 --sample 抽样')
        return None
    Z = (_standardize(np, X)[0] if standardize else X)
    D = np.sqrt(((Z[:, None, :] - Z[None, :, :]) ** 2).sum(axis=2))
    neighbors = [np.where(D[i] <= eps)[0] for i in range(n)]
    labels = np.full(n, -1)
    cluster = 0
    visited = np.zeros(n, dtype=bool)
    for i in range(n):
        if visited[i]:
            continue
        visited[i] = True
        if len(neighbors[i]) < min_samples:
            continue  # 暂标噪声，后续可能被吸入边界
        labels[i] = cluster
        seeds = list(neighbors[i])
        idx = 0
        while idx < len(seeds):
            j = seeds[idx]
            idx += 1
            if labels[j] == -1:
                labels[j] = cluster
            if not visited[j]:
                visited[j] = True
                if len(neighbors[j]) >= min_samples:
                    seeds.extend(neighbors[j].tolist())
        cluster += 1
    return {
        'eps': eps,
        'min_samples': min_samples,
        'n_clusters': int(cluster),
        'n_noise': int((labels == -1).sum()),
        'labels': labels.tolist(),
        'cluster_sizes': [int((labels == c).sum()) for c in range(cluster)],
        'standardized': standardize,
    }


def seasonal_decompose(values, period, model='additive'):
    """经典加法/乘法季节性分解（居中移动平均求趋势 + 相位均值求季节）。
    返回 trend / seasonal / residual 序列与季节性强度。"""
    np = _require_numpy()
    if np is None:
        return None
    y = np.asarray([v for v in values if v is not None], dtype=float)
    y = y[np.isfinite(y)]
    n = y.size
    period = int(period)
    if period < 2 or n < 2 * period:
        return None
    trend = np.full(n, np.nan)
    half = period // 2
    if period % 2 == 0:  # 偶数周期：2×period 居中移动平均
        w = np.ones(period + 1)
        w[0] = w[-1] = 0.5
        w /= period
        for i in range(half, n - half):
            trend[i] = np.dot(w, y[i - half:i + half + 1])
    else:
        for i in range(half, n - half):
            trend[i] = y[i - half:i + half + 1].mean()
    detr = (y - trend) if model == 'additive' else (y / trend)
    seasonal_idx = np.zeros(period)
    for ph in range(period):
        vals = detr[ph::period]
        vals = vals[np.isfinite(vals)]
        seasonal_idx[ph] = vals.mean() if vals.size else (0.0 if model == 'additive' else 1.0)
    if model == 'additive':
        seasonal_idx -= seasonal_idx.mean()
    else:
        seasonal_idx /= (seasonal_idx.mean() or 1.0)
    seasonal = seasonal_idx[np.arange(n) % period]
    resid = (y - trend - seasonal) if model == 'additive' else (y / (trend * seasonal))
    var_detr = np.nanvar(detr)
    var_resid = np.nanvar(resid)
    strength = float(max(0.0, 1 - var_resid / var_detr)) if var_detr > 0 else 0.0
    return {
        'model': model,
        'period': period,
        'n': n,
        'observed': _round_list(np, y),
        'trend': _round_list(np, trend),
        'seasonal': _round_list(np, seasonal),
        'residual': _round_list(np, resid),
        'seasonal_index': _round_list(np, seasonal_idx),
        'seasonal_strength': round(strength, 4),
    }


# ─── 高级分析 CLI 包装（从 DataFrame 取列并调用上面的函数） ────────────────────

def _numeric_matrix(df, cols, exclude=None):
    """从 df 取若干列转为数值矩阵，丢弃含空/非数值的行。
    返回 (X, used_cols, keep_idx)；keep_idx 为保留行在原 df 中的行号（用于对齐名称列）。
    cols 为空时取全部数值列，但 exclude（如 --label-col 的数值型 id）不算特征。"""
    import pandas as pd
    import numpy as np
    use = [c for c in (cols or []) if c in df.columns]
    if not use:
        skip = {c for c in (exclude or []) if c}
        use = [c for c in df.select_dtypes(include='number').columns.tolist()
               if c not in skip]
    if not use:
        return None, [], None
    sub = df[use].apply(lambda s: pd.to_numeric(s, errors='coerce'))
    arr = sub.to_numpy(dtype=float)
    mask = np.all(np.isfinite(arr), axis=1)
    return arr[mask], use, np.where(mask)[0]


def _point_names(df, keep, label_col, tooltip_cols=None):
    """按 X 行顺序组装每个点的 name：label_col 为主名，再把 tooltip_cols 的值拼到后面。
    例如 label=门店59、tooltip_cols=[销量] → "门店59 · 销量 85"。
    这样 tooltip 只用稳定的 {b} 即可显示「名称 + 关键数值」，无需 {@[n]}（inline 数据不认）。"""
    if keep is None:
        return None
    label = df[label_col].tolist() if (label_col and label_col in df.columns) else None
    tcols = [c for c in (tooltip_cols or []) if c in df.columns]
    if label is None and not tcols:
        return None
    tvals = {c: df[c].tolist() for c in tcols}
    out = []
    for r in keep.tolist():
        head = str(label[r]) if label is not None else ''
        extras = [f'{c} {tvals[c][r]}' for c in tcols]
        name = head
        if extras:
            name = (head + ' · ' if head else '') + ' · '.join(extras)
        out.append(name)
    return out


def _build_points(np, coords2d, clusters, names):
    """组装散点 points：每点 {name?, cluster, value:[x, y]}。
    tooltip 用 {a}=簇名、{b}=name（已含关键数值）；禁用 {@[n]}/{c}。"""
    pts = []
    for j in range(len(coords2d)):
        item = {'value': [round(float(coords2d[j][0]), 4), round(float(coords2d[j][1]), 4)],
                'cluster': int(clusters[j]) if clusters is not None else 0}
        if names is not None and names[j]:
            item['name'] = names[j]
        pts.append(item)
    return pts


_CLUSTER_NAMING_NOTE = ('簇名只能按参与聚类的特征起；按总量等未参与聚类的指标命名前，'
                        '先比较各簇该指标的均值（见 profile[].other_means）')


def _cluster_profile(np, X, labels, used_cols, df=None, keep=None,
                     other_cols=None, cluster_ids=None):
    """每簇画像：原尺度均值、相对全体均值的倍数、最突出的 1–2 个特征、建议簇名。

    X 为原尺度特征矩阵（n×d），labels 与 X 行对齐；cluster_ids 缺省取 labels 里
    的非负值（DBSCAN 的 -1 噪声不进画像）。other_cols 是未参与聚类的数值列
    （--tooltip-col、以及 df 里其余数值列），按簇算均值放进 other_means——
    报告作者想按"总量"命名簇时先看这里，别凭簇心高低猜。
    "偏离最大"按 σ 单位排（簇均值 − 全体均值）/ 全体标准差——与聚类所用的标准化空间
    一致；若按倍数排，均值接近 0 的小计数特征（INTIMIDATION 1.5 → 5）会以 ×3 抢走
    簇名，而真正拉开簇的大特征只有 ×2。文本仍显示倍数（×1.6），vs_overall_sigma 给 σ 值。
    命名规则：所有特征都 ≥1.3 倍 → 整体偏高型；都 ≤0.7 倍 → 整体偏低型；
    最大偏离不到 0.25σ → 接近全体均值型；否则取偏离最大的特征，如 "<特征名> 偏高型"。"""
    X = np.asarray(X, dtype=float)
    labels = np.asarray(labels)
    n = X.shape[0]
    if cluster_ids is None:
        cluster_ids = sorted({int(c) for c in labels.tolist() if int(c) >= 0})
    overall = X.mean(axis=0)
    sd = X.std(axis=0)
    # 未参与聚类的数值列：按 keep 行对齐到 X
    other_vals = {}
    if df is not None and keep is not None and other_cols:
        import pandas as pd
        for c in other_cols:
            if c in df.columns:
                s = pd.to_numeric(df[c], errors='coerce').to_numpy(dtype=float)
                other_vals[c] = s[keep]
    profile = []
    for j in cluster_ids:
        mask = labels == j
        size = int(mask.sum())
        if size == 0:
            continue
        cm = X[mask].mean(axis=0)
        means, ratios, sigmas, scored = {}, {}, {}, []
        for i, col in enumerate(used_cols):
            means[col] = round(float(cm[i]), 4)
            dev = float((cm[i] - overall[i]) / sd[i]) if sd[i] > 0 else 0.0
            sigmas[col] = round(dev, 2)
            if overall[i] > 0:
                ratio = float(cm[i] / overall[i])
                ratios[col] = round(ratio, 4)
                text = f'{col} {"偏高" if ratio >= 1 else "偏低"} ×{ratio:.1f}'
            else:
                # 全体均值 ≤0（已中心化 / 有负值的特征）：倍数无意义，只给 σ 偏离
                ratios[col] = None
                text = f'{col} {"偏高" if dev >= 0 else "偏低"} ({dev:+.1f}σ)'
            scored.append((abs(dev), text, col))
        scored.sort(key=lambda x: -x[0])
        distinguishing = [scored[0][1]] if scored else []
        if len(scored) > 1 and scored[1][0] >= 0.5:
            distinguishing.append(scored[1][1])
        valid = [r for r in ratios.values() if r is not None]
        # 整体偏高 / 偏低的簇可能不止一个，括号里带上最突出的特征以示区分
        top_col = scored[0][2] if scored else ''
        if valid and all(r >= 1.3 for r in valid):
            name = f'整体偏高型（{top_col} 最突出）'
        elif valid and all(r <= 0.7 for r in valid):
            name = f'整体偏低型（{top_col} 最突出）'
        elif scored and scored[0][0] < 0.25:
            name = '接近全体均值型'
        elif scored:
            name = distinguishing[0].split(' ×')[0].split(' (')[0] + '型'
        else:
            name = f'簇 {j}'
        item = {
            'cluster': int(j), 'size': size,
            'share_pct': round(size / n * 100, 1),
            'feature_means': means,
            'vs_overall': ratios,
            'vs_overall_sigma': sigmas,
            'distinguishing': distinguishing,
            'suggested_name': name,
        }
        if other_vals:
            item['other_means'] = {
                c: (round(float(np.nanmean(v[mask])), 4)
                    if np.isfinite(v[mask]).any() else None)
                for c, v in other_vals.items()}
        profile.append(item)
    return profile


def _other_numeric_cols(df, used_cols, label_col=None, tooltip_cols=None, cap=12):
    """未参与聚类的数值列：--tooltip-col 优先，其余数值列补齐到 cap 个。"""
    import pandas as pd
    used = set(used_cols) | ({label_col} if label_col else set())
    out = [c for c in (tooltip_cols or []) if c in df.columns and c not in used]
    for c in df.columns:
        if c in used or c in out:
            continue
        s = pd.to_numeric(df[c], errors='coerce')
        if s.notna().mean() >= 0.8:
            out.append(c)
    return out[:cap]


def _run_kde(df, value_cols):
    import pandas as pd
    cols = value_cols or df.select_dtypes(include='number').columns.tolist()[:4]
    out = {}
    for c in cols:
        if c not in df.columns:
            continue
        s = pd.to_numeric(df[c], errors='coerce').dropna().tolist()
        res = kde_1d(s)
        if res:
            out[c] = res
    return out or {'error': '无可用数值列或样本不足（需 ≥5）'}


def _run_cluster(df, value_cols, k, max_points, label_col=None, tooltip_cols=None):
    np = _require_numpy()
    if np is None:
        return None
    X, used, keep = _numeric_matrix(df, value_cols, exclude=[label_col])
    if X is None or X.shape[1] < 2:
        return {'error': '聚类散点需要 ≥2 个数值特征列'}
    if X.shape[0] < k:
        return {'error': f'有效样本不足（需 ≥{k} 行）'}
    km = kmeans(X, k=k)
    if km is None:
        return {'error': 'KMeans 计算失败'}
    if X.shape[1] == 2:
        coords, coord_cols = X, used
    else:
        p = pca(X, 2)
        coords, coord_cols = np.asarray(p['projection'], dtype=float), ['PC1', 'PC2']
    labels = np.asarray(km['labels'])
    names = _point_names(df, keep, label_col, tooltip_cols)
    n = X.shape[0]
    sel = (np.random.default_rng(42).choice(n, size=max_points, replace=False)
           if n > max_points else np.arange(n))
    points = _build_points(np, coords[sel], labels[sel],
                           [names[i] for i in sel] if names else None)
    other_cols = _other_numeric_cols(df, used, label_col, tooltip_cols)
    return {
        'k': k, 'n': n, 'used_cols': used, 'coord_cols': coord_cols, 'label_col': label_col,
        'centers': km['centers'], 'cluster_sizes': km['cluster_sizes'],
        'inertia': km['inertia'], 'silhouette': km['silhouette'],
        'overall_means': {c: round(float(v), 4) for c, v in zip(used, X.mean(axis=0))},
        'profile': _cluster_profile(np, X, labels, used, df, keep, other_cols,
                                    cluster_ids=list(range(k))),
        'naming_note': _CLUSTER_NAMING_NOTE,
        'sampled': int(n > max_points), 'points': points,
    }


def _run_tsne(df, value_cols, k, max_points, label_col=None, tooltip_cols=None):
    np = _require_numpy()
    if np is None:
        return None
    X, used, keep = _numeric_matrix(df, value_cols, exclude=[label_col])
    if X is None or X.shape[0] < 5 or X.shape[1] < 2:
        return {'error': 't-SNE 需要 ≥2 个数值特征列且 ≥5 行'}
    n = X.shape[0]
    sel = (np.random.default_rng(42).choice(n, size=max_points, replace=False)
           if n > max_points else np.arange(n))
    emb = tsne_embed(X[sel])
    if emb is None:
        return {'error': 't-SNE 计算失败'}
    coords = np.asarray(emb['coords'], dtype=float)
    labels = None
    if k and k >= 2 and len(sel) >= k:
        km = kmeans(X[sel], k=k)
        labels = np.asarray(km['labels']) if km else None
    names = _point_names(df, keep, label_col, tooltip_cols)
    points = _build_points(np, coords, labels,
                           [names[i] for i in sel] if names else None)
    coord_cols = ['t-SNE-1', 't-SNE-2'] if emb['method'] == 'tsne' else ['Dim-1', 'Dim-2']
    return {
        'method': emb['method'], 'used_cols': used, 'coord_cols': coord_cols, 'n': n,
        'label_col': label_col,
        'sampled': int(n > max_points), 'k': k if labels is not None else None,
        'points': points,
    }


def _run_pca(df, value_cols, max_points, k=None, label_col=None, tooltip_cols=None):
    np = _require_numpy()
    if np is None:
        return None
    X, used, keep = _numeric_matrix(df, value_cols, exclude=[label_col])
    if X is None or X.shape[1] < 2 or X.shape[0] < 3:
        return {'error': 'PCA 需要 ≥2 个数值特征列且 ≥3 行'}
    res = pca(X, 2)
    proj = np.asarray(res.pop('projection', []), dtype=float)
    n = len(proj)
    # PCA 投影主要用于画 2D 散点，常按聚类着色（与 --tsne 一致）
    labels = None
    if k and k >= 2 and n >= k:
        km = kmeans(X, k=k)
        labels = np.asarray(km['labels']) if km else None
    names = _point_names(df, keep, label_col, tooltip_cols)
    sel = (np.random.default_rng(42).choice(n, size=max_points, replace=False)
           if n > max_points else np.arange(n))
    res['points'] = _build_points(np, proj[sel],
                                  labels[sel] if labels is not None else None,
                                  [names[i] for i in sel] if names else None)
    res['sampled'] = int(n > max_points)
    res['k'] = k if labels is not None else None
    res['used_cols'] = used
    res['coord_cols'] = ['PC1', 'PC2']
    res['label_col'] = label_col
    return res


def _run_decompose(df, date_col, value_cols, period_len, period):
    import pandas as pd
    vcol = value_cols[0] if value_cols else None
    if not vcol or vcol not in df.columns:
        return {'error': '季节性分解需要 --value-col'}
    d = df.copy()
    if date_col and date_col in d.columns:
        d['_dt'] = _to_datetime(d[date_col])
        d = d.dropna(subset=['_dt']).sort_values('_dt')
    plen = period_len or {'D': 7, 'W': 52, 'M': 12, 'Q': 4, 'Y': 1}.get(period, 12)
    series = pd.to_numeric(d[vcol], errors='coerce').dropna().tolist()
    res = seasonal_decompose(series, plen)
    if res is None:
        return {'error': f'季节性分解需要 ≥2 个完整周期（period={plen}，即 ≥{2 * plen} 个点）'}
    res['scope'] = {'value_col': vcol, 'date_col': date_col, 'period_len': plen}
    return res


def _run_dbscan(df, value_cols, eps, min_samples, max_points, label_col=None, tooltip_cols=None):
    np = _require_numpy()
    if np is None:
        return None
    X, used, keep = _numeric_matrix(df, value_cols, exclude=[label_col])
    if X is None or X.shape[1] < 2:
        return {'error': 'DBSCAN 散点需要 ≥2 个数值特征列'}
    if X.shape[0] < min_samples:
        return {'error': f'DBSCAN 有效样本不足（需 ≥{min_samples} 行）'}
    res = dbscan(X, eps=eps, min_samples=min_samples)
    if res is None:
        return {'error': 'DBSCAN 计算失败或样本过大'}
    if X.shape[1] == 2:
        coords, coord_cols = X, used
    else:
        p = pca(X, 2)
        coords, coord_cols = np.asarray(p['projection'], dtype=float), ['PC1', 'PC2']
    labels = np.asarray(res['labels'])
    names = _point_names(df, keep, label_col, tooltip_cols)
    n = X.shape[0]
    sel = (np.random.default_rng(42).choice(n, size=max_points, replace=False)
           if n > max_points else np.arange(n))
    res['used_cols'] = used
    res['coord_cols'] = coord_cols
    res['label_col'] = label_col
    res['overall_means'] = {c: round(float(v), 4) for c, v in zip(used, X.mean(axis=0))}
    # 噪声点（-1）不进画像，n_noise 已单独给出
    res['profile'] = _cluster_profile(
        np, X, labels, used, df, keep,
        _other_numeric_cols(df, used, label_col, tooltip_cols))
    res['naming_note'] = _CLUSTER_NAMING_NOTE
    res['points'] = _build_points(np, coords[sel], labels[sel],
                                  [names[i] for i in sel] if names else None)
    res.pop('labels', None)
    return res


# ─── 图表数据准备：箱线 / 词频 / 关系网络 ─────────────────────────────────

def _run_boxplot(df, value_col, group_col=None, max_groups=10):
    """分组五数概括（1.5IQR 触须）+ 离群点，输出可直接喂 ECharts boxplot。

    boxes[i] = [whisker_low, Q1, median, Q3, whisker_high]（对应 groups[i]），
    outliers = [[groupIdx, value], ...]。
    """
    if value_col not in df.columns:
        return {'error': f"数值列 '{value_col}' 不存在"}
    if group_col and group_col not in df.columns:
        return {'error': f"分组列 '{group_col}' 不存在"}

    import pandas as pd
    ser = pd.to_numeric(df[value_col], errors='coerce')
    if group_col:
        # 一次 groupby 拆分，避免对每个 unique 分组做全表布尔掩码
        # （高基数分组列如 user_id 会退化成 O(n × 分组数)，20 万行 × 5000 组要 20s+）
        grouped = [(str(g), s.dropna())
                   for g, s in ser.groupby(df[group_col])]
        grouped = [(g, s) for g, s in grouped if len(s) >= 5]
        grouped.sort(key=lambda kv: -kv[1].median())
        if len(grouped) > max_groups:
            grouped = grouped[:max_groups]
    else:
        grouped = [(value_col, ser.dropna())]
    if not grouped:
        return {'error': '有效分组不足（每组需 ≥5 个数值）'}

    groups, boxes, outliers, counts = [], [], [], []
    for gi, (g, s) in enumerate(grouped):
        q1, med, q3 = (float(s.quantile(q)) for q in (0.25, 0.5, 0.75))
        iqr = q3 - q1
        lo_lim, hi_lim = q1 - 1.5 * iqr, q3 + 1.5 * iqr
        inside = s[(s >= lo_lim) & (s <= hi_lim)]
        wl = float(inside.min()) if len(inside) else q1
        wh = float(inside.max()) if len(inside) else q3
        groups.append(g)
        boxes.append([round(x, 4) for x in (wl, q1, med, q3, wh)])
        counts.append(int(len(s)))
        for v in s[(s < lo_lim) | (s > hi_lim)].tolist()[:20]:
            outliers.append([gi, round(float(v), 4)])
    return {'value_col': value_col, 'group_col': group_col,
            'groups': groups, 'boxes': boxes, 'counts': counts,
            'outliers': outliers}


_STOPWORDS_ZH = {
    '的', '了', '和', '与', '及', '或', '在', '是', '有', '为', '对', '就',
    '都', '而', '被', '把', '让', '向', '于', '并', '等', '这', '那', '其',
    '中', '也', '很', '还', '要', '会', '可', '能', '不', '没', '未', '无',
    '一个', '没有', '进行', '可以', '需要', '通过', '以及', '对于', '由于',
    '因为', '所以', '但是', '如果', '虽然', '或者', '并且', '其中', '目前',
    '相关', '问题', '情况', '出现', '表示', '表现', '存在', '用户', '未出现',
    'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'are', 'was',
    'for', 'on', 'with', 'as', 'at', 'by', 'be', 'this', 'that', 'it',
}


def _run_wordfreq(df, text_cols, top=60):
    """文本列词频（词云数据）。有 jieba 用 jieba；缺失回退 n-gram + 停用词。

    输出 words = [{name, value}]，可直接作 wordCloud series.data。
    """
    import re
    cols = [c for c in (text_cols or []) if c in df.columns]
    if not cols:
        # 缺省取平均长度最长的 object 列
        obj = [(c, df[c].astype(str).str.len().mean())
               for c in df.select_dtypes(include='object').columns]
        if not obj:
            return {'error': '没有可用文本列，用 --text-col 指定'}
        cols = [max(obj, key=lambda kv: kv[1])[0]]

    texts = []
    for c in cols:
        texts.extend(str(v) for v in df[c].dropna().tolist() if str(v).strip())
    if not texts:
        return {'error': '文本列为空'}

    from collections import Counter as _Counter
    counter: _Counter = _Counter()
    method = 'jieba'
    try:
        import jieba
        jieba.setLogLevel(60)
        for t in texts:
            for w in jieba.cut(t):
                w = w.strip()
                if (len(w) >= 2 and w.lower() not in _STOPWORDS_ZH
                        and not re.fullmatch(r'[\d\W_]+', w)):
                    counter[w] += 1
    except ImportError:
        method = 'ngram_fallback'
        cjk = re.compile(r'[一-鿿]+')
        ascii_w = re.compile(r'[A-Za-z][A-Za-z0-9_]+')
        gram_counts: _Counter = _Counter()
        for t in texts:
            for w in ascii_w.findall(t):
                if w.lower() not in _STOPWORDS_ZH:
                    counter[w] += 1
            for run in cjk.findall(t):
                for n in range(2, min(13, len(run) + 1)):
                    for i in range(len(run) - n + 1):
                        g = run[i:i + n]
                        if g not in _STOPWORDS_ZH:
                            gram_counts[g] += 1
        # 抑制被更长高频短语包含的碎片（长词优先；只看头部候选保证性能）；
        # 同时抑制错位滑窗（去头/去尾后落在已保留短语内的）
        cand = sorted(((g, c) for g, c in gram_counts.items() if c >= 3),
                      key=lambda kv: -kv[1])[:2000]
        kept: list = []
        for g, cnt in sorted(cand, key=lambda kv: (-len(kv[0]), -kv[1])):
            if any(c >= cnt * 0.7
                   and (g in k or g[1:] in k or g[:-1] in k)
                   for k, c in kept):
                continue
            kept.append((g, cnt))
        counter.update(dict(kept))

    words = [{'name': w, 'value': c} for w, c in counter.most_common(top)]
    if not words:
        return {'error': '分词后无有效词（文本过短或全是停用词）'}
    return {'text_cols': cols, 'method': method,
            'n_docs': len(texts), 'words': words}


def _run_network(df, source_col, target_col, weight_col=None, max_nodes=50):
    """关系网络：边聚合、度数、连通分量、社区（标签传播）、hub、层次布局坐标。

    输出：
      nodes  = [{name, value(强度), degree, category(社区), hx, hy}]
      links  = [{source, target, value}]
      matrix = 邻接矩阵（top15 节点，[xIdx, yIdx, weight] 三元组 + names）
    hx/hy 为 BFS 分层的预置坐标（0-100），供渲染端"层次布局"使用。
    """
    from collections import defaultdict as _dd
    for c in (source_col, target_col):
        if c not in df.columns:
            return {'error': f"列 '{c}' 不存在"}

    edges: dict = _dd(float)
    for _, row in df[[source_col, target_col]
                     + ([weight_col] if weight_col else [])].iterrows():
        s, t = str(row[source_col]).strip(), str(row[target_col]).strip()
        if not s or not t or s == 'nan' or t == 'nan' or s == t:
            continue
        w = 1.0
        if weight_col:
            try:
                w = float(row[weight_col])
            except (TypeError, ValueError):
                w = 1.0
        edges[(s, t)] += w
    if not edges:
        return {'error': '没有有效的边（检查 source/target 列）'}

    strength: dict = _dd(float)
    neighbors: dict = _dd(set)
    for (s, t), w in edges.items():
        strength[s] += w
        strength[t] += w
        neighbors[s].add(t)
        neighbors[t].add(s)

    all_nodes = sorted(strength, key=lambda n: -strength[n])
    dropped = 0
    if len(all_nodes) > max_nodes:
        keep = set(all_nodes[:max_nodes])
        dropped = len(all_nodes) - max_nodes
        edges = {(s, t): w for (s, t), w in edges.items()
                 if s in keep and t in keep}
        neighbors = _dd(set)
        for (s, t) in edges:
            neighbors[s].add(t)
            neighbors[t].add(s)
        all_nodes = [n for n in all_nodes if n in keep]

    # 连通分量（BFS）
    comp_of: dict = {}
    comps: list = []
    for n in all_nodes:
        if n in comp_of:
            continue
        ci = len(comps)
        queue, seen = [n], {n}
        while queue:
            cur = queue.pop(0)
            comp_of[cur] = ci
            for nb in neighbors[cur]:
                if nb not in seen:
                    seen.add(nb)
                    queue.append(nb)
        comps.append(sorted(seen, key=lambda x: -strength[x]))

    # 社区发现：加权标签传播（确定性：按强度降序更新，标签排序破平）
    label = {n: n for n in all_nodes}
    w_between: dict = _dd(float)
    for (s, t), w in edges.items():
        w_between[(s, t)] += w
        w_between[(t, s)] += w
    for _ in range(10):
        changed = False
        for n in all_nodes:
            tally: dict = _dd(float)
            for nb in neighbors[n]:
                tally[label[nb]] += w_between[(n, nb)]
            if not tally:
                continue
            best = sorted(tally.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
            if best != label[n]:
                label[n] = best
                changed = True
        if not changed:
            break
    # 社区按规模重编号
    comm_members: dict = _dd(list)
    for n in all_nodes:
        comm_members[label[n]].append(n)
    comm_order = sorted(comm_members,
                        key=lambda l: -sum(strength[m]
                                           for m in comm_members[l]))
    comm_idx = {l: i for i, l in enumerate(comm_order)}

    # 层次布局：每个分量从最高强度节点 BFS 分层；分量横向排开
    hx, hy = {}, {}
    x_offset = 0.0
    for comp in comps:
        root = comp[0]
        depth = {root: 0}
        queue = [root]
        while queue:
            cur = queue.pop(0)
            for nb in sorted(neighbors[cur], key=lambda x: -strength[x]):
                if nb not in depth:
                    depth[nb] = depth[cur] + 1
                    queue.append(nb)
        layers: dict = _dd(list)
        for n2 in comp:
            layers[depth.get(n2, 0)].append(n2)
        width = max(len(v) for v in layers.values())
        for d, members in layers.items():
            members.sort(key=lambda x: -strength[x])
            for i, n2 in enumerate(members):
                hx[n2] = x_offset + (i + 0.5) * (width / len(members))
                hy[n2] = float(d)
        x_offset += width + 1.5
    max_x = max(hx.values()) or 1
    max_y = max(hy.values()) or 1

    nodes = [{'name': n,
              'value': round(strength[n], 4),
              'degree': len(neighbors[n]),
              'category': comm_idx[label[n]],
              'hx': round(hx[n] / max_x * 100, 2),
              'hy': round(hy[n] / max_y * 100, 2)}
             for n in all_nodes]
    links = [{'source': s, 'target': t, 'value': round(w, 4)}
             for (s, t), w in sorted(edges.items(), key=lambda kv: -kv[1])]

    # 邻接矩阵（top15 节点，热力图三元组）
    mat_nodes = all_nodes[:15]
    mi = {n: i for i, n in enumerate(mat_nodes)}
    triplets = []
    for (s, t), w in edges.items():
        if s in mi and t in mi:
            triplets.append([mi[s], mi[t], round(w, 4)])

    hubs = [{'name': n, 'strength': round(strength[n], 4),
             'degree': len(neighbors[n])} for n in all_nodes[:5]]
    return {'n_nodes': len(all_nodes), 'n_links': len(links),
            'n_components': len(comps),
            'communities': [{'id': comm_idx[l],
                             'size': len(comm_members[l]),
                             'top_members': comm_members[l][:5]}
                            for l in comm_order[:8]],
            'hubs': hubs,
            'dropped_nodes': dropped,
            'nodes': nodes, 'links': links[:200],
            'matrix': {'names': mat_nodes, 'data': triplets}}


# ─── CLI ──────────────────────────────────────

def main():
    from result_store import add_out_arg, save_result, print_result
    import argparse

    p = argparse.ArgumentParser(description='小虎数据分析工具')
    p.add_argument('file', help='数据文件路径')
    p.add_argument('--encoding',  default='utf-8-sig')
    p.add_argument('--sample',    type=int, default=None)
    p.add_argument('--date-col',  dest='date_col',   default=None)
    p.add_argument('--value-col', dest='value_cols', action='append', default=[])
    p.add_argument('--group-col', dest='group_col',  default=None)
    p.add_argument('--label-col', dest='label_col',  default=None,
                   help='散点每个点的名称列（如国家名），用于 tooltip 显示独特名称')
    p.add_argument('--tooltip-col', dest='tooltip_cols', action='append', default=[],
                   help='散点 tooltip 额外展示的指标列（可重复），会拼进点的 name')
    p.add_argument('--period',    default=None, choices=['D', 'W', 'M', 'Q', 'Y'],
                   help='--timeseries 聚合粒度；缺省按日期列推断（整数年份列 → Y，其余 → M）')
    p.add_argument('--sort', dest='sort_by', default='sum',
                   choices=GROUPBY_SORT_CHOICES,
                   help='--groupby 排序与取 top 的依据（默认 sum 降序；group = 按组名升序）')
    p.add_argument('--row-share', dest='row_share', action='store_true',
                   help='截面宽表行构成：每行除以行合计得各列占比 + 行合计 + 按合计分位档，'
                        '落盘 CSV 供 --cluster / --correlation / --groupby 用')
    p.add_argument('--bins', type=int, default=4,
                   help='--row-share 按行合计等频分档数（默认 4 = 四分位；0 不分档）')

    p.add_argument('--period-len', dest='period_len', type=int, default=None,
                   help='季节性分解的周期长度（点数），如月度年周期=12、周度=7')
    p.add_argument('--top',       type=int, default=None)
    p.add_argument('--k',         type=int, default=3, help='KMeans/t-SNE 着色的簇数')
    p.add_argument('--max-points', dest='max_points', type=int, default=200,
                   help='散点类视图返回的最大点数（超出均匀抽样）')
    p.add_argument('--eps',       type=float, default=0.8, help='DBSCAN 邻域半径（标准化空间）')
    p.add_argument('--min-samples', dest='min_samples', type=int, default=5,
                   help='DBSCAN 核心点最小邻居数')
    p.add_argument('--dim-col', dest='dim_cols', action='append', default=[],
                   help='交叉表维度列（--crosstab 需要恰好两个）')
    p.add_argument('--describe',     action='store_true')
    p.add_argument('--timeseries',   action='store_true')
    p.add_argument('--groupby',      action='store_true',
                   help='分组 mean / median / sum / std / count，按 --sort（默认 sum）降序取 --top')
    p.add_argument('--correlation',  action='store_true')
    p.add_argument('--outliers',     action='store_true')
    p.add_argument('--distribution', action='store_true')
    p.add_argument('--group-test',   dest='group_test', action='store_true',
                   help='组间差异显著性（Welch t / ANOVA + 效应量）')
    p.add_argument('--ks',           action='store_true',
                   help='两样本 KS 分布对比（分组 or 前后半段漂移）')
    p.add_argument('--crosstab',     action='store_true',
                   help='双维交叉卡方残差，找显著偏离期望的格子')
    p.add_argument('--kde',          action='store_true', help='核密度估计（密度曲线）')
    p.add_argument('--cluster',      action='store_true', help='KMeans 聚类（散点+簇心）')
    p.add_argument('--tsne',         action='store_true', help='t-SNE 降维散点（缺 sklearn 回退 PCA）')
    p.add_argument('--pca',          action='store_true', help='PCA 降维（散点+碎石图）')
    p.add_argument('--decompose',    action='store_true', help='时序季节性分解')
    p.add_argument('--dbscan',       action='store_true', help='DBSCAN 密度聚类')
    p.add_argument('--text-col', dest='text_cols', action='append', default=[],
                   help='词频统计的文本列（可重复）')
    p.add_argument('--source-col', dest='source_col', default=None,
                   help='网络边的起点列')
    p.add_argument('--target-col', dest='target_col', default=None,
                   help='网络边的终点列')
    p.add_argument('--weight-col', dest='weight_col', default=None,
                   help='网络边权重列（缺省按边出现次数）')
    p.add_argument('--max-nodes', dest='max_nodes', type=int, default=50,
                   help='网络保留的最大节点数（按强度截断）')
    p.add_argument('--max-groups', dest='max_groups', type=int, default=10,
                   help='箱线图最大分组数')
    p.add_argument('--boxplot',      action='store_true',
                   help='分组箱线图数据（五数概括+离群点）')
    p.add_argument('--wordfreq',     action='store_true',
                   help='词频统计（词云数据；jieba 可选，缺失回退 n-gram）')
    p.add_argument('--network',      action='store_true',
                   help='关系网络（graph nodes/links + 邻接矩阵）')

    add_out_arg(p)
    args = p.parse_args()
    df = _load_df(args.file, encoding=args.encoding, sample=args.sample)
    output = {'file': args.file}

    # 列名统一前置校验：写错列名一律带内报错退出。
    # 否则各模式的表现五花八门（空结果 / 全 0 / fallback 到全部数值列）且 exit 0，
    # 弱模型会基于空结果编造"该数据没有洞察"的结论
    named_cols = [c for c in (
        args.value_cols + args.dim_cols + args.text_cols + args.tooltip_cols
        + [args.group_col, args.date_col, args.label_col,
           args.source_col, args.target_col, args.weight_col]) if c]
    missing = [c for c in dict.fromkeys(named_cols) if c not in df.columns]
    if missing:
        print(json.dumps({
            'file': args.file,
            'error': f'列不存在: {missing}',
            'available_columns': df.columns.tolist(),
        }, ensure_ascii=False))
        sys.exit(2)

    _advanced = [args.kde, args.cluster, args.tsne, args.pca,
                 args.decompose, args.dbscan]
    _prep = [args.boxplot, args.wordfreq, args.network, args.row_share]
    if args.describe or not any([
        args.timeseries, args.groupby, args.correlation,
        args.outliers, args.distribution,
        args.group_test, args.ks, args.crosstab, *_advanced, *_prep,
    ]):
        output['describe'] = _run_describe(df)

    if args.timeseries:
        if not args.date_col:
            _err('--timeseries 需要 --date-col')
        elif not args.value_cols:
            _err('--timeseries 需要 --value-col')
        else:
            output['timeseries'] = _run_timeseries(df, args.date_col, args.value_cols, args.period)

    if args.groupby:
        if not args.group_col:
            _err('--groupby 需要 --group-col')
        elif not args.value_cols:
            _err('--groupby 需要 --value-col')
        else:
            output['groupby'] = _run_groupby(df, args.group_col, args.value_cols,
                                             args.top, args.sort_by)

    if args.correlation:
        output['correlation'] = _run_correlation(df, args.value_cols)

    if args.outliers:
        cols = args.value_cols or df.select_dtypes(include='number').columns.tolist()
        output['outliers'] = _run_outliers(df, cols)

    if args.distribution:
        cols = args.value_cols or df.select_dtypes(include='number').columns.tolist()[:4]
        output['distribution'] = _run_distribution(df, cols)

    if args.group_test:
        if not args.group_col or not args.value_cols:
            _err('--group-test 需要 --group-col 与 --value-col')
        else:
            output['group_test'] = _run_group_test(
                df, args.group_col, args.value_cols[0])

    if args.ks:
        if not args.value_cols:
            _err('--ks 需要 --value-col')
        else:
            output['ks'] = _run_ks(df, args.value_cols[0],
                                   args.group_col, args.date_col)

    if args.crosstab:
        if len(args.dim_cols) != 2:
            _err('--crosstab 需要恰好两个 --dim-col')
        else:
            output['crosstab'] = _run_crosstab(
                df, args.dim_cols[0], args.dim_cols[1],
                args.value_cols[0] if args.value_cols else None)

    if args.kde:
        output['kde'] = _run_kde(df, args.value_cols)

    if args.cluster:
        output['cluster'] = _run_cluster(df, args.value_cols, args.k, args.max_points,
                                         args.label_col, args.tooltip_cols)

    if args.tsne:
        output['tsne'] = _run_tsne(df, args.value_cols, args.k, args.max_points,
                                   args.label_col, args.tooltip_cols)

    if args.pca:
        output['pca'] = _run_pca(df, args.value_cols, args.max_points, args.k,
                                 args.label_col, args.tooltip_cols)

    if args.decompose:
        output['decompose'] = _run_decompose(
            df, args.date_col, args.value_cols, args.period_len,
            args.period or ('Y' if args.date_col and _is_year_only(df[args.date_col])
                            else 'M'))

    if args.dbscan:
        output['dbscan'] = _run_dbscan(
            df, args.value_cols, args.eps, args.min_samples, args.max_points,
            args.label_col, args.tooltip_cols)

    if args.boxplot:
        if not args.value_cols:
            _err('--boxplot 需要 --value-col')
        else:
            output['boxplot'] = _run_boxplot(
                df, args.value_cols[0], args.group_col, args.max_groups)

    if args.wordfreq:
        output['wordfreq'] = _run_wordfreq(
            df, args.text_cols, args.top or 60)

    if args.network:
        if not (args.source_col and args.target_col):
            _err('--network 需要 --source-col --target-col')
        else:
            output['network'] = _run_network(
                df, args.source_col, args.target_col, args.weight_col,
                args.max_nodes)

    if args.row_share:
        output['row_share'] = _run_row_share(
            df, args.value_cols, args.label_col, args.bins,
            src_file=args.file, out_path=getattr(args, 'out', None))

    if _ERRORS:
        output['errors'] = list(_ERRORS)
    path = save_result(_json_sanitize(output), 'data_analyze', args, p)
    print_result(_json_sanitize(output), args, path)
    # 请求的模式一个都没产出且有错误 → 非零退出，避免被当成"成功但无数据"
    if _ERRORS and not [k for k in output if k not in ('file', 'errors')]:
        sys.exit(2)


if __name__ == '__main__':
    main()

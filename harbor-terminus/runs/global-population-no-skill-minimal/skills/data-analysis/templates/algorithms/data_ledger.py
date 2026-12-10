#!/usr/bin/env python3
"""
小虎流水台账分析工具 — 个人账单 / 支付流水 / 采购对公支付的规则审计型算子
XiaoHu Ledger Analytics — personal bills, payment records, procurement audit

与 data_business.py（统计洞察）分开维护：本文件的算子多是"规则审计"风格
（周期扣款、重复扣费、拆单、Benford、账龄），输入是逐笔流水。

位置：<Base directory>/templates/algorithms/data_ledger.py（本技能 templates/algorithms/ 下，与其他分析脚本同级）

CLI（个人账单 / 支付流水，公共列参数 --date-col --amount-col [--merchant-col]
    [--direction-col] [--category-col] [--pay-method-col]）：
  --categorize      商户清洗 + 关键词类目归一（--category-dict 可自定义），按类目汇总
  --recurring       周期性扣款识别（订阅 / 房租 / 还款 / 工资），下次预计扣款、月均负担
  --refunds         退款配对（净额）+ 未配对退款 + 疑似重复扣费
  --cashflow        按期收入 / 支出 / 结余率 + 类目 / 商户 / 支付方式结构
  --anomalies       账单口径异常：大额（对数稳健 z）、同商户单日高频、深夜交易、单日爆量
  --apr             分期 / 贷款实际利率反推（--principal --payment --periods 或 --fee-rate）
  --xirr            不规则现金流内部收益率（定投 / 理财；--final-value 加当前市值）

CLI（采购 / 对公支付，--entity-col 即供应商列）：
  --benford         金额首位数字 Benford 检验（人为拆分 / 造假信号）
  --split-orders    拆单规避审批阈值（--threshold 必填，--window-days 默认 3）
  --price-variance  同品类 / SKU 采购单价离散与异常高价（--item-col --price-col|--qty-col）
  --duplicate-payments 重复付款（同供应商同金额近日期，或 --ref-col 同票号）
  --aging           应付账龄 / 付款及时性（--invoice-date-col + --paid-date-col|--due-col）
  --period-end-spike 期末突击支出占比

所有结果为 JSON；错误进 stdout 的 error 字段并非零退出。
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

from data_import import parse_money, load_data  # noqa: E402
from data_timeseries import parse_date, parse_col_date, _period_key  # noqa: E402


# ─── 基础工具 ────────────────────────────────────────────────────────────────

_TIME_RE = re.compile(r'(\d{1,2}):(\d{2})')

_MERCHANT_PREFIX = re.compile(
    r'^(美团|支付宝|微信|京东|抖音|拼多多|淘宝|天猫|饿了么|抖音支付|微信支付|财付通)'
    r'[-—_ ·:：]+')
_MERCHANT_SUFFIX = re.compile(
    r'(股份有限公司|有限责任公司|有限公司|分公司|公司)$')
_MERCHANT_STORE_NO = re.compile(r'[-—_ ·]+[^\s]*\d{2,}[^\s]*$')
_MERCHANT_PAREN = re.compile(r'[（(【\[].*?[)）】\]]')

_REFUND_WORDS = ('退款', '退货', '退回', 'refund', '冲正', '撤销')
_INCOME_WORDS = ('收入', 'income', 'credit', '贷', '收')
_EXPENSE_WORDS = ('支出', 'expense', 'debit', '借', '支', '付')
_NEUTRAL_WORDS = ('不计收支', '不计', 'neutral', '转账')


def normalize_merchant(name: Any) -> str:
    """商户名清洗：去平台前缀（美团-/支付宝-）、括号内门店名、末尾门店编号、
    公司后缀、打码星号，得到可聚合的商户键。清洗后为空则回退原值。"""
    raw = str(name or '').strip()
    if not raw:
        return ''
    s = raw.replace('*', '')
    s = _MERCHANT_PREFIX.sub('', s)
    s = _MERCHANT_PAREN.sub('', s)
    s = _MERCHANT_STORE_NO.sub('', s)
    s = _MERCHANT_SUFFIX.sub('', s)
    s = re.sub(r'\s+', '', s)
    return s or raw


def _hour_of(v: Any) -> Optional[int]:
    m = _TIME_RE.search(str(v or ''))
    if not m:
        return None
    h = int(m.group(1))
    return h if 0 <= h <= 23 else None


def _median(xs: List[float]) -> float:
    ss = sorted(xs)
    n = len(ss)
    if n == 0:
        return 0.0
    return ss[n // 2] if n % 2 else (ss[n // 2 - 1] + ss[n // 2]) / 2


def _quantile(xs: List[float], q: float) -> float:
    ss = sorted(xs)
    if not ss:
        return 0.0
    pos = (len(ss) - 1) * q
    lo, hi = int(math.floor(pos)), int(math.ceil(pos))
    if lo == hi:
        return ss[lo]
    return ss[lo] + (ss[hi] - ss[lo]) * (pos - lo)


def _direction_of(v: Any) -> Optional[str]:
    """收支方向列取值 → 'income' | 'expense' | 'neutral' | None。"""
    s = str(v or '').strip().lower()
    if not s:
        return None
    if any(w in s for w in _NEUTRAL_WORDS):
        return 'neutral'
    if any(w in s for w in _INCOME_WORDS):
        return 'income'
    if any(w in s for w in _EXPENSE_WORDS):
        return 'expense'
    return None


def prepare_ledger(records: list, date_col: str, amount_col: str,
                   merchant_col: str = None, direction_col: str = None,
                   category_col: str = None, pay_method_col: str = None,
                   status_col: str = None) -> Tuple[List[Dict], Dict]:
    """把原始流水统一成 tx 列表：
    flow  = 带方向的现金流（支出为负、收入为正、不计收支为 0）
    amount = 金额绝对值；merchant_key = 清洗后的商户键；is_refund = 文本含退款字样。
    方向来源优先级：direction_col > 金额自身正负（同时存在正负时）> 全部视为支出。
    返回 (txs, meta)，meta 含方向推断方式与丢弃计数。"""
    txs: List[Dict] = []
    n_bad_date = n_bad_amount = 0
    amounts_signed: List[float] = []
    prelim = []
    for i, r in enumerate(records):
        d = parse_col_date(records, date_col, r.get(date_col))
        a = parse_money(r.get(amount_col))
        if d is None:
            n_bad_date += 1
            continue
        if a is None:
            n_bad_amount += 1
            continue
        prelim.append((i, r, d, a))
        amounts_signed.append(a)
    if not prelim:
        return [], {'n_bad_date': n_bad_date, 'n_bad_amount': n_bad_amount,
                    'direction_source': None}

    has_neg = any(a < 0 for a in amounts_signed)
    has_pos = any(a > 0 for a in amounts_signed)
    if direction_col:
        source = f'direction_col:{direction_col}'
    elif has_neg and has_pos:
        source = 'amount_sign'
    else:
        source = 'all_expense'

    for i, r, d, a in prelim:
        text_blob = ' '.join(str(r.get(c, '')) for c in
                             (merchant_col, direction_col, status_col,
                              category_col) if c)
        is_refund = any(w in text_blob for w in _REFUND_WORDS)
        direction = None
        if direction_col:
            direction = _direction_of(r.get(direction_col))
        if direction is None:
            if source == 'amount_sign':
                direction = 'expense' if a < 0 else 'income'
            elif source == 'all_expense':
                direction = 'expense'
            else:
                # 方向列存在但该行取值无法识别：按金额正负兜底
                direction = 'expense' if a < 0 or not has_neg else 'income'
        amount = abs(a)
        if direction == 'expense':
            flow = -amount
        elif direction == 'income':
            flow = amount
        else:
            flow = 0.0
        merchant = str(r.get(merchant_col, '')).strip() if merchant_col else ''
        txs.append({
            'idx': i,
            'date': d,
            'hour': _hour_of(r.get(date_col)),
            'amount': amount,
            'flow': flow,
            'direction': direction,
            'is_refund': is_refund,
            'merchant': merchant,
            'merchant_key': normalize_merchant(merchant) if merchant else '',
            'category': (str(r.get(category_col, '')).strip()
                         if category_col else ''),
            'pay_method': (str(r.get(pay_method_col, '')).strip()
                           if pay_method_col else ''),
        })
    txs.sort(key=lambda t: (t['date'], t['idx']))
    meta = {'n_tx': len(txs), 'n_bad_date': n_bad_date,
            'n_bad_amount': n_bad_amount, 'direction_source': source,
            'date_range': [txs[0]['date'].isoformat(),
                           txs[-1]['date'].isoformat()]}
    return txs, meta


# ─── 类目归一 ────────────────────────────────────────────────────────────────

DEFAULT_CATEGORY_DICT: Dict[str, List[str]] = {
    '餐饮': ['餐', '饭', '面', '粉', '咖啡', '奶茶', '茶', '火锅', '烧烤', '小吃',
           '美团', '饿了么', '麦当劳', '肯德基', '星巴克', '瑞幸', '外卖', '食',
           '厨', '酒楼', '饺', '粥', '烘焙', '蛋糕', '汉堡', '披萨', '寿司', '料理',
           '菜', '厅', '茶饮', '饮品', '库迪', '蜜雪', '喜茶', '霸王茶姬'],
    '交通出行': ['滴滴', '出行', '打车', '地铁', '公交', '高铁', '12306', '铁路',
             '航空', '机票', '加油', '中石化', '中石油', '停车', '高速', 'ETC',
             '单车', '哈啰', '青桔', '曹操', '高德', '出租', '轨道交通', '航', '车'],
    '网购': ['淘宝', '天猫', '京东', '拼多多', '抖音', '唯品会', '得物', '苏宁',
           '网购', '商城', '小红书', '闲鱼', '亚马逊', '1688', '快手'],
    '日用百货': ['超市', '便利店', '沃尔玛', '永辉', '盒马', '家乐福', '大润发',
             '百货', '7-11', '711', '罗森', '全家', '屈臣氏', '日用', '生鲜',
             '山姆', 'costco', '开市客', '奥乐齐', '钱大妈', '便利'],
    '住房': ['房租', '租金', '物业', '房贷', '中介', '链家', '自如', '贝壳',
           '酒店', '民宿', '住宿', '公寓', '宿舍', '家政', '维修'],
    '水电煤通讯': ['电费', '水费', '燃气', '煤气', '话费', '移动', '联通', '电信',
              '宽带', '供电', '自来水', '国家电网', '流量', '通讯'],
    '医疗健康': ['医院', '药', '诊所', '门诊', '体检', '健康', '口腔', '眼科',
             '医疗', '卫生', '中医', '挂号', '医保', '康复'],
    '教育': ['学费', '培训', '课程', '教育', '学校', '书', '考试', '知识',
           '学院', '大学', '辅导', '网课', '得到', '学习'],
    '娱乐休闲': ['电影', '影院', '游戏', 'KTV', '演出', '门票', '景区', '旅游',
             '健身', '运动', '票务', '猫眼', '淘票票', '密室', '剧本',
             '乐园', '游乐', '台球', '球馆', '游泳', '滑雪'],
    '订阅服务': ['会员', '月卡', '年卡', '自动续费', '订阅', 'icloud', 'app store',
             'apple', '爱奇艺', '优酷', '腾讯视频', '芒果', 'bilibili', '哔哩',
             '网易云', 'qq音乐', 'netflix', 'spotify', 'chatgpt', 'openai',
             'claude', '百度网盘', '云盘', '会员费', '连续包月', 'youtube',
             '通义', '豆包', 'cursor', 'github'],
    '转账红包': ['转账', '红包', '亲情', '代付', 'AA', '收款', '转入', '转出'],
    '金融理财': ['还款', '信用卡', '花呗', '借呗', '白条', '余额宝', '基金', '理财',
             '保险', '贷款', '分期', '利息', '证券', '股票', '存款', '微粒贷',
             '零钱通', '定投', '保费'],
    '工资收入': ['工资', '薪', '奖金', '报销', '补贴', '津贴', '年终', '绩效',
             '劳务', '稿费'],
}

_ESSENTIAL_CATEGORIES = {'餐饮', '交通出行', '日用百货', '住房', '水电煤通讯',
                         '医疗健康', '教育'}


def _load_category_dict(path: str = None) -> Dict[str, List[str]]:
    """内置词典 + 用户 JSON（{类目: [关键词...]}）合并，用户词典优先（追加到前面）。"""
    merged = {k: list(v) for k, v in DEFAULT_CATEGORY_DICT.items()}
    if path:
        with open(path, encoding='utf-8') as f:
            user = json.load(f)
        if not isinstance(user, dict):
            raise ValueError('--category-dict 必须是 {类目: [关键词, ...]} 的 JSON 对象')
        for cat, words in user.items():
            merged[cat] = [str(w) for w in words] + merged.get(cat, [])
    return merged


def _compile_category_matcher(cdict: Dict[str, List[str]]):
    # 关键词越长越具体，先匹配长词避免"车"抢走"车厘子"这类误判
    pairs = sorted(((w.lower(), c) for c, ws in cdict.items() for w in ws),
                   key=lambda x: -len(x[0]))
    user_first = pairs

    def match(text: str) -> Optional[str]:
        low = text.lower()
        for w, c in user_first:
            if len(w) >= 2 and w in low:
                return c
        for w, c in user_first:
            if len(w) == 1 and w in low:
                return c
        return None
    return match


def categorize(txs: List[Dict], category_dict_path: str = None,
               prefer_existing: bool = True) -> Dict:
    """给每笔交易打类目（就地写入 tx['category_norm']），并按类目汇总支出。
    有原始类目列（如支付宝"交易分类"）时优先沿用，仅补空白。"""
    cdict = _load_category_dict(category_dict_path)
    match = _compile_category_matcher(cdict)
    n_from_col = n_from_dict = n_unmatched = 0
    unmatched: Dict[str, Dict[str, float]] = defaultdict(
        lambda: {'count': 0, 'amount': 0.0})
    for t in txs:
        cat = None
        if prefer_existing and t.get('category'):
            cat = t['category']
            n_from_col += 1
        else:
            cat = match(f"{t['merchant']} {t.get('category', '')}")
            if cat:
                n_from_dict += 1
        if not cat:
            if t['direction'] == 'income':
                cat = '其他收入'
            else:
                cat = '未分类'
                n_unmatched += 1
                u = unmatched[t['merchant_key'] or '(无商户)']
                u['count'] += 1
                u['amount'] += t['amount'] if t['direction'] == 'expense' else 0
        t['category_norm'] = cat

    by_cat: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {'expense': 0.0, 'income': 0.0, 'count': 0,
                 'merchants': defaultdict(float)})
    for t in txs:
        c = by_cat[t['category_norm']]
        c['count'] += 1
        if t['direction'] == 'expense' and not t['is_refund']:
            c['expense'] += t['amount']
            c['merchants'][t['merchant_key'] or '(无商户)'] += t['amount']
        elif t['direction'] == 'income' and not t['is_refund']:
            c['income'] += t['amount']
    total_exp = sum(c['expense'] for c in by_cat.values()) or 1.0
    rows = []
    for cat, c in sorted(by_cat.items(), key=lambda kv: -kv[1]['expense']):
        top_m = sorted(c['merchants'].items(), key=lambda kv: -kv[1])[:3]
        rows.append({
            'category': cat,
            'expense': round(c['expense'], 2),
            'expense_share': round(c['expense'] / total_exp, 4),
            'income': round(c['income'], 2),
            'count': c['count'],
            'essential': cat in _ESSENTIAL_CATEGORIES,
            'top_merchants': [{'merchant': m, 'amount': round(v, 2)}
                              for m, v in top_m],
        })
    essential_exp = sum(r['expense'] for r in rows if r['essential'])
    n_total = len(txs) or 1
    return {
        'categories': rows,
        'total_expense': round(total_exp, 2),
        'essential_share': round(essential_exp / total_exp, 4),
        'coverage': {
            'from_category_col': n_from_col,
            'from_keyword_dict': n_from_dict,
            'unmatched': n_unmatched,
            'coverage_rate': round(1 - n_unmatched / n_total, 4),
        },
        'unmatched_top_merchants': [
            {'merchant': m, 'count': u['count'], 'amount': round(u['amount'], 2)}
            for m, u in sorted(unmatched.items(),
                               key=lambda kv: -kv[1]['amount'])[:10]],
        'note': ('未分类占比较高，建议用 --category-dict 补充关键词'
                 if n_unmatched / n_total > 0.3 else None),
    }


# ─── 周期性扣款 ──────────────────────────────────────────────────────────────

_PERIOD_BANDS = [
    ('weekly', 5, 9, 7), ('biweekly', 12, 16, 14), ('monthly', 26, 35, 30),
    ('bimonthly', 55, 66, 60), ('quarterly', 84, 98, 91),
    ('semiannual', 170, 195, 182), ('yearly', 345, 385, 365),
]


def recurring_charges(txs: List[Dict], amount_tol: float = 0.15,
                      interval_tol: float = 0.35, min_occurrences: int = 3
                      ) -> Optional[Dict]:
    """同商户 + 金额相近 + 间隔近似固定周期 → 周期性扣款。
    支出和收入分别识别（订阅/房租/还款 vs 工资）。"""
    if not txs:
        return None
    data_max = max(t['date'] for t in txs)
    groups: Dict[Tuple[str, str], List[Dict]] = defaultdict(list)
    for t in txs:
        if not t['merchant_key'] or t['is_refund'] or t['direction'] == 'neutral':
            continue
        groups[(t['merchant_key'], t['direction'])].append(t)

    found = []
    for (mk, direction), items in groups.items():
        if len(items) < 2:
            continue
        items.sort(key=lambda t: t['date'])
        med_amt = _median([t['amount'] for t in items])
        if med_amt <= 0:
            continue
        core = [t for t in items
                if abs(t['amount'] - med_amt) <= max(med_amt * amount_tol, 1.0)]
        # 同一天多笔（如分次扣款）合并为一次
        dedup: Dict[date, Dict] = {}
        for t in core:
            dedup.setdefault(t['date'], t)
        core = [dedup[d] for d in sorted(dedup)]
        if len(core) < 2:
            continue
        gaps = [(core[i + 1]['date'] - core[i]['date']).days
                for i in range(len(core) - 1)]
        gaps = [g for g in gaps if g > 0]
        if not gaps:
            continue
        med_gap = _median(gaps)
        period = None
        for name, lo, hi, canon in _PERIOD_BANDS:
            if lo <= med_gap <= hi:
                period = (name, canon)
                break
        if period is None:
            continue
        need = 2 if period[0] in ('semiannual', 'yearly') else min_occurrences
        if len(core) < need:
            continue
        mad = _median([abs(g - med_gap) for g in gaps])
        if med_gap and mad / med_gap > interval_tol:
            continue
        last = core[-1]['date']
        next_expected = last + timedelta(days=int(round(med_gap)))
        active = (data_max - last).days <= med_gap * 1.5
        monthly_equiv = med_amt * 30.4375 / period[1]
        found.append({
            'merchant': mk,
            'direction': direction,
            'period': period[0],
            'median_interval_days': round(med_gap, 1),
            'amount': round(med_amt, 2),
            'occurrences': len(core),
            'first_date': core[0]['date'].isoformat(),
            'last_date': last.isoformat(),
            'next_expected': next_expected.isoformat(),
            'active': active,
            'monthly_equivalent': round(monthly_equiv, 2),
            # 该商户只有这笔周期扣款、没有任何其它交易 → 可能是"忘了在用"的订阅
            'only_recurring_activity': len(core) == len(items),
        })
    if not found:
        return None
    found.sort(key=lambda x: (-x['active'], -x['monthly_equivalent']))
    exp_active = [f for f in found if f['direction'] == 'expense' and f['active']]
    inc_active = [f for f in found if f['direction'] == 'income' and f['active']]
    return {
        'n_recurring': len(found),
        'active_expense_monthly_burden': round(
            sum(f['monthly_equivalent'] for f in exp_active), 2),
        'active_income_monthly': round(
            sum(f['monthly_equivalent'] for f in inc_active), 2),
        'silent_candidates': [f['merchant'] for f in exp_active
                              if f['only_recurring_activity']
                              and f['period'] in ('monthly', 'yearly')],
        'items': found[:40],
        'as_of': data_max.isoformat(),
    }


# ─── 退款配对 / 重复扣费 ─────────────────────────────────────────────────────

def refunds_and_duplicates(txs: List[Dict], window_days: int = 30,
                           dup_minutes: int = 5) -> Optional[Dict]:
    """退款：正向流水（或文本含退款）向前匹配同商户同金额的支出；
    重复扣费：同商户同金额、时间差 ≤ dup_minutes（无时分则同一天）的两笔支出。"""
    if not txs:
        return None
    expenses = [t for t in txs if t['direction'] == 'expense' and not t['is_refund']]
    refunds = [t for t in txs if t['is_refund'] or
               (t['direction'] == 'income' and t['merchant_key'])]
    by_key: Dict[Tuple[str, float], List[Dict]] = defaultdict(list)
    for t in expenses:
        by_key[(t['merchant_key'], round(t['amount'], 2))].append(t)
    matched, unmatched = [], []
    used = set()
    for rf in refunds:
        cands = [t for t in by_key.get((rf['merchant_key'], round(rf['amount'], 2)), [])
                 if t['idx'] not in used and 0 <= (rf['date'] - t['date']).days
                 <= window_days]
        if cands:
            orig = max(cands, key=lambda t: t['date'])
            used.add(orig['idx'])
            matched.append({
                'merchant': rf['merchant_key'], 'amount': round(rf['amount'], 2),
                'paid_date': orig['date'].isoformat(),
                'refund_date': rf['date'].isoformat(),
                'days': (rf['date'] - orig['date']).days,
            })
        elif rf['is_refund']:
            unmatched.append({
                'merchant': rf['merchant_key'], 'amount': round(rf['amount'], 2),
                'date': rf['date'].isoformat(),
            })

    dups = []
    for (mk, amt), items in by_key.items():
        if not mk or len(items) < 2:
            continue
        items.sort(key=lambda t: (t['date'], t['hour'] if t['hour'] is not None else 0))
        for i in range(len(items) - 1):
            a, b = items[i], items[i + 1]
            same_day = a['date'] == b['date']
            if not same_day:
                continue
            if a['hour'] is not None and b['hour'] is not None:
                close = abs(a['hour'] - b['hour']) * 60 <= dup_minutes + 59
            else:
                close = True
            if close and a['idx'] not in used and b['idx'] not in used:
                dups.append({'merchant': mk, 'amount': amt,
                             'date': a['date'].isoformat(),
                             'rows': [a['idx'], b['idx']]})
    refunded_total = sum(m['amount'] for m in matched)
    by_merchant: Dict[str, Dict[str, float]] = defaultdict(
        lambda: {'refunds': 0, 'amount': 0.0})
    for m in matched:
        by_merchant[m['merchant']]['refunds'] += 1
        by_merchant[m['merchant']]['amount'] += m['amount']
    return {
        'matched_refunds': len(matched),
        'refunded_total': round(refunded_total, 2),
        'unmatched_refunds': unmatched[:20],
        'suspected_duplicate_charges': dups[:20],
        'duplicate_amount_at_risk': round(sum(d['amount'] for d in dups), 2),
        'top_refund_merchants': [
            {'merchant': k, **{kk: (round(vv, 2) if isinstance(vv, float) else vv)
                               for kk, vv in v.items()}}
            for k, v in sorted(by_merchant.items(),
                               key=lambda kv: -kv[1]['amount'])[:8]],
        'pairs': matched[:30],
        'note': ('同商户同金额同日两笔支出记为疑似重复扣费，若为正常多次消费请忽略'
                 if dups else None),
    }


# ─── 现金流结构 ──────────────────────────────────────────────────────────────

def cashflow(txs: List[Dict], period: str = 'M',
             category_dict_path: str = None) -> Optional[Dict]:
    if not txs:
        return None
    cat = categorize(txs, category_dict_path)
    by_p: Dict[str, Dict[str, float]] = defaultdict(
        lambda: {'income': 0.0, 'expense': 0.0, 'refund': 0.0, 'n': 0})
    pay: Dict[str, float] = defaultdict(float)
    weekday_exp = weekend_exp = 0.0
    days = set()
    for t in txs:
        if t['direction'] == 'neutral':
            continue
        p = by_p[_period_key(t['date'], period)]
        p['n'] += 1
        if t['is_refund'] and t['flow'] > 0:
            p['refund'] += t['amount']
        elif t['direction'] == 'income':
            p['income'] += t['amount']
        elif t['direction'] == 'expense':
            p['expense'] += t['amount']
            pay[t['pay_method'] or '(未知)'] += t['amount']
            days.add(t['date'])
            if t['date'].weekday() >= 5:
                weekend_exp += t['amount']
            else:
                weekday_exp += t['amount']
    series = []
    for k in sorted(by_p):
        p = by_p[k]
        net_exp = p['expense'] - p['refund']
        net = p['income'] - net_exp
        series.append({
            'period': k, 'income': round(p['income'], 2),
            'expense': round(net_exp, 2), 'net': round(net, 2),
            'savings_rate': (round(net / p['income'], 4) if p['income'] > 0 else None),
            'n': p['n'],
        })
    tot_inc = sum(s['income'] for s in series)
    tot_exp = sum(s['expense'] for s in series)
    pay_total = sum(pay.values()) or 1.0
    exp_series = [s['expense'] for s in series]
    return {
        'period': period,
        'series': series,
        'total_income': round(tot_inc, 2),
        'total_expense': round(tot_exp, 2),
        'net': round(tot_inc - tot_exp, 2),
        'savings_rate': round((tot_inc - tot_exp) / tot_inc, 4) if tot_inc > 0 else None,
        'avg_period_expense': round(sum(exp_series) / len(exp_series), 2) if exp_series else None,
        'max_expense_period': (max(series, key=lambda s: s['expense'])['period']
                               if series else None),
        'avg_daily_expense': round(tot_exp / max(len(days), 1), 2),
        'weekend_expense_share': (round(weekend_exp / (weekend_exp + weekday_exp), 4)
                                  if weekend_exp + weekday_exp > 0 else None),
        'by_category': cat['categories'][:12],
        'essential_share': cat['essential_share'],
        'category_coverage': cat['coverage'],
        'pay_methods': [{'method': m, 'amount': round(v, 2),
                         'share': round(v / pay_total, 4)}
                        for m, v in sorted(pay.items(), key=lambda kv: -kv[1])[:8]],
        'note': (None if tot_inc > 0 else
                 '未识别到收入（无方向列且金额全为同号时全部视为支出），结余率不可用'),
    }


# ─── 账单口径异常 ────────────────────────────────────────────────────────────

def _recurring_merchant_keys(txs: List[Dict]) -> set:
    """周期性支出的商户键（房租 / 还款 / 订阅）：它们金额大且固定，
    不是"异常"，做大额 / 单日爆量检测前要剔掉。"""
    res = recurring_charges(txs)
    if not res:
        return set()
    return {i['merchant'] for i in res['items'] if i['direction'] == 'expense'}


def ledger_anomalies(txs: List[Dict], z_thresh: float = 3.5,
                     freq_thresh: int = 4, exclude_recurring: bool = True
                     ) -> Optional[Dict]:
    skip = _recurring_merchant_keys(txs) if exclude_recurring else set()
    exp = [t for t in txs if t['direction'] == 'expense' and not t['is_refund']
           and t['amount'] > 0 and t['merchant_key'] not in skip]
    if len(exp) < 20:
        return None
    logs = [math.log1p(t['amount']) for t in exp]
    med = _median(logs)
    mad = _median([abs(x - med) for x in logs]) or 1e-9
    large = []
    for t, lx in zip(exp, logs):
        z = 0.6745 * (lx - med) / mad
        if z > z_thresh:
            large.append({'date': t['date'].isoformat(), 'merchant': t['merchant_key'],
                          'amount': round(t['amount'], 2), 'robust_z': round(z, 2)})
    large.sort(key=lambda x: -x['amount'])
    amounts = sorted(t['amount'] for t in exp)

    per_day_merchant: Dict[Tuple[date, str], int] = defaultdict(int)
    for t in exp:
        if t['merchant_key']:
            per_day_merchant[(t['date'], t['merchant_key'])] += 1
    high_freq = [{'date': d.isoformat(), 'merchant': m, 'count': c}
                 for (d, m), c in per_day_merchant.items() if c >= freq_thresh]
    high_freq.sort(key=lambda x: -x['count'])

    with_hour = [t for t in exp if t['hour'] is not None]
    night = None
    if len(with_hour) >= len(exp) * 0.5:
        nt = [t for t in with_hour if 0 <= t['hour'] <= 5]
        night = {'count': len(nt),
                 'share': round(len(nt) / len(with_hour), 4),
                 'amount': round(sum(t['amount'] for t in nt), 2),
                 'top': sorted(({'date': t['date'].isoformat(), 'hour': t['hour'],
                                 'merchant': t['merchant_key'],
                                 'amount': round(t['amount'], 2)} for t in nt),
                               key=lambda x: -x['amount'])[:5]}

    daily: Dict[date, float] = defaultdict(float)
    for t in exp:
        daily[t['date']] += t['amount']
    dvals = list(daily.values())
    # 用有支出日的日均做基准：日中位数在"多数天只有一笔小额"时会小到失真（几百倍）
    davg = sum(dvals) / len(dvals) if dvals else 0.0
    p95 = _quantile(dvals, 0.95)
    spike_days = [{'date': d.isoformat(), 'amount': round(v, 2),
                   'x_daily_avg': round(v / davg, 1) if davg else None}
                  for d, v in daily.items() if v >= p95 and davg and v >= 3 * davg]
    spike_days.sort(key=lambda x: -x['amount'])
    return {
        'n_expenses': len(exp),
        'amount_p50': round(_quantile(amounts, 0.5), 2),
        'amount_p95': round(_quantile(amounts, 0.95), 2),
        'large_transactions': large[:15],
        'high_frequency_same_merchant': high_freq[:15],
        'night_transactions': night,
        'spike_days': spike_days[:10],
        'excluded_recurring_merchants': sorted(skip)[:10],
        'method': 'log1p(amount) 的 median/MAD 稳健 z（0.6745 校正），阈值 '
                  f'{z_thresh}；深夜=00:00-05:59；周期性支出商户已剔除',
    }


# ─── 实际利率反推 / XIRR ─────────────────────────────────────────────────────

def _solve_rate(f, lo: float, hi: float, tol: float = 1e-10,
                max_iter: int = 200) -> Optional[float]:
    flo, fhi = f(lo), f(hi)
    if flo is None or fhi is None or flo * fhi > 0:
        return None
    for _ in range(max_iter):
        mid = (lo + hi) / 2
        fm = f(mid)
        if fm is None:
            return None
        if abs(fm) < tol or (hi - lo) < tol:
            return mid
        if flo * fm < 0:
            hi, fhi = mid, fm
        else:
            lo, flo = mid, fm
    return (lo + hi) / 2


def apr_from_installment(principal: float, periods: int, payment: float = None,
                         fee_rate: float = None, total_interest: float = None,
                         periods_per_year: int = 12) -> Optional[Dict]:
    """从分期条款反推实际利率。三种输入任选其一：
    payment（每期还款额）/ fee_rate（每期手续费率，如花呗 0.006）/ total_interest（总利息）。
    等额本息：payment = P·r/(1-(1+r)^-n)，解 r 即每期真实利率；
    名义年化 APR = r×每年期数；有效年化 EAR = (1+r)^期数 − 1。"""
    if principal <= 0 or periods <= 0:
        return None
    if payment is None:
        if fee_rate is not None:
            payment = principal / periods + principal * fee_rate
        elif total_interest is not None:
            payment = (principal + total_interest) / periods
        else:
            return None
    if payment * periods <= principal:
        return {'principal': principal, 'periods': periods, 'payment': payment,
                'period_rate': 0.0, 'apr_nominal': 0.0, 'ear': 0.0,
                'total_interest': round(payment * periods - principal, 2),
                'note': '总还款不高于本金，无利息'}

    def f(r):
        return principal * r / (1 - (1 + r) ** (-periods)) - payment

    r = _solve_rate(f, 1e-9, 1.0)
    if r is None:
        return None
    apr = r * periods_per_year
    ear = (1 + r) ** periods_per_year - 1
    # 还款计划（本息拆分）
    bal = principal
    schedule = []
    total_int = 0.0
    for k in range(1, periods + 1):
        interest = bal * r
        princ = payment - interest
        bal -= princ
        total_int += interest
        if k <= 3 or k == periods:
            schedule.append({'period': k, 'payment': round(payment, 2),
                             'interest': round(interest, 2),
                             'principal': round(princ, 2),
                             'balance': round(max(bal, 0.0), 2)})
    nominal_fee_annual = (fee_rate * periods_per_year) if fee_rate is not None else None
    return {
        'principal': principal, 'periods': periods,
        'payment': round(payment, 2),
        'total_payment': round(payment * periods, 2),
        'total_interest': round(payment * periods - principal, 2),
        'period_rate': round(r, 6),
        'apr_nominal': round(apr, 6),
        'ear': round(ear, 6),
        'apr_nominal_pct': round(apr * 100, 2),
        'ear_pct': round(ear * 100, 2),
        'quoted_fee_rate_annualized_pct': (round(nominal_fee_annual * 100, 2)
                                           if nominal_fee_annual is not None else None),
        'schedule_head_tail': schedule,
        'note': ('标称"每期手续费率×期数"的年化只有 '
                 f'{nominal_fee_annual * 100:.2f}%，但本金逐期归还，真实年化 APR 约为其 '
                 f'{apr / nominal_fee_annual:.2f} 倍' if nominal_fee_annual else None),
    }


def xirr(flows: List[Tuple[date, float]]) -> Optional[Dict]:
    """不规则现金流内部收益率（投入为负、收回为正）。年化，ACT/365。"""
    flows = [(d, v) for d, v in flows if v != 0]
    if len(flows) < 2:
        return None
    if not (any(v < 0 for _, v in flows) and any(v > 0 for _, v in flows)):
        return None
    flows.sort()
    t0 = flows[0][0]

    def npv(r):
        try:
            return sum(v / (1 + r) ** ((d - t0).days / 365.0) for d, v in flows)
        except (OverflowError, ZeroDivisionError):
            return None

    r = _solve_rate(npv, -0.9999, 10.0)
    if r is None:
        return None
    invested = -sum(v for _, v in flows if v < 0)
    returned = sum(v for _, v in flows if v > 0)
    days = (flows[-1][0] - t0).days
    return {
        'xirr': round(r, 6), 'xirr_pct': round(r * 100, 2),
        'total_invested': round(invested, 2),
        'total_returned': round(returned, 2),
        'absolute_gain': round(returned - invested, 2),
        'simple_return_pct': round((returned - invested) / invested * 100, 2) if invested else None,
        'n_flows': len(flows),
        'first_date': t0.isoformat(), 'last_date': flows[-1][0].isoformat(),
        'holding_days': days,
        'note': ('持有不足 1 年，年化收益率会被放大，解读时看绝对收益' if days < 365 else None),
    }


# ─── Benford ─────────────────────────────────────────────────────────────────

def benford_first_digit(amounts: List[float], min_amount: float = 10.0
                        ) -> Optional[Dict]:
    """金额首位数字分布 vs Benford 期望 log10(1+1/d)。
    偏离度用 Nigrini MAD 判级；n<100 只给参考。"""
    from data_analyze import _norm_sf
    vals = [abs(a) for a in amounts if a is not None and abs(a) >= min_amount]
    n = len(vals)
    if n < 30:
        return None
    counts = [0] * 10
    for v in vals:
        s = f'{v:.10g}'.lstrip('0.')
        d = next((int(ch) for ch in s if ch.isdigit() and ch != '0'), None)
        if d:
            counts[d] += 1
    n = sum(counts[1:])
    rows, chi2, mad = [], 0.0, 0.0
    for d in range(1, 10):
        exp_p = math.log10(1 + 1 / d)
        obs_p = counts[d] / n
        e = exp_p * n
        chi2 += (counts[d] - e) ** 2 / e
        mad += abs(obs_p - exp_p)
        rows.append({'digit': d, 'observed': counts[d],
                     'observed_pct': round(obs_p * 100, 2),
                     'expected_pct': round(exp_p * 100, 2),
                     'diff_pct': round((obs_p - exp_p) * 100, 2)})
    mad /= 9
    dof = 8
    x = chi2 / dof
    z = ((x ** (1 / 3)) - (1 - 2 / (9 * dof))) / math.sqrt(2 / (9 * dof))
    p = _norm_sf(z)
    if mad < 0.006:
        level = 'close_conformity'
    elif mad < 0.012:
        level = 'acceptable_conformity'
    elif mad < 0.015:
        level = 'marginal_conformity'
    else:
        level = 'nonconformity'
    worst = max(rows, key=lambda r: abs(r['diff_pct']))
    return {
        'n': n, 'min_amount': min_amount,
        'digits': rows,
        'chi2': round(chi2, 3), 'p_value': round(p, 6),
        'mad': round(mad, 5), 'conformity': level,
        'most_deviant_digit': worst,
        'caveat': ('样本 <100，Benford 检验功效不足，结论仅供参考' if n < 100 else
                   None),
        'note': ('金额首位分布明显偏离 Benford（常见于人为拆分、固定价目表或造假），'
                 '需结合业务解释，不能单独定性' if level == 'nonconformity' else None),
    }


# ─── 拆单 / 价格方差 / 重复付款 / 账龄 / 期末突击 ─────────────────────────────

def split_orders(txs: List[Dict], threshold: float, window_days: int = 3,
                 near_ratio: float = 0.8) -> Optional[Dict]:
    """同一实体在 window_days 内 ≥2 笔各自低于阈值、合计 ≥ 阈值的支出 → 疑似拆单。"""
    exp = [t for t in txs if t['direction'] != 'income' and t['amount'] > 0]
    if not exp or threshold <= 0:
        return None
    by_e: Dict[str, List[Dict]] = defaultdict(list)
    for t in exp:
        by_e[t['merchant_key'] or '(无实体)'].append(t)
    groups = []
    near_total = sum(1 for t in exp if near_ratio * threshold <= t['amount'] < threshold)
    for ent, items in by_e.items():
        # 链式聚簇：同实体、各自低于阈值、相邻间隔 ≤ window_days 的连续单据归一簇。
        # 不用固定窗口贪心——锚点落在噪声单上会把真实拆单簇切成两半
        under = sorted((t for t in items if t['amount'] < threshold),
                       key=lambda t: t['date'])
        cluster: List[Dict] = []

        def _flush():
            if len(cluster) < 2 or sum(t['amount'] for t in cluster) < threshold:
                return
            near = [round(t['amount'], 2) for t in cluster
                    if t['amount'] >= near_ratio * threshold]
            span = (cluster[-1]['date'] - cluster[0]['date']).days
            # 报告条件：≥2 笔卡在审批线下沿（强信号），或短窗口内 2~5 笔小簇合计过线。
            # 长链条的日常小单流水（频繁小额采购）不算拆单，否则全是误报
            strong = len(near) >= 2
            compact = 2 <= len(cluster) <= 5 and span <= window_days
            if strong or compact:
                groups.append({
                    'entity': ent,
                    'start': cluster[0]['date'].isoformat(),
                    'end': cluster[-1]['date'].isoformat(),
                    'n': len(cluster),
                    'total': round(sum(t['amount'] for t in cluster), 2),
                    'amounts': [round(t['amount'], 2) for t in cluster][:12],
                    'near_threshold_count': len(near),
                    'near_threshold_amounts': near[:10],
                    'signal': 'strong' if strong else 'moderate',
                })

        for t in under:
            if cluster and (t['date'] - cluster[-1]['date']).days > window_days:
                _flush()
                cluster = []
            cluster.append(t)
        _flush()
    if not groups:
        return {'threshold': threshold, 'window_days': window_days,
                'n_groups': 0, 'near_threshold_txns': near_total,
                'near_threshold_share': round(near_total / len(exp), 4),
                'groups': [], 'note': '未发现拆单形态'}
    groups.sort(key=lambda g: (-g['near_threshold_count'], -g['total']))
    by_entity: Dict[str, int] = defaultdict(int)
    for g in groups:
        by_entity[g['entity']] += 1
    return {
        'threshold': threshold, 'window_days': window_days,
        'n_groups': len(groups),
        'total_amount_in_groups': round(sum(g['total'] for g in groups), 2),
        'near_threshold_txns': near_total,
        'near_threshold_share': round(near_total / len(exp), 4),
        'top_entities': [{'entity': e, 'groups': c} for e, c in
                         sorted(by_entity.items(), key=lambda kv: -kv[1])[:10]],
        'groups': groups[:30],
        'note': '拆单判定是形态线索，需核对审批记录后才能定性',
    }


def price_variance(records: list, item_col: str, price_col: str = None,
                   amount_col: str = None, qty_col: str = None,
                   entity_col: str = None, date_col: str = None,
                   tol: float = 0.2) -> Optional[Dict]:
    rows = []
    for i, r in enumerate(records):
        item = str(r.get(item_col, '')).strip()
        if not item:
            continue
        qty = parse_money(r.get(qty_col)) if qty_col else None
        if price_col:
            price = parse_money(r.get(price_col))
        elif amount_col and qty_col:
            amt = parse_money(r.get(amount_col))
            price = (amt / qty) if (amt is not None and qty) else None
        else:
            return None
        if price is None or price <= 0:
            continue
        rows.append({'idx': i, 'item': item, 'price': price,
                     'qty': qty if qty and qty > 0 else 1.0,
                     'entity': str(r.get(entity_col, '')).strip() if entity_col else '',
                     'date': (parse_col_date(records, date_col, r.get(date_col)) if date_col else None)})
    if not rows:
        return None
    by_item: Dict[str, List[Dict]] = defaultdict(list)
    for x in rows:
        by_item[x['item']].append(x)
    items_out = []
    for item, xs in by_item.items():
        if len(xs) < 3:
            continue
        prices = [x['price'] for x in xs]
        med = _median(prices)
        mean = sum(prices) / len(prices)
        sd = math.sqrt(sum((p - mean) ** 2 for p in prices) / max(len(prices) - 1, 1))
        cv = sd / mean if mean else 0.0
        outliers = [{'row': x['idx'], 'price': round(x['price'], 4),
                     'entity': x['entity'],
                     'date': x['date'].isoformat() if x['date'] else None,
                     'over_median_pct': round((x['price'] / med - 1) * 100, 1)}
                    for x in xs if x['price'] > med * (1 + tol)]
        outliers.sort(key=lambda o: -o['over_median_pct'])
        by_ent: Dict[str, List[float]] = defaultdict(list)
        for x in xs:
            if x['entity']:
                by_ent[x['entity']].append(x['price'])
        ent_rows = sorted(({'entity': e, 'median_price': round(_median(ps), 4),
                            'n': len(ps)} for e, ps in by_ent.items()),
                          key=lambda z: z['median_price'])
        best = ent_rows[0]['median_price'] if ent_rows else min(prices)
        potential = sum((x['price'] - best) * x['qty'] for x in xs if x['price'] > best)
        items_out.append({
            'item': item, 'n': len(xs),
            'median_price': round(med, 4), 'min_price': round(min(prices), 4),
            'max_price': round(max(prices), 4),
            'cv': round(cv, 4),
            'max_over_min_pct': round((max(prices) / min(prices) - 1) * 100, 1),
            'by_entity': ent_rows[:8],
            'cheapest_entity': ent_rows[0]['entity'] if ent_rows else None,
            'costliest_entity': ent_rows[-1]['entity'] if ent_rows else None,
            'potential_saving': round(potential, 2),
            'outlier_orders': outliers[:5],
        })
    if not items_out:
        return None
    items_out.sort(key=lambda z: -z['potential_saving'])
    return {
        'n_items': len(items_out),
        'total_potential_saving': round(sum(z['potential_saving'] for z in items_out), 2),
        'high_variance_items': [z['item'] for z in items_out if z['cv'] >= 0.25][:10],
        'items': items_out[:20],
        'tol': tol,
        'note': 'potential_saving = Σ(单价 − 最低供应商中位价)×数量，是上限而非可实现值',
    }


def duplicate_payments(txs: List[Dict], records: list, window_days: int = 7,
                       ref_col: str = None) -> Optional[Dict]:
    exp = [t for t in txs if t['direction'] != 'income' and t['amount'] > 0]
    if not exp:
        return None
    by_key: Dict[Tuple[str, float], List[Dict]] = defaultdict(list)
    for t in exp:
        by_key[(t['merchant_key'], round(t['amount'], 2))].append(t)
    pairs = []
    for (mk, amt), items in by_key.items():
        if len(items) < 2:
            continue
        items.sort(key=lambda t: t['date'])
        for i in range(len(items) - 1):
            gap = (items[i + 1]['date'] - items[i]['date']).days
            if gap <= window_days:
                pairs.append({'entity': mk, 'amount': amt,
                              'dates': [items[i]['date'].isoformat(),
                                        items[i + 1]['date'].isoformat()],
                              'gap_days': gap,
                              'rows': [items[i]['idx'], items[i + 1]['idx']]})
    dup_refs = []
    if ref_col:
        by_ref: Dict[str, List[int]] = defaultdict(list)
        for t in exp:
            ref = str(records[t['idx']].get(ref_col, '')).strip()
            if ref:
                by_ref[ref].append(t['idx'])
        dup_refs = [{'ref': ref, 'rows': idxs, 'n': len(idxs)}
                    for ref, idxs in by_ref.items() if len(idxs) > 1]
        dup_refs.sort(key=lambda d: -d['n'])
    pairs.sort(key=lambda p: -p['amount'])
    return {
        'window_days': window_days,
        'n_pairs': len(pairs),
        'amount_at_risk': round(sum(p['amount'] for p in pairs), 2),
        'pairs': pairs[:30],
        'duplicate_refs': dup_refs[:20],
        'note': ('同实体同金额近日期成对出现，可能是分批付款或真实重复，需核对票据'
                 if pairs else '未发现重复付款形态'),
    }


def payables_aging(records: list, invoice_date_col: str, paid_date_col: str = None,
                   due_col: str = None, terms_days: int = 30,
                   amount_col: str = None, entity_col: str = None,
                   asof: str = None) -> Optional[Dict]:
    rows = []
    max_seen = None
    for i, r in enumerate(records):
        inv = parse_col_date(records, invoice_date_col, r.get(invoice_date_col))
        if inv is None:
            continue
        paid = parse_col_date(records, paid_date_col, r.get(paid_date_col)) if paid_date_col else None
        due = parse_col_date(records, due_col, r.get(due_col)) if due_col else None
        if due is None:
            due = inv + timedelta(days=terms_days)
        amt = parse_money(r.get(amount_col)) if amount_col else None
        ent = str(r.get(entity_col, '')).strip() if entity_col else ''
        rows.append({'idx': i, 'inv': inv, 'paid': paid, 'due': due,
                     'amount': abs(amt) if amt is not None else 1.0, 'entity': ent})
        for d in (inv, paid, due):
            if d and (max_seen is None or d > max_seen):
                max_seen = d
    if not rows:
        return None
    as_of = parse_date(asof) if asof else max_seen
    buckets = {'current': 0.0, '1-30': 0.0, '31-60': 0.0, '61-90': 0.0, '90+': 0.0}
    paid_rows = [x for x in rows if x['paid'] is not None]
    open_rows = [x for x in rows if x['paid'] is None]
    late_paid = [x for x in paid_rows if x['paid'] > x['due']]
    dpo_days = [(x['paid'] - x['inv']).days for x in paid_rows]
    overdue_open = []
    for x in open_rows:
        age = (as_of - x['due']).days
        if age <= 0:
            buckets['current'] += x['amount']
        else:
            overdue_open.append({**x, 'overdue_days': age})
            if age <= 30:
                buckets['1-30'] += x['amount']
            elif age <= 60:
                buckets['31-60'] += x['amount']
            elif age <= 90:
                buckets['61-90'] += x['amount']
            else:
                buckets['90+'] += x['amount']
    by_ent: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {'n_paid': 0, 'late': 0, 'dpo_sum': 0, 'open_amount': 0.0,
                 'overdue_amount': 0.0})
    for x in paid_rows:
        e = by_ent[x['entity'] or '(无实体)']
        e['n_paid'] += 1
        e['dpo_sum'] += (x['paid'] - x['inv']).days
        e['late'] += 1 if x['paid'] > x['due'] else 0
    for x in open_rows:
        e = by_ent[x['entity'] or '(无实体)']
        e['open_amount'] += x['amount']
        if (as_of - x['due']).days > 0:
            e['overdue_amount'] += x['amount']
    ent_rows = []
    for e, v in by_ent.items():
        ent_rows.append({
            'entity': e, 'n_paid': v['n_paid'],
            'avg_days_to_pay': round(v['dpo_sum'] / v['n_paid'], 1) if v['n_paid'] else None,
            'late_rate': round(v['late'] / v['n_paid'], 4) if v['n_paid'] else None,
            'open_amount': round(v['open_amount'], 2),
            'overdue_amount': round(v['overdue_amount'], 2),
        })
    ent_rows.sort(key=lambda z: (-z['overdue_amount'], -(z['late_rate'] or 0)))
    overdue_open.sort(key=lambda x: -x['overdue_days'])
    open_total = sum(x['amount'] for x in open_rows)
    return {
        'as_of': as_of.isoformat(),
        'terms_days_default': terms_days,
        'n_invoices': len(rows), 'n_paid': len(paid_rows), 'n_open': len(open_rows),
        'avg_days_to_pay': round(sum(dpo_days) / len(dpo_days), 1) if dpo_days else None,
        'median_days_to_pay': round(_median(dpo_days), 1) if dpo_days else None,
        'late_payment_rate': round(len(late_paid) / len(paid_rows), 4) if paid_rows else None,
        'open_amount': round(open_total, 2),
        'overdue_amount': round(sum(buckets[k] for k in ('1-30', '31-60', '61-90', '90+')), 2),
        'aging_buckets': {k: round(v, 2) for k, v in buckets.items()},
        'by_entity': ent_rows[:15],
        'worst_overdue': [{'row': x['idx'], 'entity': x['entity'],
                           'amount': round(x['amount'], 2),
                           'due': x['due'].isoformat(),
                           'overdue_days': x['overdue_days']}
                          for x in overdue_open[:10]],
        'note': ('未给 --amount-col，账龄分桶按笔数计（每笔权重 1）'
                 if not amount_col else None),
    }


def period_end_spike(txs: List[Dict], period: str = 'M', last_days: int = 5
                     ) -> Optional[Dict]:
    exp = [t for t in txs if t['direction'] != 'income' and t['amount'] > 0]
    if len(exp) < 20:
        return None
    from data_business import _period_span_end
    by_p: Dict[str, Dict[str, float]] = defaultdict(lambda: {'total': 0.0, 'tail': 0.0,
                                                             'days': 0})
    for t in exp:
        k = _period_key(t['date'], period)
        end = _period_span_end(t['date'], period)
        p = by_p[k]
        p['total'] += t['amount']
        if (end - t['date']).days < last_days:
            p['tail'] += t['amount']
    rows = []
    for k in sorted(by_p):
        p = by_p[k]
        if p['total'] <= 0:
            continue
        # 期望占比 = 末 N 天 / 期长（月按 30.4、季按 91.3、年 365）
        plen = {'M': 30.4375, 'Q': 91.3125, 'Y': 365.25, 'W': 7}.get(period.upper(), 30.4375)
        expected = last_days / plen
        share = p['tail'] / p['total']
        rows.append({'period': k, 'total': round(p['total'], 2),
                     'tail_share': round(share, 4),
                     'expected_share': round(expected, 4),
                     'ratio': round(share / expected, 2) if expected else None})
    flagged = [r for r in rows if r['ratio'] and r['ratio'] >= 1.5]
    return {
        'period': period, 'last_days': last_days,
        'series': rows,
        'flagged_periods': flagged,
        'avg_ratio': round(sum(r['ratio'] for r in rows if r['ratio']) / len(rows), 2) if rows else None,
        'note': ('期末支出占比明显高于均匀预期（≥1.5 倍），常见于突击花预算或集中结算'
                 if flagged else '未见期末突击形态'),
    }


# ─── CLI ─────────────────────────────────────────────────────────────────────

def main():
    from result_store import add_out_arg, save_result, print_result
    import argparse
    p = argparse.ArgumentParser(description='小虎流水台账分析工具（账单 / 支付 / 采购）')
    p.add_argument('file')
    p.add_argument('--encoding', default='utf-8')
    p.add_argument('--date-col', dest='date_col', default=None)
    p.add_argument('--amount-col', dest='amount_col', default=None)
    p.add_argument('--merchant-col', '--entity-col', dest='merchant_col', default=None,
                   help='商户 / 交易对方 / 供应商列（两个参数名等价）')
    p.add_argument('--direction-col', dest='direction_col', default=None,
                   help='收/支方向列（支付宝"收/支"、微信"收/支"、银行"借贷"）')
    p.add_argument('--category-col', dest='category_col', default=None,
                   help='已有类目列（如支付宝"交易分类"），优先沿用')
    p.add_argument('--pay-method-col', dest='pay_method_col', default=None)
    p.add_argument('--status-col', dest='status_col', default=None,
                   help='交易状态列（含"退款"字样用于退款识别）')
    p.add_argument('--category-dict', dest='category_dict', default=None,
                   help='自定义类目词典 JSON：{类目: [关键词...]}')
    p.add_argument('--period', default='M', choices=['D', 'W', 'M', 'Q', 'Y'])
    p.add_argument('--window-days', dest='window_days', type=int, default=None)
    p.add_argument('--threshold', type=float, default=None, help='拆单审批阈值')
    p.add_argument('--item-col', dest='item_col', default=None)
    p.add_argument('--price-col', dest='price_col', default=None)
    p.add_argument('--qty-col', dest='qty_col', default=None)
    p.add_argument('--ref-col', dest='ref_col', default=None, help='票号 / 单号列')
    p.add_argument('--invoice-date-col', dest='invoice_date_col', default=None)
    p.add_argument('--paid-date-col', dest='paid_date_col', default=None)
    p.add_argument('--due-col', dest='due_col', default=None)
    p.add_argument('--terms-days', dest='terms_days', type=int, default=30)
    p.add_argument('--asof', default=None, help='账龄基准日，缺省=数据最大日期')
    p.add_argument('--last-days', dest='last_days', type=int, default=5)
    p.add_argument('--principal', type=float, default=None)
    p.add_argument('--payment', type=float, default=None, help='每期还款额')
    p.add_argument('--periods', type=int, default=None, help='期数')
    p.add_argument('--fee-rate', dest='fee_rate', type=float, default=None,
                   help='每期手续费率（花呗 12 期 0.006 这类），与 --payment 二选一')
    p.add_argument('--total-interest', dest='total_interest', type=float, default=None)
    p.add_argument('--periods-per-year', dest='ppy', type=int, default=12)
    p.add_argument('--final-value', dest='final_value', type=float, default=None,
                   help='XIRR：当前持仓市值，作为最后一笔流入')
    p.add_argument('--min-amount', dest='min_amount', type=float, default=10.0)
    p.add_argument('--tol', type=float, default=0.2, help='价格方差异常阈值（相对中位数）')
    for flag, hlp in (('categorize', '类目归一'), ('recurring', '周期性扣款'),
                      ('refunds', '退款配对 + 重复扣费'), ('cashflow', '现金流结构'),
                      ('anomalies', '账单异常'), ('apr', '实际利率反推'),
                      ('xirr', '不规则现金流 IRR'), ('benford', 'Benford 检验'),
                      ('split-orders', '拆单检测'), ('price-variance', '价格方差'),
                      ('duplicate-payments', '重复付款'), ('aging', '应付账龄'),
                      ('period-end-spike', '期末突击')):
        p.add_argument(f'--{flag}', dest=flag.replace('-', '_'), action='store_true',
                       help=hlp)
    add_out_arg(p)
    args = p.parse_args()

    def die(msg: str, extra: Dict = None):
        payload = {'file': args.file, 'error': msg}
        if extra:
            payload.update(extra)
        print(json.dumps(payload, ensure_ascii=False))
        print(f'[data_ledger] {msg}', file=sys.stderr)
        sys.exit(2)

    output: Dict[str, Any] = {'file': args.file}
    # --apr 不需要数据文件
    if args.apr:
        if args.file in ('-', 'none', 'NONE') or not os.path.exists(args.file):
            records = []
        else:
            records = []
        if not (args.principal and args.periods):
            die('--apr 需要 --principal --periods，并给 --payment / --fee-rate / '
                '--total-interest 之一')
        res = apr_from_installment(args.principal, args.periods, args.payment,
                                   args.fee_rate, args.total_interest, args.ppy)
        output['apr'] = res or {'note': '无法求解（检查还款额是否合理）'}
        path = save_result(output, 'data_ledger', args, p)
        print_result(output, args, path)
        return

    try:
        records = load_data(args.file, encoding=args.encoding)
    except (ValueError, OSError) as e:
        die(str(e))
    seen_keys = set()
    for r in records[:500]:
        seen_keys.update(r.keys())
    named = [c for c in [args.date_col, args.amount_col, args.merchant_col,
                         args.direction_col, args.category_col, args.pay_method_col,
                         args.status_col, args.item_col, args.price_col, args.qty_col,
                         args.ref_col, args.invoice_date_col, args.paid_date_col,
                         args.due_col] if c]
    missing = [c for c in dict.fromkeys(named) if c not in seen_keys]
    if missing:
        die(f'列不存在: {missing}', {'available_columns': sorted(seen_keys)})

    need_txs = any([args.categorize, args.recurring, args.refunds, args.cashflow,
                    args.anomalies, args.xirr, args.benford, args.split_orders,
                    args.duplicate_payments, args.period_end_spike])
    txs, meta = [], {}
    if need_txs:
        if not (args.date_col and args.amount_col):
            die('该模式需要 --date-col 与 --amount-col')
        txs, meta = prepare_ledger(records, args.date_col, args.amount_col,
                                   args.merchant_col, args.direction_col,
                                   args.category_col, args.pay_method_col,
                                   args.status_col)
        if not txs:
            die(f"没有可用流水：日期解析失败 {meta.get('n_bad_date')} 行、"
                f"金额解析失败 {meta.get('n_bad_amount')} 行，检查 --date-col/--amount-col")
        output['ledger_meta'] = meta
        if meta['direction_source'] == 'all_expense':
            output.setdefault('warnings', []).append(
                '未提供 --direction-col 且金额全为同号，已把全部流水视为支出；'
                '如数据含收入请指定方向列')
        if meta['n_bad_date'] or meta['n_bad_amount']:
            output.setdefault('warnings', []).append(
                f"跳过 {meta['n_bad_date']} 行日期无法解析、"
                f"{meta['n_bad_amount']} 行金额无法解析")

    ran = False
    if args.categorize:
        ran = True
        output['categorize'] = categorize(txs, args.category_dict)
    if args.recurring:
        ran = True
        if not args.merchant_col:
            die('--recurring 需要 --merchant-col（商户 / 交易对方列）')
        output['recurring'] = recurring_charges(txs) or {'note': '未识别到周期性扣款（需同商户 ≥3 次、间隔稳定）'}
    if args.refunds:
        ran = True
        if not args.merchant_col:
            die('--refunds 需要 --merchant-col')
        output['refunds'] = refunds_and_duplicates(txs, args.window_days or 30) or {'note': '无数据'}
    if args.cashflow:
        ran = True
        output['cashflow'] = cashflow(txs, args.period, args.category_dict) or {'note': '无数据'}
    if args.anomalies:
        ran = True
        output['anomalies'] = ledger_anomalies(txs) or {'note': '支出笔数不足（需 ≥20）'}
    if args.xirr:
        ran = True
        flows = [(t['date'], t['flow']) for t in txs if t['flow'] != 0]
        if args.final_value is not None:
            asof = parse_date(args.asof) if args.asof else max(t['date'] for t in txs)
            flows.append((asof, abs(args.final_value)))
        output['xirr'] = xirr(flows) or {
            'note': '现金流需同时含投入（负 / 支出）与收回（正 / 收入），且 ≥2 笔；'
                    '持仓未赎回时给 --final-value'}
    if args.benford:
        ran = True
        res = benford_first_digit([t['amount'] for t in txs], args.min_amount)
        output['benford'] = res or {'note': f'≥{args.min_amount} 的金额不足 30 笔'}
    if args.split_orders:
        ran = True
        if args.threshold is None:
            die('--split-orders 需要 --threshold（审批阈值金额）')
        output['split_orders'] = split_orders(txs, args.threshold, args.window_days or 3) or {'note': '无支出数据'}
    if args.price_variance:
        ran = True
        if not args.item_col or not (args.price_col or (args.amount_col and args.qty_col)):
            die('--price-variance 需要 --item-col 与 --price-col（或 --amount-col + --qty-col）')
        output['price_variance'] = price_variance(
            records, args.item_col, args.price_col, args.amount_col, args.qty_col,
            args.merchant_col, args.date_col, args.tol) or {'note': '每个品类 / SKU 需 ≥3 条有效单价'}
    if args.duplicate_payments:
        ran = True
        if not args.merchant_col:
            die('--duplicate-payments 需要 --entity-col（供应商列）')
        output['duplicate_payments'] = duplicate_payments(
            txs, records, args.window_days or 7, args.ref_col) or {'note': '无支出数据'}
    if args.aging:
        ran = True
        if not args.invoice_date_col:
            die('--aging 需要 --invoice-date-col，并给 --paid-date-col 和/或 --due-col')
        if args.paid_date_col is None and args.due_col is None:
            output.setdefault('warnings', []).append(
                '未给 --paid-date-col / --due-col：全部视为未付款，账期按 --terms-days 推算')
        output['aging'] = payables_aging(
            records, args.invoice_date_col, args.paid_date_col, args.due_col,
            args.terms_days, args.amount_col, args.merchant_col, args.asof
        ) or {'note': '开票日期列无可解析值'}
    if args.period_end_spike:
        ran = True
        output['period_end_spike'] = period_end_spike(
            txs, args.period, args.last_days) or {'note': '支出笔数不足（需 ≥20）'}

    if not ran:
        p.print_help()
        sys.exit(2)
    path = save_result(output, 'data_ledger', args, p)
    print_result(output, args, path)


if __name__ == '__main__':
    main()

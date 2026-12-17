/** Compare paired visualization results, inspect the evidence and export the evaluation. */
'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

import './report.css';

const versions = ['old', 'latest'] as const;
const labels = { old: '旧版', latest: '最新版' };
const filters = {
  all: '全部',
  win: '新增通过',
  loss: '退步',
  miss: '均未通过',
  same: '均通过',
  extension: '扩展题',
  unsupported: '标答暂不支持',
  review: '重点复核',
};
type Filter = keyof typeof filters;
const checks = {
  chartType: '图表类型',
  requiredAnnotation: '必要标注',
  forbiddenAnnotation: '禁止标注',
  selector: '标注定位',
};
const errors: Record<string, string> = {
  schema: '配置无效',
  generation: '生成失败',
  timeout: '请求超时',
  transient: '服务异常',
  provider: '调用失败',
};
type Result = {
  passed: boolean;
  auto: boolean;
  chartType: string | null;
  config: unknown;
  mounted: boolean | null;
  preview: string | null;
  error: string | null;
  checks: Record<keyof typeof checks, boolean>;
  selectorMatch: string;
  renderErrors: string[];
  durationMs: number;
  tokens: number;
  retries: number;
  retryTokens: number;
  finishedAt: string;
};
type Row = {
  id: string;
  group: string;
  goal: string;
  question: string;
  data: unknown;
  extension: boolean;
  unsupported: { type: string; name: string } | null;
  expected: { chartTypes: (string | null)[]; expression: string };
  review: string;
  attention: boolean;
  old: Result;
  latest: Result;
};
type Metrics = {
  commit: string;
  renderer: string | null;
  startedAt: string;
  finishedAt: string;
  passed: number;
  auto: number;
  html: number;
  mounted: number;
  types: number;
  tokens: number;
  retries: number;
  retryTokens: number;
  medianMs: number;
};
export type Snapshot = {
  startedAt: string;
  finishedAt: string;
  model: string;
  inputHash: string;
  rows: Row[];
  summary: { old: Metrics; latest: Metrics };
};
const status = (r: Row) => (r.old.passed ? (r.latest.passed ? 'same' : 'loss') : r.latest.passed ? 'win' : 'miss');
const chart = (r: Result) => (r.error ? errors[r.error] : r.chartType || '未出图');
function reason(r: Result) {
  if (r.error) return errors[r.error];
  const problems = (Object.keys(checks) as Array<keyof typeof checks>)
    .filter((k) => !r.checks[k])
    .map((k) => checks[k] + '未通过');
  if (r.mounted === false) problems.push('渲染失败');
  return problems.join('、') || (r.mounted ? '通过' : '符合不出图预期');
}
const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (n: number, total: number) => ((100 * n) / total).toFixed(1) + '%';
const seconds = (ms: number) => (ms / 1000).toFixed(1) + ' 秒';
const time = (iso: string) => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
const arrow = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

function downloadFile(filename: string, contents: string, type: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function downloadCsv(rows: Row[], report: Snapshot) {
  const table = [
    [
      'ID',
      '场景',
      '目标',
      '问题',
      '题组',
      '标答图型',
      '原生支持情况',
      '可接受输出',
      '变化',
      '版本',
      '提交',
      '模型',
      '题集指纹',
      '输出',
      '自动检查',
      '渲染',
      '基础功能',
      '原因',
      'Token',
      '耗时(ms)',
      '重试次数',
      '完成时间（上海）',
      '重点复核',
      '内容复核',
    ],
  ];
  for (const r of rows)
    for (const key of versions) {
      const a = r[key];
      table.push([
        r.id,
        r.group,
        r.goal,
        r.question,
        r.extension ? '扩展' : '核心',
        r.unsupported?.name ?? r.expected.chartTypes[0] ?? '不出图',
        r.unsupported ? '暂不支持' : r.expected.chartTypes[0] ? '支持' : '无需出图',
        r.expected.chartTypes.map((t) => t ?? '不出图').join(' / '),
        filters[status(r)],
        labels[key],
        report.summary[key].commit,
        report.model,
        report.inputHash,
        chart(a),
        a.auto ? '通过' : '未通过',
        a.mounted === null ? '无页面' : a.mounted ? '成功' : '失败',
        a.passed ? '通过' : '未通过',
        reason(a),
        String(a.tokens),
        String(a.durationMs),
        String(a.retries),
        time(a.finishedAt),
        r.attention ? '是' : '否',
        r.review,
      ]);
    }
  const text = table.map((line) => line.map((value) => '"' + value.replace(/"/g, '""') + '"').join(',')).join('\r\n');
  downloadFile('AVA-可视化评测.csv', '\uFEFF' + text, 'text/csv;charset=utf-8');
}

function Evidence({ result, label, goal }: { result: Result; label: string; goal: string }) {
  const modal = useRef<HTMLDialogElement>(null);
  const image = result.preview;
  const title = label + ' · ' + goal;
  return (
    <section>
      <div className="between">
        <b>
          {label} · {chart(result)}
        </b>
        <small>
          {fmt(result.tokens)} tokens　{seconds(result.durationMs)}
        </small>
      </div>
      {image ? (
        <>
          <button className="pic" aria-label={'放大' + title} onClick={() => modal.current?.showModal()}>
            <img loading="lazy" width="800" height="480" src={image} alt={title} />
          </button>
          <dialog
            ref={modal}
            aria-label={title}
            onClick={(e) => {
              if (e.target === modal.current) modal.current.close();
            }}
          >
            <div className="between">
              <b>{title}</b>
              <button onClick={() => modal.current?.close()}>关闭 ×</button>
            </div>
            <img loading="lazy" src={image} alt={title} />
          </dialog>
        </>
      ) : (
        <div className="empty">{result.mounted === false ? '渲染失败' : chart(result)}</div>
      )}
      <p className={result.passed ? 'win' : 'loss'}>{reason(result)}</p>
      <details className="more">
        <summary>配置与检查结果{arrow}</summary>
        <pre>{JSON.stringify(result, null, 2)}</pre>
      </details>
    </section>
  );
}

function Case({ row, index }: { row: Row; index: number }) {
  const change = status(row);
  return (
    <details id={row.id} className="item">
      <summary className="grid">
        <span className="number">{String(index + 1).padStart(2, '0')}</span>
        <b>
          {row.goal}
          {row.unsupported ? (
            <span className="unsupported">{row.unsupported.name} · 暂不支持</span>
          ) : (
            row.extension && <small> · 扩展</small>
          )}
        </b>
        {versions.map((v) => (
          <span key={v} className="status">
            <span className={'icon ' + (row[v].passed ? 'ok' : 'bad')} aria-label={row[v].passed ? '通过' : '未通过'}>
              {row[v].passed ? '✓' : '×'}
            </span>
            <span>{chart(row[v])}</span>
          </span>
        ))}
        <span className={change}>{filters[change]}</span>
        {arrow}
      </summary>
      <div className="contents">
        <div className="between">
          <small>
            {row.group} · {row.id}
          </small>
          <a href={'#' + row.id}>本题链接</a>
        </div>
        <h3>{row.question}</h3>
        <p>
          标答　
          {row.unsupported ? (
            <span className="unsupported">{row.unsupported.name} · AVA 暂不支持</span>
          ) : (
            row.expected.chartTypes[0] ?? '不出图'
          )}
          {(row.unsupported || row.expected.chartTypes.length > 1) && (
            <>　可接受输出　{row.expected.chartTypes.map((t) => t ?? '不出图').join(' / ')}</>
          )}
        </p>
        <p>预期　{row.expected.expression}</p>
        {row.review && (
          <p className="note">
            <b>{row.attention ? '重点复核' : '内容复核'}　</b>
            {row.review}
          </p>
        )}
        <div className="sides">
          {versions.map((v) => (
            <Evidence result={row[v]} key={v} label={labels[v]} goal={row.goal} />
          ))}
        </div>
        <details className="more">
          <summary>原始数据与评分要求{arrow}</summary>
          <pre>{JSON.stringify({ data: row.data, expected: row.expected }, null, 2)}</pre>
        </details>
      </div>
    </details>
  );
}

export default function Report({ report }: { report: Snapshot }) {
  const {
    rows,
    summary: { old, latest },
  } = report;
  const [filter, setFilter] = useState<Filter>('all');
  const [group, setGroup] = useState('');
  const [query, setQuery] = useState('');
  const [issue, setIssue] = useState('');
  const [copyFallback, setCopyFallback] = useState('');
  const [copied, setCopied] = useState(false);
  const issues: Record<string, (r: Row) => boolean> = {
    最新版未通过: (r) => !r.latest.passed,
    调用或配置出错: (r) => Boolean(r.latest.error),
    选图不符: (r) => !r.latest.error && !r.latest.checks.chartType,
    标注不符: (r) =>
      !r.latest.error &&
      (!r.latest.checks.requiredAnnotation || !r.latest.checks.forbiddenAnnotation || !r.latest.checks.selector),
    渲染失败: (r) => r.latest.mounted === false,
  };
  const types = new Set(rows.map((r) => r.expected.chartTypes[0]).filter(Boolean));
  const absent = [...types].filter((type) => !rows.some((r) => r.latest.chartType === type));

  const n = rows.length,
    groups = [...new Set(rows.map((r) => r.group))];
  const match = (r: Row, f: Filter) => {
    if (f === 'extension') return r.extension;
    if (f === 'unsupported') return !!r.unsupported;
    if (f === 'review') return r.attention;
    return f === 'all' || status(r) === f;
  };
  const count = (f: Filter) => rows.filter((r) => match(r, f)).length;
  const visible = rows.filter(
    (r) =>
      match(r, filter) &&
      (!group || r.group === group) &&
      (!issue || issues[issue](r)) &&
      [
        r.id,
        r.question,
        r.goal,
        r.unsupported?.name,
        r.unsupported?.type,
        ...r.expected.chartTypes,
        chart(r.old),
        chart(r.latest),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  );
  function show(id: string) {
    setFilter('all');
    setGroup('');
    setQuery('');
    setIssue('');
    requestAnimationFrame(() => {
      const node = document.getElementById(id);
      if (node instanceof HTMLDetailsElement) {
        node.open = true;
        node.scrollIntoView({ block: 'start' });
      }
    });
  }
  useEffect(() => {
    const visit = () => {
      if (location.hash) show(location.hash.slice(1));
    };
    visit();
    window.addEventListener('hashchange', visit);
    return () => window.removeEventListener('hashchange', visit);
  }, []);

  async function copyIds() {
    const ids = visible.map((r) => r.id).join(' ');
    try {
      await navigator.clipboard.writeText(ids);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopyFallback(ids);
    }
  }
  const delta = latest.passed - old.passed;
  const duration = latest.medianMs - old.medianMs;
  const tokenDelta = latest.tokens - old.tokens;
  const segment = (v: 'old' | 'latest', subset: Row[]) =>
    subset.filter((r) => r[v].passed).length + ' / ' + subset.length;
  const subset = (extension: boolean) => rows.filter((r) => r.extension === extension);
  return (
    <div className="ava-eval">
      <header>
        <div className="brand">
          <Link href="/zh/">
            <img
              src="https://mdn.alipayobjects.com/huamei_qa8qxu/afts/img/A*A-lcQbVTpjwAAAAAAAAAAAAADmJ7AQ/original"
              alt=""
              width="80"
              height="48"
            />
            <strong>AVA</strong>
          </Link>
          <span>评测报告</span>
        </div>
        <div className="actions">
          <a href="https://github.com/antvis/AVA/pull/1176">PR #1176 ↗</a>
          <button className="download" onClick={() => downloadCsv(visible, report)} disabled={!visible.length}>
            ↓ 导出 CSV
          </button>
        </div>
      </header>
      <main>
        <h1>AVA 可视化能力升级前后对比</h1>
        <div className="sub">
          {time(report.startedAt).slice(0, 10)}
          <i />
          {report.model}
          <i />
          {n} 个目标
          <i />
          旧版（PR 改动前）与最新版（本轮实测）
        </div>
        <div className="overview">
          <div className="metrics">
            <div className="metric">
              基础功能通过率
              <div>
                <strong>{pct(latest.passed, n)}</strong>
                <span className={delta < 0 ? 'caution' : ''}>
                  {delta === 0 ? '持平' : (delta < 0 ? '少' : '多') + '通过 ' + Math.abs(delta) + ' 题'}
                </span>
              </div>
              <small>旧版　{pct(old.passed, n)}</small>
            </div>
            <div className="metric">
              Token 用量
              <div>
                <strong>{fmt(latest.tokens)}</strong>
                {old.tokens > 0 && (
                  <span className={tokenDelta > 0 ? 'caution' : ''}>
                    {tokenDelta > 0 ? '↑' : '↓'} {pct(Math.abs(tokenDelta), old.tokens)}
                  </span>
                )}
              </div>
              <small>旧版　{fmt(old.tokens)}</small>
            </div>
            <div className="metric">
              单题耗时中位数
              <div>
                <strong>{seconds(latest.medianMs)}</strong>
                <span className={duration > 0 ? 'caution' : ''}>
                  {duration > 0 ? '↑' : '↓'} {seconds(Math.abs(duration))}
                </span>
              </div>
              <small>旧版　{seconds(old.medianMs)}</small>
            </div>
          </div>
          <div className="matrix">
            <div className="between">
              <b>逐题通过情况</b>
              <div className="legend">
                <i className="pass" />
                通过
                <i className="fail" />
                未通过
              </div>
            </div>
            {versions.map((v) => (
              <div key={v} className="strip">
                <b>{labels[v]}</b>
                <div className="cells" style={{ gridTemplateColumns: 'repeat(' + n + ',1fr)' }}>
                  {rows.map((r, i) => {
                    const title =
                      i + 1 + ' · ' + r.goal + ' · ' + labels[v] + ' · ' + (r[v].passed ? '通过' : '未通过');
                    return (
                      <a
                        key={r.id}
                        href={'#' + r.id}
                        onClick={(e) => {
                          e.preventDefault();
                          history.replaceState(null, '', '#' + r.id);
                          show(r.id);
                        }}
                        className={'cell ' + (r[v].passed ? 'pass' : 'fail')}
                        title={title}
                        aria-label={title}
                      />
                    );
                  })}
                </div>
                <b>
                  {report.summary[v].passed} / {n}
                </b>
              </div>
            ))}
          </div>
        </div>
        <p className="insight">
          <b>结论</b>最新版新增通过 {count('win')} 题，退步 {count('loss')} 题，两版均未通过 {count('miss')}{' '}
          题。基础功能通过率
          {delta === 0 ? '持平' : (delta < 0 ? '降低 ' : '提高 ') + pct(Math.abs(delta), n).slice(0, -1) + ' 个百分点'}
          。 本轮同时变更了图表支持、渲染器和提示词。数据与结论是否准确，另见逐题内容复核。
        </p>
        <details className="more methods">
          <summary>分组成绩与评测方法{arrow}</summary>
          <table>
            <thead>
              <tr>
                <th>评测项</th>
                {versions.map((v) => (
                  <th key={v}>{labels[v]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>代码版本</td>
                {versions.map((v) => (
                  <td key={v}>
                    <a href={'https://github.com/antvis/AVA/commit/' + report.summary[v].commit}>
                      {report.summary[v].commit.slice(0, 8)}
                    </a>
                  </td>
                ))}
              </tr>
              <tr>
                <td>GPT-Vis</td>
                <td>{old.renderer}</td>
                <td>{latest.renderer}</td>
              </tr>
              <tr>
                <td>自动检查通过</td>
                <td>
                  {old.auto} / {n}
                </td>
                <td>
                  {latest.auto} / {n}
                </td>
              </tr>
              <tr>
                <td>渲染成功 / 生成页面</td>
                <td>
                  {old.mounted} / {old.html}
                </td>
                <td>
                  {latest.mounted} / {latest.html}
                </td>
              </tr>
              <tr>
                <td>实际输出类型数</td>
                <td>{old.types}</td>
                <td>{latest.types}</td>
              </tr>
              {[false, true].map((ext) => (
                <tr key={String(ext)}>
                  <td>{ext ? '扩展题' : '核心题'}</td>
                  {versions.map((v) => (
                    <td key={v}>{segment(v, subset(ext))}</td>
                  ))}
                </tr>
              ))}
              {groups.map((g) => (
                <tr key={g}>
                  <td>{g}</td>
                  {versions.map((v) => (
                    <td key={v}>
                      {segment(
                        v,
                        rows.filter((r) => r.group === g)
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            上海时间 {time(report.startedAt)} 至 {time(report.finishedAt)}。两版交错运行，每题只发送问题和合成数据。
            {subset(false).length} 道核心题与 {subset(true).length}{' '}
            道扩展题各自计分，均计入总分。扩展题按任务选择可接受的替代表达，不要求使用指定的图表库。
          </p>
          <p>
            计分范围覆盖 {types.size} 种原生输出（含表格与摘要），
            {rows.filter((r) => r.expected.chartTypes.length > 1).length} 题允许多种答案。
            {absent.length
              ? '最新版未选用 ' + absent.join('、') + '，可展开对应目标检查替代方案。'
              : '最新版实际选用了全部原生类型。'}
          </p>
          <p>
            自动检查核对图表类型、必要及禁用标注、指定选择器。摘要高亮需在可见正文中唯一定位，允许完整分句或等价的数值变化表达。需要出图时，页面还须在
            Chromium 中成功挂载且无脚本异常。内容复核不改变基础功能得分。
          </p>
          <p>
            每次尝试限时 180 秒，超时、限流或服务端异常最多重试一次。旧版重试 {old.retries} 次，最新版重试{' '}
            {latest.retries} 次。耗时与用量只计最终尝试，未返回的用量未知。单轮结果受采样和网络状况影响。
          </p>
          <button
            className="copy"
            onClick={() => downloadFile('AVA-可视化评测.json', JSON.stringify(report, null, 2), 'application/json')}
          >
            下载本轮评测数据 JSON
          </button>
        </details>
        <h2>
          逐题对照<small aria-live="polite">{visible.length} 题</small>
        </h2>
        {count('unsupported') > 0 && (
          <p className="key">
            <span className="unsupported">橙色标答</span> 本轮 AVA 暂不原生支持该图型，按可接受的替代表达计分。
          </p>
        )}
        <div className="tools">
          <div className="filters">
            {(Object.keys(filters) as Filter[]).map((f) => (
              <button
                key={f}
                className={f === 'unsupported' ? 'gap-filter' : ''}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {filters[f]} {count(f)}
              </button>
            ))}
          </div>
          <div className="searchbar">
            <select aria-label="筛选场景" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">全部场景</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
            <select aria-label="筛选最新版问题" value={issue} onChange={(e) => setIssue(e.target.value)}>
              <option value="">全部结果</option>
              {Object.entries(issues).map(([label, test]) => (
                <option key={label} value={label}>
                  {label} ({rows.filter(test).length})
                </option>
              ))}
            </select>
            <label className="search">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="搜索题目或图表"
                placeholder="搜索题目或图表"
              />
            </label>
            <button className="copy" disabled={!visible.length} onClick={copyIds}>
              {copied ? '已复制' : '复制用例 ID'}
            </button>
            {(query || group || issue || filter !== 'all') && (
              <button
                className="copy"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                  setGroup('');
                  setIssue('');
                }}
              >
                清除筛选
              </button>
            )}
          </div>
          {copyFallback && (
            <input
              className="copyFallback"
              aria-label="复制以下用例 ID"
              readOnly
              autoFocus
              onFocus={(e) => e.target.select()}
              onBlur={() => setCopyFallback('')}
              value={copyFallback}
            />
          )}
        </div>
        <div className="grid head">
          <span className="number">#</span>
          <span>评测目标</span>
          <span>旧版</span>
          <span>最新版</span>
          <span>结果变化</span>
          <span />
        </div>
        {visible.map((r) => (
          <Case key={r.id} row={r} index={rows.indexOf(r)} />
        ))}
        {!visible.length && <p className="nothing">没有匹配的题目。请更换筛选条件。</p>}
        <footer>
          AVA 可视化评测 · {report.model} · 题集指纹 {report.inputHash.slice(0, 12)}
        </footer>
      </main>
    </div>
  );
}

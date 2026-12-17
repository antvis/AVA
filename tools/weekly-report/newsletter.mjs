import { readFileSync } from 'node:fs';
import { classify, mergedSearchQuery } from './report.mjs';

const DAY = 86400000;
const localDate = (iso) => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 10);
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character])
  );
const url = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.hostname === 'github.com' ? escape(parsed.href) : '#';
  } catch {
    return '#';
  }
};
const plain = (value, limit = 210) => {
  const content = String(value ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/```[\s\S]*?```/g, '代码见原帖')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return escape(content.slice(0, limit)) + (content.length > limit ? '…' : '');
};
const title = (pr) => escape(pr.title.replace(/^(feat|fix|docs|chore)(?:\([^)]*\))?!?:\s*/i, ''));
const category = { feat: '新能力', fix: '问题修复', other: '其他变更' };

export function dailyActivity(report) {
  return Array.from({ length: 7 }, (_, index) => {
    const start = Date.parse(report.window.start) + index * DAY;
    const items = report.merged.filter(
      (pr) => Date.parse(pr.merged_at) >= start && Date.parse(pr.merged_at) < start + DAY
    );
    return {
      date: localDate(new Date(start).toISOString()),
      total: items.length,
      feat: items.filter((pr) => classify(pr) === 'feat').length,
      fix: items.filter((pr) => classify(pr) === 'fix').length,
      other: items.filter((pr) => classify(pr) === 'other').length,
    };
  });
}

export function renderHTML(report) {
  const { merged, hot, releases, repository, window } = report;
  const notes = report.notes ?? {};
  const counts = { feat: 0, fix: 0, other: 0 };
  for (const pr of merged) counts[classify(pr)]++;
  const start = localDate(window.start);
  const last = localDate(new Date(Date.parse(window.end) - DAY).toISOString());
  const days = dailyActivity(report);
  const maximum = Math.max(1, ...days.map((day) => day.total));
  const featured = merged.filter((pr) => classify(pr) !== 'other');
  const heading =
    notes.edition?.headline ||
    (merged.length ? `本周 ${merged.length} 项变更，\n为你的下一次迭代做准备。` : '安静的一周，\n也值得认真留档。');
  const intro =
    notes.edition?.intro ||
    (merged.length
      ? `本周合并 ${merged.length} 个 PR，其中 ${counts.feat} 个新增功能、${counts.fix} 个问题修复。下方整理了变更详情、发布记录与社区讨论。`
      : '本周暂无合并 PR。下方列出了发布记录与社区讨论。');
  const prCard = (pr) => {
    const kind = classify(pr);
    const note = notes.prs?.[pr.number];
    return `<article class="story" data-kind="${kind}">
      <div class="story-top"><span class="tag ${kind}">${category[kind]}</span><span class="mono">PR #${
      pr.number
    }</span></div>
      <h3><a href="${url(pr.html_url)}">${
      note?.title ? escape(note.title) : title(pr)
    } <span class="arrow" aria-hidden="true">↗</span></a></h3>
      <p class="story-copy">${note ? escape(note.impact) : plain(pr.body) || '查看 PR 变更详情。'}</p>
      ${
        note
          ? `<div class="action"><span>建议</span><p>${escape(note.action)}</p><a href="${url(
              note.source
            )}">查看原帖 ↗</a></div>`
          : ''
      }
      ${
        /!:/u.test(pr.title) || /BREAKING CHANGE:/u.test(pr.body ?? '')
          ? '<p class="breaking">该 PR 标记为破坏性变更。</p>'
          : ''
      }
      <details><summary>原帖与变更信息</summary><p>${plain(pr.body, 900) || '查看原帖详情。'}</p>
        <p class="meta">合并 ${escape(pr.merged_at)} · ${escape(pr.author || '未知作者')}</p><a href="${url(
      pr.html_url
    )}">打开完整 PR 与文件变更 ↗</a></details>
    </article>`;
  };
  const chart = days
    .map(
      (day) => `<div class="day" aria-label="${day.date} 合并 ${day.total} 个 PR">
    <strong>${day.total}</strong><div class="bar-track"><div class="bar" style="height:${(day.total / maximum) * 100}%">
      ${['other', 'fix', 'feat']
        .map((kind) =>
          day[kind]
            ? `<span class="segment ${kind}" style="flex:${day[kind]}" title="${category[kind]} ${day[kind]}"></span>`
            : ''
        )
        .join('')}
    </div></div><span class="day-name">${
      ['一', '二', '三', '四', '五', '六', '日'][
        new Date(Date.parse(day.date)).getUTCDay() === 0 ? 6 : new Date(Date.parse(day.date)).getUTCDay() - 1
      ]
    }</span><span class="mono day-date">${day.date.slice(5).replace('-', '.')}</span></div>`
    )
    .join('');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${escape(repository)} · 变更速递 ${start}</title>
<style>${styles}</style></head><body data-has-changes="${merged.length > 0}">
<header class="masthead"><div class="wrap masthead-inner"><a href="#top" class="brand"><span class="brand-mark" aria-hidden="true">a<span>v</span>a</span><span>每周速递</span></a><span class="masthead-meta mono"><a href="https://github.com/${escape(
    repository
  )}">${escape(repository)} ↗</a></span></div></header>
<main id="top" class="wrap">
<div class="edition"><span>${escape(repository)}</span><span class="mono">${start.replaceAll(
    '-',
    '.'
  )} — ${last.replaceAll('-', '.')}</span></div>
<section class="hero"><div><h1>${escape(heading).replace(/\n/g, '<br>')}</h1><p class="intro">${escape(
    intro
  )}</p><div class="hero-links"><a class="button" href="#changes">阅读本周变更 <span>↓</span></a><a href="#radar">看看社区在讨论什么 ↗</a></div></div><div class="hero-art" aria-hidden="true"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="art-core">${String(
    merged.length
  ).padStart(
    2,
    '0'
  )}<span>本周合并</span></div><span class="art-dot dot-one"></span><span class="art-dot dot-two"></span></div></section>
<section class="metrics" aria-label="本周数据概览">${[
    [merged.length, '合并 PR', 'all'],
    [counts.feat, '新增功能', 'feat'],
    [counts.fix, '问题修复', 'fix'],
    [releases.length, '发布记录', 'release'],
  ]
    .map(
      ([value, label, kind]) =>
        `<div class="metric ${kind}"><strong>${String(value).padStart(2, '0')}</strong><span>${label}</span></div>`
    )
    .join('')}</section>
<section class="pulse-grid"><div class="pulse panel"><div class="section-heading"><div><h2>一周合并节奏</h2></div></div><div class="chart" role="img" aria-label="每日合并 PR：${days
    .map((day) => `${day.date} ${day.total}个`)
    .join(
      '，'
    )}">${chart}</div><div class="legend"><span><i class="feat"></i>新增功能</span><span><i class="fix"></i>问题修复</span><span><i class="other"></i>其他变更</span><span class="timezone">北京时间</span></div></div>
<aside class="release-panel"><h2>版本发布台</h2>${
    releases.length
      ? releases
          .map(
            (release) =>
              `<a class="release-tag" href="${url(release.html_url)}">${escape(
                release.tag_name
              )} <span>↗</span></a><p class="release-date mono">${localDate(release.published_at)}${
                release.is_prerelease ? ' · 预发布' : ' · 正式版'
              }</p>`
          )
          .join('')
      : '<p class="no-release">本周暂无发布</p>'
  }</aside></section>
<section id="changes" class="changes"><div class="section-heading"><div><h2>本周变更</h2></div></div>
<div class="filters" role="group" aria-label="筛选变更类型">${[
    ['all', '全部', merged.length],
    ['feat', '新增功能', counts.feat],
    ['fix', '问题修复', counts.fix],
    ['other', '其他变更', counts.other],
  ]
    .map(
      ([kind, label, count]) =>
        `<button type="button" data-filter="${kind}" aria-pressed="${
          kind === 'all'
        }">${label} <span>${count}</span></button>`
    )
    .join('')}</div><p id="filter-status" class="sr-only" aria-live="polite">显示全部 ${merged.length} 项变更</p>
<div class="stories">${[...featured, ...merged.filter((pr) => classify(pr) === 'other')]
    .map(prCard)
    .join('')}</div><div id="empty-filter" class="empty" ${
    merged.length ? 'hidden' : ''
  }><h3>本周没有这类合并变更</h3><p>查看其他分类，或继续阅读社区讨论。</p></div></section>
<section id="radar" class="radar"><div class="section-heading"><div><h2>社区讨论</h2></div></div>
${
  hot.length
    ? hot
        .map((issue, index) => {
          const note = notes.issues?.[issue.number];
          return `<article class="discussion"><span class="rank mono">${String(index + 1).padStart(
            2,
            '0'
          )}</span><div><span class="tag discussion-tag">讨论中</span><h3><a href="${url(issue.html_url)}">${escape(
            note?.title || issue.title
          )} ↗</a></h3><p>${note ? escape(note.impact) : '查看提议内容与维护者回复。'}</p>${
            note ? `<p class="follow-up">下一步：${escape(note.action)}</p>` : ''
          }<details><summary>查看讨论原文</summary>${
            note ? `<p><a href="${url(note.source)}">编辑查看原帖 ↗</a></p>` : ''
          }${issue.evidence
            .map(
              (comment) =>
                `<blockquote>${plain(comment.body, 360)}<cite><a href="${url(comment.html_url)}">${escape(
                  comment.user.login
                )} · ${localDate(comment.created_at)} ↗</a></cite></blockquote>`
            )
            .join('')}</details></div><div class="discussion-count"><strong>${
            issue.weekly_comments
          }</strong><span>本周评论</span><small>${issue.participants} 位参与者</small></div></article>`;
        })
        .join('')
    : '<div class="empty"><h3>本周暂无新增讨论</h3></div>'
}
</section>
<details class="methodology"><summary>数据与来源</summary><div class="method-grid"><p>周期：北京时间 ${start} 00:00 至 ${localDate(
    window.end
  )} 00:00。Issue 状态与评论采集于本次生成时。</p><p>PR 按合并时间筛选，通过标题和明确标签分类。热点按周期内新建的非机器人评论数、参与人数排序。生成时间：${escape(
    report.generated_at
  )}。</p><p>数据来自 AVA GitHub 数据源与 GitHub REST API。</p><p>讨论榜过滤标签：${escape(
    report.excluded_labels?.join('、') || '无'
  )}。</p></div><a href="https://github.com/pulls?q=${encodeURIComponent(
    mergedSearchQuery(repository, window)
  )}">在 GitHub 核对合并清单 ↗</a></details>
<footer><a class="footer-brand" href="https://github.com/${escape(repository)}">${escape(
    repository
  )} / WEEKLY</a><nav aria-label="报告文件"><a href="WEEKLY.md">Markdown</a><a href="evidence.json">数据快照</a><a href="queries.json">查询 SQL</a><button type="button" id="print">打印 / 保存 PDF ↗</button></nav></footer>
</main><script>
const buttons = document.querySelectorAll('[data-filter]');
for (const button of buttons) button.addEventListener('click', () => {
  let visible = 0;
  for (const story of document.querySelectorAll('[data-kind]')) {
    story.hidden = button.dataset.filter !== 'all' && story.dataset.kind !== button.dataset.filter;
    if (!story.hidden) visible++;
  }
  for (const item of buttons) item.setAttribute('aria-pressed', String(item === button));
  document.getElementById('empty-filter').hidden = visible !== 0;
  document.getElementById('filter-status').textContent = '当前显示 ' + visible + ' 项变更';
});
document.getElementById('print').addEventListener('click', () => window.print());
</script></body></html>`;
}

const styles = readFileSync(new URL('./newsletter.css', import.meta.url), 'utf8');

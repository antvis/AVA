import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalDoi } from './prepare.mjs';

const statusLabels = {
  retracted: '已撤稿',
  check_conflicting_notices: '同日公告存在冲突，待核查',
  check_concern: '已有期刊关切声明',
  check_reinstatement: '已发现恢复公告，待核查',
  check_correction: '已有更正公告',
  check_notice_citation: '引用了期刊公告',
  no_notice_in_snapshot: '所用快照未命中公告',
};

const noticeLabels = {
  Retraction: '撤稿公告',
  'Expression of concern': '关切声明',
  Reinstatement: '恢复公告',
  Correction: '更正公告',
};

function markdown(value) {
  return String(value).replace(/[\r\n]+/g, ' ').replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/[\\`*_[\]()#!|]/g, '\\$&');
}

function webLink(label, address) {
  const url = URL.parse(address ?? '');
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
  return `[${label}](<${url.href}>)`;
}

function doiLink(label, rawDoi) {
  const doi = canonicalDoi(rawDoi ?? '');
  return doi ? webLink(label, 'https://doi.org/' + encodeURIComponent(doi).replace('%2F', '/')) : '';
}

function datedNotices(row) {
  const items = new Map();
  for (const [cutoff, events] of [['before', row.before_notice_events], ['after', row.after_notice_events]]) {
    for (const event of events) {
      const key = JSON.stringify([event.notice_date, event.record_id, event.notice_type, event.paper_doi, event.notice_doi]);
      if (!items.has(key)) items.set(key, { event, cutoffs: new Set() });
      items.get(key).cutoffs.add(cutoff);
    }
  }
  return [...items.values()].sort((a, b) => a.event.notice_date.localeCompare(b.event.notice_date)
    || a.event.record_id.localeCompare(b.event.record_id)).map(({ event, cutoffs }) => {
    const label = noticeLabels[event.notice_type] ?? '期刊公告';
    const evidenceLink = doiLink(label, event.notice_doi) || `${label}（公告 DOI 缺失）`;
    const visibleAt = cutoffs.size === 2 ? '两次均可见' : (cutoffs.has('before') ? '仅较早核查可见' : '仅本次核查可见');
    return `| ${markdown(event.notice_date)} | ${evidenceLink} | ${visibleAt} |`;
  });
}

export function renderReview(result, linkMap = {}) {
  if (!Array.isArray(result?.data) || result.data.some((row) => !row.reference_ids
      || !row.doi || !Array.isArray(row.before_notice_events) || !Array.isArray(row.after_notice_events))) {
    throw new Error('Input must be the JSON response from queries/02-review-timeline.sql.');
  }
  const lines = ['# 论文引用核查', ''];
  lines.push(result.data.length ? '用同一条书目比较两次核查结果。'
    : '本次核查在所用公告快照内未命中需要复核的引文。', '');
  for (const row of result.data) {
    const links = linkMap[row.list_id]?.[row.doi] ?? {};
    const location = markdown(links.citing_location ?? row.body_locations ?? '未提供可定位的正文段落');
    const referenceLabel = markdown(links.reference_label ?? `参考文献 ${row.reference_ids}`);
    const citationLinks = [webLink('回到正文引用处', links.citing_paragraph_url),
      webLink('看本文参考文献条目', links.reference_entry_url)].filter(Boolean);
    const citedLinks = [doiLink('打开被引论文的期刊页面', row.doi),
      webLink('查 PubMed 书目信息', links.cited_catalog_url)].filter(Boolean);

    lines.push(`## ${markdown(links.paper_title ?? row.list_id)}`, '', `**${referenceLabel}** · ${location}`, '');
    if (citationLinks.length) lines.push(citationLinks.join(' · '), '');
    if (links.context_note) lines.push(markdown(links.context_note), '');
    if (citedLinks.length) lines.push(citedLinks.join(' · '), '');
    lines.push(`**${markdown(row.before_date)}** ${statusLabels[row.before_status] ?? '需核查'}`
        + ` → **${markdown(row.after_date)}** ${statusLabels[row.after_status] ?? '需核查'}`, '',
      '| 公告日期 | 期刊公告 | 核查记录 |', '| --- | --- | --- |', ...datedNotices(row), '');
  }
  lines.push('## 手头没有被引论文全文', '',
    '书目与期刊公告库足以核对撤稿、更正等状态。点期刊链接可查在线内容。页面只有摘要或访问受限时，被引论文的论据及具体段落仍需等全文可读后核对。', '');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { links: { type: 'string' }, out: { type: 'string' } },
  });
  if (positionals.length > 1) {
    throw new Error('Usage: node render-review.mjs [AVA_RESULT.json] [--links LINKS.json] [--out REVIEW.md]');
  }
  const inputs = [positionals[0], values.links].filter(Boolean);
  if (values.out && inputs.some((path) => resolve(path) === resolve(values.out))) {
    throw new Error('Output must be different from the input files');
  }
  const loadJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const result = loadJson(positionals[0] ?? 0);
  const report = renderReview(result, values.links ? loadJson(values.links) : {});
  if (values.out) writeFileSync(values.out, report, 'utf8');
  else process.stdout.write(report);
}

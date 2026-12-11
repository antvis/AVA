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

const evidenceUnavailable = {
  full_text_missing: '被引论文全文尚未提供。证据段落待核查。',
  missing_reference_doi: '参考文献缺 DOI。请先确认被引论文的身份。',
  cited_doi_mismatch: '传入全文的 DOI 与参考文献不一致。请核对论文版本。',
  no_candidate_passage: '全文里未检索到足够相关的段落。请人工查找。',
};

const evidenceReasons = {
  character_fallback: '字形相近的补充候选，请打开段落核对语境',
  local_reranking: '本地语义排序选出的候选，请打开原文核对上下文',
  same_table_percentage: '表格中有同一百分数，请核对适用的行和列',
  same_table_count: '原表含同一计数，请核对行列和计数单位',
  same_table_trial_fraction: '原表含同一成功次数和总试验数，请核对实验条件',
  same_table_score: '指标和分数都与原表单元格匹配，请核对实验条件',
  same_point_estimate: '标准化效应量的点估计数值匹配',
  same_number_in_interval: '同一个数字出现在置信区间边界',
  text_match: '词语相关，需回看研究对象与指标',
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

function evidenceTable(text) {
  const [caption, ...rows] = String(text).split('\n');
  const line = (cells) => `| ${cells.map(markdown).join(' | ')} |`;
  const output = [markdown(caption), ''];
  for (const panel of rows.join('\n').split('\n\n')) {
    const [headers, ...values] = panel.split('\n').map((row) => row.split('\t'));
    if (headers.length < 2 || !values.length || values.some((row) => row.length !== headers.length)) return null;
    output.push(line(headers), line(headers.map(() => '---')), ...values.map(line), '');
  }
  return output;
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

function appendEvidenceCandidate(lines, candidate) {
  const linkLabel = { paragraph: '打开原文段落', table: '打开原文表格' }[candidate.anchor_kind] ?? '打开原文小节';
  const link = webLink(linkLabel, candidate.passage_url);
  const role = evidenceReasons[candidate.match_reason] ?? '待核查';
  const number = candidate.estimate_matches ?? candidate.interval_only_matches;
  lines.push(`### 候选 ${candidate.evidence_rank} · ${markdown(candidate.section)}`, '',
    number ? `${role} · **${markdown(number)}**` : role, '');
  if (candidate.baseline_evidence_rank > candidate.evidence_rank) {
    const reason = {
      local_reranking: '本地语义排序',
      character_fallback: '字形重合',
      same_table_count: '原表计数及行列词语',
      same_table_trial_fraction: '原表试验次数及行列词语',
      same_table_score: '原表指标、分数及行列词语',
    }[candidate.match_reason]
      ?? (candidate.table_value ? '表内百分数及行列词语' : '词形相似度');
    lines.push(`初排第 ${candidate.baseline_evidence_rank}，根据${reason}前移。`, '');
  }
  if (candidate.table_value) {
    const coordinate = [candidate.table_row, candidate.table_column].filter(Boolean).map(markdown);
    const label = { count: '原表计数', trial_fraction: '原表试验结果' }[candidate.table_metric]
      ?? markdown(candidate.table_metric?.replace(/\bf1\b/i, 'F1') || '原表数值');
    lines.push(`**${label} ${markdown(candidate.table_value)}** · ${coordinate.join(' · ')}`, '');
    if (candidate.table_paired_values) lines.push(`同格指标按原表顺序为 ${markdown(candidate.table_paired_values)}`, '');
    if (candidate.table_match_url !== candidate.passage_url) {
      const rowLink = webLink('打开原表对应位置', candidate.table_match_url);
      if (rowLink) lines.push(rowLink, '');
    }
  }
  if (link) lines.push(link, '');
  const table = candidate.anchor_kind === 'table' && candidate.text && evidenceTable(candidate.text);
  if (table) {
    if (candidate.table_value) lines.push('<details>', '<summary>展开整张表</summary>', '', ...table, '</details>', '');
    else lines.push(...table);
    return;
  }
  const excerpt = candidate.excerpt || candidate.text;
  if (excerpt) {
    const quote = String(excerpt).split('\n').map((line) => `> ${markdown(line)}`).join('\n>\n');
    lines.push(quote, '');
  }
  if (candidate.text && candidate.text !== excerpt) {
    lines.push('<details>', '<summary>查看所在段落</summary>', '', `> ${markdown(candidate.text)}`, '', '</details>', '');
  }
}

export function renderEvidence(result) {
  if (!Array.isArray(result?.data) || result.data.some((row) => !row.case_id || !row.status || !row.reference_id)) {
    throw new Error('Input must be the JSON response from queries/05-evidence-shortlist.sql.');
  }
  const lines = ['# 被引论文的候选证据', '', '打开原文核对研究对象、比较条件和所用指标。', ''];
  const groups = Map.groupBy(result.data, (row) => row.case_id);
  for (const [id, candidates] of groups) {
    const [first] = candidates;
    lines.push(`## ${markdown(id)}`, '', `**参考文献** ${markdown(first.reference_id)}`, '');
    if (first.citation_binding === 'manual') lines.push('引文和书目 DOI 由你从稿件中选定。', '');
    const articleLinks = [webLink('回到引用处', first.citation_url), doiLink('打开被引论文', first.cited_doi)];
    const safeLinks = articleLinks.filter(Boolean);
    if (safeLinks.length) lines.push(safeLinks.join(' · '), '');
    if (first.claim) lines.push(`> ${markdown(first.claim)}`, '');
    if (first.status !== 'candidate') {
      lines.push(evidenceUnavailable[first.status] ?? '证据段落待核查。', '');
      continue;
    }
    const more = [];
    for (const candidate of candidates) {
      if (candidate.evidence_rank > 3 && candidate.match_reason !== 'same_number_in_interval') more.push(candidate);
      else appendEvidenceCandidate(lines, candidate);
    }
    if (!more.length) continue;
    lines.push('<details>', `<summary>查看更多候选（${more.length} 条）</summary>`, '');
    for (const candidate of more) appendEvidenceCandidate(lines, candidate);
    lines.push('</details>', '');
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { links: { type: 'string' }, out: { type: 'string' }, evidence: { type: 'boolean' } },
  });
  if (positionals.length > 1 || (values.evidence && values.links)) {
    throw new Error('Usage: node render-review.mjs [AVA_RESULT.json] [--evidence | --links LINKS.json] [--out REVIEW.md]');
  }
  const inputs = [positionals[0], values.links].filter(Boolean);
  if (values.out && inputs.some((path) => resolve(path) === resolve(values.out))) {
    throw new Error('Output must be different from the input files');
  }
  const loadJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const result = loadJson(positionals[0] ?? 0);
  const report = values.evidence ? renderEvidence(result) : renderReview(result, values.links ? loadJson(values.links) : {});
  if (values.out) writeFileSync(values.out, report, 'utf8');
  else process.stdout.write(report);
}

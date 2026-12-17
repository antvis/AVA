const DAY = 86_400_000;
const OFFSET = 8 * 3_600_000;

export function period(env = {}, now = new Date()) {
  const parse = (text) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('日期必须为 YYYY-MM-DD');
    const date = new Date(`${text}T00:00:00+08:00`);
    if (!Number.isFinite(+date) || new Date(+date + OFFSET).toISOString().slice(0, 10) !== text) {
      throw new Error(`无效日期：${text}`);
    }
    return date;
  };
  if (Boolean(env.START_DATE) !== Boolean(env.END_DATE)) throw new Error('START_DATE 和 END_DATE 必须同时设置');
  // Scheduled runs report the previous complete Monday-to-Monday week in Beijing.
  const local = new Date(+now + OFFSET);
  const monday =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) -
    ((local.getUTCDay() + 6) % 7) * DAY -
    OFFSET;
  const end = env.END_DATE ? parse(env.END_DATE) : new Date(monday);
  const start = env.START_DATE ? parse(env.START_DATE) : new Date(+end - 7 * DAY);
  if (+end - +start !== 7 * DAY) throw new Error('统计周期必须恰好为 7 天，结束日期不包含在内');
  if (+end > +now) throw new Error('结束日期不能晚于当前时间');
  return { start: start.toISOString(), end: end.toISOString() };
}

export const inPeriod = (time, window) =>
  Date.parse(time) >= Date.parse(window.start) && Date.parse(time) < Date.parse(window.end);

export function mergedSearchQuery(repository, window) {
  // GitHub search accepts seconds, and its range endpoints are inclusive.
  const start = new Date(window.start).toISOString().replace('.000Z', 'Z');
  const last = new Date(Date.parse(window.end) - 1000).toISOString().replace('.000Z', 'Z');
  return `repo:${repository} is:pr is:merged merged:${start}..${last}`;
}

export function classify(pr) {
  const conventional = /^(feat|fix)(?:\([^)]*\))?!?:/i.exec(pr.title)?.[1].toLowerCase();
  if (conventional) return conventional;
  const labels = pr.labels.map((label) => label.toLowerCase());
  const feat = labels.some((label) => ['feat', 'feature', 'enhancement', 'type: feature'].includes(label));
  const fix = labels.some((label) => ['fix', 'bug', 'bugfix', 'type: bug'].includes(label));
  return feat === fix ? 'other' : feat ? 'feat' : 'fix';
}

export function rankIssues(issues, comments, window, excludedLabels = []) {
  return issues
    .filter((issue) => !issue.labels?.some((label) => excludedLabels.includes(label)))
    .map((issue) => {
      const activity = comments.filter(
        (comment) =>
          comment.issue_number === issue.number && comment.user.type !== 'Bot' && inPeriod(comment.created_at, window)
      );
      return {
        ...issue,
        weekly_comments: activity.length,
        participants: new Set(activity.map((comment) => comment.user.login)).size,
        evidence: activity.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 2),
      };
    })
    .filter((issue) => issue.weekly_comments > 0)
    .sort((a, b) => b.weekly_comments - a.weekly_comments || b.participants - a.participants || a.number - b.number)
    .slice(0, 5);
}

// Treat repository prose as text; do not execute HTML or preserve injected Markdown.
export function text(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/[\\`*_{}\[\]()#+.!|>~-]/g, '\\$&');
}

export function excerpt(body) {
  const content = String(body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/```[\s\S]*?```/g, '[代码见原帖]')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return content ? text(content.slice(0, 280)) + (content.length > 280 ? '…' : '') : '查看原帖详情。';
}

export function render(report) {
  const { repository, window, merged, hot, releases } = report;
  const localDate = (iso) => new Date(Date.parse(iso) + OFFSET).toISOString().slice(0, 10);
  const link = (item) => `[#${item.number} ${text(item.title)}](${item.html_url})`;
  const feat = merged.filter((pr) => classify(pr) === 'feat');
  const fix = merged.filter((pr) => classify(pr) === 'fix');
  const other = merged.filter((pr) => classify(pr) === 'other');
  const lines = [
    `# AVA WEEKLY · ${repository}`,
    '',
    '面向项目使用者的每周变更速递',
    '',
    `## ${text(
      report.notes.edition?.headline?.replace(/\n/g, ' ') ||
        (merged.length ? `本周 ${merged.length} 项变更，下一次迭代从这里开始。` : '安静的一周，也值得认真留档。')
    )}`,
    '',
    ...(report.notes.edition?.intro ? [`> ${text(report.notes.edition.intro)}`, ''] : []),
    `统计周期：${localDate(window.start)} 00:00 至 ${localDate(window.end)} 00:00，北京时间，左闭右开。`,
    '',
    `本周合并 ${merged.length} 个 PR，其中 feat ${feat.length} 个、fix ${fix.length} 个、其他 ${other.length} 个；发布 ${releases.length} 条 Release。`,
    '',
    '| 合并 PR | 新增功能 | 问题修复 | 发布记录 |',
    '| :---: | :---: | :---: | :---: |',
    `| **${merged.length}** | **${feat.length}** | **${fix.length}** | **${releases.length}** |`,
    '',
    '## 本周先看',
    '',
  ];
  for (const pr of [...feat, ...fix].slice(0, 3)) {
    const note = report.notes.prs?.[pr.number];
    lines.push(
      `- **${text(note?.title || pr.title)}** · [#${pr.number}](${pr.html_url})${
        note ? `。${text(note.impact.slice(0, 150))}${note.impact.length > 150 ? '…' : ''}` : '，查看下方原帖说明。'
      }`
    );
  }
  if (!feat.length && !fix.length) lines.push('- 本周没有按标题或标签识别的 feat / fix，其他合并变更仍完整列出。');
  if (hot[0])
    lines.push(
      `- 社区雷达：[${text(report.notes.issues?.[hot[0].number]?.title || hot[0].title)}](${hot[0].html_url})，本周 ${
        hot[0].weekly_comments
      } 条新增评论。`
    );
  lines.push('', '## 仓库脉搏 · 每日合并', '', '```text');
  for (let day = Date.parse(window.start); day < Date.parse(window.end); day += DAY) {
    const count = merged.filter((pr) => Date.parse(pr.merged_at) >= day && Date.parse(pr.merged_at) < day + DAY).length;
    lines.push(`${localDate(new Date(day).toISOString())}  ${'█'.repeat(Math.min(count, 40)) || '·'} ${count}`);
  }
  lines.push('```', '');
  for (const [title, items] of [
    ['新增功能', feat],
    ['问题修复', fix],
    ['其他合并变更', other],
  ]) {
    lines.push(`## ${title}`, '');
    if (!items.length) lines.push('本周无此类合并 PR。', '');
    for (const pr of items) {
      const note = report.notes.prs?.[pr.number];
      lines.push(`### ${note?.title ? `${text(note.title)} · [#${pr.number}](${pr.html_url})` : link(pr)}`, '');
      if (note)
        lines.push(
          `${text(note.impact)}`,
          '',
          `> 建议行动：${text(note.action)}`,
          '',
          `编辑解读依据：[查看原始记录](${note.source})。`,
          ''
        );
      else lines.push(`原帖摘录：${excerpt(pr.body)}`, '');
      lines.push(
        '<details>',
        '<summary>原帖与变更信息</summary>',
        '',
        `合并于 ${pr.merged_at}，作者 ${text(pr.author)}。`,
        '',
        ...(note ? [`原帖摘录：${excerpt(pr.body)}`, ''] : []),
        '</details>',
        ''
      );
      if (/!:/u.test(pr.title) || /BREAKING CHANGE:/u.test(pr.body ?? '')) {
        lines.push('该 PR 标记为破坏性变更。', '');
      }
    }
  }
  lines.push('## 版本发布台', '');
  if (!releases.length) lines.push('本周无发布记录。', '');
  for (const release of releases)
    lines.push(
      `- [${text(release.tag_name)}](${release.html_url})，${release.published_at}${
        release.is_prerelease ? '，预发布' : ''
      }。`,
      ''
    );
  lines.push('## 社区雷达 · 讨论热点', '', '按本周新增评论数排序。', '');
  if (report.excluded_labels?.length) lines.push(`过滤标签：${text(report.excluded_labels.join(', '))}。`, '');
  if (!hot.length) lines.push('本周暂无新增讨论。', '');
  for (const issue of hot) {
    lines.push(
      `### ${link(issue)}`,
      '',
      `本周 ${issue.weekly_comments} 条评论、${issue.participants} 位参与者。标签：${text(
        issue.labels.join(', ') || '无'
      )}。`,
      ''
    );
    const note = report.notes.issues?.[issue.number];
    if (note)
      lines.push(
        `${text(note.impact)}`,
        '',
        `建议关注：${text(note.action)}`,
        '',
        `依据：[查看原始记录](${note.source})。`,
        ''
      );
    for (const comment of issue.evidence)
      lines.push(
        `- [${text(comment.user.login)} 的评论](${comment.html_url})，${comment.created_at}：${excerpt(comment.body)}`,
        ''
      );
  }
  const query = mergedSearchQuery(repository, window);
  lines.push(
    '---',
    '',
    '## 核对依据',
    '',
    `UTC：${window.start} ≤ 事件时间 < ${window.end}。采集时间：${report.generated_at}。`,
    '',
    `- [GitHub 合并 PR 查询](https://github.com/pulls?q=${encodeURIComponent(query)})，应与本周合并数量和编号一致。`,
    '- 同目录 evidence.json 保留 AVA 查询结果、PR 说明和本周期评论；queries.json 保留实际执行的 SQL。',
    '- 合并列表由 AVA GitHub 数据源执行 SQL 得到；PR 正文、评论和发布记录由 GitHub REST API 补充。',
    ''
  );
  return lines.join('\n');
}

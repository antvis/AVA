// Only flat tables have an unambiguous column count. Track opening tags so
// optional HTML end tags and row headers count the same way as ordinary cells.
function* flatTables(html) {
  let number = 0;
  let depth = 0;
  let table, section, row, cell;
  const tags = /<(\/?)([a-z][\w:.-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  for (const token of html.matchAll(tags)) {
    const [tag, closing, name] = token;
    const kind = name.toLowerCase();
    if (cell) {
      cell.text += html.slice(cell.start, token.index);
      cell.start = token.index + tag.length;
    }
    if (kind === 'table') {
      if (!closing) {
        number++;
        depth++;
        table = depth === 1 ? { number, rows: [] } : null;
      } else if (depth) {
        depth--;
        if (table) yield table;
        table = null;
      }
      section = row = cell = null;
    } else if (!table) {
      continue;
    } else if (['thead', 'tbody', 'tfoot'].includes(kind)) {
      section = closing ? null : kind;
      row = cell = null;
    } else if (kind === 'tr') {
      cell = null;
      row = closing ? null : { section, cells: [] };
      if (row) table.rows.push(row);
    } else if (row && (kind === 'td' || kind === 'th')) {
      cell = null;
      if (closing) continue;
      if (/\s(?:rowspan|colspan)\s*=/i.test(tag)) {
        table = null;
        continue;
      }
      cell = { header: kind === 'th', text: '', start: token.index + tag.length };
      if (/\sscope\s*=\s*["']?row(?:group)?\b/i.test(tag)) row.hasRowHeader = true;
      row.cells.push(cell);
    }
  }
}

// Do not infer totals from visible rows, or assign a denominator to a share
// by proximity. Even with explicit labels, allow rounding at display precision.
function ratioColumns(headers) {
  const labels = headers.map((cell) => cell.text.trim().toLowerCase());
  const indices = [];
  for (const pattern of [/^(分子|numerator)$/, /^(分母|denominator)$/, /^(占比|比例|百分比|percentage)$/]) {
    const matches = (label) => pattern.test(label);
    const index = labels.findIndex(matches);
    if (index < 0 || labels.filter(matches).length !== 1) return null;
    indices.push(index);
  }
  return indices;
}

function ratioIssue(cells, [n, d, p]) {
  const numerator = cells[n].text.trim();
  const denominator = cells[d].text.trim();
  const percent = cells[p].text.trim().match(/^(\d+(?:\.(\d{1,8}))?)\s*[%％]$/);
  if (!percent || !/^\d+$/.test(numerator) || !/^[1-9]\d*$/.test(denominator)) return;
  if (![numerator, denominator].every((s) => Number.isSafeInteger(Number(s)))) return;
  const expected = (Number(numerator) / Number(denominator)) * 100;
  const digits = percent[2]?.length ?? 0;
  if (Math.abs(expected - Number(percent[1])) <= 0.5 * 10 ** -digits + 1e-10) return;
  const value = expected.toFixed(digits);
  return `显示 ${percent[0]}，按 ${numerator} ÷ ${denominator} 计算约为 ${value}%，请核对比例和口径。`;
}

export function checkTables(staticBody) {
  const issues = [];
  for (const { number, rows } of flatTables(staticBody)) {
    const header = rows[0];
    if (!header?.cells.length || header.hasRowHeader || rows.some((row, i) => i && row.section === 'thead')) continue;
    if (header.section !== 'thead' && !header.cells.every((cell) => cell.header)) continue;
    const width = header.cells.length;
    const ratio = ratioColumns(header.cells);
    let review;
    for (const [index, { section, cells }] of rows.entries()) {
      if (!index || section === 'tfoot' || cells.every((cell) => cell.header)) continue;
      const where = `第 ${number} 张表第 ${index + 1} 行`;
      if (cells.length !== width) {
        const fix =
          cells.length === width + 1 && cells[0].header
            ? '行标题也占一列，请检查表头首列是否需要补列名或空单元格。'
            : '请逐列核对表头和数据单元格。';
        issues.push({
          code: 'table-columns',
          severity: 'error',
          message: `${where}有 ${cells.length} 列，表头有 ${width} 列。${fix}`,
        });
        review = null;
        break;
      }
      if (ratio && !review) {
        const problem = ratioIssue(cells, ratio);
        if (problem) review = { code: 'table-percentage', severity: 'review', message: where + problem };
      }
    }
    if (review) issues.push(review);
  }
  return issues;
}

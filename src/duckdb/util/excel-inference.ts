import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';

import AdmZip from 'adm-zip';
import { SaxesParser } from 'saxes';

import { excelRange } from '../../util/excel';
import { sqlIdentifier, sqlQualifiedName, sqlStringLiteral } from '../../util/sql';

import type { DuckDBConnection, ExcelSourceOptions } from '../../types';

type Sheet = NonNullable<ExcelSourceOptions['sheets']>[number];
const columnNumber = (name: string) => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function columnName(index: number): string {
  let name = '';
  for (; index; index = Math.floor((index - 1) / 26)) name = String.fromCharCode(65 + ((index - 1) % 26)) + name;
  return name;
}

function xml(text: string, open: (tag: any) => void, close?: (name: string) => void, content?: (text: string) => void) {
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', () => {
    throw new Error('Excel XML must not contain a DOCTYPE');
  });
  parser.on('opentag', open);
  parser.on('closetag', (tag) => close?.(tag.local));
  parser.on('text', (value) => content?.(value));
  parser.write(text).close();
}

/** Locate cells only; DuckDB remains responsible for interpreting values and formats. */
function inferenceCells(file: string, options: Sheet) {
  const zip = new AdmZip(file);
  let relationship: string | undefined;
  xml(zip.readAsText('xl/workbook.xml'), (tag) => {
    if (tag.local === 'sheet' && tag.attributes.name?.value === options.sheet) {
      relationship = (Object.values(tag.attributes) as { local: string; value: string }[]).find(
        (attr) => attr.local === 'id'
      )?.value;
    }
  });
  let target: string | undefined;
  xml(zip.readAsText('xl/_rels/workbook.xml.rels'), (tag) => {
    if (tag.local === 'Relationship' && tag.attributes.Id?.value === relationship) {
      if (tag.attributes.TargetMode?.value === 'External')
        throw new Error('External worksheet relationships are unsupported');
      target = tag.attributes.Target?.value;
    }
  });
  if (!target) throw new Error(`Worksheet relationship not found: ${options.sheet}`);
  const entry = target.startsWith('/') ? target.slice(1) : posix.normalize(posix.join('xl', target));
  if (!entry.startsWith('xl/')) throw new Error('Invalid worksheet relationship');
  const specified = options.range ? excelRange(options.range) : undefined;
  let start = specified?.firstRow;
  let end = specified?.lastRow ?? 1048576;
  let left = specified ? columnNumber(specified.firstColumn) : 0;
  let right = specified ? columnNumber(specified.lastColumn) : 0;
  const first = new Map<number, string>();
  const initial = new Set<number>();
  let row = 0;
  let last = 0;
  let cells: { col: number; ref: string }[] = [];
  let ref = '';
  let value = '';
  let capture = false;
  const stop = options.stop_at_empty ?? !specified;
  xml(
    zip.readAsText(entry),
    (tag) => {
      if (tag.local === 'row') {
        row = Number(tag.attributes.r?.value);
        cells = [];
      }
      if (tag.local === 'c') {
        ref = tag.attributes.r?.value ?? '';
        value = '';
      }
      if (tag.local === 'v' || tag.local === 't') capture = true;
    },
    (name) => {
      if (name === 'v' || name === 't') capture = false;
      if (name === 'c' && value.length) {
        const match = /^([A-Z]+)[1-9]\d*$/.exec(ref);
        if (!match) throw new Error('first_non_empty requires explicit worksheet cell coordinates');
        cells.push({ col: columnNumber(match[1]), ref });
      }
      if (name !== 'row' || row > end) return;
      if (start === undefined) {
        if (!cells.length) return;
        start = row;
        left = Math.min(...cells.map((c) => c.col));
        right = Math.max(...cells.map((c) => c.col));
        if (cells.length !== right - left + 1)
          throw new Error('first_non_empty requires an explicit range for non-contiguous headers');
      }
      if (row < start) return;
      const dataStart = start + (options.header ? 1 : 0);
      const included = cells.filter((c) => c.col >= left && c.col <= right);
      if (row >= dataStart && stop && (row > Math.max(last, dataStart - 1) + 1 || !included.length)) {
        end = Math.max(last, dataStart - 1);
        return;
      }
      last = row;
      if (row < dataStart) return;
      for (const cell of included) {
        if (row === dataStart) initial.add(cell.col);
        if (!first.has(cell.col)) first.set(cell.col, cell.ref);
      }
    },
    (text) => {
      if (capture) value += text;
    }
  );
  if (start === undefined) throw new Error('first_non_empty requires a non-empty worksheet or explicit range');
  if (!specified || stop) end = Math.min(end, Math.max(last, start));
  return { range: `${columnName(left)}${start}:${columnName(right)}${end}`, left, right, first, initial };
}

/** Opt-in eager materialization; never changes the legacy read_xlsx path. */
export async function materializeExcel(conn: DuckDBConnection, file: string, options: Sheet, namespace?: string) {
  const cells = inferenceCells(file, options);
  const read = (range: string, header: boolean) =>
    `read_xlsx(${sqlStringLiteral(file)}, sheet=${sqlStringLiteral(options.sheet)}, range=${sqlStringLiteral(
      range
    )}, header=${header}, stop_at_empty=false)`;
  const reader = await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${read(cells.range, options.header !== false)}`);
  const columns = reader.getRowObjectsJson() as { column_name: string; column_type: string }[];
  for (let i = 0; i < columns.length; i++) {
    const col = cells.left + i;
    const ref = cells.first.get(col);
    if (cells.initial.has(col) || !ref) continue;
    const single = await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${read(`${ref}:${ref}`, false)}`);
    columns[i].column_type = String(single.getRowObjectsJson()[0].column_type);
  }
  const table = sqlQualifiedName(`ava_excel_${randomUUID().replace(/-/g, '')}`, 'temp');
  try {
    await conn.run(
      `CREATE TEMP TABLE ${table} (${columns
        .map((c) => `${sqlIdentifier(c.column_name)} ${c.column_type}`)
        .join(', ')})`
    );
    await conn.run(
      `COPY ${table} FROM ${sqlStringLiteral(file)} (FORMAT xlsx, SHEET ${sqlStringLiteral(
        options.sheet
      )}, RANGE ${sqlStringLiteral(cells.range)}, HEADER ${options.header}, STOP_AT_EMPTY false)`
    );
    await conn.run(`CREATE OR REPLACE VIEW ${sqlQualifiedName(options.sheet, namespace)} AS SELECT * FROM ${table}`);
  } catch (error) {
    await conn.run(`DROP TABLE IF EXISTS ${table}`);
    throw error;
  }
}

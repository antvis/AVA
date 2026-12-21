import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AdmZip from 'adm-zip';
import { describe, expect, it } from 'vitest';
import { AVA } from '@antv/ava/browser';

import { loadDataset } from '../ai/core/dataset';
import { parseWorkbook } from '../ai/core/files';

function workbook(...sheets: (string | undefined)[]): ArrayBuffer {
  const zip = new AdmZip(readFileSync(resolve(__dirname, '../../__tests__/datasets/sales.xlsx')));
  sheets.forEach((rows, index) => {
    if (rows === undefined) return;
    const xml = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>${rows}</sheetData></worksheet>`;
    zip.updateFile(`xl/worksheets/sheet${index + 1}.xml`, Buffer.from(xml));
  });
  return Uint8Array.from(zip.toBuffer()).buffer;
}

describe('Excel uploads', () => {
  it('keeps worksheets, headers and native cell values separate', async () => {
    const tables = await parseWorkbook(workbook());
    expect(tables.map(({ name, rows }) => [name, rows.length])).toEqual([
      ['Sales', 240],
      ['Costs', 240],
    ]);
    expect(tables[0].rows[0]).toMatchObject({ order_id: 'ORD-0001', order_date: '2025-01-01', sales: 224.1 });
    expect(tables[1].rows[0]).toEqual({ order_id: 'ORD-0001', cost: 165 });
  });

  it('profiles and queries only the selected sheet without converting empty cells or text IDs', async () => {
    const costs = `
      <row r="1">
        <c r="A1" t="inlineStr"><is><t>ID</t></is></c>
        <c r="B1" t="inlineStr"><is><t>cost</t></is></c>
        <c r="C1" t="inlineStr"><is><t>paid</t></is></c>
      </row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>001</t></is></c><c r="C2" t="b"><v>0</v></c></row>
      <row r="3"><c r="A3" t="inlineStr"><is><t>1</t></is></c><c r="B3"><v>10</v></c><c r="C3" t="b"><v>1</v></c></row>`;
    const [sales, selected] = await parseWorkbook(workbook(undefined, costs));
    const ava = new AVA({ llm: { model: '', apiKey: '' }, engine: { type: 'javascript' } });
    try {
      await loadDataset(ava, sales);
      await loadDataset(ava, selected);
      const { models } = await ava.schema();
      expect(models).toHaveLength(1);
      expect(models[0].columns).toMatchObject([
        { name: 'ID', type: 'string' },
        { name: 'cost', type: 'number' },
        { name: 'paid', type: 'boolean' },
      ]);
      const profile = await ava.profile();
      expect(profile.models[0].columns[0].metrics).toMatchObject({ distinct_count: 2 });
      expect(profile.models[0].columns[1].metrics).toMatchObject({ null_count: 1, mean: 10 });
      expect((await ava.query('const result = data;')).data).toEqual([
        { ID: '001', cost: null, paid: false },
        { ID: '1', cost: 10, paid: true },
      ]);
    } finally {
      await ava.dispose();
    }
  });

  it('skips empty tabs and reports a workbook with no data', async () => {
    const header = '<row r="1"><c r="A1" t="inlineStr"><is><t>ID</t></is></c></row>';
    expect((await parseWorkbook(workbook(''))).map(({ name }) => name)).toEqual(['Costs']);
    await expect(parseWorkbook(workbook('', header))).rejects.toThrow('no worksheets with data');
  });

  it.each(['', '<c r="B1" t="inlineStr"><is><t>ID</t></is></c>'])('rejects ambiguous headers', async (second) => {
    const rows = `<row r="1"><c r="A1" t="inlineStr"><is><t>ID</t></is></c>${second}</row>
      <row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>2</v></c></row>`;
    await expect(parseWorkbook(workbook(rows))).rejects.toThrow(/Sales.*headers/);
  });

  it('retains special own column names', async () => {
    const rows = `<row r="1"><c r="A1" t="inlineStr"><is><t>__proto__</t></is></c></row>
      <row r="2"><c r="A2"><v>42</v></c></row>`;
    const [table] = await parseWorkbook(workbook(rows));
    expect(Object.keys(table.rows[0])).toEqual(['__proto__']);
    expect(table.rows[0]['__proto__']).toBe(42);
  });
});

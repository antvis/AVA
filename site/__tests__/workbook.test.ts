import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AdmZip from 'adm-zip';
import { describe, it, expect } from 'vitest';
// eslint-disable-next-line import/no-unresolved -- package export resolves with the site's bundler resolution.
import { AVA } from '@antv/ava/browser';

import { parseWorkbook } from '../ai/core/files';
import { loadDataset, datasetTables } from '../ai/core/dataset';

function workbook(xml?: string): ArrayBuffer {
  const zip = new AdmZip(readFileSync(resolve('../__tests__/datasets/sales.xlsx')));
  if (xml) zip.updateFile('xl/worksheets/sheet1.xml', Buffer.from(xml));
  const bytes = zip.toBuffer();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('website workbook loading', () => {
  it('preserves worksheet names, rows and independent headers', async () => {
    const tables = await parseWorkbook(workbook());
    expect(tables.map((table) => table.name)).toEqual(['Sales', 'Costs']);
    expect(tables.map((table) => table.rows.length)).toEqual([240, 240]);
    expect(tables[0].rows[0]).toMatchObject({ order_id: 'ORD-0001', sales: 224.1 });
    expect(tables[1].rows[0]).toEqual({ order_id: 'ORD-0001', cost: 165 });
    expect(tables[1].rows[0]).not.toHaveProperty('sales');
  });

  it('loads separate tables into the browser-friendly engine and joins them', async () => {
    const ava = new AVA({ llm: { model: '', apiKey: '' }, engine: { type: 'javascript' } });
    try {
      await loadDataset(ava, {
        name: 'book.xlsx',
        tables: [
          {
            name: 'events',
            rows: [
              { NOC: 'CHN', medal: 'Gold' },
              { NOC: 'CHN', medal: null },
            ],
          },
          { name: 'countries', rows: [{ NOC: 'CHN', region: 'China' }] },
        ],
      });
      expect((await ava.schema()).models.map((model) => model.name)).toEqual(['events', 'countries']);
      const result = await ava.query(
        'const countries = new Map(tables.countries.map(r => [r.NOC, r.region])); const result = tables.events.map(r => ({ region: countries.get(r.NOC), medal: r.medal }));'
      );
      expect(result.data).toEqual([
        { region: 'China', medal: 'Gold' },
        { region: 'China', medal: null },
      ]);
    } finally {
      await ava.dispose();
    }
  });

  it('rejects ambiguous worksheet identities rather than silently renaming them', async () => {
    const ava = new AVA({ llm: { model: '', apiKey: '' }, engine: { type: 'javascript' } });
    try {
      await expect(
        loadDataset(ava, {
          name: 'book.xlsx',
          tables: [
            { name: ' data ', rows: [{ value: 1 }] },
            { name: 'data', rows: [{ value: 2 }] },
          ],
        })
      ).rejects.toThrow('Worksheet');
    } finally {
      await ava.dispose();
    }
  });

  it('uses the same normalized table names in metadata and engine queries', async () => {
    const dataset = {
      name: 'book.xlsx',
      tables: [
        { name: ' events ', rows: [{ id: 1 }] },
        { name: 'countries', rows: [{ id: 1 }] },
      ],
    };
    expect(datasetTables(dataset).map((table) => table.name)).toEqual(['events', 'countries']);
    const ava = new AVA({ llm: { model: '', apiKey: '' }, engine: { type: 'javascript' } });
    try {
      await loadDataset(ava, dataset);
      expect((await ava.schema()).models.map((model) => model.name)).toEqual(
        datasetTables(dataset).map((table) => table.name)
      );
    } finally {
      await ava.dispose();
    }
  });

  it('rejects unnamed data columns instead of dropping their values', async () => {
    const xml =
      '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ID</t></is></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2"><v>99</v></c></row></sheetData></worksheet>';
    await expect(parseWorkbook(workbook(xml))).rejects.toThrow('headers');
  });

  it('retains special own column names without prototype setter loss', async () => {
    const xml =
      '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>__proto__</t></is></c></row><row r="2"><c r="A2"><v>42</v></c></row></sheetData></worksheet>';
    const tables = await parseWorkbook(workbook(xml));
    expect(Object.keys(tables[0].rows[0])).toEqual(['__proto__']);
    expect(tables[0].rows[0]['__proto__']).toBe(42);
  });

  it('rejects header-only sheets explicitly instead of silently losing their schema', async () => {
    const xml =
      '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ID</t></is></c></row></sheetData></worksheet>';
    await expect(parseWorkbook(workbook(xml))).rejects.toThrow('Sales');
  });
});

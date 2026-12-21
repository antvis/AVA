/* eslint-env browser */
import { unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/browser';

import type { AIDataset, AITable } from './types';

export type Worksheet = AITable & { visible: boolean };

// read-excel-file omits visibility. Only a confirmed visible sheet may trigger automatic suggestions.
function workbookSheets(buffer: ArrayBuffer) {
  if (typeof DOMParser === 'undefined') return [];
  const path = 'xl/workbook.xml';
  const xml = unzipSync(new Uint8Array(buffer), { filter: (entry) => entry.name === path })[path];
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(xml), 'application/xml');
  return doc.getElementsByTagNameNS(doc.documentElement.namespaceURI, 'sheet');
}

export async function parseWorkbook(arrayBuffer: ArrayBuffer): Promise<Worksheet[]> {
  const sheets = await readWorkbook(arrayBuffer, { trim: false });
  const metadata = workbookSheets(arrayBuffer);
  const tables: Worksheet[] = [];
  const names = new Set<string>();

  for (const [index, { sheet, data }] of sheets.entries()) {
    if (data.length < 2) continue;
    const name = sheet.trim();
    if (!name || names.has(name.toLowerCase())) throw new Error(`Worksheet "${sheet}" has an empty or duplicate name`);
    names.add(name.toLowerCase());

    const headers = data[0].map((value) => String(value ?? '').trim());
    if (headers.some((header) => !header) || new Set(headers).size !== headers.length) {
      throw new Error(`Worksheet "${name}" has empty or duplicate column headers`);
    }

    const textColumns = new Set<string>();
    const rows: AITable['rows'] = [];
    for (let i = 1; i < data.length; i++) {
      const row: Record<string, unknown> = Object.create(null);
      headers.forEach((header, index) => {
        const value = data[i][index];
        if (typeof value === 'string') textColumns.add(header);
        row[header] = value instanceof Date ? value.toISOString().replace(/T00:00:00\.000Z$/, '') : value ?? null;
      });
      rows.push(row);
    }
    const entry = metadata[index];
    const visible = entry?.getAttribute('name') === sheet && (entry.getAttribute('state') ?? 'visible') === 'visible';
    tables.push({ name, rows, textColumns: [...textColumns], visible });
  }

  if (!tables.length) throw new Error('Workbook has no worksheets with data rows');
  return tables;
}

// Parse CSV rows, preserving the existing upload behavior.
export const parseCSV = (csvContent: string): AIDataset['rows'] => {
  const lines = csvContent.trim().split('\n');
  if (lines.length < 2) return [];

  // Parse a CSV line handling quoted values with commas
  const parseLine = (line: string): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];

      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          // Escaped quote
          current += '"';
          i++;
        } else {
          // Toggle quote state
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  };

  const headers = parseLine(lines[0]).map((h) => h.replace(/^["']|["']$/g, ''));
  const data: AIDataset['rows'] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseLine(lines[i]).map((v) => v.replace(/^["']|["']$/g, ''));
    if (values.length === headers.length) {
      const row: AIDataset['rows'][number] = {};
      headers.forEach((header, index) => {
        const val = values[index];
        // Try to convert to number
        const num = Number(val);
        row[header] = !isNaN(num) && val !== '' ? num : val;
      });
      data.push(row);
    }
  }

  return data;
};

import readWorkbook, { readSheet } from 'read-excel-file/browser';
import type { AIDataset, AITable } from './types';

const excelDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const formatExcelDate = (value: Date): string => {
  const parts = excelDateFormatter.formatToParts(value);
  const year = parts.find((part) => part.type === 'year')?.value ?? '';
  const month = parts.find((part) => part.type === 'month')?.value ?? '';
  const day = parts.find((part) => part.type === 'day')?.value ?? '';
  return `${year}-${month}-${day}`;
};

// Parse Excel worksheets into data records.
export const parseExcel = async (arrayBuffer: ArrayBuffer): Promise<NonNullable<AIDataset['rows']>> => {
  const jsonData = await readSheet(arrayBuffer);
  return sheetRows(jsonData);
};

// 工作簿只解压一次；每张表保留独立名称、列和行，不能混拼异构数据。
export const parseWorkbook = async (arrayBuffer: ArrayBuffer): Promise<AITable[]> => {
  const sheets = await readWorkbook(arrayBuffer);
  if (!sheets.length) throw new Error('Workbook has no worksheets');
  return sheets.map(({ sheet, data }) => {
    const headers = (data[0] ?? []).map((value) => String(value ?? '').trim());
    if (headers.some((header) => !header) || new Set(headers).size !== headers.length) {
      throw new Error(`Worksheet "${sheet}" has empty or duplicate column headers`);
    }
    const rows = sheetRows(data);
    if (!rows.length) throw new Error(`Worksheet "${sheet}" has no data rows; empty worksheets are not supported`);
    return { name: sheet, rows };
  });
};

function sheetRows(jsonData: unknown[][]): NonNullable<AIDataset['rows']> {
  if (jsonData.length < 2) return [];

  const headers = (jsonData[0] as any[]).map((h) => (h !== null && h !== undefined ? String(h).trim() : ''));
  const result: NonNullable<AIDataset['rows']> = [];

  for (let i = 1; i < jsonData.length; i++) {
    const row = jsonData[i];
    if (!row || row.length === 0) continue;

    const rowData: Record<string, unknown> = Object.create(null);
    headers.forEach((header, index) => {
      const val = row[index];
      if (val === undefined || val === null) {
        rowData[header] = '';
      } else if (typeof val === 'number') {
        rowData[header] = val;
      } else if (typeof val === 'boolean') {
        rowData[header] = val;
      } else if (val instanceof Date) {
        rowData[header] = formatExcelDate(val);
      } else {
        const strVal = String(val).trim();
        const num = Number(strVal);
        rowData[header] = !isNaN(num) && strVal !== '' ? num : strVal;
      }
    });
    result.push(rowData);
  }

  return result;
}

// Parse CSV rows, preserving the existing upload behavior.
export const parseCSV = (csvContent: string): NonNullable<AIDataset['rows']> => {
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
  const data: NonNullable<AIDataset['rows']> = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseLine(lines[i]).map((v) => v.replace(/^["']|["']$/g, ''));
    if (values.length === headers.length) {
      const row: Record<string, unknown> = {};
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

import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { parse } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { readForm33Pdf, uploadBytes } from './form33-pdf';

export const importColumns = [
  'displayName',
  'affiliation',
  'partyName',
  'symbol',
  'ballotNumber',
  'candidateProfileId',
  'candidateEmail',
] as const;

export type RawContestantRow = {
  number: number;
  displayName: string;
  affiliation: string;
  partyName: string;
  symbol: string;
  ballotNumber: string;
  candidateProfileId: string;
  candidateEmail: string;
  constituencyCode?: string;
  uncertain?: string[];
};

function cell(value: unknown) {
  if (value == null) return '';
  if (typeof value === 'object' && value && 'text' in value) return String((value as { text: string }).text).trim();
  return String(value).trim();
}

function headerKey(value: string) {
  return value.toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

const headerFields: Record<string, keyof RawContestantRow | 'ignore'> = {
  displayname: 'displayName',
  'name of the contesting candidates': 'displayName',
  'name of the contesting candidates in the urdu alphabetical order': 'displayName',
  'name of contesting candidate': 'displayName',
  affiliation: 'affiliation',
  partyname: 'partyName',
  'party affiliation': 'partyName',
  'party affiliation if any': 'partyName',
  symbol: 'symbol',
  'election symbol': 'symbol',
  'symbol allocated': 'symbol',
  'no and name of symbol allocated': 'symbol',
  ballotnumber: 'ballotNumber',
  'serial no': 'ballotNumber',
  'serial number': 'ballotNumber',
  's no': 'ballotNumber',
  candidateprofileid: 'candidateProfileId',
  candidateemail: 'candidateEmail',
  'address of the contesting candidates': 'ignore',
  'address of the contesting candidate': 'ignore',
};

export function symbolName(value: string) {
  const trimmed = value.trim();
  const allocated = trimmed.match(/^(.*?)\s*\(no\.?\s*\d+\)\s*$/i);
  return (allocated?.[1] || trimmed).trim();
}

function checkArchive(file: Buffer) {
  const end = file.lastIndexOf(Buffer.from([80, 75, 5, 6]));
  if (end < 0 || end + 22 > file.length) throw new Error();
  const entries = file.readUInt16LE(end + 10);
  let pos = file.readUInt32LE(end + 16);
  let size = 0;
  if (entries > 20) throw new Error();
  for (let i = 0; i < entries; i++) {
    if (pos + 46 > file.length || file.readUInt32LE(pos) !== 0x02014b50) throw new Error();
    size += file.readUInt32LE(pos + 24);
    if (size > 8 * 1024 * 1024) throw new Error();
    pos += 46 + file.readUInt16LE(pos + 28) + file.readUInt16LE(pos + 30) + file.readUInt16LE(pos + 32);
  }
}

export async function contestantTemplate() {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Contestants');
  sheet.addRow([...importColumns]);
  sheet.addRow(['Amina Khan', 'OPPOSING_PARTY', 'Example Front', 'Lantern', '2', '', '']);
  sheet.addRow(['Bilal Raza', 'INDEPENDENT', '', 'Kite', '3', '', '']);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function readContestantFile(file: { originalname: string; buffer: Buffer }): Promise<RawContestantRow[]> {
  if (!file?.buffer?.length || file.buffer.length > uploadBytes) {
    throw new BadRequestException('Upload a nonempty CSV, XLS, XLSX, or PDF file up to 8 MB.');
  }
  if (/\.pdf$/i.test(file.originalname)) {
    const extracted = await readForm33Pdf(file.buffer);
    return extracted.map((row, index) => ({
      number: index + 1,
      displayName: row.name,
      affiliation: '',
      partyName: row.party,
      symbol: row.symbol,
      ballotNumber: row.serial,
      candidateProfileId: '',
      candidateEmail: '',
      constituencyCode: row.constituency,
      uncertain: row.uncertain.map((field) => (field === 'name' ? 'displayName' : field === 'party' ? 'partyName' : field === 'serial' ? 'ballotNumber' : field === 'constituency' ? 'constituencyCode' : 'symbol')),
    }));
  }
  let table: unknown[][];
  try {
    if (/\.xlsx$/i.test(file.originalname)) {
      checkArchive(file.buffer);
      const book = new Workbook();
      await book.xlsx.load(file.buffer as never);
      const sheet = book.worksheets[0];
      if (!sheet || sheet.rowCount > 508 || sheet.columnCount > 20) throw new Error();
      table = Array.from({ length: sheet.rowCount }, (_, index) =>
        (sheet.getRow(index + 1).values as unknown[]).slice(1),
      );
    } else if (/\.xls$/i.test(file.originalname)) {
      const book = XLSX.read(file.buffer, { type: 'buffer' });
      const sheet = book.Sheets[book.SheetNames[0]];
      if (!sheet) throw new Error();
      table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' }) as unknown[][];
      if (table.length > 508 || table.some((row) => row.length > 20)) throw new Error();
    } else if (/\.csv$/i.test(file.originalname)) {
      table = parse(new TextDecoder('utf-8', { fatal: true }).decode(file.buffer), {
        bom: true,
        relax_column_count: true,
        max_record_size: 8192,
      });
    } else throw new Error();
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('Upload a UTF-8 CSV, XLS, XLSX, or Form-33 PDF.');
  }
  if (table.length < 2 || table.length > 508) {
    throw new BadRequestException('The file must contain a header and between 1 and 500 contestant rows.');
  }
  const rows = table.map((raw) => raw.map((value) => cell(value)));
  if (rows.some((row) => row.some((name) => headerKey(name) === 'organizationid' || headerKey(name) === 'partyid'))) {
    throw new BadRequestException('Party workspace is taken from your session. Remove organizationId from the file.');
  }
  const exact = rows.findIndex((row) => row.length === importColumns.length && row.every((name, index) => name === importColumns[index]));
  const mapped = exact >= 0 ? exact : rows.findIndex((row) => {
    const fields = row.map((name) => headerFields[headerKey(name)]).filter((field) => field && field !== 'ignore');
    return fields.includes('displayName') && (fields.includes('partyName') || fields.includes('affiliation') || fields.includes('symbol') || fields.includes('ballotNumber'));
  });
  if (mapped < 0) {
    throw new BadRequestException('Use the contestant template, or Form-33 columns for serial number, candidate name, symbol, and party affiliation.');
  }
  const header = rows[mapped];
  const columns = exact >= 0
    ? importColumns.map((field, index) => ({ field, index }))
    : header.map((name, index) => ({ field: headerFields[headerKey(name)], index })).filter((column) => column.field && column.field !== 'ignore');
  return rows.slice(mapped + 1).map((raw, index) => {
    const values: Record<string, string> = {};
    for (const column of columns) {
      if (column.field && column.field !== 'ignore') values[column.field] = raw[column.index] || '';
    }
    return {
      number: mapped + index + 2,
      displayName: values.displayName || '',
      affiliation: values.affiliation || '',
      partyName: values.partyName || '',
      symbol: symbolName(values.symbol || ''),
      ballotNumber: values.ballotNumber || '',
      candidateProfileId: values.candidateProfileId || '',
      candidateEmail: values.candidateEmail || '',
    };
  }).filter((row) =>
    [row.displayName, row.affiliation, row.partyName, row.symbol, row.ballotNumber, row.candidateProfileId, row.candidateEmail].some(Boolean),
  );
}

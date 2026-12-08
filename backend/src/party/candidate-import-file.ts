import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { parse } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { symbolName } from './contestant-import-file';
import { readForm33Pdf, uploadBytes } from './form33-pdf';

export const templateColumns = ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'] as const;

export type RawCandidateRow = {
  number: number;
  fullName: string;
  email: string;
  phone: string;
  partyName: string;
  symbol: string;
  electionCode: string;
  constituencyCode: string;
  format: 'form33' | 'template';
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

const headerFields: Record<string, keyof RawCandidateRow | 'ignore'> = {
  candidate_name: 'fullName',
  'candidate name': 'fullName',
  'name of the contesting candidates': 'fullName',
  'name of the contesting candidates in the urdu alphabetical order': 'fullName',
  'name of contesting candidate': 'fullName',
  email: 'email',
  phone: 'phone',
  election_code: 'electionCode',
  'election code': 'electionCode',
  election: 'electionCode',
  constituency_code: 'constituencyCode',
  'constituency code': 'constituencyCode',
  constituency: 'constituencyCode',
  halqa: 'constituencyCode',
  'party affiliation': 'partyName',
  'party affiliation if any': 'partyName',
  symbol: 'symbol',
  'election symbol': 'symbol',
  'symbol allocated': 'symbol',
  'no and name of symbol allocated': 'symbol',
  'address of the contesting candidates': 'ignore',
  'address of the contesting candidate': 'ignore',
  'serial no': 'ignore',
  'serial number': 'ignore',
  's no': 'ignore',
};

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

export async function candidateTemplate() {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Candidates');
  sheet.addRow([...templateColumns]);
  sheet.addRow(['Amina Khan', 'amina@example.com', '', 'EL-EXAMPLE', 'NA-1']);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function readCandidateFile(file: { originalname: string; buffer: Buffer }): Promise<RawCandidateRow[]> {
  if (!file?.buffer?.length || file.buffer.length > uploadBytes) {
    throw new BadRequestException('Upload a nonempty CSV, XLS, XLSX, or PDF file up to 8 MB.');
  }
  if (/\.pdf$/i.test(file.originalname)) {
    const extracted = await readForm33Pdf(file.buffer);
    return extracted.map((row, index) => ({
      number: index + 1,
      fullName: row.name,
      email: '',
      phone: '',
      partyName: row.party,
      symbol: row.symbol,
      electionCode: '',
      constituencyCode: row.constituency,
      format: 'form33' as const,
      uncertain: row.uncertain.map((field) => (field === 'name' ? 'fullName' : field === 'party' ? 'partyName' : field === 'constituency' ? 'constituencyCode' : field === 'symbol' ? 'symbol' : 'serial')),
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
    throw new BadRequestException('The file must contain a header and between 1 and 500 candidate rows.');
  }
  const rows = table.map((raw) => raw.map((value) => cell(value)));
  if (rows.some((row) => row.some((name) => headerKey(name) === 'organizationid' || headerKey(name) === 'partyid'))) {
    throw new BadRequestException('Party workspace is taken from your session. Remove organizationId from the file.');
  }
  const mapped = rows.findIndex((row) => {
    const fields = row.map((name) => headerFields[headerKey(name)]).filter((field) => field && field !== 'ignore');
    const template = row.some((name) => headerKey(name) === 'candidate name');
    const form33 = row.some((name) => headerKey(name).includes('contesting')) && fields.includes('fullName');
    return template || form33 || (fields.includes('fullName') && (fields.includes('partyName') || fields.includes('symbol')));
  });
  if (mapped < 0) {
    throw new BadRequestException('Use the candidate template, or Form-33 columns for candidate name, symbol, and party affiliation.');
  }
  const header = rows[mapped];
  const template = header.some((name) => headerKey(name) === 'candidate name');
  const format: RawCandidateRow['format'] = template ? 'template' : 'form33';
  const columns = header.map((name) => headerFields[headerKey(name)] || null);
  return rows.slice(mapped + 1).flatMap((row, index) => {
    const value = (field: keyof RawCandidateRow) => {
      const at = columns.indexOf(field);
      return at >= 0 ? row[at] || '' : '';
    };
    const fullName = value('fullName');
    const email = value('email');
    const partyName = value('partyName');
    const symbol = symbolName(value('symbol'));
    const electionCode = value('electionCode');
    const constituencyCode = value('constituencyCode');
    if (!fullName && !email && !partyName && !symbol && !electionCode && !constituencyCode) return [];
    return [{
      number: mapped + index + 2,
      fullName,
      email,
      phone: value('phone'),
      partyName,
      symbol,
      electionCode,
      constituencyCode,
      format,
    }];
  });
}

import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { parse } from 'csv-parse/sync';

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
};

function cell(value: unknown) {
  if (value == null) return '';
  if (typeof value === 'object' && value && 'text' in value) return String((value as { text: string }).text).trim();
  return String(value).trim();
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
  if (!file?.buffer?.length || file.buffer.length > 2 * 1024 * 1024) {
    throw new BadRequestException('Upload a nonempty CSV or XLSX file up to 2 MB.');
  }
  let table: unknown[][];
  try {
    if (/\.xlsx$/i.test(file.originalname)) {
      checkArchive(file.buffer);
      const book = new Workbook();
      await book.xlsx.load(file.buffer as never);
      const sheet = book.worksheets[0];
      if (!sheet || sheet.rowCount > 501 || sheet.columnCount > importColumns.length) throw new Error();
      table = Array.from({ length: sheet.rowCount }, (_, index) =>
        (sheet.getRow(index + 1).values as unknown[]).slice(1),
      );
    } else if (/\.csv$/i.test(file.originalname)) {
      table = parse(new TextDecoder('utf-8', { fatal: true }).decode(file.buffer), {
        bom: true,
        relax_column_count: true,
        max_record_size: 8192,
      });
    } else throw new Error();
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('Upload a UTF-8 CSV or single-sheet XLSX using the contestant template.');
  }
  if (table.length < 2 || table.length > 501) {
    throw new BadRequestException('The file must contain a header and between 1 and 500 contestant rows.');
  }
  const header = table[0].map((value) => cell(value));
  const expected = [...importColumns];
  if (header.some((name) => name.toLowerCase() === 'organizationid' || name.toLowerCase() === 'partyid')) {
    throw new BadRequestException('Party workspace is taken from your session. Remove organizationId from the file.');
  }
  if (header.length !== expected.length || header.some((name, index) => name !== expected[index])) {
    throw new BadRequestException(`Use these columns in order: ${expected.join(', ')}.`);
  }
  return table.slice(1).map((raw, index) => ({
    number: index + 2,
    displayName: cell(raw[0]),
    affiliation: cell(raw[1]),
    partyName: cell(raw[2]),
    symbol: cell(raw[3]),
    ballotNumber: cell(raw[4]),
    candidateProfileId: cell(raw[5]),
    candidateEmail: cell(raw[6]),
  })).filter((row) =>
    [row.displayName, row.affiliation, row.partyName, row.symbol, row.ballotNumber, row.candidateProfileId, row.candidateEmail].some(Boolean),
  );
}

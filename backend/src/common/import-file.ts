import { BadRequestException } from "@nestjs/common";

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export function looksLikePdf(file: Buffer) {
  const head = file.subarray(0, Math.min(file.length, 1024)).toString("latin1");
  return head.includes("%PDF");
}

export function looksLikeZip(file: Buffer) {
  return file.length >= 4 && file[0] === 0x50 && file[1] === 0x4b && (file[2] === 0x03 || file[2] === 0x05 || file[2] === 0x07);
}

export function looksLikeOle(file: Buffer) {
  return file.length >= 8 && file.subarray(0, 8).equals(OLE);
}

export function assertPdfContent(file: Buffer) {
  if (!looksLikePdf(file)) {
    throw new BadRequestException("This file is not a readable PDF.");
  }
}

export function assertXlsxContent(file: Buffer) {
  if (!looksLikeZip(file)) {
    throw new BadRequestException("This Excel file could not be read. Save the sheet again as a clean .xlsx or .csv file.");
  }
}

export function assertXlsContent(file: Buffer) {
  if (!looksLikeOle(file)) {
    throw new BadRequestException("This Excel file could not be read. Save the sheet again as a clean .xlsx or .csv file.");
  }
}

export function assertCsvContent(file: Buffer) {
  if (!file.length || file.includes(0)) {
    throw new BadRequestException("This CSV file could not be read. Upload a valid UTF-8 CSV file.");
  }
}

export function checkXlsxArchive(file: Buffer, maxEntries: number, maxExpandedBytes: number) {
  const end = file.lastIndexOf(Buffer.from([80, 75, 5, 6]));
  if (end < 0 || end + 22 > file.length) throw new Error();
  const entries = file.readUInt16LE(end + 10);
  let pos = file.readUInt32LE(end + 16);
  let size = 0;
  if (entries > maxEntries) throw new Error();
  for (let i = 0; i < entries; i++) {
    if (pos + 46 > file.length || file.readUInt32LE(pos) !== 0x02014b50) throw new Error();
    size += file.readUInt32LE(pos + 24);
    if (size > maxExpandedBytes) throw new Error();
    pos += 46 + file.readUInt16LE(pos + 28) + file.readUInt16LE(pos + 30) + file.readUInt16LE(pos + 32);
  }
}

export function assertSheetShape(grid: unknown[][], maxRows: number, maxCols: number) {
  if (grid.length > maxRows || grid.some((row) => Array.isArray(row) && row.length > maxCols)) {
    throw new Error();
  }
}

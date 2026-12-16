import { BadRequestException } from "@nestjs/common";
import { Workbook } from "exceljs";
import { parse } from "csv-parse/sync";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { ImportRow } from "./station.dto";

export const columns = [
  "stationNumber",
  "name",
  "province",
  "district",
  "tehsil",
  "area",
  "fullAddress",
  "latitude",
  "longitude",
  "registeredVoters",
  "agentEmail",
  "agentPhone",
];
const required = ["stationNumber", "name", "province", "district", "area", "fullAddress"];
const numeric = new Set(["latitude", "longitude", "registeredVoters"]);
export type PreviewRow = { number: number; data: ImportRow; errors: string[]; notices: string[] };
export async function template() {
  const workbook = new Workbook();
  workbook.addWorksheet("Stations").addRow(columns);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
// Reject oversized expanded workbooks before ExcelJS allocates their XML documents.
function checkArchive(file: Buffer) {
  const end = file.lastIndexOf(Buffer.from([80, 75, 5, 6]));
  if (end < 0 || end + 22 > file.length) throw new Error();
  const entries = file.readUInt16LE(end + 10);
  let pos = file.readUInt32LE(end + 16),
    size = 0;
  if (entries > 500) throw new Error();
  for (let i = 0; i < entries; i++) {
    if (pos + 46 > file.length || file.readUInt32LE(pos) !== 0x02014b50) throw new Error();
    size += file.readUInt32LE(pos + 24);
    if (size > 12 * 1024 * 1024) throw new Error();
    pos +=
      46 + file.readUInt16LE(pos + 28) + file.readUInt16LE(pos + 30) + file.readUInt16LE(pos + 32);
  }
}
export async function readStations(file: {
  originalname: string;
  buffer: Buffer;
}): Promise<PreviewRow[]> {
  if (!file?.buffer?.length || file.buffer.length > 2 * 1024 * 1024)
    throw new BadRequestException("Upload a nonempty file up to 2 MB.");
  let table: unknown[][];
  try {
    if (/\.xlsx$/i.test(file.originalname)) {
      checkArchive(file.buffer);
      const book = new Workbook();
      await book.xlsx.load(file.buffer as any);
      const sheet = book.worksheets[0];
      if (
        !sheet ||
        book.worksheets.length !== 1 ||
        sheet.rowCount > 1001 ||
        sheet.columnCount > columns.length
      )
        throw new Error();
      table = Array.from({ length: sheet.rowCount }, (_, i) =>
        (sheet.getRow(i + 1).values as unknown[]).slice(1),
      );
    } else if (/\.csv$/i.test(file.originalname)) {
      table = parse(new TextDecoder("utf-8", { fatal: true }).decode(file.buffer), {
        bom: true,
        relax_column_count: true,
        max_record_size: 8192,
      });
    } else throw new Error();
  } catch {
    throw new BadRequestException(
      "Upload a valid single-sheet XLSX or UTF-8 CSV using the station template.",
    );
  }
  if (table.length < 2 || table.length > 1001)
    throw new BadRequestException("Use between 1 and 1,000 data rows.");
  const headers = table[0].map((v) => String(v ?? "").trim());
  if (
    required.some((c) => !headers.includes(c)) ||
    headers.some((c) => !columns.includes(c)) ||
    new Set(headers).size !== headers.length
  )
    throw new BadRequestException("Missing, unknown or duplicate column headings.");
  const seen = new Set<string>();
  const rows: PreviewRow[] = [];
  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    if (!cells.some((v) => v !== null && v !== undefined && v !== "")) continue;
    const values: Record<string, unknown> = {},
      errors: string[] = [];
    if (cells.length > headers.length) errors.push("Unexpected extra column.");
    headers.forEach((key, j) => {
      const v = cells[j];
      if (v == null || v === "") return;
      if (typeof v !== "number" && typeof v !== "string") {
        errors.push(key + " must contain a literal value.");
        return;
      }
      const value = String(v).trim();
      if (value) values[key] = numeric.has(key) ? Number(value) : value;
    });
    const data = plainToInstance(ImportRow, values);
    for (const issue of validateSync(data)) errors.push(...Object.values(issue.constraints || {}));
    if (data.stationNumber && !/^[A-Za-z0-9-]{1,32}$/.test(data.stationNumber)) {
      errors.push("Station number must use letters, numbers, or hyphens.");
    }
    if (seen.has(data.stationNumber)) errors.push("Duplicate station number in file.");
    seen.add(data.stationNumber);
    rows.push({ number: i + 1, data, errors, notices: [] });
  }
  if (!rows.length) throw new BadRequestException("File contains no station records.");
  return rows;
}

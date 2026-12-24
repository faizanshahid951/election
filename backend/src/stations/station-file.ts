import { BadRequestException } from "@nestjs/common";
import { Workbook } from "exceljs";
import { parse } from "csv-parse/sync";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { ImportRow } from "./station.dto";
import { assertCsvContent, assertXlsxContent, checkXlsxArchive } from "../common/import-file";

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
  assertXlsxContent(file);
  checkXlsxArchive(file, 500, 12 * 1024 * 1024);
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
      assertCsvContent(file.buffer);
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

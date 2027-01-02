import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { ElectionStatus, Prisma } from "@prisma/client";
import { parse } from "csv-parse/sync";
import { Workbook } from "exceljs";
import { PrismaService } from "../prisma/prisma.service";
import { canonicalProvince, constituencyPrefixProblem, constituencyVoterProblem, normalizeConstituencyCode } from "./constituency-rules";
import { assemblyFromCell, CATEGORIES, ASSEMBLIES } from "./election-structure";
import * as XLSX from "xlsx";
import { readOfficialPdf } from "./official-pdf";
import { RegistryService } from "./registry.service";
import {
  assertCsvContent,
  assertPdfContent,
  assertSheetShape,
  assertXlsContent,
  assertXlsxContent,
  checkXlsxArchive,
} from "../common/import-file";

export const IMPORT_MODULES = [
  "election-types",
  "election-categories",
  "assembly-bodies",
  "parties",
  "elections",
  "constituencies",
  "stations",
  "results",
] as const;

type ImportModule = (typeof IMPORT_MODULES)[number];

const HEADERS: Record<ImportModule, string[]> = {
  "election-types": ["type_code", "type_name", "description"],
  "election-categories": ["category_code", "category_name", "description"],
  "assembly-bodies": ["assembly_code", "assembly_name", "description"],
  parties: ["source_reference", "full_name", "party_head", "short_name", "party_code", "election_symbol", "needs_review"],
  elections: ["election_code", "title", "election_category", "assembly_code", "election_date", "year", "status"],
  constituencies: [
    "election_code",
    "constituency_code",
    "constituency_name",
    "assembly_code",
    "province",
    "district",
    "male_registered_voters",
    "female_registered_voters",
    "registered_voters",
    "extent_of_constituency",
  ],
  stations: ["constituency_code", "station_no", "station_name", "gender_type", "male_voters", "female_voters", "total_assigned_voters"],
  results: ["election_code", "constituency_code", "candidate_name", "party_code", "valid_votes", "position", "status"],
};

const REQUIRED_HEADERS: Record<ImportModule, string[]> = {
  ...HEADERS,
  parties: ["full_name"],
  constituencies: ["election_code", "constituency_code", "constituency_name", "assembly_code", "province", "district", "registered_voters"],
};

const LABELS: Record<ImportModule, string> = {
  "election-types": "Election Types",
  "election-categories": "Election Categories",
  "assembly-bodies": "Assembly Bodies",
  parties: "Parties",
  elections: "Elections",
  constituencies: "Constituencies",
  stations: "Polling Stations",
  results: "Results",
};

const STATUSES: Record<string, ElectionStatus> = {
  draft: "DRAFT",
  open: "SCHEDULED",
  scheduled: "SCHEDULED",
  polling: "POLLING_ACTIVE",
  polling_active: "POLLING_ACTIVE",
  concluded: "POLLING_CONCLUDED",
  polling_concluded: "POLLING_CONCLUDED",
  closed: "ARCHIVED",
  archived: "ARCHIVED",
  completed: "ARCHIVED",
};

type SheetRow = Record<string, string>;
type Planned = { line: number; values: SheetRow; errors: string[]; uncertain: string[]; action: "insert" | "update" | "skip" };
type ReadSheet = { rows: SheetRow[]; officialTotal: number | null; uncertain: string[][] };

@Injectable()
export class BulkImportService {
  constructor(private prisma: PrismaService, private registry: RegistryService) {}

  template(moduleName: string) {
    const module = this.module(moduleName);
    return `${HEADERS[module].join(",")}\n`;
  }

  async preview(user: { role: string; organizationId?: string | null }, moduleName: string, file?: { originalname: string; buffer: Buffer }) {
    const module = this.module(moduleName);
    this.assertRole(user, module);
    const sheet = await this.read(file, module);
    const planned = await this.plan(user, module, sheet.rows, sheet.uncertain, sheet.officialTotal);
    return this.summary(module, planned, sheet.officialTotal);
  }

  async commit(user: { id: string; role: string; organizationId?: string | null }, moduleName: string, file?: { originalname: string; buffer: Buffer }) {
    const module = this.module(moduleName);
    this.assertRole(user, module);
    const sheet = await this.read(file, module);
    const planned = await this.plan(user, module, sheet.rows, sheet.uncertain, sheet.officialTotal);
    return this.write(user, module, planned);
  }

  async confirmRows(
    user: { id: string; role: string; organizationId?: string | null },
    moduleName: string,
    rows: SheetRow[],
    officialTotal?: number | null,
  ) {
    const module = this.module(moduleName);
    this.assertRole(user, module);
    const cleaned = (Array.isArray(rows) ? rows : []).map((row) => {
      const next: SheetRow = {};
      for (const [key, value] of Object.entries(row || {})) {
        if (!key.startsWith("_") && (HEADERS[module].includes(key) || key === "election_code")) next[key] = String(value ?? "").trim();
      }
      return next;
    }).filter((row) => Object.values(row).some(Boolean));
    const planned = await this.plan(user, module, cleaned, cleaned.map(() => []), officialTotal ?? null);
    return this.write(user, module, planned);
  }

  private async write(user: { id: string; role: string; organizationId?: string | null }, module: ImportModule, planned: Planned[]) {
    const failed = planned.filter((row) => row.errors.length);
    if (failed.length || !planned.length) {
      const collision = module === "results" && failed.length > 0 && failed.every((row) => row.errors.every((error) => error.includes("cannot be changed by this import")));
      if (collision) {
        throw new ConflictException("A Form-49 result already exists for this candidate in this constituency and cannot be changed by this import.");
      }
      throw new BadRequestException(failed.slice(0, 20).map((row) => `Row ${row.line}: ${row.errors.join(" ")}`).join(" ") || "The file has no data rows.");
    }
    const unresolved = planned.filter((row) => row.uncertain.some((field) => String(row.values[field] || "").trim()));
    if (unresolved.length) {
      throw new BadRequestException(unresolved.slice(0, 20).map((row) => `Row ${row.line}: Review the uncertain ${row.uncertain.join(", ")} before confirming.`).join(" "));
    }
    const ready = planned;
    let inserted = 0;
    let updated = 0;
    if (ready.length) {
      const counts = await this.prisma.$transaction(
        async (tx) => {
          const applied = await this.apply(tx, module, ready, user);
          await tx.auditLog.create({
            data: {
              userId: user.id,
              organizationId: user.organizationId || null,
              action: `Bulk imported ${applied.inserted + applied.updated} records into ${LABELS[module]}.`,
              entityType: "BulkImport",
              entityId: user.id,
              metadata: { module, inserted: applied.inserted, updated: applied.updated, failed: 0 },
            },
          });
          return applied;
        },
        { timeout: 60000, isolationLevel: module === "results" ? "Serializable" : undefined },
      ).catch((error) => {
        if (module === "results" && this.isForm49WriteConflict(error)) {
          throw new ConflictException("A Form-49 result already exists for this candidate in this constituency and cannot be changed by this import.");
        }
        throw error;
      });
      inserted = counts.inserted;
      updated = counts.updated;
    }
    return {
      inserted,
      updated,
      failed: 0,
      errors: [] as string[],
    };
  }

  async listResults(user: { role: string; organizationId?: string | null }) {
    if (user.role !== "SUPER_ADMIN" && user.role !== "PARTY_ADMIN") {
      throw new ForbiddenException("Only Super Admin or Party Admin can view imported results.");
    }
    return this.prisma.form49Result.findMany({
      where: user.role === "PARTY_ADMIN" ? { organizationId: user.organizationId || "" } : {},
      include: {
        election: { select: { title: true, code: true } },
        constituency: { select: { code: true, name: true } },
        organization: { select: { code: true, name: true } },
      },
      orderBy: [{ election: { date: "desc" } }, { constituency: { code: "asc" } }, { position: "asc" }],
      take: 200,
    });
  }

  private module(value: string): ImportModule {
    if ((IMPORT_MODULES as readonly string[]).includes(value)) return value as ImportModule;
    throw new BadRequestException("This import module is not available.");
  }

  private assertRole(user: { role: string }, module: ImportModule) {
    if (user.role === "SUPER_ADMIN") return;
    if (module === "results" && user.role === "PARTY_ADMIN") return;
    throw new ForbiddenException("Only Super Admin can import this module.");
  }

  private summary(module: ImportModule, planned: Planned[], officialTotal: number | null) {
    return {
      module,
      label: LABELS[module],
      total: planned.length,
      valid: planned.filter((row) => row.errors.length === 0).length,
      invalid: planned.filter((row) => row.errors.length > 0).length,
      officialTotal,
      rows: planned.map((row) => ({
        line: row.line,
        values: Object.fromEntries(Object.entries(row.values).filter(([key]) => !key.startsWith("_"))),
        errors: row.errors,
        uncertain: row.uncertain,
        action: row.errors.length ? "failed" : row.action,
      })),
    };
  }

  private async read(file: { originalname: string; buffer: Buffer } | undefined, module: ImportModule): Promise<ReadSheet> {
    if (!file?.buffer?.length) throw new BadRequestException("Choose a CSV, Excel, or PDF file.");
    if (file.buffer.length > 30 * 1024 * 1024) throw new BadRequestException("Upload a nonempty file up to 30 MB.");
    const name = file.originalname.toLowerCase();
    if (name.endsWith(".pdf")) {
      assertPdfContent(file.buffer);
      const official = await readOfficialPdf(file.buffer, module);
      return {
        rows: official.rows.map((row) => row.values),
        officialTotal: official.officialTotal,
        uncertain: official.rows.map((row) => row.uncertain),
      };
    }
    const grid = name.endsWith(".csv")
      ? this.readCsv(file.buffer)
      : name.endsWith(".xlsx")
        ? await this.readWorkbook(file.buffer, module)
        : name.endsWith(".xls")
          ? this.readXls(file.buffer)
          : null;
    if (!grid) throw new BadRequestException("Choose a CSV, Excel, or PDF file.");
    try {
      assertSheetShape(grid, 20001, 50);
    } catch {
      throw new BadRequestException("This spreadsheet is larger than the import limit.");
    }
    if (grid.length < 2) throw new BadRequestException("The file needs a header row and at least one data row.");
    const headers = grid[0].map((cell) => cell.trim().toLowerCase().replace(/\s+/g, "_"));
    const rows = grid.slice(1).map((cells) => {
      const row: SheetRow = {};
      headers.forEach((header, index) => {
        if (header) row[header] = (cells[index] || "").trim();
      });
      return row;
    }).filter((row) => Object.values(row).some(Boolean));
    return { rows, officialTotal: null, uncertain: rows.map(() => []) };
  }

  private readXls(buffer: Buffer) {
    let grid: unknown[][];
    try {
      assertXlsContent(buffer);
      const book = XLSX.read(buffer, { type: "buffer", sheetRows: 20001 });
      const sheet = book.Sheets[book.SheetNames[0]];
      if (!sheet) throw new Error("empty");
      grid = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" }) as unknown[][];
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException("This Excel file could not be read. Save the sheet again as a clean .xlsx or .csv file.");
    }
    return grid.map((row) => (Array.isArray(row) ? row : []).map((cell) => String(cell ?? "")));
  }

  private readCsv(buffer: Buffer) {
    try {
      assertCsvContent(buffer);
      const parsed = parse(buffer, { bom: true, relax_column_count: true, skip_empty_lines: true, max_record_size: 65536 }) as string[][];
      return parsed.map((row) => row.map((cell) => String(cell ?? "")));
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException("This CSV file could not be read. Upload a valid UTF-8 CSV file.");
    }
  }

  private async readWorkbook(buffer: Buffer, module: ImportModule) {
    const workbook = new Workbook();
    try {
      assertXlsxContent(buffer);
      checkXlsxArchive(buffer, 500, 40 * 1024 * 1024);
      await workbook.xlsx.load(buffer as unknown as Parameters<Workbook["xlsx"]["load"]>[0]);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException("This Excel file could not be read. Save the sheet again as a clean .xlsx or .csv file.");
    }
    const sheets = workbook.worksheets.map((sheet) => this.sheetRows(sheet)).filter((rows) => rows.length);
    if (!sheets.length) throw new BadRequestException("The workbook has no worksheet.");
    const required = REQUIRED_HEADERS[module];
    return sheets.find((rows) => required.every((header) => rows[0].some((cell) => cell.trim().toLowerCase().replace(/\s+/g, "_") === header))) || sheets[0];
  }

  private sheetRows(sheet: Workbook["worksheets"][number]) {
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, index) => {
        cells[index - 1] = cell.text?.trim() || "";
      });
      rows.push(cells);
    });
    return rows;
  }

  private requireHeaders(module: ImportModule, sample: SheetRow) {
    const missing = REQUIRED_HEADERS[module].filter((header) => {
      if (module === "constituencies" && header === "assembly_code" && "assembly" in sample) return false;
      return !(header in sample);
    });
    if (missing.length) throw new BadRequestException(`Missing columns: ${missing.join(", ")}.`);
  }

  private async plan(
    user: { role: string; organizationId?: string | null },
    module: ImportModule,
    rows: SheetRow[],
    uncertain: string[][] = [],
    officialTotal: number | null = null,
  ) {
    if (!rows.length) throw new BadRequestException("The file has no data rows.");
    this.requireHeaders(module, rows[0]);
    const planned = module === "election-types" ? await this.planTypes(rows)
      : module === "election-categories" ? this.planCanonical(rows, "category_code", "category_name", CATEGORIES)
      : module === "assembly-bodies" ? this.planCanonical(rows, "assembly_code", "assembly_name", ASSEMBLIES)
      : module === "parties" ? await this.planParties(rows)
      : module === "elections" ? await this.planElections(rows)
      : module === "constituencies" ? await this.planConstituencies(rows)
      : module === "stations" ? await this.planStations(rows, officialTotal)
      : await this.planResults(user, rows);
    return planned.map((row, index) => ({ ...row, uncertain: [...new Set([...(uncertain[index] || []), ...(row.uncertain || [])])] }));
  }

  private async planTypes(rows: SheetRow[]): Promise<Planned[]> {
    const existing = await this.prisma.electionTypeCatalog.findMany({ select: { code: true, name: true } });
    const codes = new Set(existing.flatMap((row) => (row.code ? [row.code.toLowerCase()] : [])));
    const names = new Set(existing.map((row) => row.name.toLowerCase()));
    return rows.map((values, index) => {
      const errors = this.required(values, ["type_code", "type_name"]);
      const action = codes.has(values.type_code.toLowerCase()) || names.has(values.type_name.toLowerCase()) ? "update" : "insert";
      if (!errors.length) {
        codes.add(values.type_code.toLowerCase());
        names.add(values.type_name.toLowerCase());
      }
      return { line: index + 2, values, errors, uncertain: [], action };
    });
  }

  private partyNameKey(name: string) {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }

  private partyTokens(name: string) {
    const tokens: string[] = [];
    const pattern = /\(([^)]+)\)|[a-z0-9]+/g;
    const source = name.toLowerCase().replace(/[’']/g, "");
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source))) {
      const token = (match[1] || match[0]).replace(/[^a-z0-9]+/g, "");
      if (!token || ["of", "the", "and", "e"].includes(token)) continue;
      tokens.push(token);
    }
    return tokens;
  }

  private damagedCell(value: string) {
    const text = value.trim();
    return Boolean(text) && (/[\\€]|[^\u0000-\u007F]/.test(text) || /[A-Za-z]\d|\d[A-Za-z]/.test(text));
  }

  private editDistance(left: string, right: string) {
    const row = Array.from({ length: right.length + 1 }, (_, index) => index);
    for (let i = 1; i <= left.length; i += 1) {
      let previous = row[0];
      row[0] = i;
      for (let j = 1; j <= right.length; j += 1) {
        const next = left[i - 1] === right[j - 1] ? previous : Math.min(previous, row[j - 1], row[j]) + 1;
        previous = row[j];
        row[j] = next;
      }
    }
    return row[right.length];
  }

  private tokenDistance(left: string, right: string) {
    if (left === right) return 0;
    if ((left.length === 1 && right.length > 2 && right.startsWith(left)) || (right.length === 1 && left.length > 2 && left.startsWith(right))) return "abbreviation" as const;
    if (left.length < 4 || right.length < 4) return null;
    const distance = this.editDistance(left, right);
    const limit = Math.max(left.length, right.length) >= 8 ? 2 : 1;
    if (distance <= limit && distance / Math.max(left.length, right.length) <= 0.34) return distance;
    return null;
  }

  private partyContains(shorter: string[], longer: string[]) {
    if (shorter.length >= longer.length) return false;
    const pool = [...longer];
    return shorter.every((token) => {
      const index = pool.indexOf(token);
      if (index < 0) return false;
      pool.splice(index, 1);
      return true;
    });
  }

  private partyRelation(left: string[], right: string[]) {
    if (!left.length || !right.length) return "none" as const;
    const a = [...left].sort();
    const b = [...right].sort();
    if (a.join(" ") === b.join(" ")) return "same" as const;
    if (this.partyContains(a, b) || this.partyContains(b, a)) return "none" as const;
    if (a.length !== b.length) return "none" as const;
    let distance = 0;
    let abbreviation = false;
    for (let index = 0; index < a.length; index += 1) {
      const step = this.tokenDistance(a[index], b[index]);
      if (step === null) return "none" as const;
      if (step === "abbreviation") abbreviation = true;
      else distance += step;
    }
    if (!abbreviation && distance === 0) return "same" as const;
    if (abbreviation || distance <= 2) return "near" as const;
    return "none" as const;
  }

  private suggestPartyToken(name: string) {
    const words = this.partyNameKey(name).split(" ").filter((word) => word.length > 1 && !["of", "the", "and"].includes(word));
    const initials = words.map((word) => word[0]).join("").toUpperCase().slice(0, 10);
    if (initials.length >= 2) return initials;
    const compact = name.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 10);
    return compact.length >= 2 ? compact : "PARTY";
  }

  private async planParties(rows: SheetRow[]): Promise<Planned[]> {
    const organizations = await this.prisma.organization.findMany({ select: { code: true, shortName: true, name: true } });
    const byCode = new Map(organizations.map((row) => [row.code.toLowerCase(), row]));
    const catalog = organizations.map((organization) => ({ ...organization, tokens: this.partyTokens(organization.name) }));
    const parsed = rows.map((values) => ({
      review: String(values.needs_review || "").toLowerCase() === "yes",
      tokens: this.partyTokens(values.full_name || ""),
    }));
    const repeated = new Set<number>();
    for (let index = 0; index < parsed.length; index += 1) {
      if (parsed[index].review || !parsed[index].tokens.length) continue;
      for (let other = index + 1; other < parsed.length; other += 1) {
        if (parsed[other].review || !parsed[other].tokens.length) continue;
        const relation = this.partyRelation(parsed[index].tokens, parsed[other].tokens);
        if (relation === "same" || relation === "near") {
          repeated.add(index);
          repeated.add(other);
        }
      }
    }
    const used = new Set(organizations.map((row) => row.code.toLowerCase()));
    return rows.map((values, index) => {
      const errors = this.required(values, ["full_name"]);
      const uncertain: string[] = [];
      const review = parsed[index].review;
      if (review) errors.push("Review this separately listed row before importing it.");
      if (repeated.has(index)) errors.push("This party name appears more than once in the file.");
      if (values.full_name?.trim() && this.damagedCell(values.full_name)) {
        errors.push("Party name is missing or unreadable.");
        uncertain.push("full_name");
      }
      const hits = review ? [] : catalog.flatMap((organization) => {
        const kind = this.partyRelation(parsed[index].tokens, organization.tokens);
        return kind === "none" ? [] : [{ organization, kind }];
      });
      const same = hits.filter((hit) => hit.kind === "same");
      const near = hits.filter((hit) => hit.kind === "near");
      if (same.length > 1) errors.push("More than one existing party has this name.");
      else if (near.length > 1 || (same.length === 1 && near.length > 0)) {
        errors.push(`More than one existing party is close to this name: ${[...same, ...near].map((hit) => hit.organization.code).join(", ")}.`);
      } else if (near.length === 1 && same.length === 0) {
        const candidate = near[0].organization;
        errors.push(`Possible duplicate of ${candidate.code} (${candidate.name}). Review this party name before importing.`);
        uncertain.push("full_name");
      }
      let action: Planned["action"] = "insert";
      if (same.length === 1) values.party_code = same[0].organization.code;
      if (!errors.length && same.length === 1) {
        if (!values.short_name?.trim() && same[0].organization.shortName) values.short_name = same[0].organization.shortName;
        action = "skip";
      } else if (!errors.length && values.full_name?.trim()) {
        const typed = values.party_code?.trim() || "";
        const current = typed ? byCode.get(typed.toLowerCase()) : undefined;
        if (current) errors.push(`Party code ${current.code} belongs to ${current.name}.`);
        else if (typed && used.has(typed.toLowerCase())) errors.push(`Party code ${typed} is already used.`);
        else {
          const code = typed || this.suggestPartyToken(values.full_name);
          if (used.has(code.toLowerCase())) {
            values.party_code = code;
            errors.push(`Party code ${code} is already used.`);
          } else {
            used.add(code.toLowerCase());
            values.party_code = code;
            if (!values.short_name?.trim()) {
              values.short_name = "";
            }
          }
        }
      }
      return { line: index + 2, values, errors, uncertain, action };
    });
  }

  private planCanonical(rows: SheetRow[], codeHeader: string, nameHeader: string, canonical: readonly { code: string; name: string }[]): Planned[] {
    return rows.map((values, index) => {
      const errors = this.required(values, [codeHeader, nameHeader]);
      const match = canonical.find((item) => item.code.toLowerCase() === values[codeHeader].toLowerCase());
      if (values[codeHeader] && !match) errors.push(`${values[codeHeader]} is not one of the approved codes.`);
      if (match && values[nameHeader] && values[nameHeader].toLowerCase() !== match.name.toLowerCase()) {
        errors.push(`${codeHeader} ${match.code} uses the name ${match.name}.`);
      }
      return { line: index + 2, values, errors, uncertain: [], action: match ? "update" : "insert" };
    });
  }

  private electionRowErrors(values: SheetRow, categories: { code: string; name: string }[]) {
    const errors = this.required(values, ["election_code", "title", "election_category", "assembly_code", "election_date", "status"]);
    const category = categories.find((item) => item.code.toLowerCase() === values.election_category.toLowerCase() || item.name.toLowerCase() === values.election_category.toLowerCase());
    if (values.election_category && !category) errors.push(`Election category ${values.election_category} was not found.`);
    if (values.assembly_code && !assemblyFromCell(values.assembly_code)) errors.push(`${values.assembly_code} is not an assembly.`);
    if (values.election_date && !this.date(values.election_date)) errors.push("election_date must be YYYY-MM-DD.");
    if (values.year && values.election_date && this.date(values.election_date) && String(this.date(values.election_date)!.getUTCFullYear()) !== values.year) {
      errors.push("year does not match election_date.");
    }
    if (values.status && !STATUSES[values.status.toLowerCase().replace(/\s+/g, "_")]) errors.push("status must be Draft, Open, Scheduled, Polling, Concluded, Closed, or Completed.");
    if (values.election_code && !/^[A-Za-z0-9_-]+$/.test(values.election_code)) errors.push("election_code must use letters, numbers, hyphens, or underscores.");
    if (values.election_code && values.election_code.length > 32) errors.push("election_code must be 32 characters or fewer.");
    return errors;
  }

  private async planElections(rows: SheetRow[]): Promise<Planned[]> {
    const [elections, categories] = await Promise.all([
      this.prisma.election.findMany({ select: { code: true } }),
      this.prisma.electionCategory.findMany({ select: { code: true, name: true } }),
    ]);
    const existing = new Set(elections.map((row) => (row.code || "").toLowerCase()));
    const grouped = new Map<string, number[]>();
    rows.forEach((values, index) => {
      const key = values.election_code.toLowerCase();
      grouped.set(key, [...(grouped.get(key) || []), index]);
    });
    return rows.map((values, index) => {
      const errors = this.electionRowErrors(values, categories);
      const siblings = (grouped.get(values.election_code.toLowerCase()) || []).map((item) => rows[item]);
      if (new Set(siblings.map((row) => row.election_category.toLowerCase())).size > 1) errors.push("election_category must be the same on every row for this election code.");
      if (new Set(siblings.map((row) => row.title)).size > 1) errors.push("title must be the same on every row for this election code.");
      if (new Set(siblings.map((row) => row.election_date)).size > 1) errors.push("election_date must be the same on every row for this election code.");
      if (new Set(siblings.map((row) => (row.status || "").toLowerCase())).size > 1) errors.push("status must be the same on every row for this election code.");
      if (new Set(siblings.map((row) => (row.assembly_code || "").toLowerCase())).size !== siblings.length) errors.push("assembly_code is repeated for this election code.");
      const first = (grouped.get(values.election_code.toLowerCase()) || [])[0] === index;
      const action: Planned["action"] = existing.has(values.election_code.toLowerCase()) || !first ? "update" : "insert";
      if (!errors.length && first) existing.add(values.election_code.toLowerCase());
      return { line: index + 2, values, errors, uncertain: [], action };
    }).map((row, _index, planned) => {
      const siblings = planned.filter((item) => item.values.election_code.toLowerCase() === row.values.election_code.toLowerCase());
      if (siblings.some((item) => item.errors.length) && !row.errors.length) row.errors.push("Another row for this election code has an error.");
      return row;
    });
  }

  private async constituencyContext() {
    const [elections, seats] = await Promise.all([
      this.prisma.election.findMany({
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          assemblySelections: { select: { assemblyBody: { select: { code: true } } } },
          typeSelections: { select: { electionTypeId: true } },
        },
      }),
      this.prisma.constituency.findMany({ select: { id: true, code: true, electionId: true } }),
    ]);
    return { elections, seats };
  }

  private constituencyErrors(
    values: SheetRow,
    elections: { id: string; code: string | null; title?: string; status: ElectionStatus; assemblySelections: { assemblyBody: { code: string } }[]; typeSelections: { electionTypeId: string }[] }[],
    seats: { code: string; electionId: string }[],
    seen: Set<string>,
  ) {
    if ("constituency_code" in values) values.constituency_code = normalizeConstituencyCode(values.constituency_code || "");
    const errors = this.required(values, ["constituency_code", "constituency_name", "province", "district", "registered_voters"]);
    const assemblyCell = values.assembly_code || values.assembly || "";
    if (!assemblyCell) errors.push("assembly_code is required.");
    const voters = Number(values.registered_voters);
    const male = this.optionalCount(values, "male_registered_voters", "male_registered_voters", errors);
    const female = this.optionalCount(values, "female_registered_voters", "female_registered_voters", errors);
    if (values.registered_voters && !/^[1-9]\d*$/.test(values.registered_voters)) errors.push("registered_voters must be a positive whole number.");
    else if (values.registered_voters) {
      const voterProblem = constituencyVoterProblem(voters, male, female);
      if (voterProblem) errors.push(voterProblem);
    }
    const province = values.province ? canonicalProvince(values.province) : null;
    if (values.province && !province) errors.push("Province must be Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad, Gilgit-Baltistan, or AJK.");
    const assembly = assemblyCell ? assemblyFromCell(assemblyCell) : null;
    if (assemblyCell && !assembly) errors.push(`${assemblyCell} is not an assembly. Use NA, PA, LG, GB, or AJK, or the full assembly name.`);
    const assemblyName = ASSEMBLIES.find((item) => item.code === assembly)?.name || "";
    if (province && assemblyName && values.constituency_code) {
      const prefix = constituencyPrefixProblem(values.constituency_code, province, assemblyName);
      if (prefix) errors.push(prefix);
    }
    const target = this.electionForSeat(elections, seats, values);
    if (typeof target === "string") errors.push(target);
    else if (target.status === "ARCHIVED") errors.push("This election is closed.");
    else if (assembly && !target.assemblySelections.some((selection) => selection.assemblyBody.code === assembly)) {
      errors.push(`${assemblyCell} is not selected on ${target.code || "the election"}.`);
    }
    const key = typeof target === "string" ? "" : `${target.id}:${values.constituency_code.toLowerCase()}`;
    if (key && seen.has(key)) errors.push(`${values.constituency_code} is repeated for the same election in this file.`);
    return { errors, target, key };
  }

  private async planConstituencies(rows: SheetRow[]): Promise<Planned[]> {
    const { elections, seats } = await this.constituencyContext();
    const known = new Set(seats.map((row) => `${row.electionId}:${row.code.toLowerCase()}`));
    const seen = new Set<string>();
    return rows.map((values, index) => {
      const { errors, target, key } = this.constituencyErrors(values, elections, seats, seen);
      const action = typeof target === "string" ? "insert" : known.has(key) ? "update" : "insert";
      if (!errors.length && key) {
        seen.add(key);
        known.add(key);
      }
      return { line: index + 2, values, errors, uncertain: [], action };
    });
  }

  private async planStations(rows: SheetRow[], officialTotal: number | null = null): Promise<Planned[]> {
    const seats = await this.prisma.constituency.findMany({
      select: { id: true, code: true, electionId: true, province: true, district: true, registeredVoters: true, election: { select: { code: true, status: true } }, pollingStations: { select: { stationNumber: true, registeredVoters: true } } },
    });
    const sums = new Map<string, number>();
    const seen = new Set<string>();
    const planned = rows.map((values, index) => {
      const errors = this.required(values, ["constituency_code", "station_no", "station_name"]);
      if (values._reconciliation) errors.push(values._reconciliation);
      delete values._reconciliation;
      const gender = (values.gender_type || "").trim();
      if (gender && !/^(male|female|combined)$/i.test(gender)) errors.push("gender_type must be Male, Female, or Combined.");
      else if (gender) values.gender_type = gender[0].toUpperCase() + gender.slice(1).toLowerCase();
      const seat = this.seatByCode(seats, values.constituency_code, values.election_code);
      if (typeof seat === "string") errors.push(seat);
      else if (seat.election.status === "ARCHIVED" || seat.election.status === "POLLING_CONCLUDED") errors.push("This election is closed and cannot receive stations.");
      const male = this.optionalInt(values.male_voters, "male_voters", errors);
      const female = this.optionalInt(values.female_voters, "female_voters", errors);
      const total = values.total_assigned_voters ? this.optionalInt(values.total_assigned_voters, "total_assigned_voters", errors) : (male || 0) + (female || 0);
      if (!values.total_assigned_voters && !values.male_voters && !values.female_voters) errors.push("total_assigned_voters is required.");
      if (male != null && female != null && total != null && values.male_voters && values.female_voters && values.total_assigned_voters && male + female !== total) {
        errors.push("male_voters and female_voters must add up to total_assigned_voters.");
      }
      const duplicateKey = `${(values.constituency_code || "").toLowerCase()}:${(values.station_no || "").toLowerCase()}`;
      if (values.station_no && seen.has(duplicateKey)) errors.push(`Station ${values.station_no} is repeated for ${values.constituency_code}.`);
      if (values.station_no) seen.add(duplicateKey);
      if (typeof seat !== "string" && total !== null && errors.length === 0) {
        const current = sums.get(seat.id) ?? seat.pollingStations.reduce((sum, station) => sum + station.registeredVoters, 0);
        const known = seat.pollingStations.some((station) => station.stationNumber === values.station_no);
        const next = known ? current : current + total;
        sums.set(seat.id, next);
        if (next > seat.registeredVoters) errors.push(`Assigned voters would exceed the constituency total of ${seat.registeredVoters}.`);
      }
      const action: Planned["action"] = typeof seat !== "string" && seat.pollingStations.some((station) => station.stationNumber === values.station_no) ? "update" : "insert";
      return { line: index + 2, values, errors, uncertain: [] as string[], action };
    });
    if (officialTotal != null && planned.length) {
      const sum = planned.reduce((total, row) => total + (Number(row.values.total_assigned_voters) || 0), 0);
      if (sum !== officialTotal) planned[0].errors.push(`The polling-station totals add up to ${sum}, which does not match the official grand total of ${officialTotal}.`);
    }
    return planned;
  }

  private async planResults(user: { role: string; organizationId?: string | null }, rows: SheetRow[]): Promise<Planned[]> {
    const [elections, seats, parties, existing] = await Promise.all([
      this.prisma.election.findMany({ select: { id: true, code: true } }),
      this.prisma.constituency.findMany({ select: { id: true, code: true, electionId: true } }),
      this.prisma.organization.findMany({ select: { id: true, code: true } }),
      this.prisma.form49Result.findMany({ select: { electionId: true, constituencyId: true, candidateName: true, organizationId: true } }),
    ]);
    const own = user.role === "PARTY_ADMIN" ? parties.find((party) => party.id === user.organizationId) : null;
    const known = new Map(existing.map((row) => [`${row.electionId}:${row.constituencyId}:${row.candidateName.toLowerCase()}`, row.organizationId]));
    return rows.map((values, index) => {
      const errors = this.required(values, ["election_code", "constituency_code", "candidate_name", "party_code", "valid_votes", "status"]);
      const election = elections.find((row) => (row.code || "").toLowerCase() === values.election_code.toLowerCase());
      if (values.election_code && !election) errors.push(`Election ${values.election_code} was not found.`);
      const matches = seats.filter((row) => row.code.toLowerCase() === values.constituency_code.toLowerCase() && (!election || row.electionId === election.id));
      if (values.constituency_code && matches.length !== 1) errors.push(matches.length ? `${values.constituency_code} matches more than one election.` : `Constituency ${values.constituency_code} was not found.`);
      const party = parties.find((row) => row.code.toLowerCase() === values.party_code.toLowerCase());
      if (values.party_code && !party) errors.push(`Party ${values.party_code} was not found.`);
      if (own && party && party.id !== own.id) errors.push("A party admin can import results only for their own party.");
      const votes = Number(values.valid_votes);
      if (values.valid_votes && (!Number.isInteger(votes) || votes < 0)) errors.push("valid_votes must be a whole number.");
      if (values.position && (!Number.isInteger(Number(values.position)) || Number(values.position) < 1)) errors.push("position must be a whole number of at least 1.");
      const key = election && matches.length === 1 ? `${election.id}:${matches[0].id}:${values.candidate_name.toLowerCase()}` : "";
      const existingOwner = key ? known.get(key) : undefined;
      if (existingOwner && party && existingOwner !== party.id) {
        errors.push("A Form-49 result already exists for this candidate in this constituency and cannot be changed by this import.");
      }
      if (existingOwner && own && existingOwner !== own.id) {
        errors.push("A Form-49 result already exists for this candidate in this constituency and cannot be changed by this import.");
      }
      const action = key && existingOwner ? "update" : "insert";
      if (!errors.length && key && party) known.set(key, party.id);
      return { line: index + 2, values, errors, uncertain: [], action };
    });
  }

  private async apply(
    tx: Prisma.TransactionClient,
    module: ImportModule,
    rows: Planned[],
    user: { id: string; role: string; organizationId?: string | null },
  ) {
    if (module === "election-types") return this.applyTypes(tx, rows);
    if (module === "election-categories" || module === "assembly-bodies") return this.applyCanonical(tx, module, rows);
    if (module === "parties") return this.applyParties(tx, rows);
    if (module === "elections") return this.applyElections(tx, rows);
    if (module === "constituencies") return this.applyConstituencies(tx, rows);
    if (module === "stations") return this.applyStations(tx, rows);
    return this.applyResults(tx, rows, user);
  }

  private async applyTypes(tx: Prisma.TransactionClient, rows: Planned[]) {
    let inserted = 0;
    let updated = 0;
    for (const row of rows) {
      const code = row.values.type_code;
      const current = await tx.electionTypeCatalog.findFirst({
        where: { OR: [{ code: { equals: code, mode: "insensitive" } }, { name: { equals: row.values.type_name, mode: "insensitive" } }] },
      });
      if (current) {
        await tx.electionTypeCatalog.update({ where: { id: current.id }, data: { code, name: row.values.type_name, description: row.values.description || null } });
        updated += 1;
      } else {
        await tx.electionTypeCatalog.create({ data: { code, name: row.values.type_name, description: row.values.description || null, active: true } });
        inserted += 1;
      }
    }
    return { inserted, updated };
  }

  private async applyParties(tx: Prisma.TransactionClient, rows: Planned[]) {
    let inserted = 0;
    const existing = await tx.organization.findMany({ select: { id: true, code: true, name: true } });
    for (const row of rows) {
      if (row.action === "skip") continue;
      const code = row.values.party_code?.trim();
      if (!code) throw new BadRequestException("A party code is required before saving.");
      const tokens = this.partyTokens(row.values.full_name || "");
      const same = existing.filter((organization) => this.partyRelation(tokens, this.partyTokens(organization.name)) === "same");
      if (same.length === 1) continue;
      if (same.length > 1) throw new BadRequestException("More than one existing party has this name.");
      if (existing.some((organization) => organization.code.toLowerCase() === code.toLowerCase())) {
        throw new BadRequestException(`Party code ${code} is already used.`);
      }
      const created = await tx.organization.create({
        data: {
          code,
          name: row.values.full_name.trim(),
          shortName: row.values.short_name?.trim() || null,
          partyHead: row.values.party_head?.trim() || null,
          officialSymbol: row.values.election_symbol?.trim() || null,
          status: "ACTIVE",
        },
      });
      existing.push({ id: created.id, code: created.code, name: created.name });
      inserted += 1;
    }
    return { inserted, updated: 0 };
  }

  private async applyCanonical(tx: Prisma.TransactionClient, module: "election-categories" | "assembly-bodies", rows: Planned[]) {
    let updated = 0;
    for (const row of rows) {
      const code = module === "election-categories" ? row.values.category_code : row.values.assembly_code;
      const data = { description: row.values.description || null };
      if (module === "election-categories") {
        await tx.electionCategory.update({ where: { code: code.toUpperCase() }, data });
      } else {
        await tx.assemblyBody.update({ where: { code: code.toUpperCase() }, data });
      }
      updated += 1;
    }
    return { inserted: 0, updated };
  }

  private async applyElections(tx: Prisma.TransactionClient, rows: Planned[]) {
    const categories = await tx.electionCategory.findMany({ select: { code: true, name: true } });
    const groups = new Map<string, Planned[]>();
    for (const row of rows) {
      const problems = this.electionRowErrors(row.values, categories);
      if (problems.length) throw new BadRequestException(`Row ${row.line}: ${problems.join(" ")}`);
      const key = row.values.election_code.toLowerCase();
      groups.set(key, [...(groups.get(key) || []), row]);
    }
    let inserted = 0;
    let updated = 0;
    for (const group of groups.values()) {
      const first = group[0].values;
      const category = categories.find((item) => item.code.toLowerCase() === first.election_category.toLowerCase() || item.name.toLowerCase() === first.election_category.toLowerCase());
      if (!category) throw new BadRequestException(`Election category ${first.election_category} was not found.`);
      const assemblyCodes = [...new Set(group.map((row) => assemblyFromCell(row.values.assembly_code)).filter((code): code is string => Boolean(code)))];
      if (assemblyCodes.length !== group.length || new Set(group.map((row) => row.values.assembly_code.toLowerCase())).size !== group.length) {
        throw new BadRequestException(`${first.election_code} repeats an assembly.`);
      }
      const date = this.date(first.election_date);
      if (!date) throw new BadRequestException("election_date must be YYYY-MM-DD.");
      const status = STATUSES[first.status.toLowerCase().replace(/\s+/g, "_")];
      const current = await tx.election.findFirst({ where: { code: { equals: first.election_code, mode: "insensitive" } } });
      const election = current
        ? await tx.election.update({ where: { id: current.id }, data: { title: first.title, date, status } })
        : await tx.election.create({ data: { code: first.election_code, title: first.title, date, status } });
      await this.registry.applyStructure(tx, election.id, category.code, assemblyCodes);
      if (current) updated += 1;
      else inserted += 1;
    }
    return { inserted, updated };
  }

  private async applyConstituencies(tx: Prisma.TransactionClient, rows: Planned[]) {
    let inserted = 0;
    let updated = 0;
    const elections = await tx.election.findMany({
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        assemblySelections: { select: { assemblyBody: { select: { code: true } } } },
        typeSelections: { select: { electionTypeId: true } },
      },
    });
    const seats = await tx.constituency.findMany({ select: { id: true, code: true, electionId: true } });
    const seen = new Set<string>();
    for (const row of rows) {
      const checked = this.constituencyErrors(row.values, elections, seats, seen);
      if (checked.errors.length) throw new BadRequestException(`Row ${row.line}: ${checked.errors.join(" ")}`);
      if (typeof checked.target === "string") throw new BadRequestException(checked.target);
      const target = checked.target;
      const assembly = assemblyFromCell(row.values.assembly_code || row.values.assembly);
      const body = await tx.assemblyBody.findFirst({ where: { code: assembly || "" } });
      const catalog = await tx.electionTypeCatalog.findFirst({ where: { OR: [{ code: assembly || "" }, { name: body?.name || "" }] } });
      if (!body || !catalog) throw new BadRequestException(`${row.values.assembly_code || row.values.assembly} is not an assembly.`);
      await tx.electionTypeSelection.upsert({
        where: { electionId_electionTypeId: { electionId: target.id, electionTypeId: catalog.id } },
        update: {},
        create: { electionId: target.id, electionTypeId: catalog.id },
      });
      const province = canonicalProvince(row.values.province);
      if (!province) throw new BadRequestException("Province must be Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad, Gilgit-Baltistan, or AJK.");
      const current = seats.find((seat) => seat.electionId === target.id && seat.code.toLowerCase() === row.values.constituency_code.toLowerCase());
      const male = this.optionalCount(row.values, "male_registered_voters", "male_registered_voters", []);
      const female = this.optionalCount(row.values, "female_registered_voters", "female_registered_voters", []);
      const data = {
        name: row.values.constituency_name,
        province,
        district: row.values.district,
        registeredVoters: Number(row.values.registered_voters),
        electionTypeId: catalog.id,
        assemblyBodyId: body.id,
        ...(male !== undefined ? { maleRegisteredVoters: male } : {}),
        ...(female !== undefined ? { femaleRegisteredVoters: female } : {}),
        ...("extent_of_constituency" in row.values ? { extentOfConstituency: row.values.extent_of_constituency || null } : {}),
      };
      const code = normalizeConstituencyCode(row.values.constituency_code);
      if (current) {
        await tx.constituency.update({ where: { id: current.id }, data: { ...data, code } });
        updated += 1;
      } else {
        const created = await tx.constituency.create({ data: { ...data, electionId: target.id, code } });
        await tx.electionContest.create({ data: { constituencyId: created.id, contestTitle: `${target.title} - ${code}` } });
        seats.push({ id: created.id, code, electionId: target.id });
        inserted += 1;
      }
      if (checked.key) seen.add(checked.key);
    }
    return { inserted, updated };
  }

  private async applyStations(tx: Prisma.TransactionClient, rows: Planned[]) {
    let inserted = 0;
    let updated = 0;
    for (const row of rows) {
      const seats = await tx.constituency.findMany({
        where: { code: { equals: row.values.constituency_code, mode: "insensitive" } },
        include: { election: { select: { code: true } }, contests: { select: { id: true } } },
      });
      const seat = this.seatByCode(seats, row.values.constituency_code, row.values.election_code);
      if (typeof seat === "string") throw new BadRequestException(seat);
      if (seat.contests.length !== 1) {
        throw new BadRequestException(`Constituency ${row.values.constituency_code} must have exactly one contest before its polling stations can be imported.`);
      }
      const male = Number(row.values.male_voters || 0);
      const female = Number(row.values.female_voters || 0);
      const registeredVoters = row.values.total_assigned_voters ? Number(row.values.total_assigned_voters) : male + female;
      const current = await tx.pollingStation.findUnique({ where: { constituencyId_stationNumber: { constituencyId: seat.id, stationNumber: row.values.station_no } } });
      if (current) {
        await tx.pollingStation.update({
          where: { id: current.id },
          data: { name: row.values.station_name, genderType: row.values.gender_type || null, maleVoters: male, femaleVoters: female, registeredVoters },
        });
        updated += 1;
      } else {
        const created = await tx.pollingStation.create({
          data: {
            constituencyId: seat.id,
            stationNumber: row.values.station_no,
            name: row.values.station_name,
            genderType: row.values.gender_type || null,
            maleVoters: male,
            femaleVoters: female,
            registeredVoters,
            province: seat.province,
            district: seat.district,
            area: row.values.gender_type || "General",
            fullAddress: `${row.values.station_name}, ${seat.district}, ${seat.province}`,
            isSynthetic: seat.isSynthetic,
            provenance: "SUPER_ADMIN",
            verificationStatus: "UNVERIFIED",
          },
        });
        await tx.stationContestLink.create({ data: { pollingStationId: created.id, contestId: seat.contests[0].id } });
        inserted += 1;
      }
    }
    return { inserted, updated };
  }

  private async applyResults(
    tx: Prisma.TransactionClient,
    rows: Planned[],
    user: { id: string; role: string; organizationId?: string | null },
  ) {
    let inserted = 0;
    let updated = 0;
    for (const row of rows) {
      const election = await tx.election.findFirst({ where: { code: { equals: row.values.election_code, mode: "insensitive" } } });
      const seat = await tx.constituency.findFirst({ where: { electionId: election?.id, code: { equals: row.values.constituency_code, mode: "insensitive" } } });
      const party = await tx.organization.findFirst({ where: { code: { equals: row.values.party_code, mode: "insensitive" } } });
      if (!election || !seat || !party) throw new BadRequestException(`Row ${row.line} no longer matches an election, constituency, and party.`);
      if (user.role === "PARTY_ADMIN" && party.id !== user.organizationId) {
        throw new ForbiddenException("A party admin can import results only for their own party.");
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`form49:${election.id}:${seat.id}:${row.values.candidate_name.toLowerCase()}`}))`;
      const current = await tx.form49Result.findFirst({
        where: {
          electionId: election.id,
          constituencyId: seat.id,
          candidateName: { equals: row.values.candidate_name, mode: "insensitive" },
        },
      });
      if (current && (current.organizationId !== party.id || (user.role === "PARTY_ADMIN" && current.organizationId !== user.organizationId))) {
        throw new ConflictException("A Form-49 result already exists for this candidate in this constituency and cannot be changed by this import.");
      }
      if (current) {
        await tx.form49Result.update({
          where: { id: current.id },
          data: {
            validVotes: Number(row.values.valid_votes),
            position: row.values.position ? Number(row.values.position) : null,
            status: row.values.status,
          },
        });
        updated += 1;
      } else {
        await tx.form49Result.create({
          data: {
            organizationId: party.id,
            validVotes: Number(row.values.valid_votes),
            position: row.values.position ? Number(row.values.position) : null,
            status: row.values.status,
            electionId: election.id,
            constituencyId: seat.id,
            candidateName: row.values.candidate_name,
          },
        });
        inserted += 1;
      }
    }
    return { inserted, updated };
  }

  private isForm49WriteConflict(error: unknown) {
    const code = (error as { code?: string }).code;
    const message = error instanceof Error ? error.message : String(error || "");
    return code === "P2002" || code === "P2034" || code === "P2010" || /40001|serialize|unique/i.test(message);
  }

  private required(values: SheetRow, fields: string[]) {
    return fields.filter((field) => !values[field]).map((field) => `${field} is required.`);
  }

  private date(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private optionalCount(values: SheetRow, field: string, label: string, errors: string[]) {
    if (!(field in values)) return undefined;
    if (!values[field]) return null;
    const parsed = Number(values[field]);
    if (!Number.isInteger(parsed) || parsed < 0) {
      errors.push(`${label} must be a whole number of zero or more.`);
      return null;
    }
    return parsed;
  }

  private optionalInt(value: string, field: string, errors: string[]) {
    if (!value) return null;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) {
      errors.push(`${field} must be a whole number.`);
      return null;
    }
    return parsed;
  }

  private typeByCode<T extends { code: string | null; name: string }>(types: T[], value: string) {
    const key = value.trim().toLowerCase();
    return types.find((type) => (type.code || "").toLowerCase() === key || type.name.toLowerCase() === key) || null;
  }

  private typeByAssembly<T extends { code: string | null; name: string }>(types: T[], value: string) {
    const direct = this.typeByCode(types, value);
    if (direct) return direct;
    const key = value.trim().toLowerCase();
    const family = key.includes("national") ? "national" : key.includes("local") ? "local" : key.includes("provincial") ? "provincial" : "";
    return family ? types.find((type) => type.name.toLowerCase().includes(family)) || null : null;
  }

  private electionForSeat<T extends { id: string; code: string | null; status: ElectionStatus; assemblySelections?: { assemblyBody: { code: string } }[]; typeSelections?: { electionTypeId: string }[] }>(
    elections: T[],
    seats: { code: string; electionId: string }[],
    values: SheetRow,
    typeId?: string,
  ): T | string {
    if (values.election_code) {
      const election = elections.find((row) => (row.code || "").toLowerCase() === values.election_code.toLowerCase());
      if (!election) return `Election ${values.election_code} was not found.`;
      if (election.status === "ARCHIVED") return `${values.election_code} is closed.`;
      return election;
    }
    const matches = seats.filter((seat) => seat.code.toLowerCase() === values.constituency_code.toLowerCase());
    if (matches.length === 1) {
      const election = elections.find((row) => row.id === matches[0].electionId);
      return election || "The matching election was not found.";
    }
    if (matches.length > 1) return `${values.constituency_code} matches more than one election. Add an election_code column.`;
    const open = elections.filter((election) => election.status !== "ARCHIVED" && election.status !== "POLLING_CONCLUDED" && (!typeId || (election.typeSelections || []).some((selection) => selection.electionTypeId === typeId)));
    if (open.length === 1) return open[0];
    return "Add election_code so this constituency can be attached to the right election.";
  }

  private seatByCode<T extends { code: string; election: { code: string | null } }>(seats: T[], code: string, electionCode?: string): T | string {
    const matches = seats.filter((seat) => seat.code.toLowerCase() === code.toLowerCase() && (!electionCode || (seat.election.code || "").toLowerCase() === electionCode.toLowerCase()));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return `${code} matches more than one election. Add an election_code column.`;
    return `Constituency ${code} was not found.`;
  }
}

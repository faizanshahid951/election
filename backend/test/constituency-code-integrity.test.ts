import { BadRequestException, ConflictException } from "@nestjs/common";
import { BulkImportService } from "../src/registry/bulk-import.service";
import { RegistryService } from "../src/registry/registry.service";
import { PrismaService } from "../src/prisma/prisma.service";

const database = new URL(process.env.DATABASE_URL || "postgres://localhost/missing").pathname;
if (!database.includes("constituency_integrity")) {
  throw new Error("Refusing to run outside the isolated constituency integrity database.");
}

const results: string[] = [];
function record(name: string, ok: boolean, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`;
  results.push(line);
  console.log(line);
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function main() {
  const prisma = new PrismaService();
  await prisma.$connect();
  const registry = new RegistryService(prisma);
  const bulk = new BulkImportService(prisma, registry);
  const user = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" }, select: { id: true } });
  if (!user) throw new Error("The isolated database needs a Super Admin.");
  const actor = { id: user.id, role: "SUPER_ADMIN" as const, organizationId: null };
  const stamp = Date.now().toString().slice(-6);
  const electionCode = `EL-SEAT-${stamp}`;
  const nationalCode = `NA-9${stamp.slice(-4)}`;
  const provincialCode = `PP-9${stamp.slice(-4)}`;

  const beforeRows = await prisma.constituency.findMany({
    select: { id: true, code: true, province: true, electionTypeId: true, updatedAt: true },
    orderBy: { id: "asc" },
  });
  const election = await registry.saveElection(actor, {
    title: `Seat integrity ${stamp}`,
    code: electionCode,
    date: "2026-12-17",
    categoryCode: "GE",
    assemblyCodes: ["NA", "PA"],
    isSynthetic: true,
  });

  const created = await registry.saveSeat(actor, {
    electionId: election.id,
    assemblyCode: "NA",
    code: `  ${nationalCode.toLowerCase()}  `,
    name: "Integrity Halqa",
    province: "Punjab",
    district: "Lahore",
    registeredVoters: 1000,
  });
  const stored = await prisma.constituency.findUniqueOrThrow({
    where: { id: created.id },
    select: { code: true, province: true, electionType: { select: { name: true } } },
  });
  record("A lowercase code is stored in uppercase", stored.code === nationalCode && stored.province === "Punjab" && stored.electionType.name === "National Assembly", stored.code);

  let duplicate = "";
  try {
    await registry.saveSeat(actor, {
      electionId: election.id,
      assemblyCode: "NA",
      code: nationalCode.toLowerCase(),
      name: "Duplicate Halqa",
      province: "Punjab",
      district: "Lahore",
      registeredVoters: 1000,
    });
  } catch (error) {
    duplicate = error instanceof ConflictException ? message(error) : message(error);
  }
  record("A case-only duplicate code is rejected", duplicate.includes("already exists"), duplicate);

  let assemblyBypass = "";
  try {
    await registry.saveSeat(actor, { assemblyCode: "PA" }, created.id);
  } catch (error) {
    assemblyBypass = error instanceof BadRequestException ? message(error) : message(error);
  }
  const afterAssembly = await prisma.constituency.findUniqueOrThrow({
    where: { id: created.id },
    select: { code: true, province: true, electionType: { select: { name: true } } },
  });
  record(
    "A partial assembly change cannot bypass prefix validation",
    assemblyBypass.includes("National Assembly") && afterAssembly.code === nationalCode && afterAssembly.electionType.name === "National Assembly",
    assemblyBypass,
  );

  let prefixBypass = "";
  try {
    await registry.saveSeat(actor, { code: ` ps-${stamp.slice(-4)} ` }, created.id);
  } catch (error) {
    prefixBypass = error instanceof BadRequestException ? message(error) : message(error);
  }
  const afterPrefix = await prisma.constituency.findUniqueOrThrow({ where: { id: created.id }, select: { code: true } });
  record("A partial prefix change is rejected", prefixBypass.includes("Provincial Assembly") && afterPrefix.code === nationalCode, prefixBypass);

  const provinceOnly = await registry.saveSeat(actor, { province: "Sindh" }, created.id);
  const afterProvince = await prisma.constituency.findUniqueOrThrow({
    where: { id: provinceOnly.id },
    select: { code: true, province: true, electionType: { select: { name: true } } },
  });
  record(
    "A valid partial province update keeps the matching code",
    afterProvince.code === nationalCode && afterProvince.province === "Sindh" && afterProvince.electionType.name === "National Assembly",
    `${afterProvince.code} ${afterProvince.province}`,
  );

  const csv = `election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters\n${electionCode},  ${provincialCode.toLowerCase()}  ,Imported Halqa,PA,Punjab,Lahore,1200\n`;
  const imported = await bulk.commit(actor, "constituencies", { originalname: "seats.csv", buffer: Buffer.from(csv) });
  const importedSeat = await prisma.constituency.findFirst({
    where: { electionId: election.id, code: provincialCode },
    select: { code: true, province: true, electionType: { select: { name: true } } },
  });
  record(
    "A lowercase import is stored in uppercase",
    imported.inserted === 1 && importedSeat?.code === provincialCode && importedSeat.province === "Punjab" && importedSeat.electionType.name === "Provincial Assembly",
    importedSeat?.code || "missing",
  );

  const duplicateCsv = `election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters\n${electionCode},${provincialCode},First,PA,Punjab,Lahore,1200\n${electionCode},${provincialCode.toLowerCase()},Second,PA,Punjab,Lahore,1200\n`;
  const preview = await bulk.preview(actor, "constituencies", { originalname: "duplicates.csv", buffer: Buffer.from(duplicateCsv) });
  const repeated = preview.rows.some((row) => row.errors.some((error) => error.includes("repeated")));
  record("Import duplicate detection ignores letter case", preview.invalid === 1 && repeated, preview.rows.map((row) => row.errors.join(" ")).filter(Boolean).join(" | "));

  const mismatchedCsv = `election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters\n${electionCode},PS-${stamp.slice(-4)},Wrong prefix,PA,Punjab,Lahore,1200\n`;
  const mismatch = await bulk.preview(actor, "constituencies", { originalname: "mismatch.csv", buffer: Buffer.from(mismatchedCsv) });
  record(
    "An import with Punjab and a PS prefix is rejected",
    mismatch.invalid === 1 && mismatch.rows[0].errors.some((error) => error.includes("Sindh")),
    mismatch.rows[0]?.errors.join(" ") || "",
  );

  const afterRows = await prisma.constituency.findMany({
    where: { id: { in: beforeRows.map((row) => row.id) } },
    select: { id: true, code: true, province: true, electionTypeId: true, updatedAt: true },
    orderBy: { id: "asc" },
  });
  const unchanged = beforeRows.length === afterRows.length && beforeRows.every((row, index) => {
    const next = afterRows[index];
    return next.id === row.id && next.code === row.code && next.province === row.province && next.electionTypeId === row.electionTypeId && next.updatedAt.getTime() === row.updatedAt.getTime();
  });
  record("Existing constituencies on the isolated copy were not rewritten", unchanged, `${beforeRows.length} original rows`);
  const failed = results.filter((line) => line.startsWith("FAIL")).length;
  console.log(`${results.length - failed}/${results.length} passed`);
  await prisma.$disconnect();
  if (failed) process.exit(1);
}

main().catch(async (error) => {
  console.error(error);
  process.exit(1);
});

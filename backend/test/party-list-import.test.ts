import { BadRequestException } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";
import * as XLSX from "xlsx";
import { BulkImportService } from "../src/registry/bulk-import.service";
import { RegistryService } from "../src/registry/registry.service";
import { PrismaService } from "../src/prisma/prisma.service";

process.env.DATABASE_URL = "postgresql://faizanshahid@localhost:5432/election_command_import_verify";

const PDF = "/Users/faizanshahid/Downloads/Political Parties as on 05-11-2026.pdf";

const results: string[] = [];
function record(name: string, ok: boolean, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`;
  results.push(line);
  console.log(line);
}

async function main() {
  const prisma = new PrismaService();
  await prisma.$connect();
  const bulk = new BulkImportService(prisma, new RegistryService(prisma));
  const actorUser = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" }, select: { id: true } });
  if (!actorUser) throw new Error("The isolated database needs a Super Admin.");
  const actor = { id: actorUser.id, role: "SUPER_ADMIN", organizationId: null as string | null };
  const stamp = Date.now().toString().slice(-8);
  const started = new Date();
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];

  try {
    const preview = await bulk.preview(actor, "parties", {
      originalname: "parties.pdf",
      buffer: fs.readFileSync(PDF),
    });
    const review = preview.rows.filter((row) => row.values.needs_review === "yes");
    const numbered = preview.rows.filter((row) => row.values.needs_review !== "yes");
    const phone = /\d{6,}/;
    const leaked = preview.rows.filter((row) => phone.test(row.values.full_name || "") || phone.test(row.values.party_head || ""));
    const headed = numbered.filter((row) => row.values.party_head).length;
    const referenced = numbered.filter((row) => row.values.source_reference).length;
    record(
      "the party list preview keeps numbered parties and one review row",
      numbered.length === 160 && review.length === 1 && numbered.every((row) => row.values.full_name) && headed >= 140 && referenced >= 150 && leaked.length === 0,
      `${numbered.length} numbered, ${review.length} review, ${headed} heads, ${referenced} references, ${leaked.length} phones`,
    );
    const emptyHeads = numbered.filter((row) => !row.values.party_head);
    record(
      "serial numbers and blank party heads do not block import",
      numbered.every((row) => !row.errors.some((error) => /serial number|party head/i.test(error))),
      `${emptyHeads.length} empty heads`,
    );
    record(
      "the review row is not matched as a numbered party",
      review.length === 1 && /[A-Za-z]{4,}/.test(review[0].values.source_reference || "") && !/\d/.test(review[0].values.source_reference || "") && review[0].errors.some((error) => /review/i.test(error)),
      review[0] ? `${review[0].values.source_reference} | ${review[0].values.full_name}` : "missing",
    );

    const before = await prisma.organization.count();
    let blocked = false;
    try {
      await bulk.confirmRows(actor, "parties", [{ ...review[0].values }], null);
    } catch (error) {
      blocked = error instanceof BadRequestException;
    }
    const after = await prisma.organization.count();
    record("an unreviewed alliance row is not saved", blocked && after === before, blocked ? "rejected" : "saved");

    const code = `PRB${stamp}`;
    const name = `Isolated Import Probe ${stamp}`;
    const probe = await prisma.organization.create({
      data: { code, name, shortName: "PROBE", officialSymbol: "Tiger", partyHead: "Original Head", status: "ACTIVE", isSynthetic: true },
    });
    createdOrgIds.push(probe.id);
    const account = await prisma.user.create({
      data: {
        email: `party-import-${stamp}@example.test`,
        fullName: "Party Import Probe",
        passwordHash: "not-a-real-password",
        role: "PARTY_ADMIN",
        status: "ACTIVE",
        organizationId: probe.id,
      },
    });
    createdUserIds.push(account.id);
    const matched = await bulk.preview(actor, "parties", {
      originalname: "match.csv",
      buffer: Buffer.from(`full_name,party_head,party_code\n${name},Updated Head,OTHER${stamp}\n`),
    });
    record(
      "an exact name is already exist and keeps the stored code",
      matched.rows.length === 1 && matched.rows[0].action === "skip" && matched.rows[0].errors.length === 0 && matched.rows[0].values.party_code === code,
      `${matched.rows[0]?.action} ${matched.rows[0]?.values.party_code}`,
    );
    const updated = await bulk.confirmRows(actor, "parties", [{
      full_name: name.toUpperCase().replace(/ /g, " - "),
      party_code: `OTHER${stamp}`,
      party_head: "Updated Head",
      election_symbol: "Arrow",
    }], null);
    const saved = await prisma.organization.findUnique({ where: { id: probe.id } });
    const stillThere = await prisma.user.findUnique({ where: { id: account.id }, select: { organizationId: true } });
    record(
      "a name that differs only by case or punctuation is skipped and changes nothing",
      updated.updated === 0 && updated.inserted === 0 && saved?.code === code && saved.name === name && saved.officialSymbol === "Tiger" && saved.partyHead === "Original Head" && saved.shortName === "PROBE" && stillThere?.organizationId === probe.id,
      `${saved?.code} ${saved?.officialSymbol} ${saved?.partyHead}`,
    );

    const freshName = `Isolated Import New ${stamp}`;
    const created = await bulk.confirmRows(actor, "parties", [{ full_name: freshName, party_head: "New Head" }], null);
    const fresh = await prisma.organization.findFirst({ where: { name: freshName }, include: { users: { select: { id: true } } } });
    if (fresh) createdOrgIds.push(fresh.id);
    record(
      "a new name inserts one party and no account",
      created.inserted === 1 && !!fresh?.code && fresh.users.length === 0 && fresh.partyHead === "New Head",
      fresh?.code || "missing",
    );

    const reviewed = await bulk.confirmRows(actor, "parties", [{
      full_name: `Isolated Import Reviewed ${stamp}`,
      party_head: "Reviewed Head",
      source_reference: "901",
      needs_review: "",
      party_code: "",
      short_name: "",
    }], null);
    const reviewedParty = await prisma.organization.findFirst({ where: { name: `Isolated Import Reviewed ${stamp}` } });
    if (reviewedParty) createdOrgIds.push(reviewedParty.id);
    record("editing a review row lets that row import", reviewed.inserted === 1 && !!reviewedParty, reviewedParty?.code || "missing");

    const csvName = `Isolated Import CSV ${stamp}`;
    const csv = await bulk.commit(actor, "parties", {
      originalname: "parties.csv",
      buffer: Buffer.from(`full_name,party_head,election_symbol\n${csvName},CSV Head,Lamp\n`),
    });
    const csvParty = await prisma.organization.findFirst({ where: { name: csvName }, include: { users: { select: { id: true } } } });
    if (csvParty) createdOrgIds.push(csvParty.id);
    const sheet = XLSX.utils.aoa_to_sheet([
      ["full_name", "party_head"],
      [`Isolated Import Sheet ${stamp}`, "Sheet Head"],
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Parties");
    const xls = await bulk.commit(actor, "parties", {
      originalname: "parties.xls",
      buffer: XLSX.write(book, { type: "buffer", bookType: "xls" }) as Buffer,
    });
    const sheetParty = await prisma.organization.findFirst({ where: { name: `Isolated Import Sheet ${stamp}` } });
    if (sheetParty) createdOrgIds.push(sheetParty.id);
    record(
      "CSV and Excel import a party without a code or short name",
      csv.inserted === 1 && !!csvParty?.code && csvParty.shortName && csvParty.officialSymbol === "Lamp" && csvParty.users.length === 0 && xls.inserted === 1 && !!sheetParty && !sheetParty.officialSymbol,
      `${csvParty?.code || "missing"} ${sheetParty?.code || "missing"}`,
    );
    let symbolsRejected = false;
    try {
      await bulk.preview(actor, "parties", {
        originalname: "symbols.pdf",
        buffer: fs.readFileSync(path.join(__dirname, "fixtures/ecp/symbols-ge2024.pdf")),
      });
    } catch (error) {
      symbolsRejected = error instanceof BadRequestException;
    }
    record("a symbol list is not accepted as a party import", symbolsRejected);

    const canonical = `Probe Tehreek Insaf ${stamp}`;
    const canon = await prisma.organization.create({
      data: { code: `PTI${stamp}`, name: canonical, shortName: "PTI", officialSymbol: "Bat", partyHead: "Original", status: "ACTIVE", isSynthetic: true },
    });
    createdOrgIds.push(canon.id);
    const canonUser = await prisma.user.create({
      data: {
        email: `party-dup-${stamp}@example.test`,
        fullName: "Duplicate Probe",
        passwordHash: "not-a-real-password",
        role: "PARTY_ADMIN",
        status: "ACTIVE",
        organizationId: canon.id,
      },
    });
    createdUserIds.push(canonUser.id);
    const beforeDuplicate = await prisma.organization.count();
    let foldedBlocked = false;
    try {
      await bulk.confirmRows(actor, "parties", [{
        full_name: `Probe Tehreek-e-lnsaf ${stamp}`,
        party_code: `NEW${stamp}`,
        party_head: "OCR Head",
      }], null);
    } catch (error) {
      foldedBlocked = error instanceof BadRequestException && /possible duplicate/i.test(error.message);
    }
    const kept = await prisma.organization.findUnique({ where: { id: canon.id } });
    const keptUser = await prisma.user.findUnique({ where: { id: canonUser.id }, select: { organizationId: true } });
    const suffixed = await prisma.organization.findFirst({ where: { code: { startsWith: `PTI${stamp}` , mode: "insensitive" }, NOT: { id: canon.id } } });
    record(
      "a small spelling difference is held for review and does not create a suffixed code",
      foldedBlocked && !suffixed && kept?.code === canon.code && kept.name === canonical && kept.officialSymbol === "Bat" && kept.partyHead === "Original" && keptUser?.organizationId === canon.id && await prisma.organization.count() === beforeDuplicate,
      foldedBlocked ? "rejected" : "saved",
    );

    const spelling = await bulk.confirmRows(actor, "parties", [{
      full_name: `Probe Tehreek-e-Insaf ${stamp}`,
      party_head: "Should Not Apply",
      party_code: `NEW${stamp}`,
      election_symbol: "Arrow",
    }], null);
    const spellingKept = await prisma.organization.findUnique({ where: { id: canon.id } });
    record(
      "a connecting e is treated as the same party and skipped",
      spelling.inserted === 0 && spelling.updated === 0 && spellingKept?.code === canon.code && spellingKept.name === canonical && spellingKept.officialSymbol === "Bat" && spellingKept.partyHead === "Original",
      `${spellingKept?.code} ${spellingKept?.partyHead}`,
    );

    const separate = await bulk.confirmRows(actor, "parties", [{ full_name: `Probe Tehreek Insaf Nazriati ${stamp}`, party_head: "Separate" }], null);
    const separateParty = await prisma.organization.findFirst({ where: { name: `Probe Tehreek Insaf Nazriati ${stamp}` } });
    if (separateParty) createdOrgIds.push(separateParty.id);
    const canonStill = await prisma.organization.findUnique({ where: { id: canon.id }, select: { code: true, name: true } });
    record(
      "a longer distinct party is not merged",
      separate.inserted === 1 && separateParty?.code !== canon.code && canonStill?.code === canon.code && canonStill.name === canonical,
      separateParty?.code || "missing",
    );

    const league = await prisma.organization.create({
      data: { code: `PML${stamp}`, name: `Probe Muslim League Nawaz ${stamp}`, officialSymbol: "Tiger", status: "ACTIVE", isSynthetic: true },
    });
    createdOrgIds.push(league.id);
    let abbreviationBlocked = false;
    const beforeAbbreviation = await prisma.organization.count();
    try {
      await bulk.confirmRows(actor, "parties", [{ full_name: `Probe Muslim League (N) ${stamp}`, party_head: "Abbrev" }], null);
    } catch (error) {
      abbreviationBlocked = error instanceof BadRequestException && /possible duplicate/i.test(error.message);
    }
    const leagueAfter = await prisma.organization.findUnique({ where: { id: league.id } });
    record(
      "an abbreviation is held for review and does not create or merge a party",
      abbreviationBlocked && await prisma.organization.count() === beforeAbbreviation && leagueAfter?.officialSymbol === "Tiger" && leagueAfter.name === league.name,
      abbreviationBlocked ? "rejected" : "saved",
    );

    let repeatedBlocked = false;
    const beforeRepeated = await prisma.organization.count();
    try {
      await bulk.confirmRows(actor, "parties", [
        { full_name: `Probe Repeated Party ${stamp}`, party_head: "One" },
        { full_name: `Probe Repeated-Party ${stamp}`, party_head: "Two" },
      ], null);
    } catch (error) {
      repeatedBlocked = error instanceof BadRequestException && /more than once/i.test(error.message);
    }
    record(
      "repeated names in the file create no parties",
      repeatedBlocked && await prisma.organization.count() === beforeRepeated,
      repeatedBlocked ? "rejected" : "saved",
    );

    const second = await bulk.confirmRows(actor, "parties", [{ full_name: freshName, party_head: "Imported Again" }], null);
    const freshCopies = await prisma.organization.count({ where: { name: freshName } });
    const freshAfter = await prisma.organization.findFirst({ where: { name: freshName } });
    record(
      "importing the same party name again creates no additional party",
      second.inserted === 0 && second.updated === 0 && freshCopies === 1 && freshAfter?.partyHead === "New Head",
      `${second.inserted} inserted, ${freshCopies} stored`,
    );

    const closeA = await prisma.organization.create({
      data: { code: `PCA${stamp}`, name: `Probe Close Party ${stamp}`, officialSymbol: "Book", status: "ACTIVE", isSynthetic: true },
    });
    const closeB = await prisma.organization.create({
      data: { code: `PCB${stamp}`, name: `Probe Closa Party ${stamp}`, officialSymbol: "Kite", status: "ACTIVE", isSynthetic: true },
    });
    createdOrgIds.push(closeA.id, closeB.id);
    let closeBlocked = false;
    const beforeClose = await prisma.organization.count();
    try {
      await bulk.confirmRows(actor, "parties", [{ full_name: `Probe Closi Party ${stamp}`, party_head: "Close" }], null);
    } catch (error) {
      closeBlocked = error instanceof BadRequestException && /more than one existing party is close/i.test(error.message);
    }
    const closeCode = await prisma.organization.findFirst({ where: { code: { startsWith: "PC", mode: "insensitive" }, name: `Probe Closi Party ${stamp}` } });
    record(
      "two close existing parties stay in review and nothing is written",
      closeBlocked && !closeCode && await prisma.organization.count() === beforeClose && (await prisma.organization.findUnique({ where: { id: closeA.id } }))?.officialSymbol === "Book",
      closeBlocked ? "rejected" : "saved",
    );

    const claimedName = `Zulu Yankee Party ${stamp}`;
    const claimed = await bulk.confirmRows(actor, "parties", [{ full_name: claimedName, party_head: "Claimed" }], null);
    const claimedParty = await prisma.organization.findFirst({ where: { name: claimedName } });
    if (claimedParty) createdOrgIds.push(claimedParty.id);
    let codeBlocked = false;
    const beforeCode = await prisma.organization.count();
    try {
      await bulk.confirmRows(actor, "parties", [{ full_name: `Zulu Yankee Parliament ${stamp}`, party_head: "Clash" }], null);
    } catch (error) {
      codeBlocked = error instanceof BadRequestException && /already used/i.test(error.message) && !new RegExp(`${claimedParty?.code}2`, "i").test(error.message);
    }
    const suffixedCode = claimedParty
      ? await prisma.organization.findFirst({ where: { code: { startsWith: claimedParty.code, mode: "insensitive" }, NOT: { id: claimedParty.id } } })
      : null;
    record(
      "a code clash is rejected without a suffixed code",
      claimed.inserted === 1 && !!claimedParty && codeBlocked && !suffixedCode && await prisma.organization.count() === beforeCode,
      `${claimedParty?.code || "missing"} ${codeBlocked ? "rejected" : "saved"}`,
    );
    const manualCode = `MAN${stamp}`;
    const manual = await bulk.confirmRows(actor, "parties", [{
      full_name: `Zulu Yankee Parliament ${stamp}`,
      party_head: "Clash",
      party_code: manualCode,
    }], null);
    const manualParty = await prisma.organization.findFirst({ where: { code: manualCode } });
    if (manualParty) createdOrgIds.push(manualParty.id);
    record(
      "a code clash can be resolved by entering a unique code",
      manual.inserted === 1 && manualParty?.name === `Zulu Yankee Parliament ${stamp}` && manualParty.code === manualCode,
      manualParty?.code || "missing",
    );

    let sameInitialsBlocked = false;
    const beforeInitials = await prisma.organization.count();
    try {
      await bulk.confirmRows(actor, "parties", [
        { full_name: `Quartz Violet Party ${stamp}`, party_head: "One" },
        { full_name: `Quartz Violet Parliament ${stamp}`, party_head: "Two" },
      ], null);
    } catch (error) {
      sameInitialsBlocked = error instanceof BadRequestException && /already used/i.test(error.message);
    }
    const quartz = await prisma.organization.count({ where: { name: { in: [`Quartz Violet Party ${stamp}`, `Quartz Violet Parliament ${stamp}`] } } });
    record(
      "two new parties that need the same code write nothing",
      sameInitialsBlocked && quartz === 0 && await prisma.organization.count() === beforeInitials,
      sameInitialsBlocked ? "rejected" : "saved",
    );

    const beforeSerial = await prisma.organization.count();
    const badSerialWrite = await bulk.confirmRows(actor, "parties", [{ full_name: `Serial Bad ${stamp}`, party_head: "Head", source_reference: "1s6" }], null);
    const badSerialParty = await prisma.organization.findFirst({ where: { name: `Serial Bad ${stamp}` } });
    if (badSerialParty) createdOrgIds.push(badSerialParty.id);
    const repeatedSerialWrite = await bulk.confirmRows(actor, "parties", [
      { full_name: `Serial One ${stamp}`, party_head: "", source_reference: "7" },
      { full_name: `Serial Two ${stamp}`, party_head: "Head", source_reference: "7" },
    ], null);
    const serialParties = await prisma.organization.findMany({ where: { name: { in: [`Serial One ${stamp}`, `Serial Two ${stamp}`] } }, select: { id: true, partyHead: true, name: true } });
    serialParties.forEach((party) => createdOrgIds.push(party.id));
    const blankHead = serialParties.find((party) => party.name === `Serial One ${stamp}`);
    record(
      "a non-numeric or repeated serial still imports, and a blank head stays blank",
      badSerialWrite.inserted === 1 && !!badSerialParty && badSerialParty.partyHead === "Head" && repeatedSerialWrite.inserted === 2 && serialParties.length === 2 && blankHead?.partyHead === null && await prisma.organization.count() === beforeSerial + 3,
      `${badSerialWrite.inserted} bad, ${repeatedSerialWrite.inserted} repeated`,
    );
  } finally {
    if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    if (createdOrgIds.length) {
      await prisma.auditLog.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    await prisma.auditLog.deleteMany({
      where: { userId: actor.id, entityType: "BulkImport", createdAt: { gte: started } },
    });
    const leftover = await prisma.organization.count({
      where: { name: { in: [`Isolated Import Probe ${stamp}`, `Isolated Import New ${stamp}`, `Isolated Import Reviewed ${stamp}`, `Isolated Import CSV ${stamp}`, `Isolated Import Sheet ${stamp}`, `Probe Tehreek Insaf ${stamp}`, `Probe Tehreek Insaf Nazriati ${stamp}`, `Probe Muslim League Nawaz ${stamp}`, `Probe Repeated Party ${stamp}`, `Probe Close Party ${stamp}`, `Probe Closa Party ${stamp}`, `Probe Closi Party ${stamp}`, `Zulu Yankee Party ${stamp}`, `Zulu Yankee Parliament ${stamp}`, `Quartz Violet Party ${stamp}`, `Quartz Violet Parliament ${stamp}`, `Serial Bad ${stamp}`, `Serial One ${stamp}`, `Serial Two ${stamp}`] } },
    });
    record("only the rows created by this test were removed", leftover === 0, `${leftover} left`);
    console.log(results.join("\n"));
    await prisma.$disconnect();
  }
  if (results.some((line) => line.startsWith("FAIL"))) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

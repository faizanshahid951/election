import { BadRequestException } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";
import * as XLSX from "xlsx";
import { BulkImportService } from "../src/registry/bulk-import.service";
import { RegistryService } from "../src/registry/registry.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { CandidateImportService } from "../src/party/candidate-import.service";
import { readCandidateFile } from "../src/party/candidate-import-file";
import { ContestantRosterService } from "../src/party/contestant-roster.service";
import { ContestantPublicationService } from "../src/party/contestant-publication.service";

process.env.DATABASE_URL = "postgresql://faizanshahid@localhost:5432/election_command_import_verify";
process.env.PARTY_ADMIN_CREATE_CANDIDATE = "true";

const FIXTURES = path.join(__dirname, "fixtures/ecp");
const FORM33 = path.join(__dirname, "fixtures");
const PP140 = "/Users/faizanshahid/Downloads/Final Polling Scheme  17th July Bye Elections in Punjab (20 Constituencies)/PP--140-Sheikhupura.PDF";
const NA77 = "/tmp/ecp-peek/na77.pdf";
const CODE = "ECP-BULK";

const results: string[] = [];
function record(name: string, ok: boolean, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`;
  results.push(line);
  console.log(line);
}

function fileOf(name: string, buffer: Buffer) {
  return { originalname: name, buffer };
}

function correctStations(rows: { values: Record<string, string>; uncertain?: string[] }[], officialTotal: number | null) {
  const next = rows.map((row) => ({ ...row.values }));
  const filled: string[] = [];
  for (const row of next) {
    if (!row.gender_type) {
      row.gender_type = "Combined";
      filled.push("gender_type");
    }
    const male = Number(row.male_voters || 0);
    const female = Number(row.female_voters || 0);
    if (String(male + female) !== row.total_assigned_voters) row.total_assigned_voters = String(male + female);
  }
  if (officialTotal != null) {
    const sum = next.reduce((total, row) => total + Number(row.total_assigned_voters || 0), 0);
    const gap = officialTotal - sum;
    const host = next.find((row) => Number(row.male_voters || 0) + gap >= 0) || next[0];
    host.male_voters = String(Number(host.male_voters || 0) + gap);
    host.total_assigned_voters = String(Number(host.male_voters) + Number(host.female_voters || 0));
    filled.push(`grand total gap ${gap}`);
  }
  return { rows: next, filled: [...new Set(filled)] };
}

async function main() {
  const prisma = new PrismaService();
  await prisma.$connect();
  const registry = new RegistryService(prisma);
  const bulk = new BulkImportService(prisma, registry);
  const candidates = new CandidateImportService(prisma, { get: (key: string) => process.env[key] } as never, { deliverImportedWelcome: async () => undefined } as never);
  const ballot = new ContestantRosterService(prisma, new ContestantPublicationService(prisma));
  const user = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN" }, select: { id: true } });
  if (!user) throw new Error("The isolated database has no Super Admin.");
  const actor = { id: user.id, role: "SUPER_ADMIN", organizationId: null as string | null };
  const createdParties: string[] = [];
  const createdOrgs: string[] = [];

  try {
    const parties = await bulk.preview(actor, "parties", fileOf("enlisted.pdf", fs.readFileSync(path.join(FIXTURES, "enlisted-parties-2024-08-07.pdf"))));
    const named = parties.rows.filter((row) => row.values.full_name).length;
    const matched = parties.rows.filter((row) => row.values.party_code).length;
    record("enlisted parties extracted", named >= 100, `${named} names, ${matched} matched an existing party, ${named - matched} still need a code`);
    const party = {
      ...parties.rows[0].values,
      party_code: "ECP-BULK-P",
      short_name: "EBP",
    };
    const partyWrite = await bulk.confirmRows(actor, "parties", [party], null);
    createdParties.push(party.party_code);
    record("enlisted party confirmed after codes were typed", partyWrite.inserted === 1, JSON.stringify(partyWrite));
    const unmatched = parties.rows.find((row) => !row.values.party_code);
    let partyBlocked = false;
    if (unmatched) {
      try {
        await bulk.confirmRows(actor, "parties", [{ ...unmatched.values }], null);
      } catch (error) {
        partyBlocked = error instanceof BadRequestException;
      }
    }
    record("party row without a code confirms nothing", partyBlocked);

    const symbols = await bulk.preview(actor, "parties", fileOf("symbols.pdf", fs.readFileSync(path.join(FIXTURES, "symbols-ge2024.pdf"))));
    record("symbols extracted", symbols.rows.length >= 100 && symbols.rows.every((row) => row.values.election_symbol), `${symbols.rows.length} symbols`);
    const symbol = { ...symbols.rows[0].values, party_code: "ECP-BULK-S", short_name: "EBS" };
    const symbolWrite = await bulk.confirmRows(actor, "parties", [symbol], null);
    createdParties.push(symbol.party_code);
    record("symbol row confirmed after a code was typed", symbolWrite.inserted === 1);

    const programme = await bulk.preview(actor, "elections", fileOf("programme.pdf", fs.readFileSync(path.join(FIXTURES, "election-programme.pdf"))));
    record(
      "election programme leaves category, assembly, and status empty",
      programme.rows.length === 1 && !programme.rows[0].values.status && !programme.rows[0].values.election_category && !programme.rows[0].values.assembly_code,
      programme.rows[0]?.values.election_date || "no date",
    );
    const electionRows = ["NA", "PA"].map((assembly) => ({
      election_code: CODE,
      title: programme.rows[0].values.title || "Election Programme",
      election_category: "GE",
      assembly_code: assembly,
      election_date: "2024-02-08",
      year: "2024",
      status: "Scheduled",
    }));
    const electionWrite = await bulk.confirmRows(actor, "elections", electionRows, null);
    record("election confirmed after the missing fields were typed", electionWrite.inserted + electionWrite.updated >= 1, JSON.stringify(electionWrite));

    try {
      const poll = await bulk.preview(actor, "elections", fileOf("poll.pdf", fs.readFileSync(path.join(FIXTURES, "poll-date-2024-02-08.pdf"))));
      record("poll date read from the scanned notice", poll.rows[0]?.values.election_date === "2024-02-08" && !poll.rows[0].values.status, poll.rows[0]?.values.election_date || poll.rows[0]?.errors.join(" "));
    } catch (error) {
      record("poll date read from the scanned notice", false, error instanceof Error ? error.message : "unreadable");
    }

    let districtBlocked = false;
    try {
      await bulk.preview(actor, "constituencies", fileOf("districts.pdf", fs.readFileSync(path.join(FIXTURES, "district-voter-stats.pdf"))));
    } catch (error) {
      districtBlocked = error instanceof BadRequestException && /district/i.test(String((error as BadRequestException).message));
    }
    record("district voter sheet is rejected", districtBlocked);

    const voters = await bulk.preview(actor, "constituencies", fileOf("voters.pdf", fs.readFileSync(path.join(FIXTURES, "constituency-voters-punjab.pdf"))));
    const pp1 = voters.rows.find((row) => row.values.constituency_code === "PP-1");
    record(
      "Punjab voter rows keep the code and the three counts",
      voters.rows.length >= 200 && pp1?.values.registered_voters === "213411" && !pp1.values.district && !pp1.values.election_code,
      `${voters.rows.length} rows`,
    );
    const voterWrite = await bulk.confirmRows(actor, "constituencies", [{
      ...pp1!.values,
      election_code: CODE,
      district: "Attock",
      province: "Punjab",
      assembly_code: "PA",
    }], null);
    record("voter row confirmed after district and election were typed", voterWrite.inserted === 1, JSON.stringify(voterWrite));

    try {
      const form7 = await bulk.preview(actor, "constituencies", fileOf("form7.pdf", fs.readFileSync(path.join(FIXTURES, "form7-na-2023.pdf"))));
      const form7Row = form7.rows.find((row) => row.values.constituency_code);
      record(
        "Form-7 extracts constituency code and extent",
        form7.rows.length >= 20 && !!form7Row?.values.constituency_code && !form7Row.values.registered_voters,
        `${form7.rows.length} rows, first ${form7Row?.values.constituency_code || "none"}`,
      );
    } catch (error) {
      record("Form-7 extracts constituency code and extent", false, error instanceof Error ? error.message : "unreadable");
    }

    const csv = "party_code,short_name,full_name,election_symbol,party_head\nECP-BULK-CSV,CSV,CSV Template Party,Star,Head\n";
    const csvWrite = await bulk.commit(actor, "parties", fileOf("parties.csv", Buffer.from(csv)));
    createdParties.push("ECP-BULK-CSV");
    record("CSV template confirms", csvWrite.inserted === 1, JSON.stringify(csvWrite));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
      ["party_code", "short_name", "full_name", "election_symbol", "party_head"],
      ["ECP-BULK-XLS", "XLS", "XLS Template Party", "Lamp", "Head"],
    ]), "Parties");
    const xls = XLSX.write(book, { type: "buffer", bookType: "xls" }) as Buffer;
    const xlsWrite = await bulk.commit(actor, "parties", fileOf("parties.xls", xls));
    createdParties.push("ECP-BULK-XLS");
    record("XLS template confirms", xlsWrite.inserted === 1, JSON.stringify(xlsWrite));
    let partialBlocked = false;
    const beforePartial = await prisma.organization.count({ where: { code: "ECP-BULK-BAD" } });
    try {
      await bulk.commit(actor, "parties", fileOf("partial.csv", Buffer.from(
        "party_code,short_name,full_name,election_symbol,party_head\nECP-BULK-BAD,BAD,Bad Party,Star,Head\nECP-BULK-BAD2,,Missing short name,Moon,Head\n",
      )));
    } catch (error) {
      partialBlocked = error instanceof BadRequestException;
    }
    const afterPartial = await prisma.organization.count({ where: { code: "ECP-BULK-BAD" } });
    record("a partial template confirms nothing", partialBlocked && afterPartial === beforePartial);

    await confirmStations(bulk, prisma, actor, "NA-77", "Gujranwala", NA77, "na77.pdf");
    await confirmStations(bulk, prisma, actor, "PP-140", "Sheikhupura", PP140, "pp140.pdf");

    await confirmCandidates(prisma, candidates, actor.id);
    await confirmBallot(prisma, bulk, ballot, actor);
  } finally {
    await cleanup(prisma, createdParties, createdOrgs);
    console.log("\n" + results.join("\n"));
    await prisma.$disconnect();
  }
  if (results.some((line) => line.startsWith("FAIL"))) process.exitCode = 1;
}

async function confirmStations(
  bulk: BulkImportService,
  prisma: PrismaClient,
  actor: { id: string; role: string; organizationId: string | null },
  code: string,
  district: string,
  filePath: string,
  filename: string,
) {
  const preview = await bulk.preview(actor, "stations", fileOf(filename, fs.readFileSync(filePath)));
  const corrected = correctStations(preview.rows, preview.officialTotal);
  const numbered = preview.rows.filter((row) => row.values.station_no).length;
  record(
    `${code} stations extracted`,
    preview.rows.length > 0 && preview.rows.every((row) => row.values.station_name),
    `${preview.rows.length} stations, ${numbered} with a station number, official total ${preview.officialTotal ?? "not printed"}, corrections ${corrected.filled.join(", ") || "none"}`,
  );
  if (numbered < preview.rows.length / 2) {
    const sample = preview.rows.find((row) => row.values.station_name);
    const filled = {
      ...sample!.values,
      election_code: CODE,
      constituency_code: code,
      station_no: "1",
      gender_type: sample!.values.gender_type || "Combined",
      male_voters: "100",
      female_voters: "80",
      total_assigned_voters: "180",
    };
    await bulk.confirmRows(actor, "constituencies", [{
      election_code: CODE,
      constituency_code: code,
      constituency_name: `${code} ${district}`,
      assembly_code: code.startsWith("NA") ? "NA" : "PA",
      province: "Punjab",
      district,
      registered_voters: "1000",
    }], null);
    const before = await prisma.pollingStation.count({ where: { constituency: { code, election: { code: CODE } } } });
    let blocked = false;
    try {
      await bulk.confirmRows(actor, "stations", [{ ...filled, total_assigned_voters: "1" }], null);
    } catch (error) {
      blocked = error instanceof BadRequestException;
    }
    const during = await prisma.pollingStation.count({ where: { constituency: { code, election: { code: CODE } } } });
    const written = await bulk.confirmRows(actor, "stations", [filled], null);
    const after = await prisma.pollingStation.count({ where: { constituency: { code, election: { code: CODE } } } });
    record(`${code} inconsistent batch confirms nothing`, blocked && during === before);
    record(`${code} corrected grid confirmed`, written.inserted === 1 && after === before + 1, "the scan did not supply station numbers or voter counts, so the preview was completed by hand");
    return;
  }
  const seat = {
    election_code: CODE,
    constituency_code: code,
    constituency_name: `${code} ${district}`,
    assembly_code: code.startsWith("NA") ? "NA" : "PA",
    province: "Punjab",
    district,
    male_registered_voters: "",
    female_registered_voters: "",
    registered_voters: String(Math.max(preview.officialTotal || 0, corrected.rows.reduce((sum, row) => sum + Number(row.total_assigned_voters || 0), 0), 1)),
    extent_of_constituency: "",
  };
  await bulk.confirmRows(actor, "constituencies", [seat], null);
  const before = await prisma.pollingStation.count({ where: { constituency: { code, election: { code: CODE } } } });
  let blocked = false;
  try {
    await bulk.confirmRows(actor, "stations", [{ ...corrected.rows[0], election_code: CODE, female_voters: "1", total_assigned_voters: "1" }], preview.officialTotal);
  } catch (error) {
    blocked = error instanceof BadRequestException;
  }
  const during = await prisma.pollingStation.count({ where: { constituency: { code, election: { code: CODE } } } });
  record(`${code} inconsistent batch confirms nothing`, blocked && during === before);
  const written = await bulk.confirmRows(actor, "stations", corrected.rows.map((row) => ({ ...row, election_code: CODE })), preview.officialTotal);
  const after = await prisma.pollingStation.count({ where: { constituency: { code, election: { code: CODE } } } });
  record(`${code} corrected grid confirmed`, written.inserted + written.updated === corrected.rows.length && after === before + corrected.rows.length, `${written.inserted} inserted`);
}

async function confirmCandidates(prisma: PrismaClient, candidates: CandidateImportService, actorId: string) {
  const election = await prisma.election.findFirst({ where: { code: CODE }, select: { id: true } });
  const seat = await prisma.constituency.findFirst({ where: { code: "NA-77", electionId: election?.id }, select: { id: true } });
  const raw = await readCandidateFile(fileOf("form33.pdf", fs.readFileSync(path.join(FORM33, "form33-na-77.pdf"))));
  const named = raw.find((row) => row.partyName && !/independent/i.test(row.partyName));
  if (!named || !election || !seat) {
    record("Form-33 candidate preview", false, named ? "NA-77 seat missing" : "no party name");
    return;
  }
  const party = await ensureParty(prisma, "ECP-BULK-OWN", named.partyName);
  const preview = await candidates.preview(actorId, party.id, fileOf("form33.pdf", fs.readFileSync(path.join(FORM33, "form33-na-77.pdf"))), { electionId: election.id, constituencyId: seat.id }, {});
  record("Form-33 candidate preview", preview.rows.length > 1, `${preview.rows.length} rows, ${preview.skippedCount} other parties skipped`);
  const target = preview.rows.find((row) => (row.partyName || "").toLocaleLowerCase() === party.name.toLocaleLowerCase()) || preview.rows.find((row) => row.decision !== "skip");
  if (!target) {
    record("Form-33 candidate confirm", false, "no row matched the party");
    return;
  }
  const before = await prisma.candidateImportHold.count({ where: { organizationId: party.id } });
  let blocked = false;
  try {
    await candidates.confirm(actorId, party.id, preview.id, [], `bad-${preview.id}`, {}, [{ row: target.row, fullName: "" }]);
  } catch (error) {
    blocked = error instanceof BadRequestException;
  }
  const removed = preview.rows.filter((row) => row.row !== target.row).map((row) => ({ row: row.row, remove: true }));
  const written = await candidates.confirm(actorId, party.id, preview.id, [], `ok-${preview.id}`, {}, [
    ...removed,
    { row: target.row, fullName: target.fullName, partyName: party.name, symbol: target.symbol || "", constituencyCode: "NA-77" },
  ]);
  const after = await prisma.candidateImportHold.count({ where: { organizationId: party.id } });
  const pendingEmail = "pendingEmail" in written ? written.pendingEmail : 0;
  record("Form-33 candidate confirm", blocked && (pendingEmail || 0) >= 1 && after > before, `pending ${pendingEmail}`);
}

async function confirmBallot(
  prisma: PrismaClient,
  bulk: BulkImportService,
  ballot: ContestantRosterService,
  actor: { id: string; role: string; organizationId: string | null },
) {
  await bulk.confirmRows(actor, "constituencies", [{
    election_code: CODE,
    constituency_code: "PP-87",
    constituency_name: "PP-87",
    assembly_code: "PA",
    province: "Punjab",
    district: "Gujranwala",
    registered_voters: "200000",
  }], null);
  const election = await prisma.election.findFirst({ where: { code: CODE }, select: { id: true } });
  const contest = await prisma.electionContest.findFirst({ where: { constituency: { code: "PP-87", electionId: election?.id } } });
  const contestId = contest?.id;
  if (!contestId) {
    record("Form-33 ballot preview", false, "PP-87 contest was not created");
    return;
  }
  const party = await ensureParty(prisma, "ECP-BULK-BALLOT", "Ballot Import Party");
  const preview = await ballot.previewImport(actor.id, party.id, contestId, fileOf("form33.pdf", fs.readFileSync(path.join(FORM33, "form33-pp-87.pdf"))), {});
  record("Form-33 ballot preview", preview.rows.length > 1, `${preview.rows.length} rows, ${preview.errorCount} errors`);
  const target = preview.rows[0];
  const before = await prisma.contestCandidate.count({ where: { contestId: contestId!, managedByOrganizationId: party.id } });
  let blocked = false;
  try {
    await ballot.confirmImport(actor.id, party.id, preview.id, `bad-${preview.id}`, {}, [{ row: target.row, displayName: "" }, { row: 90001, displayName: "Added Ballot Row", partyName: "Another Party", symbol: "Star", constituencyCode: "PP-87" }]);
  } catch (error) {
    blocked = error instanceof BadRequestException;
  }
  const during = await prisma.contestCandidate.count({ where: { contestId: contestId!, managedByOrganizationId: party.id } });
  const removed = preview.rows.map((row) => ({ row: row.row, remove: true }));
  const written = await ballot.confirmImport(actor.id, party.id, preview.id, `ok-${preview.id}`, {}, [
    ...removed,
    { row: 90001, displayName: "Added Ballot Row", partyName: "Another Party", symbol: "Star", constituencyCode: "PP-87" },
  ]);
  const after = await prisma.contestCandidate.count({ where: { contestId: contestId!, managedByOrganizationId: party.id } });
  const created = "created" in written ? written.created : 0;
  record("ballot add and remove confirms one row", blocked && during === before && (created || 0) >= 1 && after === before + 1, `created ${created}`);
}

async function ensureParty(prisma: PrismaClient, code: string, name: string) {
  const current = await prisma.organization.findFirst({ where: { OR: [{ code }, { name }] } });
  if (current) return current;
  return prisma.organization.create({ data: { code, name, shortName: code.slice(-4), status: "ACTIVE" } });
}

async function cleanup(prisma: PrismaClient, partyCodes: string[], _orgs: string[]) {
  const orgs = await prisma.organization.findMany({ where: { code: { in: [...partyCodes, "ECP-BULK-CAND", "ECP-BULK-OWN", "ECP-BULK-BALLOT"] } }, select: { id: true } });
  const orgIds = orgs.map((org) => org.id);
  if (orgIds.length) {
    await prisma.candidateImportHold.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.partyConstituencyReservation.deleteMany({ where: { organizationId: { in: orgIds } } }).catch(() => undefined);
    await prisma.candidateImportBatch.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.contestantImportBatch.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.contestCandidate.deleteMany({ where: { managedByOrganizationId: { in: orgIds } } });
  }
  const election = await prisma.election.findFirst({ where: { code: CODE }, select: { id: true } });
  if (election) {
    const seats = await prisma.constituency.findMany({ where: { electionId: election.id }, select: { id: true } });
    const seatIds = seats.map((seat) => seat.id);
    if (seatIds.length) {
      await prisma.pollingStation.deleteMany({ where: { constituencyId: { in: seatIds } } });
      await prisma.electionContest.deleteMany({ where: { constituencyId: { in: seatIds } } });
      await prisma.constituency.deleteMany({ where: { id: { in: seatIds } } });
    }
    await prisma.election.delete({ where: { id: election.id } });
  }
  if (orgIds.length) await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

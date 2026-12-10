import { BadRequestException, ConflictException } from "@nestjs/common";
import { BulkImportService } from "../src/registry/bulk-import.service";
import { RegistryService } from "../src/registry/registry.service";
import { PrismaService } from "../src/prisma/prisma.service";

process.env.DATABASE_URL = "postgresql://faizanshahid@localhost:5432/election_command_import_verify";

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
  const national = await prisma.electionTypeCatalog.findFirst({ where: { name: { equals: "National Assembly", mode: "insensitive" } } });
  if (!user || !national) throw new Error("The isolated database needs a Super Admin and the National Assembly type.");
  const actor = { id: user.id, role: "SUPER_ADMIN" as const, organizationId: null };
  const stamp = Date.now().toString().slice(-6);
  const code = `EL-FOCUS-${stamp}`;
  const seatCode = `NA-FC${stamp}`;
  let electionId = "";

  try {
    let missing = "";
    try {
      await registry.saveElection(actor, { title: `Focus ${stamp}`, date: "2026-12-10", typeIds: [national.id], isSynthetic: true } as never);
    } catch (error) {
      missing = message(error);
    }
    record("A missing election code is rejected", missing.includes("Election code is required."), missing);

    let invalid = "";
    try {
      await registry.saveElection(actor, { title: `Focus ${stamp}`, code: "bad code", date: "2026-12-10", typeIds: [national.id], isSynthetic: true });
    } catch (error) {
      invalid = error instanceof BadRequestException ? message(error) : message(error);
    }
    record("An election code outside the import rule is rejected", invalid.includes("letters, numbers, hyphens, or underscores"), invalid);

    const created = await registry.saveElection(actor, {
      title: `Focus ${stamp}`,
      code,
      date: "2026-12-10",
      typeIds: [national.id],
      isSynthetic: true,
    });
    electionId = created.id;
    const stored = await prisma.election.findUniqueOrThrow({ where: { id: electionId }, select: { code: true } });
    record("A unique election code is stored", stored.code === code, stored.code || "");

    let duplicate = "";
    try {
      await registry.saveElection(actor, {
        title: `Focus copy ${stamp}`,
        code: code.toLowerCase(),
        date: "2026-12-10",
        typeIds: [national.id],
        isSynthetic: true,
      });
    } catch (error) {
      duplicate = error instanceof ConflictException ? message(error) : message(error);
    }
    record("A case-insensitive duplicate election code is rejected", duplicate.includes("already in use"), duplicate);

    const unchanged = await registry.saveElection(actor, { title: `Focus edited ${stamp}` }, electionId);
    const afterEdit = await prisma.election.findUniqueOrThrow({ where: { id: unchanged.id }, select: { code: true, title: true } });
    record("An edit that omits the code leaves it unchanged", afterEdit.code === code && afterEdit.title === `Focus edited ${stamp}`, afterEdit.code || "");

    const seat = await registry.saveSeat(actor, {
      electionId,
      code: seatCode,
      name: "Focus halqa",
      electionTypeId: national.id,
      province: "Punjab",
      district: "Lahore",
      registeredVoters: 1000,
    });
    const contests = await prisma.electionContest.findMany({ where: { constituencyId: seat.id } });
    record("The constituency has one contest", contests.length === 1, String(contests.length));

    let second = "";
    try {
      await registry.saveContest(actor, { constituencyId: seat.id, contestTitle: "Second contest for the same seat" });
    } catch (error) {
      second = error instanceof ConflictException ? message(error) : message(error);
    }
    const stillOne = await prisma.electionContest.count({ where: { constituencyId: seat.id } });
    record("A second contest is rejected", second.includes("already has a contest") && stillOne === 1, second);

    const renamed = await registry.saveContest(actor, { contestTitle: `Focus contest ${stamp}` }, contests[0].id);
    record("The existing contest title can still be edited", renamed.contestTitle === `Focus contest ${stamp}`);

    const imported = await bulk.confirmRows(actor, "stations", [{
      constituency_code: seatCode,
      election_code: code,
      station_no: "1",
      station_name: "Focus station",
      gender_type: "Combined",
      male_voters: "40",
      female_voters: "60",
      total_assigned_voters: "100",
    }], null);
    const station = await prisma.pollingStation.findUniqueOrThrow({
      where: { constituencyId_stationNumber: { constituencyId: seat.id, stationNumber: "1" } },
      include: { contestLinks: { select: { contestId: true } } },
    });
    record(
      "A station import links the single contest",
      imported.inserted === 1 && station.contestLinks.length === 1 && station.contestLinks[0].contestId === contests[0].id,
      `inserted=${imported.inserted} links=${station.contestLinks.length}`,
    );

    await prisma.electionContest.create({ data: { constituencyId: seat.id, contestTitle: "Extra contest kept only for this check" } });
    let blocked = "";
    try {
      await bulk.confirmRows(actor, "stations", [{
        constituency_code: seatCode,
        election_code: code,
        station_no: "2",
        station_name: "Unlinked station",
        gender_type: "Combined",
        male_voters: "10",
        female_voters: "10",
        total_assigned_voters: "20",
      }], null);
    } catch (error) {
      blocked = error instanceof BadRequestException ? message(error) : message(error);
    }
    const extra = await prisma.pollingStation.findUnique({
      where: { constituencyId_stationNumber: { constituencyId: seat.id, stationNumber: "2" } },
      select: { id: true },
    });
    record("A station import writes nothing when the constituency has two contests", blocked.includes("exactly one contest") && !extra, blocked);
  } finally {
    if (electionId) {
      const seats = await prisma.constituency.findMany({ where: { electionId }, select: { id: true } });
      const seatIds = seats.map((row) => row.id);
      if (seatIds.length) {
        await prisma.stationContestLink.deleteMany({ where: { pollingStation: { constituencyId: { in: seatIds } } } });
        await prisma.pollingStation.deleteMany({ where: { constituencyId: { in: seatIds } } });
        await prisma.electionContest.deleteMany({ where: { constituencyId: { in: seatIds } } });
        await prisma.constituency.deleteMany({ where: { id: { in: seatIds } } });
      }
      await prisma.electionTypeSelection.deleteMany({ where: { electionId } });
      await prisma.election.delete({ where: { id: electionId } });
    }
    await prisma.$disconnect();
  }
  if (results.some((row) => row.startsWith("FAIL"))) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

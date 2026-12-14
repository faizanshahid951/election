import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { UserRole } from "@prisma/client";
import * as argon2 from "argon2";
import { AuthService } from "../src/auth/auth.service";
import { clearFailedLoginAuditLimits } from "../src/auth/auth-audit";
import { AuditQueryService } from "../src/reports/audit.service";
import { PrismaService } from "../src/prisma/prisma.service";

process.env.DATABASE_URL = "postgresql://faizanshahid@localhost:5432/election_command_audit_auth";

const results: string[] = [];
function record(name: string, ok: boolean, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`;
  results.push(line);
  console.log(line);
}

async function main() {
  const prisma = new PrismaService();
  const audit = new AuditQueryService(prisma);
  const stamp = Date.now().toString().slice(-8);
  const password = `PhaseC-${stamp}-Secret`;
  const orgIds: string[] = [];
  const userIds: string[] = [];
  const electionIds: string[] = [];
  let typeId = "";

  try {
    const orgA = await prisma.organization.create({ data: { code: `CA${stamp}`, name: `Phase C Party ${stamp}`, status: "ACTIVE", isSynthetic: false } });
    const orgB = await prisma.organization.create({ data: { code: `CB${stamp}`, name: `Phase C Other ${stamp}`, status: "ACTIVE", isSynthetic: false } });
    orgIds.push(orgA.id, orgB.id);
    const hash = await argon2.hash(password);
    const makeUser = async (name: string, role: UserRole, organizationId: string | null) => {
      const user = await prisma.user.create({
        data: {
          email: `${name.replace(/\s+/g, "-").toLowerCase()}-${stamp}@example.com`,
          fullName: name,
          passwordHash: hash,
          role,
          status: "ACTIVE",
          organizationId,
        },
      });
      userIds.push(user.id);
      return user;
    };
    const superAdmin = await makeUser("Phase Super", UserRole.SUPER_ADMIN, null);
    const partyAdmin = await makeUser("Phase Party", UserRole.PARTY_ADMIN, orgA.id);
    const otherAdmin = await makeUser("Phase Other", UserRole.PARTY_ADMIN, orgB.id);
    const outside = await makeUser("Outside Actor", UserRole.PARTY_ADMIN, orgA.id);
    const pageActor = await makeUser("Page Actor", UserRole.PARTY_ADMIN, orgA.id);
    const formulaUser = await makeUser("=Danger", UserRole.PARTY_ADMIN, orgA.id);
    const superView = { id: superAdmin.id, role: UserRole.SUPER_ADMIN, organizationId: null, fullName: superAdmin.fullName };
    const partyView = { id: partyAdmin.id, role: UserRole.PARTY_ADMIN, organizationId: orgA.id, fullName: partyAdmin.fullName };
    const otherView = { id: otherAdmin.id, role: UserRole.PARTY_ADMIN, organizationId: orgB.id, fullName: otherAdmin.fullName };

    await prisma.auditLog.createMany({
      data: [
        { userId: pageActor.id, organizationId: orgA.id, action: "STATION_CREATED", entityType: "PollingStation", entityId: pageActor.id },
        { userId: outside.id, organizationId: orgA.id, action: "STATION_UPDATED", entityType: "PollingStation", entityId: outside.id },
      ],
    });
    const page = await audit.list(superView, { action: "STATION_CREATED", take: "1" });
    const actors = await audit.actors(superView, { q: "Actor" });
    const actorIds = new Set(actors.actors.map((person) => person.id));
    record("Actor filter includes an actor outside the current page", actorIds.has(outside.id) && actorIds.has(pageActor.id) && page.rows.length === 1);

    const preserved = await prisma.auditLog.create({
      data: {
        userId: null,
        organizationId: orgA.id,
        action: "SIGNED_OUT",
        entityType: "Authentication",
        entityId: superAdmin.id,
        metadata: { actorName: `Former Phase ${stamp}`, actorRole: "POLLING_AGENT", outcome: "signed_out" },
      },
    });
    await prisma.auditLog.create({
      data: { userId: null, organizationId: orgA.id, action: "SIGNED_OUT", entityType: "Authentication", entityId: superAdmin.id, metadata: { outcome: "signed_out" } },
    });
    const preservedActors = await audit.actors(superView, { q: `Former Phase ${stamp}` });
    const preservedOption = preservedActors.actors.find((person) => person.preserved);
    const preservedRows = preservedOption ? await audit.list(superView, { actor: preservedOption.id, take: "10" }) : { rows: [] };
    record("Preserved actor identity can be selected", Boolean(preservedOption) && preservedRows.rows.some((row) => row.id === preserved.id) && preservedRows.rows.every((row) => row.actorName === `Former Phase ${stamp}`));

    await prisma.auditLog.create({
      data: { userId: superAdmin.id, organizationId: null, action: "ELECTION_CREATED", entityType: "Election", entityId: superAdmin.id, metadata: { actorRole: "SUPER_ADMIN" } },
    });
    const partyRows = await audit.list(superView, { party: orgA.id, action: "STATION_CREATED", take: "10" });
    const systemRows = await audit.list(superView, { party: "none", action: "ELECTION_CREATED", take: "10" });
    const otherParty = await audit.list(partyView, { party: "none", action: "ELECTION_CREATED", take: "10" });
    record("Party filter returns that party's records", partyRows.rows.length === 1 && partyRows.rows[0].organizationId === orgA.id);
    record("System activities are the records without a party", systemRows.rows.length >= 1 && systemRows.rows.every((row) => !row.organizationId));
    record("Party filter cannot widen another party's scope", otherParty.rows.length === 0);

    const type = await prisma.electionTypeCatalog.create({ data: { name: `Phase Type ${stamp}`, code: `PT${stamp}` } });
    typeId = type.id;
    const election = await prisma.election.create({
      data: { title: `Phase Election ${stamp}`, code: `PE${stamp}`, date: new Date("2026-12-14"), status: "POLLING_ACTIVE", isSynthetic: false },
    });
    electionIds.push(election.id);
    await prisma.electionTypeSelection.create({ data: { electionId: election.id, electionTypeId: type.id } });
    const seat = await prisma.constituency.create({
      data: {
        electionId: election.id,
        code: `PC-${stamp}`,
        name: `Phase Seat ${stamp}`,
        province: "Punjab",
        district: "Lahore",
        registeredVoters: 100,
        electionTypeId: type.id,
        isSynthetic: false,
      },
    });
    const station = await prisma.pollingStation.create({
      data: { constituencyId: seat.id, stationNumber: `PS${stamp}`, name: `Phase Station ${stamp}`, province: "Punjab", district: "Lahore", area: "Block", fullAddress: "Phase Road", registeredVoters: 50 },
    });
    await prisma.auditLog.createMany({
      data: [
        { userId: partyAdmin.id, organizationId: orgA.id, action: "ELECTION_CREATED", entityType: "Election", entityId: election.id },
        { userId: partyAdmin.id, organizationId: orgA.id, action: "CONSTITUENCY_CREATED", entityType: "Constituency", entityId: seat.id },
        { userId: partyAdmin.id, organizationId: orgA.id, action: "STATION_CREATED", entityType: "PollingStation", entityId: station.id },
        { userId: otherAdmin.id, organizationId: orgB.id, action: "ELECTION_CREATED", entityType: "Election", entityId: election.id },
      ],
    });
    const byElection = await audit.list(superView, { q: `Phase Election ${stamp}`, take: "20" });
    const bySeat = await audit.list(superView, { q: `PC-${stamp}`, take: "20" });
    const byStation = await audit.list(superView, { q: `Phase Station ${stamp}`, take: "20" });
    const byActor = await audit.list(superView, { q: "Outside Actor", take: "20" });
    const byParty = await audit.list(superView, { q: `Phase C Party ${stamp}`, take: "20" });
    const hidden = await audit.list(partyView, { q: `Phase Election ${stamp}`, take: "20" });
    record("Search finds an election name", byElection.rows.some((row) => row.entityId === election.id));
    record("Search finds a constituency code", bySeat.rows.some((row) => row.entityId === seat.id));
    record("Search finds a polling station name", byStation.rows.some((row) => row.entityId === station.id));
    record("Search finds an actor and a party", byActor.rows.some((row) => row.user?.id === outside.id) && byParty.rows.some((row) => row.organizationId === orgA.id));
    record("Search stays inside party authorization", hidden.rows.every((row) => row.organizationId === orgA.id) && hidden.rows.some((row) => row.entityId === election.id));

    const boundary = new Date("2026-12-13T19:30:00.000Z");
    const dated = await prisma.auditLog.create({
      data: {
        userId: superAdmin.id,
        organizationId: orgA.id,
        action: "PHASEC_DATE",
        entityType: "Election",
        entityId: election.id,
        createdAt: boundary,
      },
    });
    const onDay = await audit.list(superView, { action: "PHASEC_DATE", from: "2026-12-14", to: "2026-12-14", take: "10" });
    const previousDay = await audit.list(superView, { action: "PHASEC_DATE", from: "2026-12-13", to: "2026-12-13", take: "10" });
    let dateRejected = false;
    try {
      await audit.list(superView, { from: "2026-12-15", to: "2026-12-14" });
    } catch (error) {
      dateRejected = error instanceof BadRequestException;
    }
    record("Karachi date range includes the full selected day", onDay.rows.some((row) => row.id === dated.id) && previousDay.rows.every((row) => row.id !== dated.id));
    record("An end date before the start date is rejected", dateRejected);

    const marker = `PhaseCExport${stamp}`;
    await prisma.auditLog.createMany({
      data: Array.from({ length: 201 }, () => ({
        userId: formulaUser.id,
        organizationId: orgA.id,
        action: "STATION_UPDATED",
        entityType: "PollingStation",
        entityId: station.id,
        metadata: { stationName: marker },
      })),
    });
    let csv = "";
    const exported = await audit.exportCsv(superView, { q: marker }, { start() {}, write(chunk) { csv += chunk; } }, { ip: "203.0.113.10", userAgent: "phase-c" });
    const lines = csv.trim().split(/\n/).filter(Boolean);
    let otherCsv = "";
    const otherExported = await audit.exportCsv(otherView, { q: marker }, { start() {}, write(chunk) { otherCsv += chunk; } }, { ip: "203.0.113.11", userAgent: "phase-c" });
    const exportRow = await prisma.auditLog.findFirst({ where: { action: "AUDIT_LOG_EXPORTED", userId: superAdmin.id }, orderBy: { createdAt: "desc" } });
    const exportMeta = JSON.stringify(exportRow?.metadata || {});
    record("CSV export includes every matching record past the page limit", exported === 201 && lines.length === 202);
    record("CSV uses the table fields, PKT, and blocks formula injection", csv.includes("Performed by") && csv.includes("PKT") && csv.includes("'=Danger") && !csv.includes("passwordHash"));
    record("CSV export records the actor, filters, and count", exportMeta.includes(marker) && exportMeta.includes("201") && exportRow?.userId === superAdmin.id);
    record("CSV export excludes sensitive metadata and other parties", !exportMeta.toLowerCase().includes("password") && !exportMeta.toLowerCase().includes("token") && otherExported === 0 && otherCsv.split("\n").filter(Boolean).length === 1);

    clearFailedLoginAuditLimits();
    const auth = new AuthService(
      prisma,
      new JwtService(),
      { get: () => "15m", getOrThrow: () => "phase-c-test-secret-phase-c-test-secret" } as never,
      { disconnectUser() {} } as never,
      {} as never,
    );
    const session = await auth.login({ emailOrPhone: superAdmin.email, password }, { ip: "203.0.113.20", userAgent: "phase-c" });
    if (!("accessToken" in session)) throw new Error("Sign-in did not create a session.");
    const signedIn = await prisma.auditLog.findFirst({ where: { action: "SIGNED_IN", userId: superAdmin.id }, orderBy: { createdAt: "desc" } });
    const unknownEmail = `missing-${stamp}@example.com`;
    let unknownRejected = false;
    try {
      await auth.login({ emailOrPhone: unknownEmail, password }, { ip: "203.0.113.21", userAgent: "phase-c" });
    } catch (error) {
      unknownRejected = error instanceof UnauthorizedException;
    }
    const unknownRow = await prisma.auditLog.findFirst({ where: { action: "SIGN_IN_FAILED", userId: null, metadata: { path: ["actorName"], equals: unknownEmail } } });
    let knownRejected = false;
    try {
      await auth.login({ emailOrPhone: superAdmin.email, password: `${password}-wrong` }, { ip: "203.0.113.22", userAgent: "phase-c" });
    } catch (error) {
      knownRejected = error instanceof UnauthorizedException;
    }
    const knownFail = await prisma.auditLog.findFirst({ where: { action: "SIGN_IN_FAILED", userId: superAdmin.id }, orderBy: { createdAt: "desc" } });
    clearFailedLoginAuditLimits();
    const before = await prisma.auditLog.count({ where: { action: "SIGN_IN_FAILED", userId: formulaUser.id } });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await auth.login({ emailOrPhone: formulaUser.email, password: `${password}-wrong` }, { ip: "203.0.113.30", userAgent: "phase-c" }).catch(() => undefined);
    }
    const after = await prisma.auditLog.count({ where: { action: "SIGN_IN_FAILED", userId: formulaUser.id } });
    await auth.logoutRequest(`Bearer ${session.accessToken}`, undefined, { ip: "203.0.113.20", userAgent: "phase-c" });
    const signedOut = await prisma.auditLog.findFirst({ where: { action: "SIGNED_OUT", userId: superAdmin.id }, orderBy: { createdAt: "desc" } });
    const signedInMeta = JSON.stringify(signedIn?.metadata || {});
    const knownMeta = JSON.stringify(knownFail?.metadata || {});
    record("Successful sign-in is recorded with the actor and role", signedIn?.userId === superAdmin.id && signedInMeta.includes("SUPER_ADMIN") && signedInMeta.includes("signed_in") && !signedInMeta.includes(password));
    record("Unknown sign-in failure is not attributed to a user", unknownRejected && unknownRow?.userId == null && !JSON.stringify(unknownRow?.metadata || {}).includes(password));
    record("Known sign-in failure stays on that account without secrets", knownRejected && knownFail?.userId === superAdmin.id && !knownMeta.includes(password) && !knownMeta.toLowerCase().includes("token"));
    record("Repeated sign-in failures stop creating audit rows", after - before === 5);
    record("Explicit logout is recorded", signedOut?.userId === superAdmin.id && signedOut?.action === "SIGNED_OUT");
  } finally {
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds.length ? userIds : ["__none__"] } }, { organizationId: { in: orgIds.length ? orgIds : ["__none__"] } }] } });
    await prisma.auditLog.deleteMany({ where: { metadata: { path: ["actorName"], string_contains: stamp } } });
    await prisma.pollingStation.deleteMany({ where: { stationNumber: `PS${stamp}` } });
    await prisma.constituency.deleteMany({ where: { code: `PC-${stamp}` } });
    if (electionIds.length) {
      await prisma.electionTypeSelection.deleteMany({ where: { electionId: { in: electionIds } } });
      await prisma.election.deleteMany({ where: { id: { in: electionIds } } });
    }
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (orgIds.length) await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    if (typeId) await prisma.electionTypeCatalog.deleteMany({ where: { id: typeId } });
    await prisma.$disconnect();
  }

  if (results.some((line) => line.startsWith("FAIL"))) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

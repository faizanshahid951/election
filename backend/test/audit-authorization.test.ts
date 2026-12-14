import { NotFoundException } from "@nestjs/common";
import { Prisma, UserRole } from "@prisma/client";
import { AuditQueryService } from "../src/reports/audit.service";
import { PrismaService } from "../src/prisma/prisma.service";

process.env.DATABASE_URL = "postgresql://faizanshahid@localhost:5432/election_command_audit_auth";

const results: string[] = [];
function record(name: string, ok: boolean, detail = "") {
  const line = `${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`;
  results.push(line);
  console.log(line);
}

function actions(rows: { action: string }[]) {
  return new Set(rows.map((row) => row.action));
}

async function main() {
  const prisma = new PrismaService();
  const audit = new AuditQueryService(prisma);
  const stamp = Date.now().toString().slice(-8);
  const createdAuditIds: string[] = [];
  let orgAId = "";
  let orgBId = "";
  let typeId = "";
  let realElectionId = "";
  let syntheticElectionId = "";
  let userIds: string[] = [];

  try {
    const orgA = await prisma.organization.create({
      data: { code: `AA${stamp}`, name: `Audit Party A ${stamp}`, status: "ACTIVE", isSynthetic: false },
    });
    const orgB = await prisma.organization.create({
      data: { code: `AB${stamp}`, name: `Audit Party B ${stamp}`, status: "ACTIVE", isSynthetic: false },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;
    const type = await prisma.electionTypeCatalog.create({
      data: { name: `Audit Assembly ${stamp}`, code: `AA${stamp}` },
    });
    typeId = type.id;
    const realElection = await prisma.election.create({
      data: { title: `Audit Real ${stamp}`, code: `AR${stamp}`, date: new Date("2026-02-08"), status: "POLLING_ACTIVE", isSynthetic: false },
    });
    const syntheticElection = await prisma.election.create({
      data: { title: `Audit Synthetic ${stamp}`, code: `AS${stamp}`, date: new Date("2026-02-08"), status: "POLLING_ACTIVE", isSynthetic: true },
    });
    realElectionId = realElection.id;
    syntheticElectionId = syntheticElection.id;
    await prisma.electionTypeSelection.createMany({
      data: [
        { electionId: realElection.id, electionTypeId: type.id },
        { electionId: syntheticElection.id, electionTypeId: type.id },
      ],
    });
    const seat = async (electionId: string, code: string) =>
      prisma.constituency.create({
        data: {
          electionId,
          code,
          name: code,
          province: "Punjab",
          district: "Lahore",
          registeredVoters: 100,
          electionTypeId: type.id,
          isSynthetic: electionId === syntheticElection.id,
        },
      });
    const seatA = await seat(realElection.id, `NA-A${stamp}`);
    const seatB = await seat(realElection.id, `NA-B${stamp}`);
    const contestA = await prisma.electionContest.create({ data: { constituencyId: seatA.id, contestTitle: `Contest A ${stamp}` } });
    const contestB = await prisma.electionContest.create({ data: { constituencyId: seatB.id, contestTitle: `Contest B ${stamp}` } });
    const station = await prisma.pollingStation.create({
      data: {
        constituencyId: seatA.id,
        stationNumber: `S${stamp}`,
        name: "Audit Station",
        province: "Punjab",
        district: "Lahore",
        area: "Block",
        fullAddress: "Audit Road",
        registeredVoters: 50,
      },
    });
    const passwordHash = "not-used";
    const superAdmin = await prisma.user.create({
      data: { email: `audit_sa_${stamp}@example.test`, fullName: "Audit Super", role: UserRole.SUPER_ADMIN, status: "ACTIVE", passwordHash },
    });
    const partyAdmin = await prisma.user.create({
      data: { email: `audit_pa_${stamp}@example.test`, fullName: "Audit Party", role: UserRole.PARTY_ADMIN, status: "ACTIVE", passwordHash, organizationId: orgA.id },
    });
    const otherParty = await prisma.user.create({
      data: { email: `audit_pb_${stamp}@example.test`, fullName: "Audit Other", role: UserRole.PARTY_ADMIN, status: "ACTIVE", passwordHash, organizationId: orgB.id },
    });
    const candidateUser = await prisma.user.create({
      data: { email: `audit_ca_${stamp}@example.test`, fullName: "Audit Candidate", role: UserRole.CANDIDATE, status: "ACTIVE", passwordHash, organizationId: orgA.id },
    });
    const agentUser = await prisma.user.create({
      data: { email: `audit_ag_${stamp}@example.test`, fullName: "Audit Agent", role: UserRole.POLLING_AGENT, status: "ACTIVE", passwordHash, organizationId: orgA.id },
    });
    userIds = [superAdmin.id, partyAdmin.id, otherParty.id, candidateUser.id, agentUser.id];
    const profile = await prisma.candidateProfile.create({
      data: { userId: candidateUser.id, organizationId: orgA.id, assignedContestId: contestA.id },
    });
    await prisma.candidateContestRegistration.create({
      data: { candidateProfileId: profile.id, contestId: contestA.id },
    });
    const assignment = await prisma.pollingAgentAssignment.create({
      data: {
        organizationId: orgA.id,
        userId: agentUser.id,
        pollingStationId: station.id,
        contestId: contestA.id,
        assignedByUserId: candidateUser.id,
        status: "ACTIVE",
      },
    });
    const log = async (action: string, userId: string, entityType: string, entityId: string, metadata?: Prisma.InputJsonValue) => {
      const row = await prisma.auditLog.create({
        data: { userId, organizationId: orgA.id, action, entityType, entityId, ...(metadata === undefined ? {} : { metadata }) },
      });
      createdAuditIds.push(row.id);
      return row;
    };
    const visible = await log("VISIBLE_CONTEST", agentUser.id, "ResultSubmission", "visible-submission", { contestId: contestA.id });
    const hiddenContest = await log("HIDDEN_CONTEST", agentUser.id, "ResultSubmission", "hidden-submission", { contestId: contestB.id });
    const hiddenAccount = await log("HIDDEN_AGENT_ACCOUNT", agentUser.id, "User", agentUser.id, { event: "account" });
    const ownAccount = await log("OWN_ACCOUNT", candidateUser.id, "User", candidateUser.id, { event: "password" });
    const ownOther = await log("OWN_OTHER_CONTEST", candidateUser.id, "User", candidateUser.id, { contestId: contestB.id });
    const assignmentEvent = await log("VISIBLE_ASSIGNMENT", agentUser.id, "PollingAgentAssignment", assignment.id, { event: "assignment" });
    const synthetic = await log("SYNTHETIC_ELECTION", superAdmin.id, "Election", syntheticElection.id, { title: "synthetic" });
    const real = await log("REAL_ELECTION", superAdmin.id, "Election", realElection.id, { title: "real" });

    const candidate = { id: candidateUser.id, role: UserRole.CANDIDATE, organizationId: orgA.id };
    const candidateRows = await audit.list(candidate, { take: "50" });
    const seen = actions(candidateRows.rows);
    record("Candidate sees an authorized contest event", seen.has("VISIBLE_CONTEST"));
    record("Candidate sees an assignment tied to an authorized contest", seen.has("VISIBLE_ASSIGNMENT"));
    record("Candidate sees their own account event", seen.has("OWN_ACCOUNT"));
    record("Candidate does not see another contest through a shared agent", !seen.has("HIDDEN_CONTEST") && !seen.has(hiddenContest.action));
    record("Candidate does not see the agent's unrelated account event", !seen.has("HIDDEN_AGENT_ACCOUNT"));
    record("Candidate does not see their own event for an unregistered contest", !seen.has("OWN_OTHER_CONTEST"));

    let hiddenById = false;
    try {
      await audit.one(candidate, hiddenContest.id);
    } catch (error) {
      hiddenById = error instanceof NotFoundException;
    }
    record("Candidate cannot open another contest event by id", hiddenById);

    let visibleById = false;
    try {
      const row = await audit.one(candidate, visible.id);
      visibleById = row.action === "VISIBLE_CONTEST";
    } catch {
      visibleById = false;
    }
    record("Candidate can open an authorized contest event by id", visibleById);

    let outsideRejected = false;
    try {
      await audit.list(candidate, { contestId: contestB.id, take: "20" });
    } catch (error) {
      outsideRejected = error instanceof NotFoundException;
    }
    record("An unregistered contest query is rejected", outsideRejected);

    const partyRows = actions((await audit.list({ id: partyAdmin.id, role: UserRole.PARTY_ADMIN, organizationId: orgA.id }, { take: "50" })).rows);
    record(
      "Party Admin still sees their party's events",
      partyRows.has("VISIBLE_CONTEST") && partyRows.has("HIDDEN_CONTEST") && partyRows.has("OWN_ACCOUNT"),
    );
    const otherRows = actions((await audit.list({ id: otherParty.id, role: UserRole.PARTY_ADMIN, organizationId: orgB.id }, { take: "50" })).rows);
    record("Another party does not see these events", !otherRows.has("VISIBLE_CONTEST") && !otherRows.has("HIDDEN_CONTEST"));

    const agentRows = actions((await audit.list({ id: agentUser.id, role: UserRole.POLLING_AGENT, organizationId: orgA.id }, { take: "50" })).rows);
    record(
      "Polling Agent still sees only their own events",
      agentRows.has("VISIBLE_CONTEST") && agentRows.has("HIDDEN_CONTEST") && agentRows.has("HIDDEN_AGENT_ACCOUNT") && !agentRows.has("OWN_ACCOUNT"),
    );

    const superRows = await audit.list({ id: superAdmin.id, role: UserRole.SUPER_ADMIN, organizationId: null }, { take: "50" });
    const superActions = actions(superRows.rows);
    const syntheticRow = superRows.rows.find((row) => row.id === synthetic.id);
    const realRow = superRows.rows.find((row) => row.id === real.id);
    record("Super Admin still sees the recorded events", superActions.has("VISIBLE_CONTEST") && superActions.has("SYNTHETIC_ELECTION") && superActions.has("REAL_ELECTION"));
    record(
      "Simulated elections stay distinct from actual elections",
      syntheticRow?.simulated === true && realRow?.simulated === false,
      `synthetic=${syntheticRow?.simulated} real=${realRow?.simulated}`,
    );
    record("Assignment event id is retained", assignmentEvent.id.length > 0 && ownAccount.id !== ownOther.id && hiddenAccount.id !== visible.id);
  } finally {
    if (createdAuditIds.length) await prisma.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } });
    await prisma.pollingAgentAssignment.deleteMany({ where: { organizationId: orgAId || "__none__" } });
    await prisma.candidateContestRegistration.deleteMany({ where: { candidateProfile: { organizationId: orgAId || "__none__" } } });
    await prisma.candidateProfile.deleteMany({ where: { organizationId: orgAId || "__none__" } });
    await prisma.pollingStation.deleteMany({ where: { stationNumber: { startsWith: "S" }, name: "Audit Station", constituency: { electionId: { in: [realElectionId, syntheticElectionId].filter(Boolean) } } } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    if (realElectionId || syntheticElectionId) {
      await prisma.election.deleteMany({ where: { id: { in: [realElectionId, syntheticElectionId].filter(Boolean) } } });
    }
    if (orgAId || orgBId) await prisma.organization.deleteMany({ where: { id: { in: [orgAId, orgBId].filter(Boolean) } } });
    if (typeId) await prisma.electionTypeCatalog.deleteMany({ where: { id: typeId } });
    await prisma.$disconnect();
  }

  if (results.some((line) => line.startsWith("FAIL"))) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

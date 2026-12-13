import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const backend = path.join(root, "backend");
const require = createRequire(path.join(backend, "package.json"));
const { PrismaClient, Prisma } = require("@prisma/client");
const argon2 = require("argon2");
const { allocateUsername } = await import(pathToFileURL(path.join(backend, "src/auth/username.ts")).href);
const { isStrongPassword } = await import(pathToFileURL(path.join(backend, "src/auth/temp-password.ts")).href);

const prisma = new PrismaClient();
const ELECTION_ID = "fcc71d9f-a391-4449-9315-7d602eeb8374";
const PTI_ID = "f2dac0dd-7aa3-4528-99e5-307fb4cd68af";
const ADMIN_EMAIL = "faizanrana951+adminimran2000@gmail.com";
const PASSWORD = "Election@2024#Local";
const CSV_PATH = path.join(root, "reference/GE-2024/GE-2024-Polling-Agents.csv");

const POOLS = {
  Punjab: names(
    ["Aamir", "Adeel", "Ayesha", "Bashir", "Danish", "Farzana", "Hamza", "Hina", "Irfan", "Javed"],
    ["Awan", "Bajwa", "Bhatti", "Butt", "Cheema"],
  ),
  Sindh: names(
    ["Anwar", "Dino", "Faiz", "Illahi", "Karim", "Lal", "Manzoor", "Nawaz", "Shazia", "Shafiq"],
    ["Abro", "Chandio", "Gabol", "Jamali", "Jatoi"],
  ),
  "Khyber Pakhtunkhwa": names(
    ["Bacha", "Dawood", "Farid", "Gul", "Hakim", "Inayat", "Jan", "Mahmood", "Nasir", "Saif"],
    ["Afridi", "Bangash", "Khattak", "Swati", "Yousafzai"],
  ),
  Balochistan: names(
    ["Akbar", "Bari", "Baz", "Dad", "Dur", "Essa", "Habib", "Juma", "Mehrab", "Musa"],
    ["Achakzai", "Barech", "Kakar", "Mengal", "Rind"],
  ),
};

function names(given, family) {
  return given.flatMap((first) => family.map((last) => `${first} ${last}`));
}

function emailFor(fullName) {
  return `${fullName.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "")}@example.com`;
}

function csvCell(value) {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function fail(message) {
  throw new Error(message);
}

async function footprint() {
  const [users, assignments, invitations, requests, results, evidence, ballots, stations, seats2022] = await Promise.all([
    prisma.user.findMany({ select: { id: true, email: true, updatedAt: true } }),
    prisma.pollingAgentAssignment.count(),
    prisma.pollingAgentInvitation.count(),
    prisma.agentRegistrationRequest.count(),
    prisma.resultSubmission.count(),
    prisma.resultEvidence.count(),
    prisma.contestCandidate.count(),
    prisma.pollingStation.count(),
    prisma.constituency.count({ where: { election: { code: { startsWith: "EL-2022" } } } }),
  ]);
  return { users, assignments, invitations, requests, results, evidence, ballots, stations, seats2022 };
}

async function loadSeats() {
  const admin = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
    select: { id: true, role: true, status: true, organizationId: true },
  });
  const partyAdmins = await prisma.user.count({
    where: { organizationId: PTI_ID, role: "PARTY_ADMIN", status: "ACTIVE" },
  });
  if (partyAdmins !== 1 || !admin || admin.role !== "PARTY_ADMIN" || admin.status !== "ACTIVE" || admin.organizationId !== PTI_ID) {
    fail("GE-2024 does not have exactly one active PTI Party Admin.");
  }
  const candidates = await prisma.user.count({
    where: { organizationId: PTI_ID, role: "CANDIDATE", status: "ACTIVE" },
  });
  if (candidates !== 17) fail(`Expected 17 active PTI candidates, found ${candidates}.`);
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: ELECTION_ID } },
    include: {
      constituency: true,
      contestRegistrations: {
        where: { candidateProfile: { organizationId: PTI_ID } },
        include: { candidateProfile: { include: { user: true } } },
      },
    },
  });
  if (contests.length !== 20) fail(`Expected 20 constituencies, found ${contests.length}.`);
  const stations = await prisma.pollingStation.findMany({
    where: { constituency: { electionId: ELECTION_ID } },
    orderBy: [{ constituencyId: "asc" }, { stationNumber: "asc" }],
  });
  if (stations.length !== 200) fail(`Expected 200 polling stations, found ${stations.length}.`);
  const rosters = await prisma.contestantRoster.findMany({
    where: { organizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } } },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  if (rosters.length !== 20 || rosters.some((roster) => roster.status !== "PUBLISHED" || roster.versions[0]?.contestantCount !== 5)) {
    fail("Expected 20 published ballot lists with five contestants.");
  }
  const byConstituency = new Map();
  for (const station of stations) {
    const list = byConstituency.get(station.constituencyId) || [];
    list.push(station);
    byConstituency.set(station.constituencyId, list);
  }
  const seats = contests
    .map((contest) => {
      const registration = contest.contestRegistrations;
      if (registration.length !== 1) fail(`${contest.constituency.code} does not have exactly one PTI candidate.`);
      const candidate = registration[0].candidateProfile.user;
      if (candidate.role !== "CANDIDATE" || candidate.status !== "ACTIVE" || candidate.organizationId !== PTI_ID) {
        fail(`${contest.constituency.code} candidate is not an active PTI account.`);
      }
      const seatStations = (byConstituency.get(contest.constituencyId) || []).sort((a, b) => a.stationNumber - b.stationNumber);
      if (seatStations.length !== 10) fail(`${contest.constituency.code} does not have 10 polling stations.`);
      const roster = rosters.find((row) => row.contestId === contest.id);
      return { contest, candidate, stations: seatStations, roster };
    })
    .sort((a, b) => a.contest.constituency.code.localeCompare(b.contest.constituency.code));
  return { admin, seats };
}

function planAgents(seats) {
  const used = new Set();
  const cursor = new Map();
  const plan = [];
  for (const seat of seats) {
    const province = seat.contest.constituency.province;
    const pool = POOLS[province];
    if (!pool) fail(`No agent names were prepared for ${province}.`);
    const start = cursor.get(province) || 0;
    const chosen = pool.slice(start, start + 10);
    if (chosen.length !== 10) fail(`Not enough ${province} agent names.`);
    cursor.set(province, start + 10);
    chosen.forEach((fullName, index) => {
      const key = fullName.toLocaleLowerCase();
      if (used.has(key) || fullName === seat.candidate.fullName) fail(`Agent name is not unique: ${fullName}.`);
      used.add(key);
      const station = index < 9 ? seat.stations[index] : null;
      plan.push({
        fullName,
        email: emailFor(fullName),
        contestId: seat.contest.id,
        constituencyId: seat.contest.constituencyId,
        code: seat.contest.constituency.code,
        constituencyName: seat.contest.constituency.name,
        candidateId: seat.candidate.id,
        candidateName: seat.candidate.fullName,
        station,
        assigned: Boolean(station),
      });
    });
  }
  if (plan.length !== 200 || new Set(plan.map((row) => row.email)).size !== 200) fail("Agent plan is not 200 unique accounts.");
  if (plan.filter((row) => row.assigned).length !== 180) fail("Agent plan is not 180 assignments.");
  return plan;
}

async function insertAgents(plan, passwordHash) {
  await prisma.$transaction(
    async (tx) => {
      for (const agent of plan) {
        const username = await allocateUsername(tx, agent.fullName, "agent");
        const user = await tx.user.create({
          data: {
            email: agent.email,
            username,
            fullName: agent.fullName,
            passwordHash,
            role: "POLLING_AGENT",
            status: "ACTIVE",
            organizationId: PTI_ID,
          },
        });
        const request = await tx.agentRegistrationRequest.create({
          data: {
            organizationId: PTI_ID,
            contestId: agent.contestId,
            fullName: agent.fullName,
            email: agent.email,
            passwordHash,
            status: "APPROVED",
            reviewedByUserId: agent.candidateId,
            createdUserId: user.id,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: agent.candidateId,
            organizationId: PTI_ID,
            action: "POLLING_AGENT_ACCOUNT_CREATED",
            entityType: "User",
            entityId: user.id,
            metadata: {
              username,
              contestId: agent.contestId,
              status: "ACTIVE",
              invitationSent: false,
              simulation: true,
            },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: agent.candidateId,
            organizationId: PTI_ID,
            action: "AGENT_REQUEST_APPROVED",
            entityType: "AgentRegistrationRequest",
            entityId: request.id,
            metadata: {
              userId: user.id,
              contestId: agent.contestId,
              invitationSent: false,
              simulation: true,
            },
          },
        });
        if (!agent.station) continue;
        const assignment = await tx.pollingAgentAssignment.create({
          data: {
            organizationId: PTI_ID,
            userId: user.id,
            pollingStationId: agent.station.id,
            contestId: agent.contestId,
            assignedByUserId: agent.candidateId,
            isPrimary: true,
            status: "ACTIVE",
          },
        });
        await tx.auditLog.create({
          data: {
            userId: agent.candidateId,
            organizationId: PTI_ID,
            action: "POLLING_AGENT_ASSIGNED",
            entityType: "PollingAgentAssignment",
            entityId: assignment.id,
            metadata: {
              agentUserId: user.id,
              pollingStationId: agent.station.id,
              contestId: agent.contestId,
              simulation: true,
            },
          },
        });
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 180000 },
  );
}

function writeCsv(rows) {
  const header = ["Agent Name", "Username", "Email", "Candidate", "Constituency", "Polling Station Number", "Polling Station Name", "Assignment Status"];
  const lines = [header, ...rows.map((row) => [
    row.fullName,
    row.username,
    row.email,
    row.candidateName,
    `${row.code} ${row.constituencyName}`,
    row.stationNumber ?? "",
    row.stationName ?? "",
    row.assigned ? "Assigned" : "Unassigned",
  ])].map((line) => line.map(csvCell).join(","));
  fs.writeFileSync(CSV_PATH, `${lines.join("\n")}\n`);
}

async function validate(plan, before) {
  const emails = plan.map((row) => row.email);
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    include: {
      agentAssignments: { include: { pollingStation: true, contest: { include: { constituency: true } } } },
    },
  });
  const requests = await prisma.agentRegistrationRequest.findMany({
    where: { email: { in: emails }, organizationId: PTI_ID },
  });
  const audits = await prisma.auditLog.groupBy({
    by: ["action"],
    where: {
      organizationId: PTI_ID,
      action: { in: ["POLLING_AGENT_ACCOUNT_CREATED", "AGENT_REQUEST_APPROVED", "POLLING_AGENT_ASSIGNED"] },
      metadata: { path: ["simulation"], equals: true },
    },
    _count: true,
  });
  const byEmail = new Map(users.map((user) => [user.email, user]));
  const requestByEmail = new Map(requests.map((request) => [request.email, request]));
  const problems = [];
  const reportRows = [];
  const perSeat = new Map();
  if (users.length !== 200) problems.push(`accounts ${users.length}`);
  if (!(await argon2.verify(users[0]?.passwordHash || "", PASSWORD))) problems.push("password hash");
  if (new Set(users.map((user) => user.passwordHash)).size !== 1) problems.push("password hashes differ");
  for (const agent of plan) {
    const user = byEmail.get(agent.email);
    const request = requestByEmail.get(agent.email);
    const seat = perSeat.get(agent.code) || { assignedStations: 0, unassignedAgents: 0, stations: new Set() };
    if (!user || user.role !== "POLLING_AGENT" || user.status !== "ACTIVE" || user.organizationId !== PTI_ID) {
      problems.push(`account ${agent.email}`);
      continue;
    }
    if (!user.username || user.username !== emailFor(agent.fullName).replace("@example.com", "")) problems.push(`username ${agent.email}`);
    if (!request || request.status !== "APPROVED" || request.createdUserId !== user.id || request.reviewedByUserId !== agent.candidateId || request.contestId !== agent.contestId) {
      problems.push(`approval ${agent.email}`);
    }
    if (user.agentAssignments.length !== (agent.assigned ? 1 : 0)) problems.push(`assignment count ${agent.email}`);
    const assignment = user.agentAssignments[0];
    if (agent.assigned) {
      const linked = await prisma.stationContestLink.findUnique({
        where: { pollingStationId_contestId: { pollingStationId: assignment.pollingStationId, contestId: agent.contestId } },
      });
      const roster = await prisma.contestantRoster.findUnique({
        where: { organizationId_contestId: { organizationId: PTI_ID, contestId: agent.contestId } },
        include: { versions: { orderBy: { version: "desc" }, take: 1 } },
      });
      const snapshot = roster?.versions[0]?.snapshot;
      if (
        assignment.organizationId !== PTI_ID ||
        assignment.status !== "ACTIVE" ||
        assignment.assignedByUserId !== agent.candidateId ||
        assignment.contestId !== agent.contestId ||
        assignment.pollingStationId !== agent.station.id ||
        assignment.pollingStation.constituencyId !== agent.constituencyId ||
        !linked ||
        roster?.status !== "PUBLISHED" ||
        !Array.isArray(snapshot) ||
        snapshot.length !== 5
      ) {
        problems.push(`authorized ballot ${agent.email}`);
      }
      seat.assignedStations += 1;
      seat.stations.add(assignment.pollingStationId);
    } else if (assignment) {
      problems.push(`unassigned agent has a station ${agent.email}`);
    } else {
      seat.unassignedAgents += 1;
    }
    perSeat.set(agent.code, seat);
    reportRows.push({
      fullName: user.fullName,
      username: user.username,
      email: user.email,
      candidateName: agent.candidateName,
      code: agent.code,
      constituencyName: agent.constituencyName,
      stationNumber: assignment?.pollingStation.stationNumber ?? "",
      stationName: assignment?.pollingStation.name ?? "",
      assigned: Boolean(assignment),
    });
  }
  for (const [code, seat] of perSeat) {
    if (seat.assignedStations !== 9 || seat.unassignedAgents !== 1 || seat.stations.size !== 9) problems.push(`coverage ${code}`);
  }
  const stationDupes = await prisma.pollingAgentAssignment.groupBy({
    by: ["pollingStationId"],
    where: { organizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } }, status: "ACTIVE" },
    _count: true,
  });
  if (stationDupes.length !== 180 || stationDupes.some((row) => row._count !== 1)) problems.push("station uniqueness");
  const foreign = await prisma.pollingAgentAssignment.count({
    where: { contest: { constituency: { electionId: ELECTION_ID } }, organizationId: { not: PTI_ID } },
  });
  if (foreign) problems.push("cross-party assignments");
  const auditCounts = Object.fromEntries(audits.map((row) => [row.action, row._count]));
  if (auditCounts.POLLING_AGENT_ACCOUNT_CREATED !== 200 || auditCounts.AGENT_REQUEST_APPROVED !== 200 || auditCounts.POLLING_AGENT_ASSIGNED !== 180) {
    problems.push(`audits ${JSON.stringify(auditCounts)}`);
  }
  const setupTokens = await prisma.accountSetupToken.count({ where: { user: { email: { in: emails } } } });
  const welcome = await prisma.auditLog.count({
    where: { action: "POLLING_AGENT_WELCOME_EMAIL", entityId: { in: users.map((user) => user.id) } },
  });
  const invitations = await prisma.pollingAgentInvitation.count({ where: { emailOrPhone: { in: emails } } });
  if (setupTokens || welcome || invitations) problems.push("credentials were emailed");
  const after = await footprint();
  const beforeById = new Map(before.users.map((user) => [user.id, user.updatedAt.toISOString()]));
  for (const user of after.users) {
    if (beforeById.has(user.id) && beforeById.get(user.id) !== user.updatedAt.toISOString()) problems.push(`existing account changed ${user.email}`);
  }
  if (after.results !== before.results || after.evidence !== before.evidence || after.ballots !== before.ballots) problems.push("results or ballots changed");
  if (after.stations !== before.stations || after.seats2022 !== before.seats2022) problems.push("stations or historical constituencies changed");
  if (after.invitations !== before.invitations) problems.push("historical invitations changed");
  if (after.assignments !== before.assignments + 180) problems.push("assignment total");
  if (problems.length) fail(`Validation failed: ${[...new Set(problems)].join("; ")}.`);
  reportRows.sort((a, b) => a.code.localeCompare(b.code) || Number(a.stationNumber || 9999) - Number(b.stationNumber || 9999) || a.fullName.localeCompare(b.fullName));
  writeCsv(reportRows);
  return {
    accounts: users.length,
    active: users.filter((user) => user.status === "ACTIVE" && user.role === "POLLING_AGENT").length,
    assignedAgents: reportRows.filter((row) => row.assigned).length,
    unassignedAgents: reportRows.filter((row) => !row.assigned).length,
    assignedStations: stationDupes.length,
    unassignedStations: 200 - stationDupes.length,
    constituencies: perSeat.size,
    audits: auditCounts,
    csv: CSV_PATH,
  };
}

async function main() {
  if (!isStrongPassword(PASSWORD)) fail("The simulation password does not meet the password rule.");
  const before = await footprint();
  const { seats } = await loadSeats();
  const plan = planAgents(seats);
  const existing = await prisma.user.count({ where: { email: { in: plan.map((row) => row.email) } } });
  if (existing === 0) {
    const passwordHash = await argon2.hash(PASSWORD);
    await insertAgents(plan, passwordHash);
    console.log(JSON.stringify({ mode: "inserted", ...(await validate(plan, before)) }, null, 2));
    return;
  }
  if (existing !== 200) fail("GE-2024 polling agents are partially present. No additional rows were written.");
  console.log(JSON.stringify({ mode: "already-present", ...(await validate(plan, { ...before, assignments: before.assignments - 180 })) }, null, 2));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

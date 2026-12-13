import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const backend = path.join(root, "backend");
const require = createRequire(path.join(backend, "package.json"));
const { PrismaClient } = require("@prisma/client");
const argon2 = require("argon2");
const { allocateUsername } = await import(pathToFileURL(path.join(backend, "src/auth/username.ts")).href);
const { isStrongPassword } = await import(pathToFileURL(path.join(backend, "src/auth/temp-password.ts")).href);
const seats = await import(pathToFileURL(path.join(backend, "src/party/constituency-seat.ts")).href);
const { reservePartyConstituency, lockPartyConstituencies, partyConstituencyOccupant } = seats;

const PASSWORD = "Election@2024#Local";
const ADMIN_EMAIL = "faizanrana951+adminimran2000@gmail.com";

const CANDIDATES = [
  { name: "Riaz Ahmad Khan", email: "riaz.ahmad.khan@example.com", province: "Punjab", codes: ["PP-1", "PP-2"] },
  { name: "Farooq Ahmed", email: "farooq.ahmed@example.com", province: "Punjab", codes: ["NA-100"] },
  { name: "Shahid Mehmood", email: "shahid.mehmood@example.com", province: "Punjab", codes: ["NA-102"] },
  { name: "Nusrat Bibi", email: "nusrat.bibi@example.com", province: "Punjab", codes: ["NA-103"] },
  { name: "Abdul Sattar Khoso", email: "abdul.sattar.khoso@example.com", province: "Sindh", codes: ["PS-01", "PS-02"] },
  { name: "Mumtaz Ali Brohi", email: "mumtaz.ali.brohi@example.com", province: "Sindh", codes: ["NA-190"] },
  { name: "Ghulam Nabi Mahar", email: "ghulam.nabi.mahar@example.com", province: "Sindh", codes: ["NA-191"] },
  { name: "Rashid Ahmed Shaikh", email: "rashid.ahmed.shaikh@example.com", province: "Sindh", codes: ["NA-192"] },
  { name: "Bakhtiar Khan", email: "bakhtiar.khan@example.com", province: "Khyber Pakhtunkhwa", codes: ["NA-3", "PK-3"] },
  { name: "Fazal Wahid", email: "fazal.wahid@example.com", province: "Khyber Pakhtunkhwa", codes: ["PK-10"] },
  { name: "Sher Afzal", email: "sher.afzal@example.com", province: "Khyber Pakhtunkhwa", codes: ["NA-13"] },
  { name: "Nadir Khan", email: "nadir.khan@example.com", province: "Khyber Pakhtunkhwa", codes: ["PK-2"] },
  { name: "Abdul Wahid Kakar", email: "abdul.wahid.kakar@example.com", province: "Balochistan", codes: ["NA-262"] },
  { name: "Muhammad Hashim", email: "muhammad.hashim@example.com", province: "Balochistan", codes: ["NA-263"] },
  { name: "Dost Muhammad", email: "dost.muhammad@example.com", province: "Balochistan", codes: ["PB-8"] },
  { name: "Abdul Qadeer", email: "abdul.qadeer@example.com", province: "Balochistan", codes: ["PB-47"] },
  { name: "Mir Hassan", email: "mir.hassan@example.com", province: "Balochistan", codes: ["PB-3"] },
];

function validatePlan(constituencies) {
  const errors = [];
  if (!isStrongPassword(PASSWORD)) errors.push("The simulation password does not meet the password rule.");
  if (CANDIDATES.length !== 17) errors.push(`Expected 17 candidates, found ${CANDIDATES.length}.`);
  const emails = new Set();
  const names = new Set();
  const covered = [];
  const doubles = CANDIDATES.filter((row) => row.codes.length === 2);
  const singles = CANDIDATES.filter((row) => row.codes.length === 1);
  if (doubles.length !== 3 || singles.length !== 14) errors.push("Expected 14 single-seat candidates and 3 two-seat candidates.");
  for (const row of CANDIDATES) {
    if (!row.name.trim() || row.name.trim().split(/\s+/).length < 2) errors.push(`Name is not a full name: ${row.name}`);
    if (!/^[a-z0-9]+(?:\.[a-z0-9]+)+@example\.com$/.test(row.email)) errors.push(`Email is not a name-based example.com address: ${row.email}`);
    if (emails.has(row.email)) errors.push(`Duplicate email ${row.email}`);
    emails.add(row.email);
    const nameKey = row.name.trim().toLowerCase();
    if (names.has(nameKey)) errors.push(`Duplicate name ${row.name}`);
    names.add(nameKey);
    if (![1, 2].includes(row.codes.length)) errors.push(`${row.name} has ${row.codes.length} constituencies.`);
    const provinces = new Set();
    for (const code of row.codes) {
      const seat = constituencies.get(code);
      if (!seat) errors.push(`${code} is not a GE-2024 constituency.`);
      else {
        if (seat.province !== row.province) errors.push(`${code} is in ${seat.province}, not ${row.province}.`);
        if (seat.contests.length !== 1) errors.push(`${code} has ${seat.contests.length} contests.`);
        provinces.add(seat.province);
      }
      covered.push(code);
    }
    if (provinces.size > 1) errors.push(`${row.name} is assigned across more than one province.`);
  }
  const unique = new Set(covered);
  if (covered.length !== 20 || unique.size !== 20) errors.push(`Assignments cover ${unique.size} constituencies.`);
  if (constituencies.size !== 20) errors.push(`GE-2024 has ${constituencies.size} constituencies.`);
  for (const [code, seat] of constituencies) {
    if (seat.stations !== 10) errors.push(`${code} has ${seat.stations} polling stations.`);
    if (!unique.has(code)) errors.push(`${code} has no candidate.`);
  }
  return errors;
}

const prisma = new PrismaClient();

function assignmentKey(codes) {
  return [...codes].sort().join(",");
}

try {
  const admin = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
    include: { organization: true },
  });
  if (!admin || admin.role !== "PARTY_ADMIN" || admin.status !== "ACTIVE" || admin.organization?.code !== "PTI") {
    throw new Error("Imran Khan's PTI Party Admin account is not ACTIVE.");
  }
  const election = await prisma.election.findUnique({
    where: { code: "GE-2024" },
    include: {
      constituencies: {
        include: { contests: true, _count: { select: { pollingStations: true } } },
      },
    },
  });
  if (!election) throw new Error("GE-2024 was not found.");
  const constituencies = new Map(
    election.constituencies.map((seat) => [
      seat.code,
      { ...seat, stations: seat._count.pollingStations },
    ]),
  );
  const stationTotal = [...constituencies.values()].reduce((sum, seat) => sum + seat.stations, 0);
  if (constituencies.size !== 20 || stationTotal !== 200) {
    throw new Error(`GE-2024 has ${constituencies.size} constituencies and ${stationTotal} stations.`);
  }
  const errors = validatePlan(constituencies);
  if (errors.length) throw new Error(errors.join("\n"));

  const before = {
    users: await prisma.user.findMany({ select: { id: true, email: true, updatedAt: true, role: true }, orderBy: { email: "asc" } }),
    ballots: await prisma.contestCandidate.count(),
    results: await prisma.resultSubmission.count(),
    agents: await prisma.user.count({ where: { role: "POLLING_AGENT" } }),
    seats2022: await prisma.constituency.count({ where: { election: { code: { startsWith: "EL-2022" } } } }),
  };

  const existing = await prisma.user.findMany({
    where: { email: { in: CANDIDATES.map((row) => row.email) } },
    include: {
      candidateProfile: {
        include: {
          contestRegistrations: { include: { contest: { include: { constituency: true } } } },
        },
      },
    },
  });
  if (existing.length) {
    if (existing.length !== 17) throw new Error(`Partial candidate set found (${existing.length}). Insertion stopped.`);
    for (const row of CANDIDATES) {
      const user = existing.find((item) => item.email === row.email);
      if (!user || user.role !== "CANDIDATE" || user.status !== "ACTIVE" || user.organizationId !== admin.organizationId) {
        throw new Error(`${row.email} exists but is not an active PTI candidate. Insertion stopped.`);
      }
      const codes = user.candidateProfile?.contestRegistrations.map((item) => item.contest.constituency.code) || [];
      if (assignmentKey(codes) !== assignmentKey(row.codes)) {
        throw new Error(`${row.email} is assigned to ${codes.join(", ")} instead of ${row.codes.join(", ")}.`);
      }
    }
    console.log(JSON.stringify({ mode: "already-present", candidates: 17 }));
  } else {
    const passwordHash = await argon2.hash(PASSWORD);
    await prisma.$transaction(async (tx) => {
      const ids = CANDIDATES.flatMap((row) => row.codes.map((code) => constituencies.get(code).id));
      await lockPartyConstituencies(tx, admin.organizationId, ids);
      for (const code of CANDIDATES.flatMap((row) => row.codes)) {
        const seat = constituencies.get(code);
        const occupant = await partyConstituencyOccupant(tx, {
          organizationId: admin.organizationId,
          electionId: election.id,
          constituencyId: seat.id,
        });
        if (occupant) throw new Error(`${code} is already assigned to ${occupant}.`);
      }
      for (const row of CANDIDATES) {
        const seatsForRow = row.codes.map((code) => constituencies.get(code));
        const username = await allocateUsername(tx, row.name, "candidate");
        const user = await tx.user.create({
          data: {
            email: row.email,
            username,
            fullName: row.name,
            passwordHash,
            role: "CANDIDATE",
            status: "ACTIVE",
            organizationId: admin.organizationId,
          },
        });
        const profile = await tx.candidateProfile.create({
          data: {
            userId: user.id,
            organizationId: admin.organizationId,
            assignedContestId: seatsForRow[0].contests[0].id,
          },
        });
        for (const seat of seatsForRow) {
          const contest = seat.contests[0];
          await reservePartyConstituency(tx, {
            organizationId: admin.organizationId,
            electionId: election.id,
            constituencyId: seat.id,
            candidateProfileId: profile.id,
            exceptProfileId: profile.id,
            alreadyLocked: true,
          });
          await tx.candidateContestRegistration.create({
            data: { candidateProfileId: profile.id, contestId: contest.id },
          });
          await tx.auditLog.create({
            data: {
              userId: admin.id,
              organizationId: admin.organizationId,
              action: "CANDIDATE_ASSIGNED_TO_CONTEST",
              entityType: "CandidateProfile",
              entityId: profile.id,
              metadata: {
                candidateUserId: user.id,
                contestId: contest.id,
                constituencyId: seat.id,
                constituencyCode: seat.code,
                electionId: election.id,
                approvedByPartyAdmin: true,
                invitationSent: false,
                simulation: true,
              },
            },
          });
        }
        await tx.auditLog.create({
          data: {
            userId: admin.id,
            organizationId: admin.organizationId,
            action: "CANDIDATE_ACCOUNT_CREATED",
            entityType: "User",
            entityId: user.id,
            metadata: {
              username,
              contestIds: seatsForRow.map((seat) => seat.contests[0].id),
              electionId: election.id,
              status: "ACTIVE",
              approvedByPartyAdmin: true,
              invitationSent: false,
              simulation: true,
            },
          },
        });
      }
      const created = await tx.user.count({
        where: { organizationId: admin.organizationId, role: "CANDIDATE", status: "ACTIVE", email: { in: CANDIDATES.map((row) => row.email) } },
      });
      if (created !== 17) throw new Error(`Created ${created} candidates.`);
      const reservations = await tx.partyConstituencyReservation.count({
        where: { organizationId: admin.organizationId, electionId: election.id },
      });
      if (reservations !== 20) throw new Error(`Reserved ${reservations} constituencies.`);
    }, { timeout: 60000, isolationLevel: "Serializable" });
    console.log(JSON.stringify({ mode: "inserted", candidates: 17 }));
  }

  const passwordOk = await argon2.verify(
    (await prisma.user.findUnique({ where: { email: CANDIDATES[0].email } })).passwordHash,
    PASSWORD,
  );
  if (!passwordOk) throw new Error("Stored password hash does not match the simulation password.");

  const afterUsers = await prisma.user.findMany({ select: { id: true, email: true, updatedAt: true, role: true }, orderBy: { email: "asc" } });
  const beforeById = new Map(before.users.map((user) => [user.id, user.updatedAt.toISOString()]));
  for (const user of afterUsers) {
    if (beforeById.has(user.id) && beforeById.get(user.id) !== user.updatedAt.toISOString()) {
      throw new Error(`Existing account changed: ${user.email}`);
    }
  }
  if ((await prisma.contestCandidate.count()) !== before.ballots) throw new Error("Ballot rows changed.");
  if ((await prisma.resultSubmission.count()) !== before.results) throw new Error("Voting results changed.");
  if ((await prisma.user.count({ where: { role: "POLLING_AGENT" } })) !== before.agents) throw new Error("Polling agents changed.");
  if ((await prisma.constituency.count({ where: { election: { code: { startsWith: "EL-2022" } } } })) !== before.seats2022) {
    throw new Error("2022 constituencies changed.");
  }
  const roster = await prisma.user.findMany({
    where: { email: { in: CANDIDATES.map((row) => row.email) } },
    include: {
      candidateProfile: {
        include: { contestRegistrations: { include: { contest: { include: { constituency: true } } } } },
      },
    },
    orderBy: { fullName: "asc" },
  });
  const coverage = new Map();
  for (const user of roster) {
    for (const registration of user.candidateProfile.contestRegistrations) {
      const code = registration.contest.constituency.code;
      coverage.set(code, (coverage.get(code) || 0) + 1);
    }
  }
  if (coverage.size !== 20 || [...coverage.values()].some((count) => count !== 1)) {
    throw new Error("Constituency coverage is not exactly one PTI candidate per seat.");
  }
  console.log(JSON.stringify({
    verified: {
      active: roster.every((user) => user.status === "ACTIVE" && user.role === "CANDIDATE"),
      constituenciesCovered: coverage.size,
    },
  }));
} finally {
  await prisma.$disconnect();
}

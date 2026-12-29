import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const backend = path.join(root, "backend");
const require = createRequire(path.join(backend, "package.json"));
const { PrismaClient, Prisma } = require("@prisma/client");
const { constituencyTile, voteSummary } = await import(pathToFileURL(path.join(backend, "src/results/tile-standing.ts")).href);
const { stationCandidatePlace } = await import(pathToFileURL(path.join(root, "src/features/results/stationTiles.ts")).href);
const { shareOfRegisteredVoters, overviewTotals } = await import(pathToFileURL(path.join(root, "src/features/results/candidateOverviewMath.ts")).href);

const prisma = new PrismaClient();
const ELECTION_ID = "fcc71d9f-a391-4449-9315-7d602eeb8374";
const PTI_ID = "f2dac0dd-7aa3-4528-99e5-307fb4cd68af";
const SYMBOL = { Bat: "PTI", Tiger: "PML-N", Arrow: "PPP", Crane: "TLP", Book: "JUI-F" };
const TILE_COLOR = {
  ahead: { background: "#d7f3eb", ink: "#16816d" },
  behind: { background: "#f8dfe1", ink: "#c75158" },
  tied: { background: "#f8e8c4", ink: "#d5a13b" },
  waiting: { background: "#e3eaee", ink: "#657d89" },
};
const STATION_COLOR = {
  leading: { background: "#16816D", ink: "#fff" },
  trailing: { background: "#C75158", ink: "#fff" },
  tied: { background: "#D5A13B", ink: "#17313b" },
  unreported: { background: "#DDE3E6", ink: "#17313b" },
};
const TARGET = {
  "NA-100": "ahead",
  "NA-102": "ahead",
  "NA-13": "ahead",
  "NA-190": "ahead",
  "NA-262": "ahead",
  "PK-10": "ahead",
  "PP-1": "ahead",
  "PB-8": "ahead",
  "NA-103": "behind",
  "NA-191": "behind",
  "NA-263": "behind",
  "PK-3": "behind",
  "PS-01": "behind",
  "PB-3": "behind",
  "PB-47": "behind",
  "NA-3": "tied",
  "NA-192": "tied",
  "PP-2": "waiting",
  "PS-02": "waiting",
  "PK-2": "waiting",
};
const OPPONENT = {
  "NA-103": "PML-N",
  "NA-191": "PPP",
  "NA-263": "JUI-F",
  "PK-3": "TLP",
  "PS-01": "PML-N",
  "PB-3": "PPP",
  "PB-47": "JUI-F",
  "NA-3": "PML-N",
  "NA-192": "PPP",
};

function fail(message) {
  throw new Error(message);
}

function turnout(registered, index) {
  const rates = [0.27, 0.34, 0.41, 0.47, 0.53, 0.58, 0.64, 0.71];
  let total = Math.floor(registered * rates[index % rates.length]);
  if (total < 12) total = Math.min(registered, 12);
  return Math.min(registered, total);
}

function votesFor(mode, opponentIndex, total, narrow) {
  if (total < 12 || opponentIndex < 1) return null;
  const slots = [1, 1, 1, 1, 1];
  let rest = total - 5;
  const others = [1, 2, 3, 4].filter((index) => index !== opponentIndex);
  if (mode === "tied") {
    const pair = Math.floor(rest * (narrow ? 0.32 : 0.4));
    slots[0] += pair;
    slots[opponentIndex] += pair;
    rest -= pair * 2;
    let guard = 0;
    while (rest > 0 && guard < 10000) {
      const index = others[guard % others.length];
      const gap = narrow ? 1 : Math.min(12, Math.max(4, Math.floor(slots[0] * 0.18)));
      if (slots[index] < slots[0] - gap) {
        slots[index] += 1;
        rest -= 1;
      } else if (rest >= 2) {
        slots[0] += 1;
        slots[opponentIndex] += 1;
        rest -= 2;
      } else {
        return null;
      }
      guard += 1;
    }
    return rest === 0 ? slots : null;
  }
  const leader = mode === "ahead" ? 0 : opponentIndex;
  const trailer = mode === "ahead" ? opponentIndex : 0;
  const leaderVotes = Math.floor(rest * (narrow ? 0.37 : 0.56));
  const margin = narrow ? Math.max(3, Math.floor(rest * 0.03)) : Math.max(25, Math.floor(rest * 0.2));
  const trailerVotes = leaderVotes - margin;
  if (trailerVotes < 1) return null;
  slots[leader] += leaderVotes;
  slots[trailer] += trailerVotes;
  rest -= leaderVotes + trailerVotes;
  let guard = 0;
  while (rest > 0 && guard < 10000) {
    const index = others[guard % others.length];
    if (slots[index] < slots[trailer] - 1) {
      slots[index] += 1;
      rest -= 1;
    } else {
      slots[leader] += 1;
      rest -= 1;
    }
    guard += 1;
  }
  const highestOther = Math.max(...slots.filter((_, index) => index !== 0));
  if (mode === "ahead" && slots[0] <= highestOther) return null;
  if (mode === "behind" && !(slots[opponentIndex] > slots[0] && slots[opponentIndex] >= highestOther)) return null;
  return rest === 0 ? slots : null;
}

function stationVotes(mode, opponentIndex, registered, index) {
  let total = turnout(registered, index);
  const narrow = index % 2 === 0;
  while (total >= 12) {
    const votes = votesFor(mode, opponentIndex, total, narrow);
    if (votes && votes.reduce((sum, value) => sum + value, 0) === total && votes.every((value) => value >= 1) && total <= registered) return votes;
    total -= 1;
  }
  fail(`Could not fit a ${mode} station vote total inside ${registered} registered voters.`);
}

async function loadContext() {
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: ELECTION_ID } },
    include: {
      constituency: true,
      candidates: { where: { managedByOrganizationId: PTI_ID, rosterStatus: "ACTIVE" }, orderBy: { ballotNumber: "asc" } },
      contestRegistrations: { include: { candidateProfile: { include: { user: true } } } },
    },
  });
  if (contests.length !== 20) fail(`Expected 20 constituencies, found ${contests.length}.`);
  const stations = await prisma.pollingStation.findMany({
    where: { constituency: { electionId: ELECTION_ID } },
    orderBy: [{ stationNumber: "asc" }],
  });
  if (stations.length !== 200) fail(`Expected 200 polling stations, found ${stations.length}.`);
  const agents = await prisma.user.count({ where: { organizationId: PTI_ID, role: "POLLING_AGENT", status: "ACTIVE" } });
  const candidates = await prisma.user.count({ where: { organizationId: PTI_ID, role: "CANDIDATE", status: "ACTIVE" } });
  const assignments = await prisma.pollingAgentAssignment.findMany({
    where: { organizationId: PTI_ID, status: "ACTIVE", contest: { constituency: { electionId: ELECTION_ID } } },
  });
  const unassignedAgents = await prisma.user.count({
    where: { organizationId: PTI_ID, role: "POLLING_AGENT", status: "ACTIVE", agentAssignments: { none: {} } },
  });
  const rosters = await prisma.contestantRoster.findMany({
    where: { organizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } } },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  const existingVotes = await prisma.resultSubmission.count({ where: { contest: { constituency: { electionId: ELECTION_ID } } } });
  if (candidates !== 17) fail(`Expected 17 active PTI candidates, found ${candidates}.`);
  if (agents !== 200) fail(`Expected 200 active PTI polling agents, found ${agents}.`);
  if (assignments.length !== 180 || unassignedAgents !== 20) fail("Assignment totals are not 180 assigned and 20 unassigned.");
  if (rosters.length !== 20 || rosters.some((roster) => !["PUBLISHED", "LOCKED"].includes(roster.status) || roster.versions[0]?.contestantCount !== 5)) {
    fail("Expected 20 PTI ballot lists with five contestants.");
  }
  return { contests, stations, assignments, rosters, existingVotes };
}

function buildPlan(context) {
  const assignmentByStation = new Map(context.assignments.map((row) => [row.pollingStationId, row]));
  const rosterByContest = new Map(context.rosters.map((row) => [row.contestId, row]));
  const plan = [];
  for (const contest of context.contests) {
    const code = contest.constituency.code;
    const mode = TARGET[code];
    if (!mode) fail(`No performance target for ${code}.`);
    const contestants = contest.candidates;
    if (contestants.length !== 5 || contestants.filter((row) => row.affiliation === "OWN_PARTY").length !== 1) {
      fail(`${code} ballot is not five contestants with one PTI candidate.`);
    }
    const own = contestants.find((row) => row.affiliation === "OWN_PARTY");
    const opponentCode = OPPONENT[code] || "PML-N";
    const opponent = contestants.find((row) => SYMBOL[row.partySymbol] === opponentCode);
    if (!opponent) fail(`${code} is missing the ${opponentCode} contestant.`);
    const seatStations = context.stations
      .filter((station) => station.constituencyId === contest.constituencyId)
      .sort((left, right) => left.stationNumber - right.stationNumber);
    if (seatStations.length !== 10) fail(`${code} does not have 10 stations.`);
    const assigned = seatStations.filter((station) => assignmentByStation.has(station.id));
    const unassigned = seatStations.filter((station) => !assignmentByStation.has(station.id));
    if (assigned.length !== 9 || unassigned.length !== 1) fail(`${code} assignment coverage is not 9 and 1.`);
    const silentAssigned = mode === "waiting" ? assigned : code === "NA-100" ? assigned.slice(-1) : assigned.slice(-2);
    const reporting = mode === "waiting" ? [] : assigned.filter((station) => !silentAssigned.includes(station));
    reporting.forEach((station, index) => {
      const completed = code === "NA-100" ? false : index < 5;
      const votes = stationVotes(mode === "tied" ? "tied" : mode, contestants.findIndex((row) => row.id === opponent.id), station.registeredVoters, index + station.stationNumber);
      plan.push({
        contest,
        code,
        mode,
        station,
        assignment: assignmentByStation.get(station.id),
        contestants,
        own,
        opponent,
        votes,
        completed,
        roster: rosterByContest.get(contest.id),
      });
    });
    for (const station of [...silentAssigned, ...unassigned]) {
      plan.push({
        contest,
        code,
        mode,
        station,
        assignment: assignmentByStation.get(station.id) || null,
        contestants,
        own,
        opponent,
        votes: null,
        completed: false,
        roster: rosterByContest.get(contest.id),
      });
    }
  }
  const reported = plan.filter((row) => row.votes);
  if (reported.length !== 120) fail(`Expected 120 reported stations, planned ${reported.length}.`);
  if (reported.filter((row) => row.completed).length !== 80) fail("Completed station count is not 80.");
  if (reported.filter((row) => !row.completed).length !== 40) fail("In-progress station count is not 40.");
  if (plan.filter((row) => !row.votes && row.assignment).length !== 60) fail("Assigned waiting stations are not 60.");
  if (plan.filter((row) => !row.votes && !row.assignment).length !== 20) fail("Unassigned waiting stations are not 20.");
  return plan;
}

function previewStandings(plan) {
  const byCode = new Map();
  for (const row of plan) {
    const list = byCode.get(row.code) || [];
    list.push(row);
    byCode.set(row.code, list);
  }
  const rows = [];
  for (const [code, seats] of byCode) {
    const sample = seats[0];
    const stations = seats
      .filter((row) => row.votes)
      .map((row) => ({
        entries: row.contestants.map((contestant, index) => ({ contestantId: contestant.id, votes: row.votes[index] })),
      }));
    const tile = constituencyTile(sample.own.id, stations);
    const summary = voteSummary(sample.own.id, stations, Object.fromEntries(sample.contestants.map((row) => [row.id, row.candidateName])));
    if (tile.standing !== TARGET[code]) fail(`${code} calculated ${tile.standing}, expected ${TARGET[code]}.`);
    rows.push({ code, tile, summary, registeredVoters: sample.contest.constituency.registeredVoters, candidate: sample.contest.contestRegistrations[0].candidateProfile.user.fullName });
  }
  const totals = overviewTotals(rows.map((row) => ({ contestId: row.code, constituencyCode: row.code, electionTypeId: null, electionTypeName: null, stationsReported: 0, totalStations: 0, tileStanding: row.tile.standing })));
  if (totals.ahead !== 8 || totals.behind !== 7 || totals.tied !== 2 || totals.waiting !== 3) {
    fail(`Performance distribution is ${totals.ahead}/${totals.behind}/${totals.tied}/${totals.waiting}.`);
  }
  return rows;
}

async function insertResults(plan) {
  const reported = plan.filter((row) => row.votes);
  await prisma.$transaction(
    async (tx) => {
      const locked = new Set();
      for (const row of reported) {
        if (!locked.has(row.contest.id)) {
          const roster = await tx.contestantRoster.findUnique({
            where: { organizationId_contestId: { organizationId: PTI_ID, contestId: row.contest.id } },
            include: { versions: { orderBy: { version: "desc" }, take: 1 } },
          });
          const version = roster?.versions[0];
          if (!roster || !version || roster.status === "DRAFT") fail(`${row.code} ballot list is not published.`);
          if (roster.status === "PUBLISHED") {
            await tx.contestantRoster.update({
              where: { id: roster.id },
              data: { status: "LOCKED", lockedAt: new Date() },
            });
            await tx.auditLog.create({
              data: {
                userId: row.assignment.userId,
                organizationId: PTI_ID,
                action: "CONTESTANT_ROSTER_LOCKED",
                entityType: "ContestantRoster",
                entityId: roster.id,
                metadata: { contestId: row.contest.id, versionId: version.id, simulation: true, localSimulation: true },
              },
            });
          }
          locked.add(row.contest.id);
        }
        const total = row.votes.reduce((sum, value) => sum + value, 0);
        const provisional = await tx.resultSubmission.create({
          data: {
            organizationId: PTI_ID,
            contestId: row.contest.id,
            pollingStationId: row.station.id,
            submittingUserId: row.assignment.userId,
            contestantRosterVersionId: row.roster.versions[0].id,
            version: 1,
            isLatestAccepted: true,
            reportKind: "PARTY_REPORTED_CANDIDATE_VOTES",
            voteEventKind: "INCREMENT",
            incrementAmount: total,
            previousTotal: 0,
            numericalStatus: "PROVISIONAL_ACCEPTED",
            evidenceStatus: "EVIDENCE_PENDING",
            verificationStatus: "PENDING_REVIEW",
            totalBallotsCast: total,
            validBallots: total,
            rejectedBallots: 0,
            idempotencyKey: `ge2024-sim-provisional:${row.station.id}`,
            voteEntries: {
              create: row.contestants.map((contestant, index) => ({ contestCandidateId: contestant.id, votesReceived: row.votes[index] })),
            },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: row.assignment.userId,
            organizationId: PTI_ID,
            action: "PARTY_REPORTED_CONTESTANT_ADDITIONS",
            entityType: "ResultSubmission",
            entityId: provisional.id,
            metadata: {
              reportKind: "PARTY_REPORTED_CANDIDATE_VOTES",
              voteEventKind: "INCREMENT",
              assignmentId: row.assignment.id,
              contestId: row.contest.id,
              pollingStationId: row.station.id,
              stationNumber: row.station.stationNumber,
              cumulativeTotal: total,
              version: 1,
              simulation: true,
              localSimulation: true,
            },
          },
        });
        await tx.stationCountingState.create({
          data: {
            organizationId: PTI_ID,
            contestId: row.contest.id,
            pollingStationId: row.station.id,
            status: "IN_PROGRESS",
          },
        });
        if (!row.completed) continue;
        const finalResult = await tx.resultSubmission.create({
          data: {
            organizationId: PTI_ID,
            contestId: row.contest.id,
            pollingStationId: row.station.id,
            submittingUserId: row.assignment.userId,
            contestantRosterVersionId: row.roster.versions[0].id,
            version: 1,
            isLatestAccepted: true,
            reportKind: "STATION_COMPLETE_RESULT",
            voteEventKind: "INITIAL",
            numericalStatus: "PROVISIONAL_ACCEPTED",
            evidenceStatus: "EVIDENCE_PENDING",
            verificationStatus: "PENDING_REVIEW",
            totalBallotsCast: total,
            validBallots: total,
            rejectedBallots: 0,
            idempotencyKey: `ge2024-sim-final:${row.station.id}`,
            voteEntries: {
              create: row.contestants.map((contestant, index) => ({ contestCandidateId: contestant.id, votesReceived: row.votes[index] })),
            },
          },
        });
        await tx.stationCountingState.update({
          where: {
            organizationId_contestId_pollingStationId: {
              organizationId: PTI_ID,
              contestId: row.contest.id,
              pollingStationId: row.station.id,
            },
          },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
            completedByUserId: row.assignment.userId,
            completedSubmissionId: provisional.id,
            completedVersion: provisional.version,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: row.assignment.userId,
            organizationId: PTI_ID,
            action: "STATION_COMPLETE_RESULT_ACCEPTED",
            entityType: "ResultSubmission",
            entityId: finalResult.id,
            metadata: {
              reportKind: "STATION_COMPLETE_RESULT",
              source: "cumulative-additions",
              assignmentId: row.assignment.id,
              contestId: row.contest.id,
              pollingStationId: row.station.id,
              provisionalResultId: provisional.id,
              provisionalVersion: provisional.version,
              contestantCount: 5,
              validBallots: total,
              copiedFromCumulative: true,
              officialCertification: false,
              simulation: true,
              localSimulation: true,
            },
          },
        });
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 180000 },
  );
}

async function validate(plan, beforeResults) {
  const reportedPlan = plan.filter((row) => row.votes);
  const submissions = await prisma.resultSubmission.findMany({
    where: { contest: { constituency: { electionId: ELECTION_ID } } },
    include: { voteEntries: true, submittingUser: true },
  });
  const counting = await prisma.stationCountingState.findMany({
    where: { organizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } } },
  });
  const problems = [];
  const latestProvisional = submissions.filter((row) => row.reportKind === "PARTY_REPORTED_CANDIDATE_VOTES" && row.isLatestAccepted);
  const finals = submissions.filter((row) => row.reportKind === "STATION_COMPLETE_RESULT" && row.isLatestAccepted);
  if (latestProvisional.length !== 120 || finals.length !== 80) problems.push("submission counts");
  if (submissions.some((row) => row.verificationStatus !== "PENDING_REVIEW" || row.evidenceStatus !== "EVIDENCE_PENDING")) problems.push("verification or evidence status");
  if (await prisma.resultEvidence.count({ where: { submission: { contest: { constituency: { electionId: ELECTION_ID } } } } })) problems.push("Form-45 files");
  const byStation = new Map(latestProvisional.map((row) => [row.pollingStationId, row]));
  const finalByStation = new Map(finals.map((row) => [row.pollingStationId, row]));
  const countingByStation = new Map(counting.map((row) => [row.pollingStationId, row]));
  let displayVotes = 0;
  const partyVotes = { PTI: 0, "PML-N": 0, PPP: 0, TLP: 0, "JUI-F": 0 };
  const stationKinds = { completed: 0, inProgress: 0, assignedWaiting: 0, unassignedWaiting: 0 };
  const stationColors = { leading: 0, trailing: 0, tied: 0, unreported: 0 };
  for (const row of plan) {
    const provisional = byStation.get(row.station.id);
    const finalResult = finalByStation.get(row.station.id);
    const state = countingByStation.get(row.station.id);
    if (!row.votes) {
      if (provisional || finalResult || state) problems.push(`unexpected result ${row.code} ${row.station.stationNumber}`);
      stationKinds[row.assignment ? "assignedWaiting" : "unassignedWaiting"] += 1;
      stationColors.unreported += 1;
      continue;
    }
    const total = row.votes.reduce((sum, value) => sum + value, 0);
    if (!provisional || provisional.submittingUserId !== row.assignment.userId || provisional.totalBallotsCast !== total || total > row.station.registeredVoters) {
      problems.push(`provisional ${row.code} ${row.station.stationNumber}`);
      continue;
    }
    const stored = new Map(provisional.voteEntries.map((entry) => [entry.contestCandidateId, entry.votesReceived]));
    if (row.contestants.some((contestant, index) => stored.get(contestant.id) !== row.votes[index] || row.votes[index] < 1)) {
      problems.push(`vote lines ${row.code} ${row.station.stationNumber}`);
    }
    if (row.completed) {
      if (!finalResult || state?.status !== "COMPLETED" || finalResult.submittingUserId !== row.assignment.userId) problems.push(`final ${row.station.stationNumber}`);
      const finalStored = new Map((finalResult?.voteEntries || []).map((entry) => [entry.contestCandidateId, entry.votesReceived]));
      if (row.contestants.some((contestant, index) => finalStored.get(contestant.id) !== row.votes[index])) problems.push(`final votes ${row.station.stationNumber}`);
      stationKinds.completed += 1;
    } else if (finalResult || state?.status !== "IN_PROGRESS") {
      problems.push(`in progress ${row.station.stationNumber}`);
    } else {
      stationKinds.inProgress += 1;
    }
    const place = stationCandidatePlace(
      row.contestants.map((contestant, index) => ({ votes: row.votes[index], isOwn: contestant.id === row.own.id })),
      false,
    );
    stationColors[place.kind] = (stationColors[place.kind] || 0) + 1;
    for (const [index, contestant] of row.contestants.entries()) {
      partyVotes[SYMBOL[contestant.partySymbol]] += row.votes[index];
    }
    displayVotes += total;
  }
  const rawVotes = submissions.reduce((sum, row) => sum + row.voteEntries.reduce((inner, entry) => inner + entry.votesReceived, 0), 0);
  const completedVotes = reportedPlan.filter((row) => row.completed).reduce((sum, row) => sum + row.votes.reduce((inner, value) => inner + value, 0), 0);
  if (rawVotes !== displayVotes + completedVotes) problems.push("double counting");
  const historical = await prisma.resultSubmission.count({ where: { contest: { constituency: { electionId: { not: ELECTION_ID } } } } });
  if (historical !== beforeResults.historical) problems.push("historical results changed");
  const audits = await prisma.auditLog.groupBy({
    by: ["action"],
    where: { organizationId: PTI_ID, metadata: { path: ["localSimulation"], equals: true } },
    _count: true,
  });
  const auditCounts = Object.fromEntries(audits.map((row) => [row.action, row._count]));
  if (auditCounts.PARTY_REPORTED_CONTESTANT_ADDITIONS !== 120 || auditCounts.STATION_COMPLETE_RESULT_ACCEPTED !== 80 || auditCounts.CONTESTANT_ROSTER_LOCKED !== 17) {
    problems.push(`audits ${JSON.stringify(auditCounts)}`);
  }
  const summaries = previewStandings(plan);
  if (problems.length) fail(`Validation failed: ${[...new Set(problems)].join("; ")}.`);
  return { summaries, partyVotes, displayVotes, stationKinds, stationColors, auditCounts };
}

async function main() {
  const historical = await prisma.resultSubmission.count({ where: { contest: { constituency: { electionId: { not: ELECTION_ID } } } } });
  const context = await loadContext();
  const plan = buildPlan(context);
  previewStandings(plan);
  const existing = await prisma.resultSubmission.count({ where: { idempotencyKey: { startsWith: "ge2024-sim-" } } });
  if (context.existingVotes === 0 && existing === 0) {
    await insertResults(plan);
    console.log(JSON.stringify({ mode: "inserted", ...(await validate(plan, { historical })) }, null, 2));
    return;
  }
  if (existing !== 200) fail("GE-2024 simulation results are partial. No additional rows were written.");
  console.log(JSON.stringify({ mode: "already-present", ...(await validate(plan, { historical })) }, null, 2));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

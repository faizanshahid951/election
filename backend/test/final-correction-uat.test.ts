const assert = require("assert");
const axios = require("axios");
const jwt = require("jsonwebtoken");
const { PrismaClient } = require("@prisma/client");

export {};

const { requireIsolatedApi } = require("./helpers/refuse-working");
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();

function tokenFor(user: { id: string; email: string; role: string; organizationId: string | null; refreshTokenHash: string | null }) {
  const sid = user.refreshTokenHash?.split(":")[0];
  if (!sid || !process.env.JWT_ACCESS_SECRET) return null;
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, organizationId: user.organizationId, sid },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: "15m" },
  );
}

function text(data: { message?: string | string[] }) {
  const value = data?.message;
  return Array.isArray(value) ? value.join(" ") : value || "";
}

function votesOf(entries: { contestCandidateId: string; votesReceived: number }[]) {
  return entries.map((entry) => `${entry.contestCandidateId}:${entry.votesReceived}`).sort().join("|");
}

async function main() {
  const station = await prisma.pollingStation.findFirst({
    where: { stationNumber: "PS-001", contestLinks: { some: { contest: { constituency: { code: "NA-901" } } } } },
    include: { contestLinks: { where: { contest: { constituency: { code: "NA-901" } } }, include: { contest: true } } },
  });
  assert.ok(station, "NA-901 PS-001 was not found");
  const contestId = station.contestLinks[0].contestId;
  const before = await prisma.resultSubmission.findFirst({
    where: { contestId, pollingStationId: station.id, reportKind: "STATION_COMPLETE_RESULT", isLatestAccepted: true },
    include: { voteEntries: true, evidenceFiles: true },
  });
  assert.ok(before, "PS-001 has no final result");
  const countingBefore = await prisma.stationCountingState.findUnique({
    where: {
      organizationId_contestId_pollingStationId: {
        organizationId: before.organizationId,
        contestId,
        pollingStationId: station.id,
      },
    },
  });
  const assignment = await prisma.pollingAgentAssignment.findFirst({
    where: { organizationId: before.organizationId, contestId, pollingStationId: station.id, status: "ACTIVE" },
    include: { user: true },
  });
  assert.ok(assignment, "PS-001 has no active polling agent");
  const agentToken = tokenFor(assignment.user);
  assert.ok(agentToken, "The assigned polling agent has no active session");
  const headers = { Authorization: `Bearer ${agentToken}` };
  const target = before.voteEntries.slice().sort((left, right) => left.contestCandidateId.localeCompare(right.contestCandidateId))[0];
  const originalVotes = votesOf(before.voteEntries);
  const originalTotal = before.voteEntries.reduce((sum, entry) => sum + entry.votesReceived, 0);
  const originalKeys = before.evidenceFiles.map((file) => file.fileKey).sort();
  const corrected = target.votesReceived > 0 ? target.votesReceived - 1 : target.votesReceived + 1;
  const partyAdmin = await prisma.user.findFirst({
    where: { organizationId: before.organizationId, role: "PARTY_ADMIN", status: "ACTIVE", refreshTokenHash: { not: null } },
  });
  const candidate = await prisma.user.findFirst({
    where: { organizationId: before.organizationId, role: "CANDIDATE", status: "ACTIVE", refreshTokenHash: { not: null } },
  });
  const outsider = await prisma.user.findFirst({
    where: { role: "POLLING_AGENT", status: "ACTIVE", refreshTokenHash: { not: null }, organizationId: { not: before.organizationId } },
  });

  const denied = async (user: typeof partyAdmin) => {
    if (!user) return 0;
    const token = tokenFor(user);
    if (!token) return 0;
    const response = await axios.post(`${baseURL}/agents/results/final-corrections`, {
      assignmentId: assignment.id,
      contestantId: target.contestCandidateId,
      correctedVotes: corrected,
      reason: "This role cannot correct the result.",
      idempotencyKey: `deny-${user.role}-${Date.now()}`,
    }, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true });
    return response.status;
  };

  const shortReason = await axios.post(`${baseURL}/agents/results/final-corrections`, {
    assignmentId: assignment.id,
    contestantId: target.contestCandidateId,
    correctedVotes: corrected,
    reason: "no",
    idempotencyKey: `short-${Date.now()}`,
  }, { headers, validateStatus: () => true });
  const sameCount = await axios.post(`${baseURL}/agents/results/final-corrections`, {
    assignmentId: assignment.id,
    contestantId: target.contestCandidateId,
    correctedVotes: target.votesReceived,
    reason: "Same total should be rejected.",
    idempotencyKey: `same-${Date.now()}`,
  }, { headers, validateStatus: () => true });
  const partyStatus = await denied(partyAdmin);
  const candidateStatus = await denied(candidate);
  const outsiderStatus = await denied(outsider);
  const removed = await axios.get(`${baseURL}/results/final-corrections`, {
    headers: partyAdmin && tokenFor(partyAdmin) ? { Authorization: `Bearer ${tokenFor(partyAdmin)}` } : {},
    validateStatus: () => true,
  });

  const firstKey = `uat-correct-${Date.now()}`;
  const first = await axios.post(`${baseURL}/agents/results/final-corrections`, {
    assignmentId: assignment.id,
    contestantId: target.contestCandidateId,
    correctedVotes: corrected,
    reason: "UAT correction replaces the contestant total.",
    idempotencyKey: firstKey,
  }, { headers, validateStatus: () => true });
  const replay = await axios.post(`${baseURL}/agents/results/final-corrections`, {
    assignmentId: assignment.id,
    contestantId: target.contestCandidateId,
    correctedVotes: corrected,
    reason: "UAT correction replaces the contestant total.",
    idempotencyKey: firstKey,
  }, { headers, validateStatus: () => true });
  const changed = await prisma.resultSubmission.findFirst({
    where: { contestId, pollingStationId: station.id, reportKind: "STATION_COMPLETE_RESULT", isLatestAccepted: true },
    include: { voteEntries: true, evidenceFiles: true },
  });
  const countingMid = await prisma.stationCountingState.findUnique({
    where: {
      organizationId_contestId_pollingStationId: {
        organizationId: before.organizationId,
        contestId,
        pollingStationId: station.id,
      },
    },
  });
  const partyStations = await axios.get(`${baseURL}/results/party-reported/contests/${contestId}/stations`, {
    headers: partyAdmin && tokenFor(partyAdmin) ? { Authorization: `Bearer ${tokenFor(partyAdmin)}` } : headers,
    validateStatus: () => true,
  });
  const comparison = await axios.get(`${baseURL}/results/comparison/contests/${contestId}/stations/${station.id}`, {
    headers: partyAdmin && tokenFor(partyAdmin) ? { Authorization: `Bearer ${tokenFor(partyAdmin)}` } : headers,
    validateStatus: () => true,
  });
  const partyRow = partyStations.data.stations?.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
  const partyContestant = partyRow?.contestants?.find((row: { contestantId: string }) => row.contestantId === target.contestCandidateId);
  const comparisonContestant = comparison.data.contestants?.find((row: { contestantId: string }) => row.contestantId === target.contestCandidateId);
  const audit = await prisma.auditLog.findFirst({
    where: { action: "FINAL_RESULT_CORRECTED", entityId: changed?.id },
    include: { user: { select: { id: true, role: true } } },
  });

  const restore = await axios.post(`${baseURL}/agents/results/final-corrections`, {
    assignmentId: assignment.id,
    contestantId: target.contestCandidateId,
    correctedVotes: target.votesReceived,
    reason: "UAT restoration returns the original contestant total.",
    idempotencyKey: `uat-restore-${Date.now()}`,
  }, { headers, validateStatus: () => true });
  const after = await prisma.resultSubmission.findFirst({
    where: { contestId, pollingStationId: station.id, reportKind: "STATION_COMPLETE_RESULT", isLatestAccepted: true },
    include: { voteEntries: true, evidenceFiles: true },
  });
  const countingAfter = await prisma.stationCountingState.findUnique({
    where: {
      organizationId_contestId_pollingStationId: {
        organizationId: before.organizationId,
        contestId,
        pollingStationId: station.id,
      },
    },
  });
  const versions = await prisma.resultSubmission.count({
    where: { contestId, pollingStationId: station.id, reportKind: "STATION_COMPLETE_RESULT" },
  });
  const versionsBefore = await prisma.resultSubmission.count({
    where: { contestId, pollingStationId: station.id, reportKind: "STATION_COMPLETE_RESULT", submissionTime: { lte: before.submissionTime } },
  });

  console.log("short reason", shortReason.status, text(shortReason.data));
  console.log("same count", sameCount.status, text(sameCount.data));
  console.log("party", partyStatus, "candidate", candidateStatus, "other agent", outsiderStatus, "approval list", removed.status);
  console.log("correct", first.status, first.data?.previousVotes, "->", first.data?.correctedVotes, "total", first.data?.stationTotal, "verification", first.data?.verificationStatus, "counting", first.data?.countingStatus);
  console.log("replay", replay.status, replay.data?.replayed);
  console.log("replaced", changed ? votesOf(changed.voteEntries) : "missing");
  console.log("party contestant", partyContestant?.votes, "comparison", comparisonContestant?.votes, "share", comparisonContestant?.voteShare);
  console.log("evidence keys kept", changed ? changed.evidenceFiles.map((file) => file.fileKey).sort().join() === originalKeys.join() : false);
  console.log("audit", audit?.user?.role, audit?.metadata?.previousCount, audit?.metadata?.correctedCount, Boolean(audit?.metadata?.reason), audit?.createdAt?.toISOString());
  console.log("restore", restore.status, after ? votesOf(after.voteEntries) === originalVotes : false);
  console.log("counting unchanged", countingBefore?.status, countingAfter?.status, countingBefore?.updatedAt?.toISOString() === countingAfter?.updatedAt?.toISOString());
  console.log("versions", versionsBefore, "to", versions);

  assert.strictEqual(shortReason.status, 400);
  assert.strictEqual(sameCount.status, 400);
  assert.strictEqual(partyStatus, 403);
  assert.strictEqual(candidateStatus, 403);
  assert.ok(outsiderStatus === 403 || outsiderStatus === 0);
  assert.strictEqual(removed.status, 404);
  assert.strictEqual(first.status, 201);
  assert.strictEqual(first.data.previousVotes, target.votesReceived);
  assert.strictEqual(first.data.correctedVotes, corrected);
  assert.strictEqual(first.data.stationTotal, originalTotal - target.votesReceived + corrected);
  assert.strictEqual(first.data.verificationStatus, "PENDING_REVIEW");
  assert.strictEqual(first.data.countingStatus, "COMPLETED");
  assert.strictEqual(replay.data.replayed, true);
  assert.strictEqual(changed && votesOf(changed.voteEntries), originalVotes.replace(`${target.contestCandidateId}:${target.votesReceived}`, `${target.contestCandidateId}:${corrected}`));
  assert.strictEqual(partyContestant?.votes, corrected);
  assert.strictEqual(comparisonContestant?.votes, corrected);
  assert.strictEqual(changed?.evidenceFiles.map((file) => file.fileKey).sort().join(), originalKeys.join());
  assert.strictEqual(countingMid?.status, "COMPLETED");
  assert.strictEqual(countingMid?.updatedAt.toISOString(), countingBefore?.updatedAt.toISOString());
  assert.strictEqual(audit?.user?.id, assignment.user.id);
  assert.strictEqual(audit?.metadata?.previousCount, target.votesReceived);
  assert.strictEqual(audit?.metadata?.correctedCount, corrected);
  assert.ok(audit?.metadata?.reason);
  assert.strictEqual(restore.status, 201);
  assert.strictEqual(after && votesOf(after.voteEntries), originalVotes);
  assert.strictEqual(after?.verificationStatus, "PENDING_REVIEW");
  assert.strictEqual(countingAfter?.status, "COMPLETED");
  assert.ok(versions >= versionsBefore + 2);
  console.log("uat final correction passed");
}

main()
  .catch(async (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

const assert = require("assert");
const axios = require("axios");
const jwt = require("jsonwebtoken");
const { PrismaClient } = require("@prisma/client");

export {};

const { requireIsolatedApi } = require("./helpers/refuse-working");
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const startedAt = new Date();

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

async function main() {
  const station = await prisma.pollingStation.findFirst({
    where: { stationNumber: "PS-001", contestLinks: { some: { contest: { constituency: { code: "NA-901" } } } } },
    include: {
      contestLinks: {
        where: { contest: { constituency: { code: "NA-901" } } },
        include: { contest: { include: { constituency: { include: { election: true } } } } },
      },
    },
  });
  assert.ok(station, "NA-901 PS-001 was not found");
  const contest = station.contestLinks[0].contest;
  const finalResult = await prisma.resultSubmission.findFirst({
    where: {
      contestId: contest.id,
      pollingStationId: station.id,
      reportKind: "STATION_COMPLETE_RESULT",
      isLatestAccepted: true,
    },
    include: { voteEntries: true, evidenceFiles: { orderBy: { createdAt: "asc" } } },
  });
  assert.ok(finalResult, "PS-001 has no completed station result");
  const counting = await prisma.stationCountingState.findUnique({
    where: {
      organizationId_contestId_pollingStationId: {
        organizationId: finalResult.organizationId,
        contestId: contest.id,
        pollingStationId: station.id,
      },
    },
  });
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: finalResult.organizationId } });
  const votesBefore = finalResult.voteEntries.map((entry) => `${entry.id}:${entry.votesReceived}`).sort().join();
  const originalStatus = finalResult.verificationStatus;
  const partyAdmin = await prisma.user.findFirst({
    where: { organizationId: finalResult.organizationId, role: "PARTY_ADMIN", status: "ACTIVE", refreshTokenHash: { not: null } },
    orderBy: { createdAt: "asc" },
  });
  const outsiderResult = await prisma.resultSubmission.findFirst({
    where: { organizationId: { not: finalResult.organizationId }, isLatestAccepted: true },
    select: { id: true, verificationStatus: true, organizationId: true },
  });
  const agent = await prisma.user.findFirst({
    where: { organizationId: finalResult.organizationId, role: "POLLING_AGENT", status: "ACTIVE", refreshTokenHash: { not: null } },
  });
  const candidate = await prisma.user.findFirst({
    where: { organizationId: finalResult.organizationId, role: "CANDIDATE", status: "ACTIVE", refreshTokenHash: { not: null } },
  });
  const superAdmin = await prisma.user.findFirst({
    where: { role: "SUPER_ADMIN", status: "ACTIVE", refreshTokenHash: { not: null } },
  });
  const adminToken = partyAdmin ? tokenFor(partyAdmin) : null;
  assert.ok(adminToken, "The UAT party admin has no active session that can be used for this check");
  const adminHeaders = { Authorization: `Bearer ${adminToken}` };

  const beforeStations = await axios.get(`${baseURL}/results/party-reported/contests/${contest.id}/stations`, { headers: adminHeaders, validateStatus: () => true });
  const beforeRow = beforeStations.data.stations?.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
  console.log("party", organization.name);
  console.log("contest", contest.constituency.code, contest.constituency.election.title);
  console.log("counting", counting?.status || "none");
  console.log("photos", finalResult.evidenceFiles.length);
  console.log("verification before", originalStatus);
  console.log("dashboard files", beforeRow?.evidenceFiles?.length, "review target", beforeRow?.reviewSubmissionId === finalResult.id);

  const missingReason = await axios.post(`${baseURL}/agents/results/${finalResult.id}/review`, { status: "DISPUTED", reason: "no" }, { headers: adminHeaders, validateStatus: () => true });
  const agentReview = agent && tokenFor(agent)
    ? await axios.post(`${baseURL}/agents/results/${finalResult.id}/review`, { status: "VERIFIED" }, { headers: { Authorization: `Bearer ${tokenFor(agent)}` }, validateStatus: () => true })
    : { status: 0 };
  const candidateReview = candidate && tokenFor(candidate)
    ? await axios.post(`${baseURL}/agents/results/${finalResult.id}/review`, { status: "VERIFIED" }, { headers: { Authorization: `Bearer ${tokenFor(candidate)}` }, validateStatus: () => true })
    : { status: 0 };
  const superReview = superAdmin && tokenFor(superAdmin)
    ? await axios.post(`${baseURL}/agents/results/${finalResult.id}/review`, { status: "VERIFIED" }, { headers: { Authorization: `Bearer ${tokenFor(superAdmin)}` }, validateStatus: () => true })
    : { status: 0 };
  const outsiderReview = outsiderResult
    ? await axios.post(`${baseURL}/agents/results/${outsiderResult.id}/review`, { status: "VERIFIED" }, { headers: adminHeaders, validateStatus: () => true })
    : { status: 0 };
  const outsiderAfter = outsiderResult
    ? await prisma.resultSubmission.findUnique({ where: { id: outsiderResult.id }, select: { verificationStatus: true } })
    : null;

  const verified = await axios.post(`${baseURL}/agents/results/${finalResult.id}/review`, { status: "VERIFIED" }, { headers: adminHeaders, validateStatus: () => true });
  const afterVerified = await axios.get(`${baseURL}/results/party-reported/contests/${contest.id}/stations`, { headers: adminHeaders, validateStatus: () => true });
  const verifiedRow = afterVerified.data.stations?.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
  const partyDashboard = await axios.get(`${baseURL}/results/party-reported/party`, { headers: adminHeaders, validateStatus: () => true });
  const partyContest = partyDashboard.data?.contests?.find((row: { contestId: string }) => row.contestId === contest.id) || partyDashboard.data?.rows?.find((row: { contestId: string }) => row.contestId === contest.id);
  const disputed = await axios.post(
    `${baseURL}/agents/results/${finalResult.id}/review`,
    { status: "DISPUTED", reason: "UAT check: the Form-45 photo needs another look." },
    { headers: adminHeaders, validateStatus: () => true },
  );
  const afterDisputed = await axios.get(`${baseURL}/results/party-reported/contests/${contest.id}/stations`, { headers: adminHeaders, validateStatus: () => true });
  const disputedRow = afterDisputed.data.stations?.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
  let candidateStatus = "not checked";
  if (candidate && tokenFor(candidate)) {
    const candidateStations = await axios.get(`${baseURL}/results/party-reported/contests/${contest.id}/stations`, {
      headers: { Authorization: `Bearer ${tokenFor(candidate)}` },
      validateStatus: () => true,
    });
    const candidateRow = candidateStations.data.stations?.find((row: { pollingStationId: string }) => row.pollingStationId === station.id);
    candidateStatus = `${candidateStations.status} ${candidateRow?.verificationStatusLabel || candidateRow?.verificationStatus || "missing"}`;
  }
  const votesAfter = await prisma.candidateVoteEntry.findMany({ where: { submissionId: finalResult.id }, select: { id: true, votesReceived: true } });
  const votesJoined = votesAfter.map((entry) => `${entry.id}:${entry.votesReceived}`).sort().join();
  const countingAfter = await prisma.stationCountingState.findUnique({
    where: {
      organizationId_contestId_pollingStationId: {
        organizationId: finalResult.organizationId,
        contestId: contest.id,
        pollingStationId: station.id,
      },
    },
  });
  const audits = await prisma.auditLog.findMany({
    where: {
      createdAt: { gte: startedAt },
      action: { in: ["RESULT_VERIFIED", "RESULT_DISPUTED"] },
      organizationId: finalResult.organizationId,
    },
    include: { user: { select: { role: true } } },
    orderBy: { createdAt: "asc" },
  });

  console.log("short reason", missingReason.status, text(missingReason.data));
  console.log("agent", agentReview.status, "candidate", candidateReview.status, "super", superReview.status, "other party", outsiderReview.status, text(outsiderReview.data));
  console.log("verify", verified.status, verified.data?.verificationStatus, verified.data?.previousStatus);
  console.log("station after verify", verifiedRow?.verificationStatusLabel, "summary verified", partyContest?.verifiedStations ?? afterVerified.data.verifiedStations);
  console.log("dispute", disputed.status, disputed.data?.verificationStatus);
  console.log("station after dispute", disputedRow?.verificationStatusLabel, "files", disputedRow?.evidenceFiles?.length);
  console.log("candidate portal", candidateStatus);
  console.log("votes unchanged", votesBefore === votesJoined);
  console.log("counting unchanged", (counting?.status || null) === (countingAfter?.status || null));
  console.log(
    "audit",
    audits.map((row) => `${row.user?.role || "none"} ${row.action} ${row.metadata?.previousStatus} -> ${row.metadata?.newStatus} ${row.metadata?.reason || ""} ${row.createdAt.toISOString()}`).join(" | "),
  );

  assert.strictEqual(missingReason.status, 400);
  assert.strictEqual(agentReview.status, 403);
  assert.strictEqual(candidateReview.status, 403);
  assert.strictEqual(superReview.status, 403);
  assert.ok(outsiderReview.status === 403 || outsiderReview.status === 404);
  assert.strictEqual(outsiderAfter?.verificationStatus, outsiderResult?.verificationStatus);
  assert.strictEqual(verified.status, 201);
  assert.strictEqual(verifiedRow?.verificationStatus, "VERIFIED");
  assert.strictEqual(verifiedRow?.verificationStatusLabel, "Verified");
  assert.strictEqual(disputed.status, 201);
  assert.strictEqual(disputedRow?.verificationStatus, "DISPUTED");
  assert.strictEqual(disputedRow?.verificationStatusLabel, "Disputed");
  assert.ok(disputedRow?.evidenceFiles?.length >= 1);
  assert.strictEqual(votesBefore, votesJoined);
  assert.strictEqual(counting?.status || null, countingAfter?.status || null);
  assert.ok(audits.some((row) => row.action === "RESULT_VERIFIED" && row.metadata?.previousStatus === originalStatus && row.metadata?.newStatus === "VERIFIED"));
  assert.ok(audits.some((row) => row.action === "RESULT_DISPUTED" && row.metadata?.previousStatus === "VERIFIED" && row.metadata?.newStatus === "DISPUTED" && row.metadata?.reason));
  console.log("uat verification workflow passed");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const station = await prisma.pollingStation.findFirst({
      where: { stationNumber: "PS-001", contestLinks: { some: { contest: { constituency: { code: "NA-901" } } } } },
      include: { contestLinks: { where: { contest: { constituency: { code: "NA-901" } } }, select: { contestId: true } } },
    });
    const contestId = station?.contestLinks[0]?.contestId;
    if (station && contestId) {
      const finalResult = await prisma.resultSubmission.findFirst({
        where: { contestId, pollingStationId: station.id, reportKind: "STATION_COMPLETE_RESULT", isLatestAccepted: true },
        select: { id: true },
      });
      if (finalResult) {
        const original = await prisma.auditLog.findFirst({
          where: { createdAt: { gte: startedAt }, action: "RESULT_VERIFIED", entityType: "ResultReviewEvent" },
          select: { metadata: true },
        });
        const previous = (original?.metadata as { previousStatus?: string } | null)?.previousStatus;
        if (previous) {
          await prisma.resultSubmission.update({ where: { id: finalResult.id }, data: { verificationStatus: previous as never } });
        }
        await prisma.resultReviewEvent.deleteMany({ where: { submissionId: finalResult.id, createdAt: { gte: startedAt } } });
        const submission = await prisma.resultSubmission.findUnique({ where: { id: finalResult.id }, select: { organizationId: true } });
        await prisma.auditLog.deleteMany({
          where: {
            createdAt: { gte: startedAt },
            action: { in: ["RESULT_VERIFIED", "RESULT_DISPUTED"] },
            organizationId: submission?.organizationId,
          },
        });
      }
    }
    const restored = station && contestId
      ? await prisma.resultSubmission.findFirst({
          where: { contestId, pollingStationId: station.id, reportKind: "STATION_COMPLETE_RESULT", isLatestAccepted: true },
          select: { verificationStatus: true, voteEntries: { select: { votesReceived: true } } },
        })
      : null;
    if (restored) console.log("restored verification", restored.verificationStatus, "vote rows", restored.voteEntries.length);
    await prisma.$disconnect();
  });

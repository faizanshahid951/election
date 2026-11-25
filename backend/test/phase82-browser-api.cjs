const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");

const base = process.env.API || "http://127.0.0.1:3000";
const orgId = "f90b6441-6b05-4393-b7c7-9b196cc6312a";
const adminEmail = "p82admin@example.invalid";
const password = "EcLocal82!test";
const candEmail = "p82cand@example.invalid";
const agentEmail = "p82agent@example.invalid";

async function req(path, token, body, method, extra = {}) {
  const res = await fetch(base + path, {
    method: method || (body ? "POST" : "GET"),
    headers: {
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(body && !(body instanceof FormData) ? { body: JSON.stringify(body) } : body ? { body } : {}),
    ...extra,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function login(email) {
  return req("/auth/login", null, { emailOrPhone: email, password });
}

(async () => {
  const db = new PrismaClient();
  const results = [];
  const log = (name, ok, extra) => {
    results.push({ name, ok, extra });
    console.log((ok ? "PASS" : "FAIL") + " " + name + (extra ? " " + extra : ""));
  };
  try {
    const election = await db.election.findFirst({ where: { isSynthetic: true } });
    const contest = await db.electionContest.findFirst({
      where: { constituency: { code: "NA-118" } },
    });
    const admin = await login(adminEmail);
    log("party-admin-login", admin.status === 200, String(admin.status));

    const existing = await db.user.findUnique({ where: { email: candEmail } });
    if (!existing) {
      const reg = await req("/auth/register-candidate", null, {
        fullName: "P82 Candidate",
        email: candEmail,
        phone: "03001234821",
        password,
        organizationId: orgId,
        requestedElectionId: election.id,
        requestedConstituencyCode: "NA-118",
      });
      log("candidate-register", reg.status === 201 || reg.status === 200, String(reg.status) + " " + (reg.data.message || JSON.stringify(reg.data)));
    } else log("candidate-register", true, "already existed");

    const pending = await req("/party/candidates/pending", admin.data.accessToken);
    log("list-pending", pending.status === 200, "n=" + (pending.data?.length ?? "?"));
    const request = (pending.data || []).find((row) => row.email === candEmail);
    if (request) {
      const contestId = request.contests?.[0]?.id || contest.id;
      const approve = await req("/party/candidates/" + request.id + "/approve", admin.data.accessToken, { contestId });
      log("approve-candidate", approve.status === 201 || approve.status === 200, String(approve.status) + " " + (approve.data.message || ""));
    } else log("approve-candidate", false, "no pending request");

    const cand = await login(candEmail);
    log("candidate-login", cand.status === 200, String(cand.status));
    const contests = await req("/polling/contests", cand.data.accessToken);
    log("candidate-contests", contests.status === 200 && contests.data?.length > 0, String(contests.status) + " n=" + contests.data?.length);
    const contestId = contests.data?.[0]?.id || contest.id;
    const stationNumber = "P82-" + Date.now().toString().slice(-6);
    const station = await req("/polling/contests/" + contestId + "/stations", cand.data.accessToken, {
      stationNumber,
      name: "P82 Isolated Booth",
      province: "Punjab",
      district: "Lahore",
      area: "Test Area",
      fullAddress: "1 Isolated Street",
      registeredVoters: 500,
    });
    log("create-station", station.status === 201 || station.status === 200, String(station.status) + " " + (station.data?.id || JSON.stringify(station.data)));
    const stationId = station.data?.id;
    const invite = await req("/agents/invite", cand.data.accessToken, {
      emailOrPhone: agentEmail,
      pollingStationId: stationId,
      contestId,
    });
    log("invite-agent", invite.status === 201, String(invite.status) + " " + (invite.data?.invitationToken ? "token" : JSON.stringify(invite.data)));
    const token = invite.data?.invitationToken;
    const activate = await req("/auth/activate-agent", null, { token, password });
    log("activate-agent", activate.status === 200, String(activate.status));
    const agents = await req("/polling/contests/" + contestId, cand.data.accessToken);
    const agentUser = (agents.data?.agents || []).find((row) => row.email === agentEmail);
    log("list-agents", Boolean(agentUser), agentUser?.id || "missing");
    if (agentUser && stationId) {
      const assign = await req("/polling/contests/" + contestId + "/assignments", cand.data.accessToken, {
        stationId,
        userId: agentUser.id,
      });
      log("assign-agent", assign.status === 201 || assign.status === 200, String(assign.status));
    } else log("assign-agent", false, "skipped");

    const agent = await login(agentEmail);
    log("agent-login", agent.status === 200, String(agent.status));
    const ballot = await req("/agents/results/ballot/" + contestId, agent.data.accessToken);
    log("ballot", ballot.status === 200, "candidates=" + (ballot.data?.candidates?.length || ballot.data?.length || 0));
    const candidates = ballot.data?.candidates || ballot.data || [];
    const votes = candidates.map((row, i) => ({ contestCandidateId: row.id, votesReceived: i === 0 ? 10 : 5 }));
    const valid = votes.reduce((s, v) => s + v.votesReceived, 0);
    const submit = await req("/agents/results/submit", agent.data.accessToken, {
      pollingStationId: stationId,
      contestId,
      idempotencyKey: randomUUID(),
      totalBallotsCast: valid + 1,
      validBallots: valid,
      rejectedBallots: 1,
      votes,
    });
    log(
      "submit-result",
      submit.status === 201 && submit.data?.numericalStatus === "PROVISIONAL_ACCEPTED",
      String(submit.status) + " " + submit.data?.numericalStatus,
    );
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    const form = new FormData();
    form.append("file", new Blob([jpeg], { type: "image/jpeg" }), "form45.jpg");
    const evid = await fetch(base + "/agents/results/" + submit.data.id + "/evidence", {
      method: "POST",
      headers: { Authorization: "Bearer " + agent.data.accessToken },
      body: form,
    });
    log("form45-upload", evid.status === 201, String(evid.status));
    const correct = await req("/agents/results/" + submit.data.id + "/correct", agent.data.accessToken, {
      pollingStationId: stationId,
      contestId,
      idempotencyKey: randomUUID(),
      expectedVersion: submit.data.version,
      reason: "Isolated correction",
      totalBallotsCast: valid + 2,
      validBallots: valid + 1,
      rejectedBallots: 1,
      votes: votes.map((row, i) => ({ ...row, votesReceived: row.votesReceived + (i === 0 ? 1 : 0) })),
    });
    log("correct-result", correct.status === 201, String(correct.status) + " v=" + correct.data?.version);
    const review = await req("/agents/results/review-queue", admin.data.accessToken);
    const item = (review.data || []).find((row) => row.id === correct.data?.id || row.id === submit.data.id);
    const latestId = correct.data?.id || submit.data.id;
    const verdict = await req("/agents/results/" + latestId + "/review", admin.data.accessToken, { status: "VERIFIED" });
    log("party-verify", verdict.status === 201 || verdict.status === 200, String(verdict.status) + " " + verdict.data?.verificationStatus);
    const dashC = await req("/results/candidate/dashboard", cand.data.accessToken);
    const dashP = await req("/results/party/dashboard", admin.data.accessToken);
    log("candidate-dashboard", dashC.status === 200 && dashC.data?.reportedStations >= 1, "reported=" + dashC.data?.reportedStations);
    log("party-dashboard", dashP.status === 200, "contests=" + dashP.data?.contests?.length);
    const report = await fetch(base + "/reports/export?type=party-overview&format=csv", {
      headers: { Authorization: "Bearer " + admin.data.accessToken },
    });
    log("report-csv", report.status === 200, String(report.status));
    const audit = await req("/audit-logs", admin.data.accessToken);
    log("audit-log", audit.status === 200 && audit.data?.rows?.length > 0, "n=" + audit.data?.rows?.length);
    const seats = await db.constituency.count({ where: { isSynthetic: true } });
    log("synthetic-seats", seats === 200, String(seats));
  } finally {
    await db.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  if (failed.length) process.exitCode = 1;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

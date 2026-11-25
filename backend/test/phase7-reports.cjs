const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function phase7({ app, db, account, login, request, tag, a, b, bt, station, contest, admin }) {
  const election = await db.election.findUniqueOrThrow({ where: { id: station.constituency.electionId } });
  const previous = election.status;
  let own;
  try {
    await db.election.update({ where: { id: election.id }, data: { status: "POLLING_ACTIVE" } });
    own = await db.electionContest.create({ data: { constituencyId: station.constituencyId, contestTitle: "=CMD " + tag } });
    const alpha = await db.contestCandidate.create({ data: { contestId: own.id, candidateName: "Report A", partyName: "A", ballotNumber: 1 } });
    const beta = await db.contestCandidate.create({ data: { contestId: own.id, candidateName: "Report B", partyName: "B", ballotNumber: 2 } });
    await db.stationContestLink.create({ data: { pollingStationId: station.id, contestId: own.id } });
    const agent = await account("POLLING_AGENT", a, "p7agent");
    await db.pollingAgentAssignment.create({
      data: { organizationId: a.id, userId: agent.id, pollingStationId: station.id, contestId: own.id, assignedByUserId: admin.id, status: "ACTIVE" },
    });
    const token = (await login(agent)).data.accessToken;
    const adminToken = (await login(admin)).data.accessToken;
    assert.equal((await request("/reports/election-overview", token)).status, 403);
    const empty = await request("/reports/pending-results", adminToken);
    assert.equal(empty.status, 200);
    assert.ok(empty.data.pendingStations >= 1);
    assert.equal(empty.data.rows.every((row) => row.votes === null || row.reportingStatus === "pending"), true);
    const body = {
      pollingStationId: station.id,
      contestId: own.id,
      idempotencyKey: randomUUID(),
      totalBallotsCast: 10,
      validBallots: 9,
      rejectedBallots: 1,
      votes: [
        { contestCandidateId: alpha.id, votesReceived: 6 },
        { contestCandidateId: beta.id, votesReceived: 3 },
      ],
    };
    assert.equal((await request("/agents/results/submit", token, body)).status, 201);
    const overview = await request("/reports/election-overview", adminToken);
    assert.equal(overview.status, 200);
    assert.ok(overview.data.disclaimer.includes("Internal provisional"));
    assert.ok(overview.data.reportedStations >= 1);
    const candidates = await request("/reports/candidate-results?contestId=" + own.id, adminToken);
    assert.equal(candidates.status, 200);
    const votes = candidates.data.candidates.map((row) => row.votes).sort();
    assert.deepEqual(votes, [3, 6]);
    assert.equal((await request("/reports/party-overview", bt)).status, 200);
    const other = await request("/reports/party-overview?organizationId=" + a.id, bt);
    assert.equal(other.status, 403);
    const candidateUser = await account("CANDIDATE", a, "p7cand");
    await db.candidateProfile.create({ data: { organizationId: a.id, userId: candidateUser.id, assignedContestId: contest.id } });
    const candToken = (await login(candidateUser)).data.accessToken;
    assert.equal((await request("/reports/candidate-results?contestId=" + own.id, candToken)).status, 404);
    const logs = await request("/audit-logs", adminToken);
    assert.equal(logs.status, 200);
    assert.equal((await request("/audit-logs?organizationId=" + a.id, bt)).status, 403);
    const leaked = (await request("/audit-logs", bt)).data.rows.every((row) => !row.organizationId || row.organizationId === b.id);
    assert.equal(leaked, true);
    const base = await app.getUrl();
    const csv = await fetch(base + "/reports/export?type=party-overview&format=csv", { headers: { Authorization: "Bearer " + adminToken } });
    assert.equal(csv.status, 200);
    const csvText = await csv.text();
    assert.match(csvText, /Internal provisional/);
    assert.match(csvText, /'=CMD/);
    const xlsx = await fetch(base + "/reports/export?type=election-overview&format=xlsx", { headers: { Authorization: "Bearer " + adminToken } });
    assert.equal(xlsx.status, 200);
    assert.match(xlsx.headers.get("content-type") || "", /spreadsheetml/);
    const pdf = await fetch(base + "/reports/export?type=pending-results&format=pdf", { headers: { Authorization: "Bearer " + adminToken } });
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers.get("content-type") || "", /pdf/);
    const blank = await fetch(base + "/reports/export?type=corrections&format=csv", { headers: { Authorization: "Bearer " + adminToken } });
    assert.equal(blank.status, 200);
    assert.match(await blank.text(), /No rows|Disclaimer|Internal provisional/i);
    console.log("PASS phase 7 reports, exports, isolation, and audit scope");
  } finally {
    await db.election.update({ where: { id: election.id }, data: { status: previous } });
    if (own) {
      await db.resultSubmission.deleteMany({ where: { contestId: own.id } });
      await db.pollingAgentAssignment.deleteMany({ where: { contestId: own.id } });
      await db.candidateProfile.deleteMany({ where: { assignedContestId: own.id } });
      await db.electionContest.delete({ where: { id: own.id } }).catch(() => {});
    }
  }
};

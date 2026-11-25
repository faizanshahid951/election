const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { io } = require("socket.io-client");

module.exports = async function phase6({ app, db, account, login, request, tag, a, b, bt, station, contest, admin }) {
  const election = await db.election.findUniqueOrThrow({ where: { id: station.constituency.electionId } });
  const previous = election.status;
  let own;
  let station2;
  try {
    await db.election.update({ where: { id: election.id }, data: { status: "POLLING_ACTIVE" } });
    own = await db.electionContest.create({ data: { constituencyId: station.constituencyId, contestTitle: "Phase 6 " + tag } });
    const alpha = await db.contestCandidate.create({ data: { contestId: own.id, candidateName: "Tie A", partyName: "A", ballotNumber: 1 } });
    const beta = await db.contestCandidate.create({ data: { contestId: own.id, candidateName: "Tie B", partyName: "B", ballotNumber: 2 } });
    await db.stationContestLink.create({ data: { pollingStationId: station.id, contestId: own.id } });
    station2 = await db.pollingStation.create({
      data: {
        constituencyId: station.constituencyId,
        stationNumber: "P6" + tag.slice(0, 6),
        name: "Second station",
        province: station.province,
        district: station.district,
        area: "Test",
        fullAddress: "Test",
        isSynthetic: true,
      },
    });
    await db.stationContestLink.create({ data: { pollingStationId: station2.id, contestId: own.id } });
    const candidate = await account("CANDIDATE", a, "p6candidate");
    await db.candidateProfile.create({ data: { organizationId: a.id, userId: candidate.id, assignedContestId: own.id } });
    const agent = await account("POLLING_AGENT", a, "p6agent");
    const extra = await account("POLLING_AGENT", a, "p6extra");
    await db.pollingAgentAssignment.create({
      data: { organizationId: a.id, userId: agent.id, pollingStationId: station.id, contestId: own.id, assignedByUserId: admin.id, status: "ACTIVE" },
    });
    await db.pollingAgentAssignment.create({
      data: { organizationId: a.id, userId: extra.id, pollingStationId: station.id, contestId: own.id, assignedByUserId: admin.id, status: "ACTIVE" },
    });
    const token = (await login(agent)).data.accessToken;
    const candidateToken = (await login(candidate)).data.accessToken;
    const adminToken = (await login(admin)).data.accessToken;
    const empty = await request("/results/candidate/dashboard", candidateToken);
    assert.equal(empty.status, 200);
    assert.equal(empty.data.reportedStations, 0);
    assert.equal(empty.data.expectedStations, 2);
    assert.equal(empty.data.candidates[0].votes, null);
    const body = (key, votes = [5, 5]) => ({
      pollingStationId: station.id,
      contestId: own.id,
      idempotencyKey: key,
      totalBallotsCast: 10,
      validBallots: 10,
      rejectedBallots: 0,
      votes: [
        { contestCandidateId: alpha.id, votesReceived: votes[0] },
        { contestCandidateId: beta.id, votesReceived: votes[1] },
      ],
    });
    const key = randomUUID();
    assert.equal((await request("/agents/results/submit", token, body(key))).status, 201);
    assert.equal((await request("/agents/results/submit", token, body(key))).status, 201);
    const summary = await request("/results/contests/" + own.id + "/summary", adminToken);
    assert.equal(summary.status, 200);
    assert.equal(summary.data.reportedStations, 1);
    assert.equal(summary.data.pendingStations, 1);
    assert.equal(summary.data.candidates.every((row) => row.votes === 5), true);
    assert.equal(summary.data.organizationStatus, "tied");
    assert.equal(summary.data.margin, 0);
    const other = await request("/results/contests/" + own.id + "/summary", bt);
    assert.equal(other.status, 404);
    const wrongCandidate = await account("CANDIDATE", a, "p6other");
    await db.candidateProfile.create({ data: { organizationId: a.id, userId: wrongCandidate.id, assignedContestId: contest.id } });
    const locked = await request("/results/contests/" + own.id + "/summary", (await login(wrongCandidate)).data.accessToken);
    assert.equal(locked.status, 404);
    const corrected = await request("/agents/results/" + (await db.resultSubmission.findFirst({ where: { contestId: own.id, isLatestAccepted: true } })).id + "/correct", token, {
      ...body(randomUUID(), [8, 2]),
      expectedVersion: 1,
      reason: "Recounted the form",
    });
    assert.equal(corrected.status, 201);
    const after = await request("/results/contests/" + own.id + "/candidates", adminToken);
    assert.deepEqual(after.data.candidates.map((row) => row.votes).sort(), [2, 8]);
    assert.equal(after.data.reportedStations, 1);
    await db.election.update({ where: { id: election.id }, data: { status: "ARCHIVED" } });
    assert.equal((await request("/results/contests/" + own.id + "/summary", adminToken)).status, 200);
    await db.user.update({ where: { id: admin.id }, data: { status: "SUSPENDED" } });
    assert.equal((await request("/results/party/dashboard", adminToken)).status, 401);
    await db.user.update({ where: { id: admin.id }, data: { status: "ACTIVE" } });
    const freshAdmin = (await login(admin)).data.accessToken;
    const party = await request("/results/party/dashboard", freshAdmin);
    assert.equal(party.status, 200);
    assert.ok(party.data.contests.some((row) => row.contestId === own.id));
    const base = await app.getUrl();
    const denied = await new Promise((resolve) => {
      const socket = io(base, { auth: { token: bt }, reconnection: false });
      socket.on("connect", () => socket.emit("subscribe", { contestId: own.id }));
      socket.on("subscription.denied", () => {
        socket.close();
        resolve("denied");
      });
      socket.on("connect_error", () => {
        socket.close();
        resolve("denied");
      });
      setTimeout(() => {
        socket.close();
        resolve("timeout");
      }, 3000);
    });
    assert.equal(denied, "denied");
    console.log("PASS phase 6 aggregation, isolation, correction totals, archive read, and socket denial");
  } finally {
    await db.election.update({ where: { id: election.id }, data: { status: previous } });
    if (own) {
      await db.resultSubmission.deleteMany({ where: { contestId: own.id } });
      await db.pollingAgentAssignment.deleteMany({ where: { contestId: own.id } });
      await db.candidateProfile.deleteMany({ where: { assignedContestId: own.id } });
      await db.electionContest.delete({ where: { id: own.id } }).catch(() => {});
    }
    if (station2) await db.pollingStation.delete({ where: { id: station2.id } }).catch(() => {});
  }
};

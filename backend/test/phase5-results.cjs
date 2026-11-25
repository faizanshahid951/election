const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

module.exports = async function phase5({ app, db, account, login, request, tag, a, b, bt, station, contest }) {
  const election = await db.election.findUniqueOrThrow({ where: { id: station.constituency.electionId } });
  const previousStatus = election.status;
  let existingLink;
  let alpha;
  let beta;
  let station2;
  let ownContest;
  try {
  await db.election.update({ where: { id: election.id }, data: { status: "POLLING_ACTIVE" } });
  ownContest = await db.electionContest.create({
    data: { constituencyId: station.constituencyId, contestTitle: "Phase 5 " + tag },
  });
  contest = ownContest;
  existingLink = null;
  await db.stationContestLink.create({ data: { pollingStationId: station.id, contestId: contest.id } });
  alpha = await db.contestCandidate.create({
    data: { contestId: contest.id, candidateName: "Alpha " + tag, partyName: "A", ballotNumber: 900 },
  });
  beta = await db.contestCandidate.create({
    data: { contestId: contest.id, candidateName: "Beta " + tag, partyName: "B", ballotNumber: 901 },
  });
  const agent = await account("POLLING_AGENT", a, "agent");
  const outsider = await account("POLLING_AGENT", a, "outsider");
  await db.pollingAgentAssignment.create({
    data: {
      organizationId: a.id,
      userId: agent.id,
      pollingStationId: station.id,
      contestId: contest.id,
      assignedByUserId: agent.id,
      status: "ACTIVE",
    },
  });
  const token = (await login(agent)).data.accessToken;
  const outsiderToken = (await login(outsider)).data.accessToken;
  const assignments = await request("/agents/results/assignments", token);
  assert.equal(assignments.status, 200);
  assert.equal(assignments.data.length, 1);
  const ballot = await request("/agents/results/ballot/" + contest.id, token);
  assert.equal(ballot.status, 200);
  const body = (key, votes = [4, 6], valid = 10, rejected = 2) => ({
    pollingStationId: station.id,
    contestId: contest.id,
    idempotencyKey: key,
    totalBallotsCast: valid + rejected,
    validBallots: valid,
    rejectedBallots: rejected,
    votes: [
      { contestCandidateId: alpha.id, votesReceived: votes[0] },
      { contestCandidateId: beta.id, votesReceived: votes[1] },
    ],
  });
  const bad = await request("/agents/results/submit", token, body(randomUUID(), [-1, 11], 10, 0));
  assert.equal(bad.status, 400);
  const arithmetic = await request("/agents/results/submit", token, body(randomUUID(), [1, 1], 10, 0));
  assert.equal(arithmetic.status, 400);
  assert.equal((await request("/agents/results/submit", token, { ...body(randomUUID()), pollingStationId: randomUUID() })).status, 403);
  const otherContest = await db.electionContest.findFirstOrThrow({ where: { id: { not: contest.id } } });
  assert.equal((await request("/agents/results/submit", token, { ...body(randomUUID()), contestId: otherContest.id })).status, 403);
  assert.equal((await request("/agents/results/submit", outsiderToken, body(randomUUID()))).status, 403);
  await db.user.update({ where: { id: outsider.id }, data: { status: "DEACTIVATED" } });
  assert.equal((await request("/agents/results/submit", outsiderToken, body(randomUUID()))).status, 401);
  const key = randomUUID();
  const created = await request("/agents/results/submit", token, body(key));
  assert.equal(created.status, 201);
  assert.equal(created.data.numericalStatus, "PROVISIONAL_ACCEPTED");
  assert.equal(created.data.evidenceStatus, "EVIDENCE_PENDING");
  assert.equal(created.data.label, "Internal provisional result");
  const replay = await request("/agents/results/submit", token, body(key));
  assert.equal(replay.status, 201);
  assert.equal(replay.data.id, created.data.id);
  assert.equal(replay.data.replayed, true);
  assert.equal((await request("/agents/results/submit", token, body(key, [5, 5]))).status, 409);
  const conflict = await request("/agents/results/submit", token, body(randomUUID(), [5, 5]));
  assert.equal(conflict.status, 409);
  const base = await app.getUrl();
  const raceKeyA = randomUUID();
  const raceKeyB = randomUUID();
  station2 = await db.pollingStation.create({
    data: {
      constituencyId: station.constituencyId,
      stationNumber: "P5" + tag.slice(0, 8),
      name: "Phase 5 station",
      province: station.province,
      district: station.district,
      area: "Test",
      fullAddress: "Test",
      isSynthetic: true,
    },
  });
  await db.stationContestLink.create({ data: { pollingStationId: station2.id, contestId: contest.id } });
  await db.pollingAgentAssignment.create({
    data: {
      organizationId: a.id,
      userId: agent.id,
      pollingStationId: station2.id,
      contestId: contest.id,
      assignedByUserId: agent.id,
      status: "ACTIVE",
    },
  });
  const raced = await Promise.all(
    [raceKeyA, raceKeyB].map((idempotencyKey) =>
      fetch(base + "/agents/results/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ ...body(idempotencyKey), pollingStationId: station2.id }),
      }),
    ),
  );
  assert.deepEqual(raced.map((response) => response.status).sort(), [201, 409]);
  const latest = await db.resultSubmission.count({
    where: { organizationId: a.id, contestId: contest.id, pollingStationId: station2.id, isLatestAccepted: true },
  });
  assert.equal(latest, 1);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const form = new FormData();
  form.append("file", new Blob([png], { type: "image/png" }), "form45.png");
  const uploaded = await fetch(base + "/agents/results/" + created.data.id + "/evidence", {
    method: "POST",
    headers: { Authorization: "Bearer " + token },
    body: form,
  });
  assert.equal(uploaded.status, 201);
  const votes = await db.candidateVoteEntry.findMany({ where: { submissionId: created.data.id } });
  assert.deepEqual(votes.map((vote) => vote.votesReceived).sort(), [4, 6]);
  const attached = await db.resultSubmission.findUniqueOrThrow({ where: { id: created.data.id } });
  assert.equal(attached.evidenceStatus, "EVIDENCE_ATTACHED");
  assert.ok(attached.evidenceAttachedAt);
  const evidence = await db.resultEvidence.findFirstOrThrow({ where: { submissionId: created.data.id } });
  assert.equal((await request("/agents/results/" + created.data.id + "/evidence/" + evidence.id, bt)).status, 404);
  const readable = await fetch(base + "/agents/results/" + created.data.id + "/evidence/" + evidence.id, {
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(readable.status, 200);
  const corrected = await request(
    "/agents/results/" + created.data.id + "/correct",
    token,
    { ...body(randomUUID(), [7, 3]), expectedVersion: 1, reason: "Checked the form again" },
  );
  assert.equal(corrected.status, 201);
  assert.equal(corrected.data.version, 2);
  assert.equal(corrected.data.numericalStatus, "PROVISIONAL_ACCEPTED");
  const history = await db.resultSubmission.findMany({
    where: { organizationId: a.id, contestId: contest.id, pollingStationId: station.id },
    orderBy: { version: "asc" },
  });
  assert.equal(history.length, 2);
  assert.equal(history[0].numericalStatus, "SUPERSEDED");
  assert.equal(history[0].isLatestAccepted, false);
  assert.equal(history[1].isLatestAccepted, true);
  const priorVotes = await db.candidateVoteEntry.findMany({ where: { submissionId: history[0].id } });
  assert.deepEqual(priorVotes.map((vote) => vote.votesReceived).sort(), [4, 6]);
  assert.equal(await db.resultEvidence.count({ where: { submissionId: history[0].id } }), 1);
  assert.equal(
    await db.resultSubmission.count({
      where: { organizationId: a.id, contestId: contest.id, pollingStationId: station.id, isLatestAccepted: true },
    }),
    1,
  );
  console.log("PASS phase 5 result submission, evidence, idempotency, concurrency, and correction");
  } finally {
    await db.resultSubmission.deleteMany({ where: { organizationId: a.id } });
    await db.pollingAgentAssignment.deleteMany({ where: { contestId: ownContest?.id || "none" } });
    if (ownContest) await db.electionContest.delete({ where: { id: ownContest.id } }).catch(() => {});
    await db.stationContestLink.deleteMany({ where: { pollingStationId: station2?.id || "none" } }).catch(() => {});
    if (station2) await db.pollingStation.delete({ where: { id: station2.id } }).catch(() => {});
    await db.election.update({ where: { id: election.id }, data: { status: previousStatus } });
  }
};

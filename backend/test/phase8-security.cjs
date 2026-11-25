const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { io } = require("socket.io-client");

module.exports = async function phase8({ app, db, account, login, request, tag, a, b, bt, station, contest, admin }) {
  const url = await app.getUrl();
  const election = await db.election.findUniqueOrThrow({ where: { id: station.constituency.electionId } });
  const previous = election.status;
  const own = await db.electionContest.create({ data: { constituencyId: station.constituencyId, contestTitle: "P8 " + tag } });
  const other = await db.electionContest.create({ data: { constituencyId: station.constituencyId, contestTitle: "P8b " + tag } });
  await db.stationContestLink.create({ data: { pollingStationId: station.id, contestId: own.id } });
  await db.election.update({ where: { id: election.id }, data: { status: "POLLING_ACTIVE" } });
  try {
    const partyB = (await login(await account("PARTY_ADMIN", b, "p8b"))).data.accessToken;
    const cand = await account("CANDIDATE", a, "p8cand");
    await db.candidateProfile.create({ data: { userId: cand.id, organizationId: a.id, assignedContestId: own.id } });
    const candToken = (await login(cand)).data.accessToken;
    assert.equal((await request("/reports/polling-stations?contestId=" + other.id, candToken)).status, 404);
    const partyA = admin;
    const at = (await login(partyA)).data.accessToken;
    assert.equal((await request("/reports/election-overview?organizationId=" + b.id, at)).status, 403);
    const invite = await request("/agents/invite", at, {
      emailOrPhone: "p8none" + tag + "@example.invalid",
      pollingStationId: station.id,
      contestId: other.id,
    });
    assert.equal(invite.status, 403);
    await db.user.update({ where: { id: partyA.id }, data: { fullName: "=CMD " + tag } });
    await fetch(url + "/reports/export?type=election-overview&format=csv", { headers: { Authorization: "Bearer " + at } });
    const csvRes = await fetch(url + "/audit-logs?format=csv", { headers: { Authorization: "Bearer " + at } });
    const csv = await csvRes.text();
    assert.match(csv, /'=CMD /);
    const agent = await account("POLLING_AGENT", a, "p8agent");
    await db.pollingAgentAssignment.create({
      data: { organizationId: a.id, userId: agent.id, pollingStationId: station.id, contestId: own.id, assignedByUserId: admin.id, status: "ACTIVE" },
    });
    const agentTok = (await login(agent)).data.accessToken;
    const alpha = await db.contestCandidate.create({ data: { contestId: own.id, candidateName: "A", partyName: "A", ballotNumber: 1 } });
    const beta = await db.contestCandidate.create({ data: { contestId: own.id, candidateName: "B", partyName: "B", ballotNumber: 2 } });
    const body = {
      pollingStationId: station.id,
      contestId: own.id,
      idempotencyKey: randomUUID(),
      totalBallotsCast: 10,
      validBallots: 9,
      rejectedBallots: 1,
      votes: [
        { contestCandidateId: alpha.id, votesReceived: 5 },
        { contestCandidateId: beta.id, votesReceived: 4 },
      ],
    };
    const submitted = await request("/agents/results/submit", agentTok, body);
    assert.equal(submitted.status, 201);
    const form = new FormData();
    form.append("file", new Blob([Buffer.from("not-an-image")], { type: "image/png" }), "x.png");
    const spoof = await fetch(url + "/agents/results/" + submitted.data.id + "/evidence", {
      method: "POST",
      headers: { Authorization: "Bearer " + agentTok },
      body: form,
    });
    assert.equal(spoof.status, 400);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
    const okForm = new FormData();
    okForm.append("file", new Blob([jpeg], { type: "image/jpeg" }), "ok.jpg");
    const evid = await fetch(url + "/agents/results/" + submitted.data.id + "/evidence", {
      method: "POST",
      headers: { Authorization: "Bearer " + agentTok },
      body: okForm,
    });
    assert.equal(evid.status, 201);
    const denied = await new Promise((resolve) => {
      const socket = io(url, { auth: { token: partyB }, transports: ["websocket"] });
      socket.on("subscription.denied", () => {
        socket.close();
        resolve(true);
      });
      socket.on("connect", () => socket.emit("subscribe", { contestId: own.id }));
      setTimeout(() => {
        socket.close();
        resolve(false);
      }, 4000);
    });
    assert.equal(denied, true);
    const session = await login(agent);
    await request("/auth/logout", session.data.accessToken, { refreshToken: session.data.refreshToken });
    assert.equal((await request("/auth/me", session.data.accessToken)).status, 401);
    const overviewA = await request("/results/command-overview", at);
    const overviewB = await request("/results/command-overview", partyB);
    assert.equal(overviewA.status, 200);
    assert.equal(overviewB.status, 200);
    assert.notEqual(overviewA.data.kind, "platform");
    const queueA = await request("/agents/results/review-queue", at);
    const queueB = await request("/agents/results/review-queue", partyB);
    assert.equal(queueA.status, 200);
    assert.equal(queueB.status, 200);
    const idsA = (queueA.data || []).map((row) => row.id);
    const idsB = (queueB.data || []).map((row) => row.id);
    assert.equal(idsA.some((id) => idsB.includes(id)), false);
    const steal = await request("/agents/results/" + submitted.data.id + "/review", partyB, { status: "VERIFIED" });
    assert.equal(steal.status, 404);
    console.log("PASS phase 8 reports scope, tenant query, invite eligibility, audit CSV, evidence signature, WS deny, logout");
  } finally {
    await db.election.update({ where: { id: election.id }, data: { status: previous } });
  }
};

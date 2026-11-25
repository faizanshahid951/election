// Invoked by phase-regression against the ephemeral Nest listener and its PostgreSQL fixtures.
const assert = require("node:assert/strict");
const { SwaggerModule, DocumentBuilder } = require("@nestjs/swagger");

module.exports = async function phase3({
  app,
  db,
  account,
  login,
  request,
  tag,
  candidate,
  at,
  bt,
  ct,
  b,
}) {
  const superUser = await account("SUPER_ADMIN", null, "registry");
  try {
    const root = (await login(superUser)).data.accessToken;
    async function call(method, path, token, data, status = 200) {
      const response = await request(path, token, data, method);
      assert.equal(
        response.status,
        status,
        method + " " + path + " expected " + status + ", got " + response.status,
      );
      return response.data;
    }
    const input = {
      title: "Regression " + tag,
      type: "LOCAL_GOVERNMENT",
      date: "2028-03-10",
      isSynthetic: true,
    };
    await call("POST", "/elections", at, input, 403);
    await call("GET", "/elections", null, null, 401);
    const election = await call("POST", "/elections", root, input, 201);
    const path = "/elections/" + election.id;
    assert.equal(election.status, "DRAFT");
    await call("GET", path, at, null, 404);
    await call("PATCH", path, root, { title: "QA revised " + tag });
    const seatData = {
      electionId: election.id,
      code: "QA-1",
      name: "QA district seat",
      assembly: "Local",
      province: "QA province",
      district: "QA district",
    };
    const seat = await call("POST", "/constituencies", root, seatData, 201);
    await call("POST", "/constituencies", root, seatData, 409);
    await call("PATCH", "/constituencies/" + seat.id, root, { registeredVoters: 500 });
    const contestData = { constituencyId: seat.id, contestTitle: "Ward" };
    const first = await call("POST", "/contests", root, contestData, 201);
    await call("POST", "/contests", root, contestData, 409);
    const second = await call(
      "POST",
      "/contests",
      root,
      { ...contestData, contestTitle: "Council" },
      201,
    );
    await call("PATCH", "/contests/" + second.id, root, { contestTitle: "Local council" });
    await call("PATCH", path + "/status", root, { status: "SCHEDULED" });
    const list = await call(
      "GET",
      "/constituencies?electionId=" +
        election.id +
        "&assembly=Local&province=QA%20province&district=QA%20district&search=QA&limit=1",
      bt,
    );
    assert.equal(list.total, 1);
    const paged = await call("GET", "/contests?constituencyId=" + seat.id + "&limit=1&page=2", bt);
    assert.equal(paged.total, 2);
    assert.equal(paged.items.length, 1);
    const profile = await db.candidateProfile.findUniqueOrThrow({
      where: { userId: candidate.id },
    });
    const application = await call(
      "POST",
      "/auth/register-candidate",
      null,
      {
        organizationId: b.id,
        email: "nominee" + tag + "@example.invalid",
        phone: tag,
        fullName: "Fixture Nominee",
        password: tag,
        requestedElectionId: election.id,
        requestedConstituencyCode: seat.code,
      },
      201,
    );
    const approval = "/party/candidates/" + application.requestId + "/approve";
    await call("POST", approval, at, { contestId: first.id }, 403);
    await call("POST", approval, bt, { contestId: profile.assignedContestId }, 400);
    const approved = await call("POST", approval, bt, { contestId: first.id }, 201);
    await call("POST", approval, bt, { contestId: first.id }, 400);
    assert.equal(
      (await call("GET", "/candidates/" + approved.candidate.id, bt)).assignedContest.id,
      first.id,
    );
    const assign = "/candidates/" + profile.id + "/assignment";
    await call("GET", "/candidates/" + profile.id, at, null, 404);
    await call("PATCH", assign, at, { contestId: first.id }, 404);
    await call("PATCH", assign, bt, { contestId: first.id });
    const ballot = await db.contestCandidate.findFirstOrThrow({
      where: { contestId: first.id, candidateProfileId: profile.id },
    });
    const station = await db.pollingStation.create({
      data: {
        constituencyId: seat.id,
        stationNumber: "QA",
        name: "Fixture",
        province: "QA",
        district: "QA",
        area: "QA",
        fullAddress: "QA",
        isSynthetic: true,
      },
    });
    // Historical rows exist only for this test; no submission endpoint is involved.
    const history = await db.resultSubmission.create({
      data: {
        organizationId: b.id,
        contestId: first.id,
        pollingStationId: station.id,
        submittingUserId: candidate.id,
        idempotencyKey: tag,
        totalBallotsCast: 1,
        validBallots: 1,
        rejectedBallots: 0,
        voteEntries: { create: { contestCandidateId: ballot.id, votesReceived: 1 } },
      },
      include: { voteEntries: true },
    });
    await call("PATCH", assign, bt, { contestId: second.id });
    await call("PATCH", assign, bt, { contestId: second.id });
    assert.deepEqual(
      await db.resultSubmission.findUnique({
        where: { id: history.id },
        include: { voteEntries: true },
      }),
      history,
    );
    assert.deepEqual(await db.contestCandidate.findUnique({ where: { id: ballot.id } }), ballot);
    assert.equal(
      await db.contestCandidate.count({
        where: { contestId: second.id, candidateProfileId: profile.id },
      }),
      1,
    );
    await call("GET", "/contests/" + first.id, ct, null, 404);
    await call("GET", "/contests/" + second.id, ct);
    await call("PATCH", path + "/status", root, { status: "POLLING_ACTIVE" });
    await call("PATCH", path + "/status", root, { status: "POLLING_CONCLUDED" });
    await call("DELETE", path, root);
    assert.equal((await call("GET", path, root)).status, "ARCHIVED");
    await call("PATCH", path, root, { title: "Invalid" }, 409);
    const spec = SwaggerModule.createDocument(app, new DocumentBuilder().addBearerAuth().build());
    assert.ok(spec.paths["/candidates/{id}/assignment"].patch);
    assert.ok(spec.components.schemas.ElectionInput.properties.type);
    // Remove only rows created by this function. Existing fixtures and migrations are untouched.
    await db.$transaction(async (tx) => {
      await tx.resultSubmission.delete({ where: { id: history.id } });
      await tx.candidateProfile.update({
        where: { id: profile.id },
        data: { assignedContestId: profile.assignedContestId },
      });
      await tx.election.delete({ where: { id: election.id } });
    });
    console.log(
      "PASS registry CRUD, lifecycle, role and resource scope, pagination, filters, reassignment with historical vote, archive, OpenAPI",
    );
  } finally {
    await db.user.delete({ where: { id: superUser.id } });
  }
};

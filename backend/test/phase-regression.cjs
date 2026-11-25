const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { ValidationPipe } = require("@nestjs/common");
const { IoAdapter } = require("@nestjs/platform-socket.io");
const { AppModule } = require("../dist/src/app.module");
const { PrismaService } = require("../dist/src/prisma/prisma.service");
const argon = require("argon2");

async function run() {
  assert.equal(new URL(process.env.DATABASE_URL).pathname, "/election_command_dev");
  const app = await NestFactory.create(AppModule, { logger: false });
  app.useWebSocketAdapter(new IoAdapter(app));
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableCors({origin:true, credentials:true});
  await app.listen(0, "127.0.0.1");
  const db = app.get(PrismaService);
  const tag = randomUUID();
  const password = randomUUID();
  const hash = await argon.hash(password);
  async function request(path, token, body, method = body ? "POST" : "GET") {
    const response = await fetch((await app.getUrl()) + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token && { Authorization: "Bearer " + token }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  }
  async function account(role, org, label) {
    return db.user.create({
      data: {
        role,
        organizationId: org?.id,
        fullName: "QA " + label,
        email: label + tag + "@example.invalid",
        passwordHash: hash,
        status: "ACTIVE",
      },
    });
  }
  const login = (user) => request("/auth/login", null, { emailOrPhone: user.email, password });
  try {
    const migrations = () =>
      db.$queryRaw`SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" ORDER BY migration_name`;
    const baseline = await migrations();
    assert.ok(baseline.length >= 2 && baseline.every((m) => m.finished_at));
    const originalSeats = await db.constituency.findMany({
      where: { isSynthetic: true },
      select: { id: true, updatedAt: true },
      orderBy: { id: "asc" },
    });
    const station = await db.pollingStation.findFirstOrThrow({
      include: { constituency: { include: { contests: true } } },
    });
    const contest = station.constituency.contests[0];
    const other = await db.electionContest.findFirstOrThrow({
      where: { constituencyId: { not: station.constituencyId } },
    });
    const org = (label) =>
      db.organization.create({
        data: { code: label + tag, name: "Regression " + label, isSynthetic: true },
      });
    const a = await org("A"),
      b = await org("B");
    const admin = await account("PARTY_ADMIN", a, "admin"),
      candidate = await account("CANDIDATE", b, "candidate");
    const bAdmin = await account("PARTY_ADMIN", b, "badmin");
    await db.candidateProfile.create({
      data: { organizationId: b.id, userId: candidate.id, assignedContestId: contest.id },
    });
    let session = await login(admin);
    assert.equal(session.status, 200);
    const refresh = () =>
      request("/auth/refresh", null, { refreshToken: session.data.refreshToken });
    const rotations = await Promise.all([refresh(), refresh()]);
    assert.deepEqual(rotations.map((x) => x.status).sort(), [200, 401]);
    const rotated = rotations.find((x) => x.status === 200);
    assert.notEqual(rotated.data.refreshToken, session.data.refreshToken);
    session = await login(admin);
    assert.equal((await request("/auth/me", rotated.data.accessToken)).status, 401);
    assert.equal((await request("/auth/logout", session.data.accessToken, {})).status, 200);
    assert.equal((await request("/auth/me", session.data.accessToken)).status, 401);
    session = await login(admin);
    const at = session.data.accessToken;
    let ct = (await login(candidate)).data.accessToken;
    const bt = (await login(bAdmin)).data.accessToken;
    assert.equal((await request("/party/candidates", at)).data.length, 0);
    assert.equal((await request("/party/candidates", bt)).data.length, 1);
    const invite = (id, label, token = ct) =>
      request("/agents/invite", token, {
        contestId: id,
        pollingStationId: station.id,
        emailOrPhone: label + tag + "@example.invalid",
      });
    assert.equal((await invite(other.id, "wrong")).status, 403);
    const expired = await invite(contest.id, "expired");
    assert.equal(expired.status, 201);
    await db.pollingAgentInvitation.update({
      where: { id: expired.data.invitationId },
      data: { expiresAt: new Date(0) },
    });
    const activate = (token) => request("/auth/activate-agent", null, { token, password });
    assert.equal((await activate(expired.data.invitationToken)).status, 400);
    const issued = await invite(contest.id, "valid");
    const pair = await Promise.all([
      activate(issued.data.invitationToken),
      activate(issued.data.invitationToken),
    ]);
    assert.deepEqual(pair.map((x) => x.status).sort(), [200, 400]);
    assert.equal((await activate(issued.data.invitationToken)).status, 400);
    const list = await request("/agents/assignments", ct);
    assert.equal(list.data.length, 1);
    assert.equal((await request("/agents/assignments", at)).data.length, 0);
    if (process.argv.includes("--phase4")) {
      await require("./phase4-stations.cjs")({app,db,account,login,request,tag,candidate,password,at,bt,ct,b,contest});
      if (process.env.PHASE4_BROWSER_DRIVER) {
        assert.equal((await request("/auth/me", ct)).status, 401);
        ct = (await login(candidate)).data.accessToken;
      }
    }
    await db.candidateProfile.update({
      where: { userId: candidate.id },
      data: { assignedContestId: other.id },
    });
    assert.equal((await request("/agents/assignments", ct)).data.length, 0);
    if (process.argv.includes("--phase3")) {
      await require("./phase3-registry.cjs")({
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
      });
    }
    if (process.argv.includes("--phase5")) {
      await require("./phase5-results.cjs")({ app, db, account, login, request, tag, a, b, bt, station, contest });
    }
    if (process.argv.includes("--phase6")) {
      await require("./phase6-results.cjs")({ app, db, account, login, request, tag, a, b, bt, station, contest, admin });
    }
    if (process.argv.includes("--phase7")) {
      await require("./phase7-reports.cjs")({ app, db, account, login, request, tag, a, b, bt, station, contest, admin });
    }
    if (process.argv.includes("--phase8")) {
      await require("./phase8-security.cjs")({ app, db, account, login, request, tag, a, b, bt, station, contest, admin });
    }
    await db.organization.update({ where: { id: a.id }, data: { status: "SUSPENDED" } });
    assert.equal((await request("/auth/me", at)).status, 401);
    assert.equal((await refresh()).status, 401);
    await db.user.update({ where: { id: candidate.id }, data: { status: "DEACTIVATED" } });
    assert.equal((await request("/auth/me", ct)).status, 401);
    assert.equal((await login(candidate)).status, 401);
    assert.deepEqual(await migrations(), baseline);
    assert.deepEqual(
      await db.constituency.findMany({
        where: { isSynthetic: true },
        select: { id: true, updatedAt: true },
        orderBy: { id: "asc" },
      }),
      originalSeats,
    );
    console.log(
      "PASS sessions, concurrent rotation, invitation expiry/reuse/concurrency, inactive principals, tenant and contest isolation, migration and demo-seat snapshots. Synthetic seats:",
      originalSeats.length,
    );
  } finally {
    try {
      // Restrict cleanup to the two synthetic organizations generated by this invocation.
      await db.$transaction(async tx => {
        const organizations = await tx.organization.findMany({where:{isSynthetic:true,code:{in:["A"+tag,"B"+tag]}},select:{id:true}});
        const where={organizationId:{in:organizations.map(o=>o.id)}};
        await tx.resultSubmission.deleteMany({where});
        await tx.pollingAgentInvitation.deleteMany({where});
        await tx.pollingAgentAssignment.deleteMany({where});
        await tx.candidateRegistrationRequest.deleteMany({where});
        await tx.user.deleteMany({where});
        await tx.organization.deleteMany({where:{id:where.organizationId}});
      });
    } finally { await app.close(); }
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

const { randomUUID } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { ValidationPipe } = require("@nestjs/common");
const { IoAdapter } = require("@nestjs/platform-socket.io");
const { AppModule } = require("../dist/src/app.module");
const { PrismaService } = require("../dist/src/prisma/prisma.service");
const argon = require("argon2");
const { io } = require("socket.io-client");

function pct(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function timed(fn) {
  const start = Date.now();
  const result = await fn();
  return { ms: Date.now() - start, result };
}

async function run() {
  const concurrency = Number(process.env.PHASE8_CONCURRENCY || 8);
  const app = await NestFactory.create(AppModule, { logger: false });
  app.useWebSocketAdapter(new IoAdapter(app));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, "127.0.0.1");
  const db = app.get(PrismaService);
  const base = await app.getUrl();
  const tag = randomUUID();
  const password = "LoadPass12";
  const hash = await argon.hash(password);
  const org = await db.organization.create({
    data: { code: "L" + tag.slice(0, 8), name: "Load " + tag, isSynthetic: true },
  });
  const users = await Promise.all(
    Array.from({ length: concurrency }, (_, index) =>
      db.user.create({
        data: {
          role: "PARTY_ADMIN",
          organizationId: org.id,
          fullName: "Load Admin " + index,
          email: "load" + index + tag + "@example.invalid",
          passwordHash: hash,
          status: "ACTIVE",
        },
      }),
    ),
  );
  try {
    const loginTimes = [];
    const dashTimes = [];
    let unexpectedErrors = 0;
    let expectedAuthRejections = 0;
    const started = Date.now();
    await Promise.all(
      users.map(async (user) => {
        const login = await timed(() =>
          fetch(base + "/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ emailOrPhone: user.email, password }),
          }),
        );
        loginTimes.push(login.ms);
        if (!login.result.ok) {
          unexpectedErrors += 1;
          return;
        }
        const tokens = await login.result.json();
        const dash = await timed(() =>
          fetch(base + "/results/party/dashboard", { headers: { Authorization: "Bearer " + tokens.accessToken } }),
        );
        dashTimes.push(dash.ms);
        if (!dash.result.ok) unexpectedErrors += 1;
      }),
    );
    const sameUser = users[0];
    const first = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOrPhone: sameUser.email, password }),
    });
    const firstTokens = await first.json();
    const second = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOrPhone: sameUser.email, password }),
    });
    const displaced = await fetch(base + "/results/party/dashboard", {
      headers: { Authorization: "Bearer " + firstTokens.accessToken },
    });
    if (second.ok && displaced.status === 401) expectedAuthRejections += 1;
    else unexpectedErrors += 1;
    const elapsedMs = Date.now() - started;
    const sockets = [];
    const sockStart = Date.now();
    await Promise.all(
      Array.from({ length: Math.min(concurrency, 8) }, () =>
        new Promise((resolve) => {
          const socket = io(base, { transports: ["websocket"] });
          sockets.push(socket);
          socket.on("connect", resolve);
          socket.on("connect_error", resolve);
          setTimeout(resolve, 2000);
        }),
      ),
    );
    const sockMs = Date.now() - sockStart;
    sockets.forEach((socket) => socket.close());
    const exportStart = Date.now();
    const session = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOrPhone: users[0].email, password }),
    }).then((r) => r.json());
    const exported = await fetch(base + "/reports/export?type=election-overview&format=csv", {
      headers: { Authorization: "Bearer " + session.accessToken },
    });
    const exportMs = Date.now() - exportStart;
    const successfulDashboards = dashTimes.length;
    console.log(
      JSON.stringify({
        concurrency,
        login: { p50: pct(loginTimes, 50), p95: pct(loginTimes, 95), n: loginTimes.length },
        dashboard: { p50: pct(dashTimes, 50), p95: pct(dashTimes, 95), n: successfulDashboards },
        throughputLoginsPerSec: Number((concurrency / (elapsedMs / 1000)).toFixed(2)),
        exportCsvMs: exportMs,
        exportStatus: exported.status,
        socketConnectBatchMs: sockMs,
        expectedAuthRejections,
        unexpectedErrors,
      }),
    );
  } finally {
    await db.user.deleteMany({ where: { organizationId: org.id } });
    await db.organization.deleteMany({ where: { id: org.id } });
    await app.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

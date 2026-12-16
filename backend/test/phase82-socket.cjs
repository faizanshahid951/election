const { io } = require("socket.io-client");
const { PrismaClient } = require("@prisma/client");

const base = process.env.API || "http://127.0.0.1:3000";
const password = "EcLocal82!test";
const prisma = new PrismaClient();

async function login(email) {
  const res = await fetch(base + "/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emailOrPhone: email, password }),
  });
  return { status: res.status, data: await res.json() };
}

function connect(token) {
  return io(base, { transports: ["websocket"], auth: { token }, reconnection: false });
}

(async () => {
  const results = [];
  const log = (name, ok, extra) => {
    results.push({ name, ok, extra });
    console.log((ok ? "PASS" : "FAIL") + " " + name + (extra ? " " + extra : ""));
  };
  try {
    const admin = await login("p82admin@example.invalid");
    const cand = await login("p82cand@example.invalid");
    const other = await prisma.user.findFirst({
      where: { role: "PARTY_ADMIN", email: { not: "p82admin@example.invalid" }, status: "ACTIVE" },
    });
    const otherLogin = other
      ? await fetch(base + "/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ emailOrPhone: other.email, password: process.env.OTHER_PASSWORD || "unused" }),
        })
      : { status: 401, json: async () => ({}) };
    const contest = await prisma.electionContest.findFirst({
      where: { constituency: { code: "NA-118" } },
    });
    const contestId = contest.id;

    const events = [];
    const sock = connect(admin.data.accessToken);
    await new Promise((resolve, reject) => {
      sock.on("connect", resolve);
      sock.on("connect_error", reject);
      setTimeout(() => reject(new Error("admin socket timeout")), 4000);
    });
    sock.on("subscription.denied", (p) => events.push({ type: "denied", p }));
    sock.on("subscription.ready", (p) => events.push({ type: "ready", p }));
    sock.on("result.accepted", (p) => events.push({ type: "accepted", p }));
    sock.on("result.corrected", (p) => events.push({ type: "corrected", p }));
    sock.on("dashboard.refresh_required", (p) => events.push({ type: "refresh", p }));
    sock.emit("subscribe", { contestId });
    await new Promise((r) => setTimeout(r, 400));
    log("admin-subscribe-own", events.some((e) => e.type === "ready") && !events.some((e) => e.type === "refresh"), JSON.stringify(events.slice(0, 3)));

    const outsider = io(base, { transports: ["websocket"], auth: { token: "" }, reconnection: false });
    const outsiderDenied = await new Promise((resolve) => {
      outsider.on("disconnect", () => resolve(true));
      outsider.on("connect_error", () => resolve(true));
      outsider.on("connect", () => resolve(outsider.disconnected));
      setTimeout(() => resolve(!outsider.connected), 2500);
    });
    log("unauthenticated-socket-disconnect", outsiderDenied, "connected=" + outsider.connected);

    if (other && otherLogin.status === 200) {
      const otherData = await otherLogin.json();
      const otherSock = connect(otherData.accessToken);
      const otherEvents = [];
      await new Promise((resolve) => {
        otherSock.on("connect", resolve);
        otherSock.on("connect_error", resolve);
        setTimeout(resolve, 2000);
      });
      otherSock.on("subscription.denied", () => otherEvents.push("denied"));
      otherSock.emit("subscribe", { contestId, organizationId: admin.data.user?.organizationId });
      await new Promise((r) => setTimeout(r, 400));
      log("cross-org-subscribe-denied", otherEvents.includes("denied"), otherEvents.join(","));
      otherSock.close();
    } else {
      const fake = connect(cand.data.accessToken);
      const candEvents = [];
      await new Promise((resolve) => {
        fake.on("connect", resolve);
        fake.on("connect_error", resolve);
        setTimeout(resolve, 2000);
      });
      fake.on("subscription.denied", () => candEvents.push("denied"));
      const foreign = await prisma.electionContest.findFirst({
        where: { constituency: { code: { not: "NA-118" } } },
      });
      fake.emit("subscribe", { contestId: foreign.id });
      await new Promise((r) => setTimeout(r, 400));
      log("unauthorized-contest-denied", candEvents.includes("denied"), candEvents.join(","));
      fake.close();
    }

    const dash1 = await fetch(base + "/results/command-overview", {
      headers: { Authorization: "Bearer " + admin.data.accessToken },
    }).then((r) => r.json());
    const dash2 = await fetch(base + "/results/candidate/dashboard", {
      headers: { Authorization: "Bearer " + cand.data.accessToken },
    }).then((r) => r.json());
    log(
      "dashboards-consistent",
      dash2.reportedStations >= 1 && dash1.contests?.length >= 1,
      "partyContests=" + (dash1.contests?.length ?? dash1.authorizedSeats ?? "?") + " reported=" + dash2.reportedStations,
    );

    const stale = new Promise((resolve) => {
      sock.once("disconnect", () => resolve(true));
      setTimeout(() => resolve(!sock.connected), 2500);
    });
    const loginAgain = await login("p82admin@example.invalid");
    log("revoked-session-socket", loginAgain.status === 200 && (await stale) === true, "");

    const reconnect = connect(loginAgain.data.accessToken);
    await new Promise((resolve) => {
      reconnect.on("connect", resolve);
      reconnect.on("connect_error", resolve);
      setTimeout(resolve, 2000);
    });
    const after = await fetch(base + "/results/candidate/dashboard", {
      headers: { Authorization: "Bearer " + cand.data.accessToken },
    }).then((r) => r.json());
    log("reconnect-totals", after.reportedStations === dash2.reportedStations, "reported=" + after.reportedStations);
    reconnect.close();
    outsider.close();
  } catch (err) {
    log("socket-script", false, String(err.message || err));
  } finally {
    await prisma.$disconnect();
    process.exit(results.every((r) => r.ok) ? 0 : 1);
  }
})();

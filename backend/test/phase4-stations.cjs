const assert = require("node:assert/strict");
const { Workbook } = require("exceljs");
module.exports = async function ({
  app,
  db,
  account,
  login,
  request,
  tag,
  candidate,
  password,
  at,
  bt,
  ct,
  b,
  contest,
}) {
  const election = await db.election.create({
    data: {
      title: "Station QA " + tag,
      type: "LOCAL_GOVERNMENT",
      date: new Date(),
      status: "SCHEDULED",
      isSynthetic: true,
    },
  });
  const seat = await db.constituency.create({
    data: {
      electionId: election.id,
      name: "Synthetic QA seat",
      code: "QA",
      assembly: "Local",
      district: "Test district",
      province: "Test province",
      isSynthetic: true,
    },
  });
  const target = await db.electionContest.create({
    data: { constituencyId: seat.id, contestTitle: "Synthetic station QA" },
  });
  const path = "/polling/contests/" + target.id;
  const fields = {
    stationNumber: "001",
    name: "Fixture station",
    province: "Fixture province",
    district: "Fixture district",
    area: "Fixture area",
    fullAddress: "Fixture address",
  };
  const pgAgent = await account("POLLING_AGENT", b, "station-agent");
  await db.candidateProfile.update({
    where: { userId: candidate.id },
    data: { assignedContestId: target.id },
  });
  async function call(method, url, token, data, status = 200) {
    const r = await request(url, token, data, method);
    assert.equal(r.status, status, method + " " + url + " expected " + status + " got " + r.status);
    return r.data;
  }
  const upload = async (name, bytes, status = 201) => {
    const form = new FormData();
    form.set("file", new Blob([bytes]), name);
    const r = await fetch((await app.getUrl()) + path + "/imports", {
      method: "POST",
      headers: { Authorization: "Bearer " + ct },
      body: form,
    });
    assert.equal(r.status, status, "Upload " + name);
    return r.json();
  };
  const columns = [...Object.keys(fields), "agentEmail"];
  async function workbook(rows) {
    const book = new Workbook();
    const sheet = book.addWorksheet("Stations");
    sheet.addRow(columns);
    rows.forEach((r) => sheet.addRow(columns.map((k) => r[k])));
    return book.xlsx.writeBuffer();
  }
  const confirm = (p, status = 201) =>
    call("POST", path + "/imports/" + p.id + "/confirm", ct, {}, status);
  try {
    const first = await call("POST", path + "/stations", ct, fields, 201);
    assert.equal((await call("POST", path + "/stations", ct, fields, 201)).id, first.id);
    await call("POST", path + "/stations", ct, { ...fields, name: "Different" }, 409);
    await call("POST", "/polling/contests/" + contest.id + "/stations", ct, fields, 404);
    const missingEmail = "invite-" + tag + "@example.invalid";
    const rows = [
      { ...fields, stationNumber: "002", agentEmail: pgAgent.email },
      { ...fields, stationNumber: "003", agentEmail: missingEmail },
    ];
    const bytes = await workbook(rows);
    const preview = await upload("input.xlsx", bytes);
    assert.equal(preview.valid, true);
    assert.equal(await db.pollingStation.count({ where: { constituencyId: seat.id } }), 1);
    const done = await confirm(preview);
    assert.equal(done.count, 2);
    assert.equal(done.invitations.length, 1);
    assert.equal(await db.user.count({ where: { email: missingEmail } }), 0);
    await confirm(preview, 409);
    const bad = await upload("invalid.xlsx", await workbook([{ ...fields, name: "" }, fields]));
    assert.equal(bad.valid, false);
    assert.ok(bad.rows.every((r) => r.errors.length));
    await confirm(bad, 400);
    const csv =
      columns.join(",") +
      "\n" +
      columns.map((k) => ({ ...fields, stationNumber: "004" })[k] || "").join(",");
    await confirm(await upload("input.csv", csv));
    await confirm(await upload("again.csv", csv));
    assert.equal(await db.pollingStation.count({ where: { constituencyId: seat.id } }), 4);
    await upload("renamed.xlsx", Buffer.from(csv), 400);
    const stationRows = (await call("GET", path, bt)).stations;
    const third = stationRows.find((s) => s.stationNumber === "003"),
      fourth = stationRows.find((s) => s.stationNumber === "004");
    const added = await call(
      "POST",
      path + "/assignments",
      ct,
      { userId: pgAgent.id, stationId: third.id },
      201,
    );
    await call("DELETE", path + "/assignments/" + added.id, at, null, 404);
    const agentToken = (await login(pgAgent)).data.accessToken;
    assert.equal((await call("GET", path, agentToken)).stations.length, 2);
    const moved = await call("PATCH", path + "/assignments/" + added.id, bt, {
      userId: pgAgent.id,
      stationId: fourth.id,
    });
    assert.deepEqual(
      (await call("GET", path, agentToken)).stations.map((s) => s.stationNumber),
      ["002", "004"],
    );
    await call("DELETE", path + "/assignments/" + moved.id, ct);
    assert.deepEqual(
      (await call("GET", path, agentToken)).stations.map((s) => s.stationNumber),
      ["002"],
    );
    await call("POST", path + "/stations", agentToken, fields, 403);
    assert.ok((await call("GET", path + "/imports", ct)).some((h) => h.errors.length));
    // Introduce an independent reference change after a valid preview. No earlier row may commit.
    const drift = await upload(
      "drift.xlsx",
      await workbook([
        { ...fields, stationNumber: "005" },
        { ...fields, stationNumber: "006" },
      ]),
    );
    await call(
      "POST",
      path + "/stations",
      ct,
      { ...fields, stationNumber: "006", name: "Changed before confirmation" },
      201,
    );
    await confirm(drift, 409);
    assert.equal(
      await db.pollingStation.count({ where: { constituencyId: seat.id, stationNumber: "005" } }),
      0,
    );
    console.log(
      "PASS station creation/scope, shared references, XLSX/CSV, duplicate/invalid rows, private invitations, atomic rollback, multi-station coverage and reassignment",
    );
    if (process.env.PHASE4_BROWSER_DRIVER)
      await browserTest({ app, email: candidate.email, password, fields, xlsx: await workbook([{...fields,stationNumber:"UI-XLSX"}]) });
  } finally {
    await db.$transaction(async (tx) => {
      await tx.candidateProfile.update({
        where: { userId: candidate.id },
        data: { assignedContestId: contest.id },
      });
      await tx.pollingAgentInvitation.deleteMany({ where: { contestId: target.id } });
      await tx.pollingAgentAssignment.deleteMany({ where: { contestId: target.id } });
      await tx.election.delete({ where: { id: election.id } });
    });
  }
};
async function browserTest({ email, password, fields, xlsx }) {
  const { chromium } = require(process.env.PHASE4_BROWSER_DRIVER);
  const browser = await chromium.launch({
    executablePath: process.env.PHASE4_CHROME,
    headless: true,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors=[];
    page.on("pageerror",(e)=>errors.push(e.name));
    page.setDefaultTimeout(10000);
    await page.goto("http://localhost:8443");
    await page.getByPlaceholder("Enter your email, username, or phone").fill(email);
    await page.getByPlaceholder("Enter your password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("button", { name: "Polling Stations", exact: true }).click();
    await page.getByRole("button", { name: "Add station", exact: true }).click();
    for (const [k, v] of Object.entries({
      ...fields,
      stationNumber: "UI",
      name: "Browser station",
    }))
      await page.locator('form input[name="' + k + '"]').fill(v);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("UI · Browser station", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Import stations", exact: true }).click();
    await page
      .locator("input[type=file]")
      .setInputFiles({
        name: "browser.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: Buffer.from(xlsx),
      });
    await page.getByRole("button", { name: "Preview import" }).click();
    await page.getByRole("row").filter({hasText:"UI-XLSX"}).getByText("Ready").waitFor();
    await page.getByRole("button", { name: "Confirm import" }).click();
    await page.getByText("1 station rows imported.").waitFor();
    await page.getByRole("button", {name:"Import history",exact:true}).click();
    await page.locator("article").filter({hasText:"browser.xlsx"}).filter({hasText:"IMPORT_PREVIEW"}).waitFor();
    await page.locator("article").filter({hasText:"browser.xlsx"}).filter({hasText:"IMPORT_CONFIRMED"}).waitFor();
    await page.getByRole("button", { name: "Polling Stations", exact: true }).click();
    await page.getByRole("button", { name: "Assign agent", exact: true }).click();
    const form = page.locator("form").filter({ has: page.locator("[name=userId]") });
    await form.locator("[name=stationId]").selectOption({ label: "UI · Browser station" });
    await form.locator("[name=userId]").selectOption({ index: 1 });
    await form.getByRole("button", { name: "Save" }).click();
    await page.getByText("Assignment saved.").waitFor();
    const origin=page.getByRole("row").filter({hasText:"UI · Browser station"});
    const destination=page.getByRole("row").filter({hasText:"UI-XLSX · Fixture station"});
    await origin.getByRole("button",{name:"Reassign"}).click();
    await form.locator("[name=stationId]").selectOption({label:"UI-XLSX · Fixture station"});
    await form.getByRole("button",{name:"Save"}).click();
    await origin.getByText("Unassigned",{exact:true}).waitFor();
    await destination.getByRole("button",{name:"Unassign"}).click();
    await destination.getByText("Unassigned",{exact:true}).waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS Chromium candidate login, manual station creation, XLSX preview/confirmation/history, assignment, reassignment and unassignment; zero page errors",
    );
  } finally {
    await browser.close();
  }
}

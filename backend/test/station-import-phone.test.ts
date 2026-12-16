import assert from "node:assert/strict";
import test from "node:test";
import { Workbook } from "exceljs";
import { StationsService } from "../src/stations/stations.service";
import { columns, readStations, template } from "../src/stations/station-file";

const contest = {
  id: "contest-1",
  constituencyId: "seat-1",
  constituency: {
    registeredVoters: 100000,
    election: { status: "SCHEDULED" },
  },
};

function csv(headers: string[], values: string[]) {
  return {
    originalname: "stations.csv",
    buffer: Buffer.from(`${headers.join(",")}\n${values.join(",")}\n`),
  };
}

const headers = [...columns];
const station = ["12", "School", "Punjab", "Lahore", "", "Block", "Road", "", "", "100"];

function service(users: { email: string; role?: string; status?: string; organizationId?: string | null }[] = []) {
  const created: unknown[] = [];
  const db = {
    electionContest: { findFirst: async () => contest },
    pollingStation: { findMany: async () => [] },
    user: { findMany: async () => users, update: async () => { throw new Error("existing account was updated"); } },
    auditLog: { create: async () => ({ entityId: "batch-1" }) },
    pollingAgentInvitation: { create: async (args: unknown) => { created.push(args); return args; } },
  };
  return { service: new StationsService(db as never), created };
}

const admin = { id: "admin-1", role: "SUPER_ADMIN" as const, organizationId: null };

test("the station template includes a phone column", async () => {
  const book = new Workbook();
  await book.xlsx.load((await template()) as never);
  const headings = (book.worksheets[0].getRow(1).values as unknown[]).slice(1).map(String);
  assert.deepEqual(headings, headers);
});

test("a new invitation row requires a valid phone", async () => {
  const { service: stations } = service();
  const missing = await stations.preview(admin, contest.id, csv(headers, [...station, "new@party.pk", ""]));
  assert.equal(missing.valid, false);
  assert.match(missing.rows[0].errors.join(" "), /Phone number is required/);

  const invalid = await stations.preview(admin, contest.id, csv(headers, [...station, "new@party.pk", "abc"]));
  assert.equal(invalid.valid, false);
  assert.match(invalid.rows[0].errors.join(" "), /Enter a valid phone number/);

  const valid = await stations.preview(admin, contest.id, csv(headers, [...station, "new@party.pk", "03001234567"]));
  assert.equal(valid.rows[0].data.agentPhone, "+923001234567");
  assert.equal(valid.valid, false);
  assert.match(valid.rows[0].errors.join(" "), /unavailable/);
});

test("an existing agent row does not require or change a phone", async () => {
  const { service: stations } = service([
    { email: "agent@party.pk", role: "POLLING_AGENT", status: "ACTIVE", organizationId: "party-1" },
  ]);
  const party = { id: "party-admin", role: "PARTY_ADMIN" as const, organizationId: "party-1" };
  await assert.rejects(() => stations.preview(party, contest.id, csv(headers, [...station, "", ""])), /Super Admin/);

  const blank = await stations.preview(admin, contest.id, csv(headers, [...station, "agent@party.pk", ""]));
  assert.equal(blank.rows[0].errors.some((error) => /phone/i.test(error)), false);

  const supplied = await stations.preview(admin, contest.id, csv(headers, [...station, "agent@party.pk", "03009876543"]));
  assert.match(supplied.rows[0].notices.join(" "), /left unchanged/);
});

test("a station file without the phone column still previews", async () => {
  const { service: stations } = service();
  const oldHeaders = headers.filter((column) => column !== "agentPhone");
  const preview = await stations.preview(admin, contest.id, csv(oldHeaders, station));
  assert.equal(preview.valid, true);
  assert.equal(preview.rows[0].data.agentPhone, undefined);
});

test("rows are readable before confirmation", async () => {
  const rows = await readStations(csv(headers, [...station, "new@party.pk", "00923001234567"]));
  assert.equal(rows[0].data.agentPhone, "00923001234567");
  assert.deepEqual(rows[0].errors, []);
});

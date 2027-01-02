const assert = require("assert");
const axios = require("axios");
const jwt = require("jsonwebtoken");
const FormData = require("form-data");
const { PrismaClient } = require("@prisma/client");

export {};

const { requireIsolatedApi } = require("./helpers/refuse-working");
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const stamp = Date.now().toString(36);
const code = `EL-REOPEN-${stamp}`.slice(0, 32);
let electionId = "";
let concludedId = "";

function text(data: { message?: string | string[] }) {
  const value = data?.message;
  return Array.isArray(value) ? value.join(" ") : value || "";
}

function tokenFor(user: { id: string; email: string; role: string; organizationId: string | null; refreshTokenHash: string | null }) {
  const sid = user.refreshTokenHash?.split(":")[0];
  if (!sid || !process.env.JWT_ACCESS_SECRET) return "";
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, organizationId: user.organizationId, sid },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: "15m" },
  );
}

async function preview(headers: { Authorization: string }, csv: string) {
  const form = new FormData();
  form.append("file", Buffer.from(csv), { filename: "constituencies.csv", contentType: "text/csv" });
  return axios.post(`${baseURL}/imports/constituencies/preview`, form, {
    headers: { ...headers, ...form.getHeaders() },
    validateStatus: () => true,
    maxBodyLength: Infinity,
  });
}

async function main() {
  const before2022 = await prisma.election.findMany({
    where: { code: { startsWith: "EL-2022-" } },
    select: { id: true, code: true, title: true, status: true, date: true },
    orderBy: { code: "asc" },
  });
  const submissionsBefore = await prisma.resultSubmission.count();
  const evidenceBefore = await prisma.resultEvidence.count();
  const login = await axios.post(
    `${baseURL}/auth/login`,
    { emailOrPhone: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD },
    { validateStatus: () => true },
  );
  assert.strictEqual(login.status, 200, "Super Admin login failed");
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };
  const superAdmin = await prisma.user.findFirst({
    where: { email: process.env.SUPER_ADMIN_EMAIL, role: "SUPER_ADMIN" },
    select: { id: true },
  });
  const types = await prisma.electionTypeCatalog.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const national = types.find((type) => type.name.toLowerCase().includes("national"));
  const other = types.find((type) => type.id !== national?.id);
  assert.ok(national && other, "Two active election types are required");

  const created = await axios.post(
    `${baseURL}/elections`,
    {
      title: `Reopen probe ${stamp}`,
      code,
      date: "2026-12-20",
      description: "Probe description",
      typeIds: [national.id, other.id],
    },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(created.status, 201, text(created.data));
  electionId = created.data.id;
  await prisma.election.update({ where: { id: electionId }, data: { code } });

  const seat = await axios.post(
    `${baseURL}/constituencies`,
    {
      electionId,
      electionTypeId: national.id,
      code: "NA-771",
      name: "Reopen probe seat",
      province: "Punjab",
      district: "Lahore",
      registeredVoters: 100,
    },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(seat.status, 201, text(seat.data));

  const archived = await axios.patch(
    `${baseURL}/elections/${electionId}/status`,
    { status: "ARCHIVED" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(archived.status, 200, text(archived.data));

  const removedUsedType = await axios.patch(
    `${baseURL}/elections/${electionId}`,
    { title: `Reopen probe edited ${stamp}`, date: "2026-12-21", description: "Edited while archived", typeIds: [other.id] },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(removedUsedType.status, 409, text(removedUsedType.data));
  assert.match(text(removedUsedType.data), /cannot be removed/i);

  const edited = await axios.patch(
    `${baseURL}/elections/${electionId}`,
    { title: `Reopen probe edited ${stamp}`, date: "2026-12-21", description: "Edited while archived", typeIds: [national.id] },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(edited.status, 200, text(edited.data));
  const stored = await prisma.election.findUniqueOrThrow({
    where: { id: electionId },
    include: { typeSelections: true },
  });
  assert.strictEqual(stored.id, electionId);
  assert.strictEqual(stored.code, code);
  assert.strictEqual(stored.status, "ARCHIVED");
  assert.strictEqual(stored.title, `Reopen probe edited ${stamp}`);
  assert.strictEqual(stored.description, "Edited while archived");
  assert.strictEqual(stored.date.toISOString().slice(0, 10), "2026-12-21");
  assert.deepStrictEqual(stored.typeSelections.map((row) => row.electionTypeId), [national.id]);

  const rejectedCode = await axios.patch(
    `${baseURL}/elections/${electionId}`,
    { code: "EL-CHANGED", status: "SCHEDULED" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(rejectedCode.status, 400, text(rejectedCode.data));
  const stillSame = await prisma.election.findUniqueOrThrow({ where: { id: electionId }, select: { code: true, status: true } });
  assert.strictEqual(stillSame.code, code);
  assert.strictEqual(stillSame.status, "ARCHIVED");

  const lifecycle = await axios.patch(
    `${baseURL}/elections/${electionId}/status`,
    { status: "SCHEDULED" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(lifecycle.status, 409, text(lifecycle.data));
  assert.match(text(lifecycle.data), /archived/i);

  const unconfirmed = await axios.post(
    `${baseURL}/elections/${electionId}/reopen`,
    { reason: "Local testing", confirm: false },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(unconfirmed.status, 400, text(unconfirmed.data));

  const reopened = await axios.post(
    `${baseURL}/elections/${electionId}/reopen`,
    { reason: "Local testing of an empty election", confirm: true },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(reopened.status, 201, text(reopened.data));
  assert.strictEqual(reopened.data.status, "SCHEDULED");
  assert.strictEqual(reopened.data.id, electionId);
  assert.strictEqual(reopened.data.code, code);

  const added = await axios.post(
    `${baseURL}/constituencies`,
    {
      electionId,
      electionTypeId: national.id,
      code: "NA-772",
      name: "Seat after reopen",
      province: "Punjab",
      district: "Lahore",
      registeredVoters: 120,
    },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(added.status, 201, text(added.data));

  const csv = `election_code,constituency_code,constituency_name,assembly,province,district,registered_voters\n${code},NA-773,Imported after reopen,National Assembly,Punjab,Lahore,130\n`;
  const openPreview = await preview(headers, csv);
  assert.strictEqual(openPreview.status, 201, text(openPreview.data));
  assert.strictEqual(openPreview.data.invalid, 0, JSON.stringify(openPreview.data.rows));
  const importForm = new FormData();
  importForm.append("file", Buffer.from(csv), { filename: "constituencies.csv", contentType: "text/csv" });
  const committed = await axios.post(`${baseURL}/imports/constituencies`, importForm, {
    headers: { ...headers, ...importForm.getHeaders() },
    validateStatus: () => true,
    maxBodyLength: Infinity,
  });
  assert.strictEqual(committed.status, 201, text(committed.data));
  assert.strictEqual(committed.data.inserted, 1, JSON.stringify(committed.data));

  const closedAgain = await axios.patch(
    `${baseURL}/elections/${electionId}/status`,
    { status: "ARCHIVED" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(closedAgain.status, 200, text(closedAgain.data));
  const closedCsv = `election_code,constituency_code,constituency_name,assembly,province,district,registered_voters\n${code},NA-774,Blocked import,National Assembly,Punjab,Lahore,140\n`;
  const closedPreview = await preview(headers, closedCsv);
  assert.strictEqual(closedPreview.status, 201, text(closedPreview.data));
  assert.ok(
    closedPreview.data.rows.some((row: { errors: string[] }) => row.errors.some((error) => /closed/i.test(error))),
    JSON.stringify(closedPreview.data.rows),
  );
  const blockedSeat = await axios.post(
    `${baseURL}/constituencies`,
    {
      electionId,
      electionTypeId: national.id,
      code: "NA-774",
      name: "Blocked seat",
      province: "Punjab",
      district: "Lahore",
      registeredVoters: 140,
    },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(blockedSeat.status, 409, text(blockedSeat.data));

  const constituency = await prisma.constituency.findFirstOrThrow({ where: { electionId, code: "NA-771" } });
  const station = await prisma.pollingStation.create({
    data: {
      constituencyId: constituency.id,
      stationNumber: "PS-REOPEN",
      name: "Probe station",
      province: "Punjab",
      district: "Lahore",
      area: "Probe",
      fullAddress: "Probe address",
      registeredVoters: 10,
    },
  });
  const organization = await prisma.organization.findFirst({ select: { id: true } });
  assert.ok(organization, "An organization is required for the Form-49 probe");
  const form49 = await prisma.form49Result.create({
    data: {
      electionId,
      constituencyId: constituency.id,
      organizationId: organization.id,
      candidateName: `Probe ${stamp}`,
      validVotes: 3,
      status: "FINAL",
    },
  });
  const detail = await axios.get(`${baseURL}/elections/${electionId}`, { headers, validateStatus: () => true });
  assert.strictEqual(detail.status, 200, text(detail.data));
  assert.strictEqual(detail.data.reopen.allowed, false);
  assert.match(detail.data.reopen.explanation, /cannot be reopened/);
  assert.match(detail.data.reopen.explanation, /polling station/);
  assert.match(detail.data.reopen.explanation, /Form-49/);

  const unsafe = await axios.post(
    `${baseURL}/elections/${electionId}/reopen`,
    { reason: "This should stay closed", confirm: true },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(unsafe.status, 409, text(unsafe.data));
  assert.match(text(unsafe.data), /cannot be reopened/);
  const locked = await prisma.election.findUniqueOrThrow({ where: { id: electionId }, select: { status: true, code: true } });
  assert.strictEqual(locked.status, "ARCHIVED");
  assert.strictEqual(locked.code, code);
  assert.ok(await prisma.pollingStation.findUnique({ where: { id: station.id } }));
  assert.strictEqual((await prisma.form49Result.findUnique({ where: { id: form49.id } }))?.validVotes, 3);

  const concluded = await axios.post(
    `${baseURL}/elections`,
    { title: `Concluded probe ${stamp}`, code: `EL-CONC-${stamp}`.slice(0, 32), date: "2026-12-22", description: "Concluded probe", typeIds: [national.id] },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(concluded.status, 201, text(concluded.data));
  concludedId = concluded.data.id;
  await prisma.election.update({ where: { id: concludedId }, data: { status: "POLLING_CONCLUDED" } });
  const concludedEdit = await axios.patch(
    `${baseURL}/elections/${concludedId}`,
    { title: `Concluded probe edited ${stamp}`, date: "2026-12-23", description: "Edited while concluded", typeIds: [national.id] },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(concludedEdit.status, 200, text(concludedEdit.data));
  const concludedRow = await prisma.election.findUniqueOrThrow({ where: { id: concludedId } });
  assert.strictEqual(concludedRow.status, "POLLING_CONCLUDED");
  assert.strictEqual(concludedRow.title, `Concluded probe edited ${stamp}`);
  const concludedLifecycle = await axios.patch(
    `${baseURL}/elections/${concludedId}/status`,
    { status: "SCHEDULED" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(concludedLifecycle.status, 409, text(concludedLifecycle.data));
  const concludedReopen = await axios.post(
    `${baseURL}/elections/${concludedId}/reopen`,
    { reason: "Local testing of a concluded election with no operational records", confirm: true },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(concludedReopen.status, 201, text(concludedReopen.data));
  assert.strictEqual(concludedReopen.data.status, "SCHEDULED");
  assert.strictEqual(concludedReopen.data.id, concludedId);

  const party = await prisma.user.findFirst({
    where: { role: "PARTY_ADMIN", status: "ACTIVE", refreshTokenHash: { not: null } },
    select: { id: true, email: true, role: true, organizationId: true, refreshTokenHash: true },
  });
  const candidate = await prisma.user.findFirst({
    where: { role: "CANDIDATE", status: "ACTIVE", refreshTokenHash: { not: null } },
    select: { id: true, email: true, role: true, organizationId: true, refreshTokenHash: true },
  });
  assert.ok(party && candidate, "Party Admin and Candidate sessions are required");
  for (const user of [party, candidate]) {
    const token = tokenFor(user);
    assert.ok(token, "session token");
    const edit = await axios.patch(
      `${baseURL}/elections/${electionId}`,
      { title: "Should fail" },
      { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true },
    );
    const reopen = await axios.post(
      `${baseURL}/elections/${electionId}/reopen`,
      { reason: "Should fail", confirm: true },
      { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true },
    );
    assert.strictEqual(edit.status, 403, `${user.role} edit ${edit.status} ${text(edit.data)}`);
    assert.strictEqual(reopen.status, 403, `${user.role} reopen ${reopen.status} ${text(reopen.data)}`);
  }

  const audit = await prisma.auditLog.findMany({
    where: { entityId: electionId, action: { in: ["ELECTION_UPDATED", "ELECTION_REOPENED"] } },
    orderBy: { createdAt: "asc" },
  });
  const updateAudit = audit.find((row) => row.action === "ELECTION_UPDATED");
  const reopenAudit = audit.find((row) => row.action === "ELECTION_REOPENED");
  assert.ok(updateAudit && reopenAudit, "edit and reopen audits");
  assert.strictEqual(updateAudit.userId, superAdmin?.id);
  assert.strictEqual(reopenAudit.userId, superAdmin?.id);
  const updateMeta = updateAudit.metadata as { previous?: { title?: string }; updated?: { title?: string }; superAdminId?: string };
  const reopenMeta = reopenAudit.metadata as { reason?: string; previous?: { status?: string }; updated?: { status?: string }; superAdminId?: string };
  assert.strictEqual(updateMeta.superAdminId, superAdmin?.id);
  assert.ok(updateMeta.previous?.title);
  assert.strictEqual(updateMeta.updated?.title, `Reopen probe edited ${stamp}`);
  assert.strictEqual(reopenMeta.superAdminId, superAdmin?.id);
  assert.strictEqual(reopenMeta.reason, "Local testing of an empty election");
  assert.strictEqual(reopenMeta.previous?.status, "ARCHIVED");
  assert.strictEqual(reopenMeta.updated?.status, "SCHEDULED");
  assert.ok(updateAudit.createdAt instanceof Date);
  assert.ok(reopenAudit.createdAt instanceof Date);

  const after2022 = await prisma.election.findMany({
    where: { code: { startsWith: "EL-2022-" } },
    select: { id: true, code: true, title: true, status: true, date: true },
    orderBy: { code: "asc" },
  });
  assert.deepStrictEqual(
    after2022.map((row) => ({ ...row, date: row.date.toISOString() })),
    before2022.map((row) => ({ ...row, date: row.date.toISOString() })),
  );
  assert.strictEqual(await prisma.resultSubmission.count(), submissionsBefore);
  assert.strictEqual(await prisma.resultEvidence.count(), evidenceBefore);
  console.log("election edit and reopen checks passed");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (electionId) await prisma.election.delete({ where: { id: electionId } }).catch(() => undefined);
    if (concludedId) await prisma.election.delete({ where: { id: concludedId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

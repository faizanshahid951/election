const assert = require("assert");
const axios = require("axios");
const { PrismaClient } = require("@prisma/client");

export {};

const { requireIsolatedApi } = require("./helpers/refuse-working");
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const stamp = Date.now().toString(36);
let createdUserId = "";

async function main() {
  const login = await axios.post(
    `${baseURL}/auth/login`,
    { emailOrPhone: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD },
    { validateStatus: () => true },
  );
  assert.strictEqual(login.status, 200);
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };
  const parties = await axios.get(`${baseURL}/admin/parties`, { headers });
  const party = parties.data.find((row) => row.name === "UAT Political Party") || parties.data[0];
  assert.ok(party?.id, "A party is required");
  const before = (party.partyAdmins || []).length;
  const email = `pa.add.${stamp}@electioncommand.test`;
  const created = await axios.post(
    `${baseURL}/admin/parties/${party.id}/admins`,
    { adminFullName: `Added Admin ${stamp}`, adminEmail: email },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(created.status, 201, JSON.stringify(created.data));
  assert.strictEqual(created.data.partyAdmin.status, "INVITED");
  assert.strictEqual(created.data.partyAdmin.organizationId, party.id);
  assert.strictEqual(created.data.partyAdmin.role, "PARTY_ADMIN");
  assert.ok(!JSON.stringify(created.data).includes("setupSecret"));
  createdUserId = created.data.partyAdmin.id;
  const stored = await prisma.user.findUnique({ where: { id: createdUserId } });
  assert.strictEqual(stored?.organizationId, party.id);
  assert.strictEqual(stored?.status, "INVITED");
  const token = await prisma.accountSetupToken.findFirst({ where: { userId: createdUserId, usedAt: null } });
  assert.ok(token, "setup token");
  const invited = await prisma.auditLog.findFirst({ where: { entityId: createdUserId, action: "PARTY_ADMIN_INVITED" } });
  const welcome = await prisma.auditLog.findFirst({ where: { entityId: createdUserId, action: "PARTY_ADMIN_WELCOME_EMAIL" } });
  assert.ok(invited?.userId);
  assert.strictEqual((welcome?.metadata as { delivered?: boolean } | null)?.delivered, true);
  const listed = await axios.get(`${baseURL}/admin/parties`, { headers });
  const refreshed = listed.data.find((row) => row.id === party.id);
  assert.strictEqual(refreshed.partyAdmins.length, before + 1);
  assert.ok(refreshed.partyAdmins.some((admin) => admin.id === createdUserId && admin.status === "INVITED"));

  const duplicate = await axios.post(
    `${baseURL}/admin/parties/${party.id}/admins`,
    { adminFullName: "Duplicate", adminEmail: email },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(duplicate.status, 409);

  const partyAdmin = await prisma.user.findFirst({
    where: { role: "PARTY_ADMIN", status: "ACTIVE", refreshTokenHash: { not: null } },
    select: { id: true, email: true, role: true, organizationId: true, refreshTokenHash: true },
  });
  assert.ok(partyAdmin);
  const jwt = require("jsonwebtoken");
  const tokenValue = jwt.sign(
    { sub: partyAdmin.id, email: partyAdmin.email, role: partyAdmin.role, organizationId: partyAdmin.organizationId, sid: partyAdmin.refreshTokenHash.split(":")[0] },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: "5m" },
  );
  const denied = await axios.post(
    `${baseURL}/admin/parties/${party.id}/admins`,
    { adminFullName: "Denied", adminEmail: `denied.${stamp}@electioncommand.test` },
    { headers: { Authorization: `Bearer ${tokenValue}` }, validateStatus: () => true },
  );
  assert.strictEqual(denied.status, 403);
  console.log("add party admin checks passed");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (createdUserId) await prisma.user.delete({ where: { id: createdUserId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

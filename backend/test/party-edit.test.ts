const assert = require("assert");
const axios = require("axios");
const { PrismaClient } = require("@prisma/client");

export {};

const { requireIsolatedApi } = require("./helpers/refuse-working");
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const stamp = Date.now().toString(36).toUpperCase();
const code = `ED${stamp}`.slice(0, 16);
let partyId = "";

function text(data: { message?: string | string[] }) {
  const value = data?.message;
  return Array.isArray(value) ? value.join(" ") : value || "";
}

async function main() {
  const existing = await prisma.organization.findFirst({ select: { code: true, name: true } });
  assert.ok(existing);
  const created = await prisma.organization.create({
    data: { code, name: `Probe Party ${stamp}`, officialSymbol: "Lamp", status: "ACTIVE" },
  });
  partyId = created.id;
  const beforeUsers = await prisma.user.count({ where: { organizationId: partyId } });
  const beforeResults = await prisma.form49Result.count({ where: { organizationId: partyId } });

  const login = await axios.post(
    `${baseURL}/auth/login`,
    { emailOrPhone: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD },
    { validateStatus: () => true },
  );
  assert.strictEqual(login.status, 200, "super admin login");
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };

  const anonymous = await axios.patch(
    `${baseURL}/admin/parties/${partyId}`,
    { code, name: `Probe Party ${stamp}` },
    { validateStatus: () => true },
  );
  assert.strictEqual(anonymous.status, 401);

  const updated = await axios.patch(
    `${baseURL}/admin/parties/${partyId}`,
    { code: code.toLowerCase(), name: `Probe Party ${stamp} Edited`, officialSymbol: "Scale" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(updated.status, 200, text(updated.data));
  assert.strictEqual(updated.data.organization.code, code);
  assert.strictEqual(updated.data.organization.name, `Probe Party ${stamp} Edited`);
  assert.strictEqual(updated.data.organization.officialSymbol, "Scale");

  const duplicate = await axios.patch(
    `${baseURL}/admin/parties/${partyId}`,
    { code: existing.code, name: `Probe Party ${stamp} Edited`, officialSymbol: "Scale" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(duplicate.status, 409, text(duplicate.data));

  const stored = await prisma.organization.findUnique({ where: { id: partyId } });
  assert.strictEqual(stored?.code, code);
  assert.strictEqual(stored?.name, `Probe Party ${stamp} Edited`);
  assert.strictEqual(stored?.officialSymbol, "Scale");
  assert.strictEqual(await prisma.user.count({ where: { organizationId: partyId } }), beforeUsers);
  assert.strictEqual(await prisma.form49Result.count({ where: { organizationId: partyId } }), beforeResults);
  const audit = await prisma.auditLog.findFirst({ where: { entityId: partyId, action: "ORGANIZATION_UPDATED" } });
  assert.ok(audit);
  console.log("party edit checks passed");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (partyId) {
      await prisma.auditLog.deleteMany({ where: { entityId: partyId, action: "ORGANIZATION_UPDATED" } });
      await prisma.organization.delete({ where: { id: partyId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

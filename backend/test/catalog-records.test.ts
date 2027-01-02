const assert = require("assert");
const axios = require("axios");
const { PrismaClient } = require("@prisma/client");

export {};

const { requireIsolatedApi } = require("./helpers/refuse-working");
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const stamp = Date.now().toString(36).toUpperCase();
const categoryCode = `C${stamp}`.slice(0, 16);
const assemblyCode = `A${stamp}`.slice(0, 16);
let categoryId = "";
let assemblyId = "";

function text(data: { message?: string | string[] }) {
  const value = data?.message;
  return Array.isArray(value) ? value.join(" ") : value || "";
}

async function main() {
  const beforeCategories = await prisma.electionCategory.count();
  const beforeAssemblies = await prisma.assemblyBody.count();
  const login = await axios.post(
    `${baseURL}/auth/login`,
    { emailOrPhone: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD },
    { validateStatus: () => true },
  );
  assert.strictEqual(login.status, 200, "super admin login");
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };

  const created = await axios.post(
    `${baseURL}/election-categories`,
    { code: categoryCode.toLowerCase(), name: `Probe Category ${stamp}`, description: "  " },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(created.status, 201, text(created.data));
  categoryId = created.data.id;
  assert.strictEqual(created.data.code, categoryCode);
  assert.strictEqual(created.data.description, null);

  const duplicateCode = await axios.post(
    `${baseURL}/election-categories`,
    { code: categoryCode, name: `Other Category ${stamp}` },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(duplicateCode.status, 409, text(duplicateCode.data));
  const duplicateName = await axios.post(
    `${baseURL}/election-categories`,
    { code: `X${stamp}`.slice(0, 16), name: `probe category ${stamp}` },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(duplicateName.status, 409, text(duplicateName.data));

  const assembly = await axios.post(
    `${baseURL}/assembly-bodies`,
    { code: assemblyCode.toLowerCase(), name: `Probe Assembly ${stamp}`, description: "Temporary" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(assembly.status, 201, text(assembly.data));
  assemblyId = assembly.data.id;
  assert.strictEqual(assembly.data.code, assemblyCode);

  const renamed = await axios.patch(
    `${baseURL}/assembly-bodies/${assemblyId}`,
    { name: `Probe Assembly ${stamp}`, description: "Updated" },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(renamed.status, 200, text(renamed.data));
  assert.strictEqual(renamed.data.code, assemblyCode);
  assert.strictEqual(renamed.data.description, "Updated");

  const linkedCategory = await prisma.electionCategory.findFirst({ where: { code: "BE" } });
  const linkedAssembly = await prisma.assemblyBody.findFirst({ where: { code: "NA" } });
  assert.ok(linkedCategory && linkedAssembly);
  const blockedCategory = await axios.patch(
    `${baseURL}/election-categories/${linkedCategory.id}`,
    { code: `Z${stamp}`.slice(0, 16), name: linkedCategory.name },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(blockedCategory.status, 409, text(blockedCategory.data));
  const blockedAssembly = await axios.patch(
    `${baseURL}/assembly-bodies/${linkedAssembly.id}`,
    { code: `Y${stamp}`.slice(0, 16), name: linkedAssembly.name },
    { headers, validateStatus: () => true },
  );
  assert.strictEqual(blockedAssembly.status, 409, text(blockedAssembly.data));
  assert.strictEqual((await prisma.electionCategory.findUnique({ where: { id: linkedCategory.id } }))?.code, "BE");
  assert.strictEqual((await prisma.assemblyBody.findUnique({ where: { id: linkedAssembly.id } }))?.code, "NA");

  console.log("catalog record checks passed");
  assert.ok(beforeCategories >= 0 && beforeAssemblies >= 0);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (categoryId) await prisma.electionCategory.delete({ where: { id: categoryId } }).catch(() => undefined);
    if (assemblyId) await prisma.assemblyBody.delete({ where: { id: assemblyId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

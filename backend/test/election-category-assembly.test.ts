const assert = require("assert");
const axios = require("axios");
const FormData = require("form-data");
const { PrismaClient } = require("@prisma/client");

export {};

const { requireIsolatedApi } = require("./helpers/refuse-working");
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const stamp = Date.now().toString(36);
let createdId = "";

function text(data: { message?: string | string[] }) {
  const value = data?.message;
  return Array.isArray(value) ? value.join(" ") : value || "";
}

async function preview(headers: { Authorization: string }, module: string, csv: string) {
  const form = new FormData();
  form.append("file", Buffer.from(csv), { filename: `${module}.csv`, contentType: "text/csv" });
  return axios.post(`${baseURL}/imports/${module}/preview`, form, {
    headers: { ...headers, ...form.getHeaders() },
    validateStatus: () => true,
    maxBodyLength: Infinity,
  });
}

async function commit(headers: { Authorization: string }, module: string, csv: string) {
  const form = new FormData();
  form.append("file", Buffer.from(csv), { filename: `${module}.csv`, contentType: "text/csv" });
  return axios.post(`${baseURL}/imports/${module}`, form, {
    headers: { ...headers, ...form.getHeaders() },
    validateStatus: () => true,
    maxBodyLength: Infinity,
  });
}

async function main() {
  const mapped: Record<string, string[]> = {
    "EL-2022-01": ["NA"],
    "EL-2022-02": ["NA"],
    "EL-2022-03": ["PA"],
    "EL-2022-04": ["PA"],
    "EL-2022-05": ["NA"],
    "EL-2022-06": ["NA", "PA"],
    "EL-2022-07": ["NA"],
  };
  const elections = await prisma.election.findMany({
    where: { code: { in: Object.keys(mapped) } },
    include: { category: true, assemblySelections: { include: { assemblyBody: true } }, typeSelections: { include: { electionType: true } } },
  });
  assert.strictEqual(elections.length, 7);
  for (const election of elections) {
    assert.strictEqual(election.category?.code, "BE", election.code);
    const codes = election.assemblySelections.map((row) => row.assemblyBody.code).sort();
    assert.deepStrictEqual(codes, mapped[election.code].slice().sort(), election.code);
    for (const code of mapped[election.code]) {
      assert.ok(election.typeSelections.some((row) => row.electionType.code === code), `${election.code} legacy ${code}`);
    }
    assert.ok(election.typeSelections.some((row) => row.electionType.code === "BE"));
  }

  const held = await prisma.election.findMany({
    where: { title: { in: ["Test 1", "Test 2", "UAT General Election 2026"] } },
    include: { category: true, constituencies: { select: { code: true, assemblyBody: { select: { code: true } }, electionType: { select: { name: true } } } } },
  });
  assert.ok(held.every((row) => row.categoryId === null));
  const unmapped = held.flatMap((row) => row.constituencies).find((seat) => seat.code === "PP-999");
  assert.ok(unmapped);
  assert.strictEqual(unmapped.assemblyBody, null);
  assert.strictEqual(unmapped.electionType.name, "pp elections");
  const na = held.flatMap((row) => row.constituencies).find((seat) => seat.code === "NA-901");
  assert.strictEqual(na?.assemblyBody?.code, "NA");

  const login = await axios.post(
    `${baseURL}/auth/login`,
    { emailOrPhone: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD },
    { validateStatus: () => true },
  );
  assert.strictEqual(login.status, 200);
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };
  const bad = await preview(headers, "constituencies", "election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters\nEL-2022-01,NA-7333,Hangu,National,Khyber Pakhtunkhwa,Hangu,1000\n");
  const good = await preview(headers, "constituencies", "election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters\nEL-2022-01,NA-7333,Hangu,NA,Khyber Pakhtunkhwa,Hangu,1000\n");
  assert.strictEqual(bad.data.invalid, 1, JSON.stringify(bad.data.rows));
  assert.match(bad.data.rows[0].errors.join(" "), /not an assembly/i);
  assert.strictEqual(good.data.invalid, 0, JSON.stringify(good.data.rows));
  const saved = await commit(headers, "constituencies", "election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters\nEL-2022-01,NA-7333,Hangu,NA,Khyber Pakhtunkhwa,Hangu,1000\n");
  assert.strictEqual(saved.status, 201, text(saved.data));
  assert.strictEqual(saved.data.inserted, 1, JSON.stringify(saved.data));
  const seat = await prisma.constituency.findFirst({
    where: { code: "NA-7333", election: { code: "EL-2022-01" } },
    include: { assemblyBody: true, electionType: true },
  });
  assert.strictEqual(seat?.assemblyBody?.code, "NA");
  assert.strictEqual(seat?.electionType.code, "NA");
  const rejected = await commit(headers, "constituencies", "election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters\nEL-2022-01,NA-7334,Other,National,Khyber Pakhtunkhwa,Hangu,1000\n");
  assert.strictEqual(rejected.data.inserted, 0);
  assert.match(rejected.data.errors.join(" "), /not an assembly/i);

  const code = `EL-CAT-${stamp}`.slice(0, 40);
  const csv = `election_code,title,election_category,assembly_code,election_date,year,status\n${code},Grouped probe ${stamp},BE,NA,2026-12-20,2026,Open\n${code},Grouped probe ${stamp},BE,PA,2026-12-20,2026,Open\n`;
  const electionPreview = await preview(headers, "elections", csv);
  assert.strictEqual(electionPreview.data.invalid, 0, JSON.stringify(electionPreview.data.rows));
  const electionCommit = await commit(headers, "elections", csv);
  assert.strictEqual(electionCommit.data.inserted, 1, JSON.stringify(electionCommit.data));
  const created = await prisma.election.findMany({
    where: { code },
    include: { category: true, assemblySelections: { include: { assemblyBody: true } } },
  });
  assert.strictEqual(created.length, 1);
  createdId = created[0].id;
  assert.strictEqual(created[0].category?.code, "BE");
  assert.deepStrictEqual(created[0].assemblySelections.map((row) => row.assemblyBody.code).sort(), ["NA", "PA"]);
  console.log("election category and assembly checks passed");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.constituency.deleteMany({ where: { code: { in: ["NA-7333", "NA-7334"] }, election: { code: "EL-2022-01" } } });
    if (createdId) await prisma.election.delete({ where: { id: createdId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

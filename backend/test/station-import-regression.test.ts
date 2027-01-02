import axios from "axios";
import { Workbook } from "exceljs";
import { PrismaClient } from "@prisma/client";

import { requireIsolatedApi } from "./helpers/refuse-working";
const baseURL = requireIsolatedApi();
const prisma = new PrismaClient();
const started = new Date();
const batchIds: string[] = [];
const results: string[] = [];

function record(name: string, ok: boolean, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  console.log(results[results.length - 1]);
}

function message(response: { data?: { message?: string | string[] } }) {
  const value = response.data?.message;
  return Array.isArray(value) ? value.join(" ") : value || "";
}

async function workbook(rows: Record<string, string | number>[]) {
  const book = new Workbook();
  const sheet = book.addWorksheet("Stations");
  const headers = [
    "stationNumber",
    "name",
    "province",
    "district",
    "tehsil",
    "area",
    "fullAddress",
    "latitude",
    "longitude",
    "registeredVoters",
    "agentEmail",
  ];
  sheet.addRow(headers);
  for (const row of rows) sheet.addRow(headers.map((key) => row[key] ?? ""));
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function preview(contestId: string, headers: { Authorization: string }, filename: string, buffer: Buffer, type: string) {
  const FormData = require("form-data");
  const form = new FormData();
  form.append("file", buffer, { filename, contentType: type });
  const response = await axios.post(`${baseURL}/polling/contests/${contestId}/imports`, form, {
    headers: { ...headers, ...form.getHeaders() },
    validateStatus: () => true,
    maxBodyLength: Infinity,
  });
  if (response.data?.id) batchIds.push(response.data.id);
  return response;
}

async function main() {
  const login = await axios.post(
    `${baseURL}/auth/login`,
    { emailOrPhone: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD },
    { validateStatus: () => true },
  );
  if (login.status !== 200) {
    record("login", false, String(login.status));
    process.exit(1);
  }
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };
  const before = await prisma.pollingStation.findMany({
    select: { id: true, stationNumber: true, constituencyId: true, updatedAt: true, registeredVoters: true },
    orderBy: { id: "asc" },
  });

  const template = await axios.get(`${baseURL}/polling/template.xlsx`, { headers, responseType: "arraybuffer" });
  const templateBook = new Workbook();
  await templateBook.xlsx.load(Buffer.from(template.data) as any);
  const templateHeaders = (templateBook.worksheets[0].getRow(1).values as unknown[]).slice(1).map(String);
  record(
    "template columns",
    template.status === 200 &&
      templateHeaders.join(",") ===
        "stationNumber,name,province,district,tehsil,area,fullAddress,latitude,longitude,registeredVoters,agentEmail,agentPhone",
    templateHeaders.join(","),
  );

  const contests = (await axios.get(`${baseURL}/polling/contests`, { headers })).data as {
    id: string;
    constituency: {
      id: string;
      code: string;
      province: string;
      district: string;
      registeredVoters: number;
      election: { id: string; title: string };
      electionType: { id: string; name: string };
    };
  }[];
  const contest = contests.find((row) => row.constituency.electionType?.id);
  const other = contests.find((row) => row.constituency.id !== contest.constituency.id);
  if (!contest || !other) throw new Error("Need two constituencies.");
  const workspace = (await axios.get(`${baseURL}/polling/contests/${contest.id}`, { headers })).data;
  const station = workspace.stations[0];
  const allocated = workspace.stations.reduce((sum: number, row: { registeredVoters: number }) => sum + row.registeredVoters, 0);
  const remaining = contest.constituency.registeredVoters - allocated;
  record(
    "import target mapping",
    Boolean(contest.constituency.election.id && contest.constituency.id && contest.id),
    `${contest.constituency.election.title} / ${contest.constituency.electionType.name} / ${contest.constituency.code} remaining ${remaining}`,
  );

  const duplicate = await preview(
    contest.id,
    headers,
    "duplicate.xlsx",
    await workbook([
      {
        stationNumber: station.stationNumber,
        name: `${station.name} changed`,
        province: station.province,
        district: station.district,
        area: station.area,
        fullAddress: station.fullAddress,
        registeredVoters: station.registeredVoters,
      },
    ]),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  const duplicateText = (duplicate.data.rows?.[0]?.errors || []).join(" ");
  record(
    "duplicate station preview",
    duplicate.status === 201 && duplicate.data.valid === false && duplicateText.includes("conflicts with existing"),
    `${duplicate.status} ${duplicateText}`,
  );

  const rejected = await axios.post(
    `${baseURL}/polling/contests/${contest.id}/imports/${duplicate.data.id}/confirm`,
    {},
    { headers, validateStatus: () => true },
  );
  record("confirm blocked while preview has errors", rejected.status === 400, `${rejected.status} ${message(rejected)}`);

  const freshNumber = `IM${Date.now().toString().slice(-8)}`;
  const overVoters = Math.min(2147483647, Math.max(remaining, 0) + 1);
  const capacity = await preview(
    contest.id,
    headers,
    "capacity.csv",
    Buffer.from(
      `stationNumber,name,province,district,tehsil,area,fullAddress,latitude,longitude,registeredVoters,agentEmail\n${freshNumber},Capacity,${contest.constituency.province},${contest.constituency.district},,Block,Import Road,,,${overVoters},\n`,
    ),
    "text/csv",
  );
  const capacityText = (capacity.data.rows?.[0]?.errors || []).join(" ");
  record(
    "cumulative voter capacity preview",
    capacity.status === 201 && capacity.data.valid === false && capacityText.includes("cannot exceed"),
    `${capacity.status} ${capacityText}`,
  );

  const fileDuplicate = await preview(
    contest.id,
    headers,
    "file-duplicate.csv",
    Buffer.from(
      `stationNumber,name,province,district,area,fullAddress,registeredVoters\n${freshNumber}A,One,${contest.constituency.province},${contest.constituency.district},Block,Road,0\n${freshNumber}A,Two,${contest.constituency.province},${contest.constituency.district},Block,Road,0\n`,
    ),
    "text/csv",
  );
  const fileDuplicateText = (fileDuplicate.data.rows || []).flatMap((row: { errors: string[] }) => row.errors).join(" ");
  record(
    "duplicate station number inside file",
    fileDuplicate.status === 201 && fileDuplicate.data.valid === false && fileDuplicateText.includes("Duplicate station number"),
    `${fileDuplicate.status} ${fileDuplicateText}`,
  );

  const otherPreview = await preview(
    other.id,
    headers,
    "other-halqa.csv",
    Buffer.from(
      `stationNumber,name,province,district,area,fullAddress,registeredVoters\n${station.stationNumber},Same number,${other.constituency.province},${other.constituency.district},Block,Other Road,0\n`,
    ),
    "text/csv",
  );
  const otherErrors = (otherPreview.data.rows?.[0]?.errors || []).join(" ");
  const mappedAway = otherPreview.status === 201 && !otherErrors.includes("conflicts with existing");
  record(
    "same station number maps to the selected constituency",
    mappedAway,
    `${other.constituency.code} ${otherPreview.status} ${otherErrors || otherPreview.data.rows?.[0]?.notices?.join(" ") || "no constituency conflict"}`,
  );

  const same = await preview(
    contest.id,
    headers,
    "existing.xlsx",
    await workbook([
      {
        stationNumber: station.stationNumber,
        name: station.name,
        province: station.province,
        district: station.district,
        area: station.area,
        fullAddress: station.fullAddress,
        registeredVoters: station.registeredVoters,
      },
    ]),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  const notice = (same.data.rows?.[0]?.notices || []).join(" ");
  record(
    "existing station preview notice",
    same.status === 201 && same.data.valid === true && notice.includes("already exists"),
    `${same.status} valid=${same.data.valid} ${notice}`,
  );
  const confirmed = await axios.post(
    `${baseURL}/polling/contests/${contest.id}/imports/${same.data.id}/confirm`,
    {},
    { headers, validateStatus: () => true },
  );
  record("confirm existing station reference", confirmed.status === 201 && confirmed.data.count === 1, `${confirmed.status} ${message(confirmed) || JSON.stringify({ count: confirmed.data?.count })}`);

  const history = await axios.get(`${baseURL}/polling/contests/${contest.id}/imports`, { headers, validateStatus: () => true });
  const found = (history.data || []).some((row: { id: string; filename: string; action: string }) => row.id === same.data.id && row.filename === "existing.xlsx");
  record("import history", history.status === 200 && found, `${history.status} rows ${history.data?.length ?? 0}`);

  const after = await prisma.pollingStation.findMany({
    select: { id: true, stationNumber: true, constituencyId: true, updatedAt: true, registeredVoters: true },
    orderBy: { id: "asc" },
  });
  const unchanged =
    before.length === after.length &&
    before.every((row, index) => row.id === after[index].id && row.updatedAt.getTime() === after[index].updatedAt.getTime() && row.registeredVoters === after[index].registeredVoters);
  record("existing stations unchanged", unchanged, `before ${before.length} after ${after.length}`);

  if (results.some((line) => line.startsWith("FAIL"))) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error.response?.data || error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (batchIds.length) {
      await prisma.auditLog.deleteMany({
        where: {
          createdAt: { gte: started },
          OR: [
            { entityId: { in: batchIds } },
            { action: "STATION_ASSOCIATED", createdAt: { gte: started } },
          ],
        },
      });
    }
    await prisma.$disconnect();
  });

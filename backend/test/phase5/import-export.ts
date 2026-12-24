import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import * as XLSX from 'xlsx';
import { loadPhase5Env } from './env';

const { apiBase } = loadPhase5Env();
const outDir = process.env.PHASE5_OUT || '/tmp/ec-p5';
const fixtures = path.join(__dirname, '../fixtures/ecp');

async function loginSuper() {
  const email = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD missing');
  const res = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: email, password }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`super login ${res.status}`);
  return res.data.accessToken as string;
}

async function preview(token: string, moduleName: string, filename: string, buffer: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([buffer]), filename);
  const before = process.memoryUsage().rss;
  const t0 = process.hrtime.bigint();
  const res = await axios.post(`${apiBase}/imports/${moduleName}/preview`, form, {
    headers: { Authorization: `Bearer ${token}` },
    validateStatus: () => true,
    maxBodyLength: 40 * 1024 * 1024,
  });
  return {
    moduleName,
    filename,
    status: res.status,
    ms: Number(process.hrtime.bigint() - t0) / 1e6,
    rows: Array.isArray(res.data?.rows) ? res.data.rows.length : 0,
    rssDelta: process.memoryUsage().rss - before,
    message: res.data?.message || null,
  };
}

function csv(rows: number) {
  const lines = ['election_code,constituency_code,constituency_name,assembly_code,province,district,registered_voters'];
  for (let i = 0; i < rows; i += 1) lines.push(`P5-GE,NA-${200 + i},Seat ${i},NA,Punjab,Lahore,1000`);
  return Buffer.from(lines.join('\n'));
}

function workbook(rows: number, bookType: 'xlsx' | 'xls') {
  const data = [['election_code', 'constituency_code', 'constituency_name', 'assembly_code', 'province', 'district', 'registered_voters']];
  for (let i = 0; i < rows; i += 1) data.push(['P5-GE', `NA-${200 + i}`, `Seat ${i}`, 'NA', 'Punjab', 'Lahore', '1000']);
  const sheet = XLSX.utils.aoa_to_sheet(data);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
  return XLSX.write(book, { type: 'buffer', bookType }) as Buffer;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const token = await loginSuper();
  const results = [];
  results.push(await preview(token, 'constituencies', 'constituency-voters-punjab.pdf', fs.readFileSync(path.join(fixtures, 'constituency-voters-punjab.pdf'))));
  results.push(await preview(token, 'parties', 'enlisted-parties-2024-08-07.pdf', fs.readFileSync(path.join(fixtures, 'enlisted-parties-2024-08-07.pdf'))));
  results.push(await preview(token, 'constituencies', 'synthetic-200.csv', csv(200)));
  results.push(await preview(token, 'constituencies', 'synthetic-200.xlsx', workbook(200, 'xlsx')));
  results.push(await preview(token, 'constituencies', 'synthetic-200.xls', workbook(200, 'xls')));

  const adminLogin = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: 'phase5-admin-a@example.com', password: process.env.PHASE5_PASSWORD || 'Phase5Perf!2026' }, { validateStatus: () => true });
  const t0 = process.hrtime.bigint();
  const exported = await axios.get(`${apiBase}/reports/export?type=election-overview&format=csv`, {
    headers: { Authorization: `Bearer ${adminLogin.data.accessToken}` },
    validateStatus: () => true,
    responseType: 'arraybuffer',
  });
  const exportMs = Number(process.hrtime.bigint() - t0) / 1e6;

  const confirmPreview = await preview(token, 'constituencies', 'confirm-5.csv', csv(5));
  const previewBody = await axios.post(`${apiBase}/imports/constituencies/preview`, (() => {
    const form = new FormData();
    form.append('file', new Blob([csv(5)]), 'confirm-5.csv');
    return form;
  })(), { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true });
  const confirmStart = process.hrtime.bigint();
  const confirmed = await axios.post(`${apiBase}/imports/constituencies/confirm`, {
    rows: (previewBody.data?.rows || []).map((row: { values: Record<string, string> }) => row.values),
  }, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true });
  const confirmMs = Number(process.hrtime.bigint() - confirmStart) / 1e6;

  const summary = {
    previews: results,
    export: { status: exported.status, ms: exportMs, bytes: Buffer.from(exported.data || []).length },
    confirm: { previewStatus: confirmPreview.status, status: confirmed.status, ms: confirmMs, body: confirmed.data },
  };
  fs.writeFileSync(`${outDir}/import-export.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error.response?.data || error.message || error);
  process.exit(1);
});

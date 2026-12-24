import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { Workbook } from 'exceljs';
import * as XLSX from 'xlsx';
import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { isolatedApiBase } from './helpers/isolated-env';
import { loadIsolatedTestEnv } from './helpers/load-isolated-env';
import { startMockSmtp } from './helpers/mock-smtp';
import { readSetCookies, sessionHeaders } from './helpers/session-cookie';
import { trustProxyHops, trustProxySetting } from '../src/config/env';
import { ReportsExport } from '../src/reports/reports.export';
import { readCandidateFile } from '../src/party/candidate-import-file';
import { readStations } from '../src/stations/station-file';

loadIsolatedTestEnv();

const prisma = new PrismaClient();
const baseURL = isolatedApiBase();
const password = 'Phase4BFixture!2026';
const results: { name: string; pass: boolean; detail: string }[] = [];
const evidenceDir = process.env.STORAGE_LOCAL_DIR || '';
const fixtures = path.join(__dirname, 'fixtures');
const workingEvidence = path.join(__dirname, '..', 'storage', 'evidence');

function record(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
}

function csv(headers: string[], rows: string[][]) {
  return Buffer.from([headers.join(','), ...rows.map((row) => row.join(','))].join('\n'), 'utf8');
}

async function xlsx(headers: string[], rows: string[][]) {
  const book = new Workbook();
  const sheet = book.addWorksheet('Import');
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await book.xlsx.writeBuffer());
}

function xls(headers: string[], rows: string[][]) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(book, sheet, 'Import');
  return XLSX.write(book, { type: 'buffer', bookType: 'xls' }) as Buffer;
}

function mimeOf(filename: string) {
  if (/\.jpe?g$/i.test(filename)) return 'image/jpeg';
  if (/\.pdf$/i.test(filename)) return 'application/pdf';
  if (/\.csv$/i.test(filename)) return 'text/csv';
  if (/\.xlsx$/i.test(filename)) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (/\.xls$/i.test(filename)) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

async function upload(url: string, token: string, filename: string, buffer: Buffer) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeOf(filename) }), filename);
  return axios.post(url, form, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true, timeout: 120000 });
}

async function waitForHealth(url: string, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await axios.get(`${url}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error(`API not ready at ${url}`);
}

function stopServer(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    if (!child.pid) return resolve();
    child.on('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}

function spawnApi(port: string, extra: NodeJS.ProcessEnv) {
  return spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, ...extra },
    stdio: 'ignore',
  });
}

function snapshotDir(root: string) {
  const files = fs.existsSync(root) ? fs.readdirSync(root).sort() : [];
  const hash = crypto.createHash('md5');
  const modes: string[] = [];
  for (const name of files) {
    const full = path.join(root, name);
    const data = fs.readFileSync(full);
    hash.update(name);
    hash.update(data);
    modes.push(`${name}:${(fs.statSync(full).mode & 0o777).toString(8)}:${crypto.createHash('md5').update(data).digest('hex')}`);
  }
  return {
    dirMode: fs.existsSync(root) ? (fs.statSync(root).mode & 0o777) : 0,
    files: files.length,
    snapshot: hash.digest('hex'),
    modes,
  };
}

function startProxy(listenPort: number, targetPort: number) {
  const server = http.createServer((req, res) => {
    const client = String(req.headers['x-test-client'] || '198.51.100.10');
    const headers = { ...req.headers, host: `127.0.0.1:${targetPort}`, 'x-forwarded-for': client, 'x-forwarded-proto': 'http' };
    const proxy = http.request({ hostname: '127.0.0.1', port: targetPort, path: req.url, method: req.method, headers }, (upstream) => {
      res.writeHead(upstream.statusCode || 502, upstream.headers);
      upstream.pipe(res);
    });
    proxy.on('error', () => {
      res.statusCode = 502;
      res.end();
    });
    req.pipe(proxy);
  });
  return new Promise<http.Server>((resolve) => server.listen(listenPort, '127.0.0.1', () => resolve(server)));
}

async function burst(url: string, count: number, body: unknown, headers?: Record<string, string>) {
  const statuses: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const res = await axios.post(url, body, { headers, validateStatus: () => true });
    statuses.push(res.status);
  }
  return statuses;
}

async function main() {
  const suffix = Date.now().toString().slice(-6);
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  if (!evidenceDir) throw new Error('STORAGE_LOCAL_DIR required');

  record('SheetJS runtime is the maintained 0.20.3 build', XLSX.version === '0.20.3', `version=${XLSX.version}`);
  record('Proxy trust stays disabled by default', trustProxySetting('') === false && trustProxyHops('') === false, `default=${String(trustProxySetting(''))}`);
  record('Trusted proxy addresses are accepted', JSON.stringify(trustProxySetting('127.0.0.1')) === JSON.stringify(['127.0.0.1']), String(trustProxySetting('127.0.0.1')));
  record('Invalid proxy configuration stays disabled', trustProxySetting('not-a-proxy') === false, String(trustProxySetting('not-a-proxy')));

  const exporter = new ReportsExport();
  record('Report CSV formula prefixes are escaped', exporter.cell('=CMD()') === "'=CMD()" && exporter.cell('+1+1') === "'+1+1" && exporter.cell('@SUM(A1)') === "'@SUM(A1)", exporter.cell('=CMD()'));

  const beforeWorking = snapshotDir(workingEvidence);
  const copyRoot = '/tmp/ec-p4b-evidence-copy';
  fs.rmSync(copyRoot, { recursive: true, force: true });
  fs.mkdirSync(copyRoot, { recursive: true });
  if (fs.existsSync(workingEvidence)) {
    for (const name of fs.readdirSync(workingEvidence)) {
      fs.copyFileSync(path.join(workingEvidence, name), path.join(copyRoot, name));
    }
  }
  const beforeCopy = snapshotDir(copyRoot);
  fs.chmodSync(copyRoot, 0o700);
  for (const name of fs.readdirSync(copyRoot)) fs.chmodSync(path.join(copyRoot, name), 0o600);
  const afterCopy = snapshotDir(copyRoot);
  const readable = fs.readdirSync(copyRoot).every((name) => {
    try {
      fs.accessSync(path.join(copyRoot, name), fs.constants.R_OK);
      return fs.readFileSync(path.join(copyRoot, name)).length > 0;
    } catch {
      return false;
    }
  });
  record(
    'Disposable Form-45 copy migrated to 0700/0600 without content changes',
    afterCopy.dirMode === 0o700 && afterCopy.files === beforeCopy.files && afterCopy.snapshot === beforeCopy.snapshot && afterCopy.modes.every((row) => row.split(':')[1] === '600') && readable,
    `files=${afterCopy.files} dir=${afterCopy.dirMode.toString(8)} readable=${readable}`,
  );
  const afterWorking = snapshotDir(workingEvidence);
  record(
    'Working evidence directory was not modified',
    beforeWorking.snapshot === afterWorking.snapshot && beforeWorking.dirMode === afterWorking.dirMode,
    `files=${afterWorking.files} dir=${afterWorking.dirMode.toString(8)}`,
  );

  await waitForHealth(baseURL);
  const login = async (email: string, pass = password) =>
    axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: pass }, { validateStatus: () => true });

  const saLogin = await login(saEmail, saPassword);
  record('Super Admin can log in on the isolated API', saLogin.status === 200 && saLogin.data.user?.role === 'SUPER_ADMIN', `status=${saLogin.status}`);
  const saHeaders = { Authorization: `Bearer ${saLogin.data.accessToken}` };

  const votersPdf = await upload(`${baseURL}/imports/constituencies/preview`, saLogin.data.accessToken, 'constituency-voters-punjab.pdf', fs.readFileSync(path.join(fixtures, 'ecp/constituency-voters-punjab.pdf')));
  const voterRows = votersPdf.data?.rows || [];
  const pp1 = voterRows.find((row: { values?: { constituency_code?: string } }) => row.values?.constituency_code === 'PP-1');
  const pp297 = voterRows.find((row: { values?: { constituency_code?: string } }) => row.values?.constituency_code === 'PP-297');
  record(
    'Official Punjab voter PDF keeps PP-1 and PP-297 counts',
    votersPdf.status < 300 && voterRows.length >= 200 && pp1?.values?.registered_voters === '213411'
      && pp297?.values?.male_registered_voters === '109743'
      && pp297?.values?.female_registered_voters === '81251'
      && pp297?.values?.registered_voters === '190994',
    `status=${votersPdf.status} rows=${voterRows.length} pp1=${pp1?.values?.registered_voters || ''} pp297=${pp297?.values?.registered_voters || ''}`,
  );

  const partiesPdf = await upload(`${baseURL}/imports/parties/preview`, saLogin.data.accessToken, 'enlisted-parties-2024-08-07.pdf', fs.readFileSync(path.join(fixtures, 'ecp/enlisted-parties-2024-08-07.pdf')));
  record('Official enlisted-parties PDF still extracts', partiesPdf.status < 300 && (partiesPdf.data?.rows || []).length >= 100, `status=${partiesPdf.status} rows=${(partiesPdf.data?.rows || []).length}`);

  const form7 = await upload(`${baseURL}/imports/constituencies/preview`, saLogin.data.accessToken, 'form7-na-2023.pdf', fs.readFileSync(path.join(fixtures, 'ecp/form7-na-2023.pdf')));
  record('Official Form-7 PDF still extracts constituency rows', form7.status < 300 && (form7.data?.rows || []).length >= 20, `status=${form7.status} rows=${(form7.data?.rows || []).length}`);

  const csvPreview = await upload(`${baseURL}/imports/parties/preview`, saLogin.data.accessToken, 'parties.csv', csv(['full_name', 'party_code'], [[`Phase 4B CSV ${suffix}`, `P4B${suffix}`.slice(0, 12)]]));
  const xlsxPreview = await upload(`${baseURL}/imports/parties/preview`, saLogin.data.accessToken, 'parties.xlsx', await xlsx(['full_name', 'party_code'], [[`Phase 4B XLSX ${suffix}`, `P4X${suffix}`.slice(0, 12)]]));
  const xlsPreview = await upload(`${baseURL}/imports/parties/preview`, saLogin.data.accessToken, 'parties.xls', xls(['full_name', 'party_code'], [[`Phase 4B XLS ${suffix}`, `P4L${suffix}`.slice(0, 12)]]));
  record('CSV import preview still works', csvPreview.status < 300, `status=${csvPreview.status}`);
  record('XLSX import preview still works', xlsxPreview.status < 300, `status=${xlsxPreview.status}`);
  record('XLS import preview still works with SheetJS 0.20.3', xlsPreview.status < 300, `status=${xlsPreview.status}`);

  const beforeParties = await prisma.organization.count();
  const failedImport = await upload(
    `${baseURL}/imports/parties`,
    saLogin.data.accessToken,
    'bad-parties.csv',
    csv(['full_name', 'party_code'], [['', `P4G${suffix}`.slice(0, 12)]]),
  );
  const afterParties = await prisma.organization.count();
  const leaked = await prisma.organization.findFirst({ where: { name: `Phase 4B Good ${suffix}` } });
  record('Failed party import writes no records', failedImport.status >= 400 && afterParties === beforeParties && !leaked, `status=${failedImport.status} before=${beforeParties} after=${afterParties}`);

  const corruptPdf = await upload(`${baseURL}/imports/parties/preview`, saLogin.data.accessToken, 'broken.pdf', Buffer.from('%PDF-1.4\nnot a real pdf'));
  const mismatch = await upload(`${baseURL}/imports/parties/preview`, saLogin.data.accessToken, 'parties.xlsx', Buffer.from('full_name,party_code\nMismatch,MM1\n'));
  const corruptXls = await upload(`${baseURL}/imports/parties/preview`, saLogin.data.accessToken, 'parties.xls', Buffer.from('not-an-xls'));
  record('Corrupt PDF is rejected safely', corruptPdf.status >= 400, `status=${corruptPdf.status}`);
  record('Spreadsheet content must match the declared format', mismatch.status >= 400 && corruptXls.status >= 400, `xlsx=${mismatch.status} xls=${corruptXls.status}`);

  const agentDenied = await upload(`${baseURL}/imports/parties/preview`, 'not-a-token', 'parties.csv', csv(['full_name'], [['Nope']]));
  record('Import preview requires authorization', agentDenied.status === 401 || agentDenied.status === 403, `status=${agentDenied.status}`);

  const national = await catalogType(prisma, 'National Assembly');
  const election = await axios.post(`${baseURL}/elections`, {
    title: `Phase 4B ${suffix}`,
    code: `EL4B${suffix}`,
    typeIds: [national.id],
    date: '2026-12-22',
    isSynthetic: true,
  }, { headers: saHeaders });
  await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers: saHeaders });
  await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: saHeaders });

  async function makeParty(letter: string) {
    const email = `phase4b-${letter}-${suffix}@example.com`;
    const created = await axios.post(`${baseURL}/admin/parties`, {
      code: `P4${letter}${suffix}`.slice(0, 12),
      name: `Phase 4B Party ${letter} ${suffix}`,
      adminFullName: `Phase 4B Admin ${letter}`,
      adminEmail: email,
    }, { headers: saHeaders });
    await forceActivateUser(prisma, created.data.partyAdmin.id, password);
    return { email, created, login: await login(email) };
  }

  const partyA = await makeParty('A');
  const partyB = await makeParty('B');
  record('Party admins can log in', partyA.login.status === 200 && partyB.login.status === 200, `a=${partyA.login.status} b=${partyB.login.status}`);

  const seat = await axios.post(`${baseURL}/constituencies`, {
    electionId: election.data.id,
    code: `NA-4B${suffix}`,
    name: `Phase 4B Seat ${suffix}`,
    electionTypeId: national.id,
    province: 'Punjab',
    district: 'Lahore',
    registeredVoters: 400,
  }, { headers: saHeaders });
  const contest = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seat.data.id } });
  const station = await axios.post(`${baseURL}/polling/contests/${contest.id}/stations`, {
    stationNumber: `4B-${suffix}`,
    name: `Phase 4B Station ${suffix}`,
    province: 'Punjab',
    district: 'Lahore',
    area: 'Block',
    fullAddress: 'Phase 4B Road',
    registeredVoters: 200,
  }, { headers: saHeaders });

  const candidateCsv = csv(
    ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
    [[`Phase 4B Candidate ${suffix}`, `phase4b-cand-${suffix}@example.com`, '', `EL4B${suffix}`, `NA-4B${suffix}`]],
  );
  const previewA = await axios.post(`${baseURL}/party/candidates/import-preview`, (() => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(candidateCsv)], { type: 'text/csv' }), 'candidates.csv');
    form.append('electionId', election.data.id);
    form.append('constituencyId', seat.data.id);
    return form;
  })(), { headers: { Authorization: `Bearer ${partyA.login.data.accessToken}` }, validateStatus: () => true });
  const foreignConfirm = previewA.data?.id
    ? await axios.post(`${baseURL}/party/candidates/imports/${previewA.data.id}/confirm`, {}, {
      headers: { Authorization: `Bearer ${partyB.login.data.accessToken}` },
      validateStatus: () => true,
    })
    : { status: 0 };
  record('Party B cannot confirm Party A candidate import', previewA.status < 300 && foreignConfirm.status >= 400, `preview=${previewA.status} confirm=${foreignConfirm.status}`);

  const form33 = await readCandidateFile({
    originalname: 'form33-na-77.pdf',
    buffer: fs.readFileSync(path.join(fixtures, 'form33-na-77.pdf')),
  }).catch((error) => error);
  record('Form-33 PDF import path still reads', Array.isArray(form33) && form33.length > 0, Array.isArray(form33) ? `rows=${form33.length}` : String(form33?.message || form33));

  let stationRejected = false;
  try {
    await readStations({ originalname: 'stations.xlsx', buffer: Buffer.from('not-xlsx') });
  } catch {
    stationRejected = true;
  }
  record('Station import rejects a non-XLSX payload', stationRejected, `rejected=${stationRejected}`);

  const candidateEmail = `phase4b-live-${suffix}@example.com`;
  const candidate = await axios.post(`${baseURL}/party/candidates`, {
    fullName: `Phase 4B Live ${suffix}`,
    email: candidateEmail,
    electionId: election.data.id,
    constituencies: [{ constituencyId: seat.data.id, electionTypeId: national.id }],
  }, { headers: { Authorization: `Bearer ${partyA.login.data.accessToken}` } });
  await forceActivateUser(prisma, candidate.data.candidate.userId, password);
  const candidateLogin = await login(candidateEmail);
  await axios.post(`${baseURL}/party/contestants`, {
    contestId: contest.id,
    displayName: `Opponent ${suffix}`,
    affiliation: 'OPPOSING_PARTY',
    partyName: 'Other',
  }, { headers: { Authorization: `Bearer ${partyA.login.data.accessToken}` } });
  await axios.post(`${baseURL}/party/contestants/roster/publish`, {
    contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
  }, { headers: { Authorization: `Bearer ${partyA.login.data.accessToken}` } });
  const agentEmail = `phase4b-agent-${suffix}@example.com`;
  const agent = await axios.post(`${baseURL}/agents`, {
    fullName: `Phase 4B Agent ${suffix}`,
    email: agentEmail,
    phone: '03001112233',
    pollingStationId: station.data.id,
    contestId: contest.id,
  }, { headers: { Authorization: `Bearer ${candidateLogin.data.accessToken}` } });
  await forceActivateUser(prisma, agent.data.agent.userId, password);
  const agentLogin = await login(agentEmail);
  const roster = await prisma.contestCandidate.findMany({ where: { contestId: contest.id } });
  await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
    assignmentId: agent.data.agent.assignmentId,
    idempotencyKey: `p4b-${suffix}-add`,
    additions: roster.map((row) => ({ contestantId: row.id, votesAdded: 2 })),
  }, { headers: { Authorization: `Bearer ${agentLogin.data.accessToken}` }, validateStatus: () => true });
  const submission = await prisma.resultSubmission.findFirst({
    where: { contestId: contest.id, pollingStationId: station.data.id },
    orderBy: { submissionTime: 'desc' },
  });
  const migratedName = fs.readdirSync(copyRoot).find((name) => name.endsWith('.jpg')) || '';
  const migratedBytes = migratedName ? fs.readFileSync(path.join(copyRoot, migratedName)) : Buffer.alloc(0);
  if (migratedName) fs.copyFileSync(path.join(copyRoot, migratedName), path.join(evidenceDir, migratedName));
  if (migratedName) fs.chmodSync(path.join(evidenceDir, migratedName), 0o600);
  const evidenceRow = submission && migratedName
    ? await prisma.resultEvidence.create({
      data: {
        submissionId: submission.id,
        fileKey: migratedName,
        mimeType: 'image/jpeg',
        fileSize: migratedBytes.length,
        uploadedByUserId: agent.data.agent.userId,
      },
    })
    : null;
  const ownDownload = evidenceRow
    ? await axios.get(`${baseURL}/agents/results/${submission!.id}/evidence/${evidenceRow.id}`, {
      headers: { Authorization: `Bearer ${agentLogin.data.accessToken}` },
      validateStatus: () => true,
      responseType: 'arraybuffer',
    })
    : { status: 0, data: Buffer.alloc(0) };
  const downloaded = Buffer.from(ownDownload.data || []);
  record(
    'Authorized download of a migrated Form-45 copy returns the original bytes',
    ownDownload.status === 200 && downloaded.length === migratedBytes.length && crypto.createHash('md5').update(downloaded).digest('hex') === crypto.createHash('md5').update(migratedBytes).digest('hex'),
    `status=${ownDownload.status} bytes=${downloaded.length}`,
  );

  const strongA = crypto.randomBytes(32).toString('hex');
  const strongB = crypto.randomBytes(32).toString('hex');
  const prodEnv = {
    NODE_ENV: 'production',
    DATABASE_URL: process.env.DATABASE_URL,
    CORS_ORIGINS: 'http://127.0.0.1:8455',
    JWT_ACCESS_SECRET: strongA,
    JWT_REFRESH_SECRET: strongB,
    STORAGE_LOCAL_DIR: evidenceDir,
  };

  const prod = spawnApi('3105', { ...prodEnv, TRUST_PROXY: '' });
  try {
    await waitForHealth('http://127.0.0.1:3105');
    const refreshLogin = await axios.post('http://127.0.0.1:3105/auth/login', { emailOrPhone: saEmail, password: saPassword }, { validateStatus: () => true });
    const cookies = readSetCookies(refreshLogin);
    const refreshStatuses: number[] = [];
    for (let i = 0; i < 121; i += 1) {
      const res = await axios.post('http://127.0.0.1:3105/auth/refresh', {}, { headers: sessionHeaders(cookies), validateStatus: () => true });
      refreshStatuses.push(res.status);
      const next = readSetCookies(res);
      if (next.ec_refresh && next.ec_csrf) {
        cookies.ec_refresh = next.ec_refresh;
        cookies.ec_csrf = next.ec_csrf;
      }
    }
    record(
      'Refresh-token endpoint allows 120 requests then limits',
      refreshStatuses.slice(0, 120).every((status) => status === 200 || status === 409) && refreshStatuses[120] === 429,
      `first=${refreshStatuses[0]} lastAllowed=${refreshStatuses[119]} blocked=${refreshStatuses[120]}`,
    );

    const forgot = await burst('http://127.0.0.1:3105/auth/forgot-password', 21, { email: `missing-forgot-${suffix}@example.com` });
    record(
      'Forgot-password endpoint allows 20 requests then limits',
      forgot.slice(0, 20).every((status) => status === 200) && forgot[20] === 429,
      `first=${forgot[0]} lastAllowed=${forgot[19]} blocked=${forgot[20]}`,
    );

    const officeEmail = `phase4b-office-${suffix}@example.com`;
    const officeParty = await axios.post('http://127.0.0.1:3105/admin/parties', {
      code: `P4O${suffix}`.slice(0, 12),
      name: `Phase 4B Office ${suffix}`,
      adminFullName: 'Office Admin',
      adminEmail: officeEmail,
    }, { headers: { Authorization: `Bearer ${(await axios.post('http://127.0.0.1:3105/auth/login', { emailOrPhone: saEmail, password: saPassword }, { validateStatus: () => true })).data.accessToken}` }, validateStatus: () => true });
    const officeUser = await prisma.user.findFirst({ where: { email: officeEmail } });
    const setupStatuses: number[] = [];
    if (officeUser) {
      for (let i = 0; i < 8; i += 1) {
        const raw = crypto.randomBytes(24).toString('hex');
        await prisma.userActivationInvitation.create({
          data: {
            userId: officeUser.id,
            invitationToken: crypto.createHash('sha256').update(raw).digest('hex'),
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          },
        });
        const res = await axios.post('http://127.0.0.1:3105/auth/activate', { token: i === 7 ? raw : 'expired-or-wrong', password: 'OfficePass1234' }, { validateStatus: () => true });
        setupStatuses.push(res.status);
      }
    }
    record(
      'Shared-office onboarding stays available under the current activation limit',
      officeParty.status < 300 && setupStatuses.length === 8 && setupStatuses.every((status) => status !== 429) && setupStatuses[7] < 300,
      `party=${officeParty.status} statuses=${setupStatuses.join(',')}`,
    );

    const spoofed = await axios.post('http://127.0.0.1:3105/auth/login', {
      emailOrPhone: `missing-rate-${suffix}@example.com`,
      password: 'WrongPassword!2026',
    }, { headers: { 'X-Forwarded-For': '203.0.113.10' }, validateStatus: () => true });
    const loginBurst = await burst('http://127.0.0.1:3105/auth/login', 61, { emailOrPhone: `missing-prod-${suffix}@example.com`, password: 'WrongPassword!2026' });
    const spoofAfter = await axios.post('http://127.0.0.1:3105/auth/login', {
      emailOrPhone: `missing-prod-${suffix}@example.com`,
      password: 'WrongPassword!2026',
    }, { headers: { 'X-Forwarded-For': '198.51.100.77' }, validateStatus: () => true });
    record(
      'Untrusted forwarded headers do not create a new rate-limit bucket',
      spoofed.status === 401 && loginBurst[60] === 429 && spoofAfter.status === 429,
      `spoof=${spoofed.status} blocked=${loginBurst[60]} spoofAfter=${spoofAfter.status}`,
    );
  } finally {
    await stopServer(prod);
  }

  const trusted = spawnApi('3106', { ...prodEnv, TRUST_PROXY: '127.0.0.1' });
  const proxy = await startProxy(3110, 3106);
  try {
    await waitForHealth('http://127.0.0.1:3106');
    const firstClient: number[] = [];
    for (let i = 0; i < 61; i += 1) {
      const res = await axios.post('http://127.0.0.1:3110/auth/login', {
        emailOrPhone: `proxy-a-${suffix}@example.com`,
        password: 'WrongPassword!2026',
      }, { headers: { 'X-Test-Client': '198.51.100.10' }, validateStatus: () => true });
      firstClient.push(res.status);
    }
    const secondClient = await axios.post('http://127.0.0.1:3110/auth/login', {
      emailOrPhone: `proxy-b-${suffix}@example.com`,
      password: 'WrongPassword!2026',
    }, { headers: { 'X-Test-Client': '198.51.100.20' }, validateStatus: () => true });
    record(
      'A trusted reverse proxy rate-limits each forwarded client separately',
      firstClient[60] === 429 && secondClient.status === 401,
      `firstBlocked=${firstClient[60]} second=${secondClient.status}`,
    );
  } finally {
    proxy.close();
    await stopServer(trusted);
  }

  const untrusted = spawnApi('3107', { ...prodEnv, TRUST_PROXY: '10.255.255.1' });
  try {
    await waitForHealth('http://127.0.0.1:3107');
    const direct = await burst('http://127.0.0.1:3107/auth/login', 61, { emailOrPhone: `untrusted-${suffix}@example.com`, password: 'WrongPassword!2026' });
    const spoof = await axios.post('http://127.0.0.1:3107/auth/login', {
      emailOrPhone: `untrusted-${suffix}@example.com`,
      password: 'WrongPassword!2026',
    }, { headers: { 'X-Forwarded-For': '203.0.113.88' }, validateStatus: () => true });
    record(
      'A client that is not a trusted proxy cannot bypass limits with forwarded headers',
      direct[60] === 429 && spoof.status === 429,
      `blocked=${direct[60]} spoof=${spoof.status}`,
    );
  } finally {
    await stopServer(untrusted);
  }

  const finalWorking = snapshotDir(workingEvidence);
  record(
    'Working evidence checksums remain unchanged after isolated tests',
    finalWorking.snapshot === beforeWorking.snapshot && finalWorking.dirMode === beforeWorking.dirMode,
    `snapshot=${finalWorking.snapshot}`,
  );

  await prisma.$disconnect();
  if (results.some((row) => !row.pass)) process.exit(1);
}

main().catch(async (error) => {
  console.error(error.response?.data || error.message || error);
  await prisma.$disconnect();
  process.exit(1);
});

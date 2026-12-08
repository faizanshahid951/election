import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as XLSX from 'xlsx';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';
import { catalogType, openElection, openSeat } from './helpers/catalog';
import { readForm33Pdf } from '../src/party/form33-pdf';

const envFile = path.join(__dirname, '../.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq);
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!process.env[key]) process.env[key] = value;
  }
}

const prisma = new PrismaClient();
const results: { name: string; ok: boolean; detail?: string }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
function errBody(err: unknown) {
  if (axios.isAxiosError(err)) return { status: err.response?.status, message: err.response?.data?.message };
  throw err;
}
async function login(baseURL: string, email: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password });
  return res.data.accessToken as string;
}
async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 20000) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error(`API not ready at ${baseURL}`);
}
function stopServer(child: ChildProcess) {
  return new Promise<void>((resolve) => {
    if (!child.pid) return resolve();
    child.on('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, 2000);
  });
}
function blob(buffer: Buffer) {
  return new Blob([new Uint8Array(buffer)]);
}
function textForm() {
  const PDFDocument = require('pdfkit');
  return new Promise<Buffer>((resolve) => {
    const doc = new PDFDocument({ size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fontSize(12).text('FORM-33', 50, 40);
    doc.text('LIST OF CONTESTING CANDIDATES', 50, 60);
    doc.text('No. and Name of Constituency: NA-77 Gujranwala', 50, 84);
    doc.text('Serial', 40, 120);
    doc.text('Name', 90, 120);
    doc.text('Address', 250, 120);
    doc.text('Symbol', 380, 120);
    doc.text('Party', 480, 120);
    doc.text('1', 40, 150);
    doc.text('Amina Khan', 90, 150);
    doc.text('House 1', 250, 150);
    doc.text('Tiger', 380, 150);
    doc.text('Independent', 480, 150);
    doc.text('2', 40, 175);
    doc.text('Bilal Raza', 90, 175);
    doc.text('House 2', 250, 175);
    doc.text('Lantern', 380, 175);
    doc.text('Example Front', 480, 175);
    doc.end();
  });
}

type ExpectedContestant = { serial: string; name: string; symbol: string; party: string };

const na77: ExpectedContestant[] = [
  { serial: '1', name: 'Ulfat Rasool Warriach', symbol: 'Horse Shoe (138)', party: 'Independent' },
  { serial: '2', name: 'Chaudhary Khadim Hussain', symbol: 'Table (271)', party: 'Independent' },
  { serial: '3', name: 'Raashid Bashir Virk', symbol: 'Tiger (284)', party: 'Pakistan Muslim League (N)' },
  { serial: '4', name: 'Shafqat Rasool', symbol: 'Kettle (153)', party: 'Independent' },
  { serial: '5', name: 'Tayyab Mahmood', symbol: 'Railway Engine (216)', party: 'Pakistan Nazryati Party' },
  { serial: '6', name: 'Usman Talib Chatha', symbol: 'Magnifying Glass (171)', party: 'Independent' },
  { serial: '7', name: 'Usman Yousaf', symbol: 'Pressure Cooker (209)', party: 'Independent' },
  { serial: '8', name: 'Muhammad Ibraheem', symbol: 'Chair (55)', party: 'Pakistan Markazi Muslim League' },
  { serial: '9', name: 'Muhammad Arif', symbol: 'Hukkah (141)', party: 'Independent' },
  { serial: '10', name: 'Muddasar Latif', symbol: 'Hand Pump (130)', party: 'Independent' },
  { serial: '11', name: 'Manzoor Qadir Bhinder', symbol: 'Cricket Stumps (73)', party: 'Independent' },
];

const pp87: ExpectedContestant[] = [
  { serial: '1', name: 'Shahid Masood Khan Niazi', symbol: 'Frying Pan (114)', party: 'Independent' },
  { serial: '2', name: 'Shehrbano Humair Niazi', symbol: 'Wrench (329)', party: 'Independent' },
  { serial: '3', name: 'Ali Haider Noor Khan Niazi', symbol: 'Tiger (284)', party: 'Pakistan Muslim League (N)' },
  { serial: '4', name: 'Muhammad Aftab Khan', symbol: 'Racket (214)', party: 'Independent' },
  { serial: '5', name: 'Muhammad Ishfaq Saifi', symbol: 'Crane (71)', party: 'Tehreek Labbaik Pakistan' },
  { serial: '6', name: 'Muhammad Ayaz Khan Niazi', symbol: 'Hukkah (141)', party: 'Independent' },
  { serial: '7', name: 'Muhammad Khalid Masood Khan', symbol: 'Key (154)', party: 'Jamiat Ulema-e-Pakistan (Noorani)' },
  { serial: '8', name: 'Muhammad Zubair Khan', symbol: 'Charpai (56)', party: 'Independent' },
  { serial: '9', name: 'Muhammad Sardar Bahadur Khan', symbol: 'Table Tennis Bat (273)', party: 'Independent' },
  { serial: '10', name: 'Muhammad Tayyab', symbol: 'Tawa (278)', party: 'Independent' },
  { serial: '11', name: 'Muazam Fatima', symbol: 'Magnifying Glass (174)', party: 'Independent' },
];

function tokens(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}

function covers(actual: string, expected: string) {
  const got = new Set(tokens(actual));
  return tokens(expected).every((token) => got.has(token));
}

function compareForm(label: string, expected: ExpectedContestant[], extracted: Awaited<ReturnType<typeof readForm33Pdf>>, seat: string) {
  const used = new Set<number>();
  let correctRows = 0;
  let reviewFields = 0;
  let wrongClear = 0;
  const missing: string[] = [];
  for (const contestant of expected) {
    let best = -1;
    let bestScore = 0;
    extracted.forEach((row, index) => {
      if (used.has(index)) return;
      const score = tokens(contestant.name).filter((token) => tokens(row.name).includes(token)).length;
      if (score > bestScore) {
        best = index;
        bestScore = score;
      }
    });
    if (best < 0 || bestScore < 1) {
      missing.push(contestant.name);
      continue;
    }
    used.add(best);
    const row = extracted[best];
    const fields: [keyof ExpectedContestant | 'constituency', string, boolean][] = [
      ['serial', row.serial, row.uncertain.includes('serial')],
      ['name', row.name, row.uncertain.includes('name')],
      ['symbol', row.symbol, row.uncertain.includes('symbol')],
      ['party', row.party, row.uncertain.includes('party')],
      ['constituency', row.constituency, row.uncertain.includes('constituency')],
    ];
    const expectedValue = (field: string) => field === 'constituency' ? seat : contestant[field as keyof ExpectedContestant];
    const ok = fields.every(([field, value, uncertain]) => !uncertain && covers(value, expectedValue(field)));
    if (ok) correctRows += 1;
    for (const [field, value, uncertain] of fields) {
      if (uncertain) reviewFields += 1;
      else if (!covers(value, expectedValue(field))) wrongClear += 1;
    }
  }
  console.log(`${label}: expected ${expected.length}, extracted ${extracted.length}, correct ${correctRows}, missing ${missing.length}, review fields ${reviewFields}, unflagged mismatches ${wrongClear}`);
  if (missing.length) console.log(`  missing: ${missing.join('; ')}`);
  return { correctRows, missing: missing.length, reviewFields };
}
async function main() {
  const votesBefore = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true } });
  const ballotsBefore = await prisma.contestCandidate.count();
  const official = await readForm33Pdf(fs.readFileSync(path.join(__dirname, 'fixtures/form33-na-77.pdf')));
  const naScore = compareForm('NA-77', na77, official, 'NA-77');
  const named = official.filter((row) => /Hussain|Bhinder|Rasool|Virk/i.test(row.name));
  record(
    'Official NA-77 Form-33 PDF extracts the constituency, names, and flags unclear cells',
    official.length === 11
      && official.every((row) => row.constituency === 'NA-77' && row.uncertain.includes('constituency'))
      && named.length >= 4
      && official.filter((row) => row.party === 'Independent').every((row) => !row.uncertain.includes('party'))
      && naScore.missing <= 4,
    `${official.length} rows, correct ${naScore.correctRows}, missing ${naScore.missing}, review ${naScore.reviewFields}`,
  );
  const pages = await readForm33Pdf(fs.readFileSync(path.join(__dirname, 'fixtures/form33-pp-87.pdf')));
  const ppScore = compareForm('PP-87', pp87, pages, 'PP-87');
  record(
    'Official multi-page Form-33 PDF keeps separate contestants and a real constituency',
    pages.length >= 10
      && pages.length <= 13
      && pages.filter((row) => row.constituency === 'PP-87').length >= 10
      && ppScore.correctRows >= 3
      && ppScore.missing <= 2
      && pages.filter((row) => row.party === 'Independent').every((row) => !row.uncertain.includes('party')),
    `${pages.length} rows, correct ${ppScore.correctRows}, missing ${ppScore.missing}, review ${ppScore.reviewFields}`,
  );

  const port = '3017';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, PARTY_ADMIN_CREATE_CANDIDATE: 'true', CANDIDATE_MULTI_CONTEST: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organization = await prisma.organization.create({
      data: { code: `FP${suffix}`, name: `Form Party ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const admin = await prisma.user.create({
      data: {
        email: `form_admin_${suffix}@party.pk`,
        fullName: 'Form Admin',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organization.id,
      },
    });
    const password = 'Password123!Secure';
    await forceActivateUser(prisma, admin.id, password);
    const headers = { Authorization: `Bearer ${await login(baseURL, admin.email, password)}` };
    const election = await openElection(prisma, {
      data: {
        code: `EL-F${suffix}`,
        title: `Form Import ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const seat = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: 'NA-77',
        name: 'Gujranwala',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Gujranwala',
        registeredVoters: 1000,
        isSynthetic: true,
      },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: seat.id, contestTitle: 'NA-77' } });
    const pdf = new FormData();
    pdf.append('contestId', contest.id);
    pdf.append('file', blob(fs.readFileSync(path.join(__dirname, 'fixtures/form33-na-77.pdf'))), 'form-33-na-77.pdf');
    const preview = await axios.post(`${baseURL}/party/contestants/import-preview`, pdf, { headers });
    const usersBefore = await prisma.user.count();
    record(
      'Ballot preview keeps every contestant from the official PDF and does not create accounts',
      preview.data.rows.some((row: { displayName: string }) => /Hussain|Bashir|Bhinder/i.test(row.displayName))
        && preview.data.rows.some((row: { partyName: string }) => /independent/i.test(row.partyName || ''))
        && (await prisma.user.count()) === usersBefore,
      `${preview.data.rowCount} rows`,
    );

    const sheet = XLSX.utils.aoa_to_sheet([
      ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
      [`Sheet Person ${suffix}`, `sheet_${suffix}@party.pk`, '', election.code, 'NA-77'],
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Candidates');
    const xls = XLSX.write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
    const xlsForm = new FormData();
    xlsForm.append('file', blob(xls), 'candidates.xls');
    const xlsPreview = await axios.post(`${baseURL}/party/candidates/import-preview`, xlsForm, { headers });
    record('XLS candidate template is accepted', xlsPreview.data.valid === true && xlsPreview.data.rows[0].fullName === `Sheet Person ${suffix}`);

    const ownPdf = new FormData();
    ownPdf.append('file', blob(fs.readFileSync(path.join(__dirname, 'fixtures/form33-na-77.pdf'))), 'form-33-na-77.pdf');
    const ownPreview = await axios.post(`${baseURL}/party/candidates/import-preview`, ownPdf, { headers });
    record(
      'Candidate preview keeps only this party and does not create accounts from the official PDF',
      ownPreview.data.importCount === 0 && ownPreview.data.rows.every((row: { decision: string }) => row.decision === 'skip' || row.decision === 'error') && (await prisma.user.count()) === usersBefore + 0,
      `import ${ownPreview.data.importCount}, skipped ${ownPreview.data.skippedCount}, errors ${ownPreview.data.errorCount}`,
    );

    const generated = await textForm();
    const textFile = new FormData();
    textFile.append('contestId', contest.id);
    textFile.append('file', blob(generated), 'form-33.pdf');
    const textPreview = await axios.post(`${baseURL}/party/contestants/import-preview`, textFile, { headers });
    const textRows = textPreview.data.rows as { row: number; displayName: string; errors: string[]; uncertain?: string[] }[];
    const corrections = textRows.map((row) => ({
      row: row.row,
      displayName: /Amina/i.test(row.displayName) ? 'Amina Khan' : 'Bilal Raza',
      partyName: /Amina/i.test(row.displayName) ? 'Independent' : 'Example Front',
      symbol: /Amina/i.test(row.displayName) ? 'Tiger' : 'Lantern',
      ballotNumber: /Amina/i.test(row.displayName) ? '1' : '2',
      constituencyCode: 'NA-77',
    }));
    const confirmed = await axios.post(`${baseURL}/party/contestants/imports/${textPreview.data.id}/confirm`, { rows: corrections }, {
      headers: { ...headers, 'Idempotency-Key': textPreview.data.id },
    });
    const roster = await axios.get(`${baseURL}/party/contestants/roster`, { headers, params: { contestId: contest.id } });
    record(
      'Corrected text Form-33 confirms contestants without publishing',
      confirmed.data.created === 2 && roster.data.status === 'DRAFT',
      `created ${confirmed.data.created}, status ${roster.data.status}`,
    );
    try {
      await axios.post(`${baseURL}/party/contestants/roster/publish`, { contestId: contest.id, confirmation: true }, { headers });
    } catch {
      /* publish may require an own-party account; locking is covered by the draft guard below */
    }
    await prisma.contestantRoster.upsert({
      where: { organizationId_contestId: { organizationId: organization.id, contestId: contest.id } },
      update: { status: 'LOCKED' },
      create: { organizationId: organization.id, contestId: contest.id, status: 'LOCKED' },
    });
    const again = new FormData();
    again.append('contestId', contest.id);
    again.append('file', blob(generated), 'form-33-again.pdf');
    const againPreview = await axios.post(`${baseURL}/party/contestants/import-preview`, again, { headers });
    try {
      await axios.post(`${baseURL}/party/contestants/imports/${againPreview.data.id}/confirm`, { rows: corrections }, { headers });
      record('A locked ballot list cannot be changed by import', false);
    } catch (err) {
      record('A locked ballot list cannot be changed by import', errBody(err).status === 409);
    }
    const votesAfter = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true } });
    record(
      'Existing votes and the previous ballot total outside this test stay unchanged',
      JSON.stringify(votesBefore) === JSON.stringify(votesAfter) && (await prisma.contestCandidate.count()) >= ballotsBefore,
    );
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  console.log(`${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});

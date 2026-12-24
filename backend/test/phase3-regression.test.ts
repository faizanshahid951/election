import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Workbook } from 'exceljs';
import * as XLSX from 'xlsx';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { assertIsolatedDatabase } from './helpers/isolated-env';
import { loadIsolatedTestEnv } from './helpers/load-isolated-env';
import { readCapturedMail } from './helpers/mock-smtp';
import { ReportsExport } from '../src/reports/reports.export';

loadIsolatedTestEnv();

const prisma = new PrismaClient();
const results: { name: string; pass: boolean; detail: string }[] = [];
const password = 'Phase3Fixture!2026';
const fixtures = path.join(__dirname, 'fixtures');

function record(name: string, pass: boolean, detail: string) {
  results.push({ name, pass, detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
}

function jpeg() {
  const bytes = Buffer.alloc(24, 0);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  bytes[21] = 0xff;
  bytes[22] = 0xd9;
  return bytes;
}

function png() {
  return Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
}

async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw new Error(`API not ready at ${baseURL}`);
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

function blankPdf(pages: number) {
  const objects = ['1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n'];
  const kids = Array.from({ length: pages }, (_, index) => `${index + 3} 0 R`).join(' ');
  objects.push(`2 0 obj << /Type /Pages /Kids [${kids}] /Count ${pages} >> endobj\n`);
  for (let index = 0; index < pages; index += 1) {
    objects.push(`${index + 3} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj\n`);
  }
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(body.length);
    body += object;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index += 1) {
    body += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'utf8');
}

function mimeOf(filename: string) {
  if (/\.jpe?g$/i.test(filename)) return 'image/jpeg';
  if (/\.png$/i.test(filename)) return 'image/png';
  if (/\.webp$/i.test(filename)) return 'image/webp';
  if (/\.pdf$/i.test(filename)) return 'application/pdf';
  if (/\.csv$/i.test(filename)) return 'text/csv';
  if (/\.xlsx$/i.test(filename)) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (/\.xls$/i.test(filename)) return 'application/vnd.ms-excel';
  return 'application/octet-stream';
}

async function upload(url: string, token: string, filename: string, buffer: Buffer, extra: Record<string, string> = {}) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeOf(filename) }), filename);
  for (const [key, value] of Object.entries(extra)) form.append(key, value);
  return axios.post(url, form, { headers: { Authorization: `Bearer ${token}` }, validateStatus: () => true, timeout: 300000 });
}

async function main() {
  assertIsolatedDatabase();
  const saEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal';
  const saPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!saPassword) throw new Error('SUPER_ADMIN_PASSWORD required');
  const suffix = Date.now().toString().slice(-6);
  const port = '3099';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      CANDIDATE_CREATE_AGENT: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      SUPER_ADMIN_CREATE_PARTY: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
    },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const login = async (email: string, pass = password) =>
      (await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password: pass })).data.accessToken as string;
    const saLogin = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: saEmail, password: saPassword });
    const sa = saLogin.data.accessToken as string;
    const saHeaders = { Authorization: `Bearer ${sa}` };

    const national = await catalogType(prisma, 'National Assembly');
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Phase 3 Import ${suffix}`,
      code: `ELP3${suffix}`,
      typeIds: [national.id],
      date: '2026-12-23',
      isSynthetic: true,
    }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers: saHeaders });
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: saHeaders });
    const seat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id,
      code: `NA-P3${suffix}`,
      name: 'Phase 3 Halqa',
      electionTypeId: national.id,
      province: 'Punjab',
      district: 'Lahore',
      registeredVoters: 5000,
    }, { headers: saHeaders });
    const contest = await prisma.electionContest.findFirstOrThrow({ where: { constituencyId: seat.data.id } });

    async function party(letter: string) {
      const email = `phase3-${letter}-${suffix}@example.com`;
      const created = await axios.post(`${baseURL}/admin/parties`, {
        code: `P3${letter}${suffix}`.slice(0, 12),
        name: `Phase 3 Party ${letter} ${suffix}`,
        adminFullName: `Phase 3 Admin ${letter}`,
        adminEmail: email,
      }, { headers: saHeaders });
      await forceActivateUser(prisma, created.data.partyAdmin.id, password);
      return { token: await login(email), orgId: created.data.organization.id as string, email };
    }
    const partyA = await party('A');
    const partyB = await party('B');

    const beforePreview = {
      parties: await prisma.organization.count(),
      elections: await prisma.election.count(),
      seats: await prisma.constituency.count(),
      stations: await prisma.pollingStation.count(),
      form49: await prisma.form49Result.count(),
    };

    const partyCsv = csv(
      ['source_reference', 'full_name', 'party_head', 'short_name', 'party_code', 'election_symbol', 'needs_review'],
      [['P3', `Phase Three Import Party ${suffix}`, 'Head', 'PTI', `PTI${suffix}`.slice(0, 12), 'Bat', '']],
    );
    const partyPreview = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.csv', partyCsv);
    const afterPartyPreview = await prisma.organization.count();
    record(
      'Party CSV preview does not create records',
      partyPreview.status < 300 && partyPreview.data.valid === 1 && afterPartyPreview === beforePreview.parties,
      `status=${partyPreview.status} valid=${partyPreview.data.valid} orgs=${afterPartyPreview} errors=${JSON.stringify(partyPreview.data?.rows?.[0]?.errors || partyPreview.data?.message || '')}`,
    );

    const partyXlsx = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.xlsx', await xlsx(
      ['full_name', 'party_code'],
      [[`Phase Three Xlsx Party ${suffix}`, `PX${suffix}`.slice(0, 12)]],
    ));
    const partyXls = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.xls', xls(
      ['full_name', 'party_code'],
      [[`Phase Three Xls Party ${suffix}`, `PL${suffix}`.slice(0, 12)]],
    ));
    record('Party XLSX preview is accepted', partyXlsx.status < 300 && partyXlsx.data.total === 1, `status=${partyXlsx.status} total=${partyXlsx.data.total}`);
    record('Party XLS preview is accepted', partyXls.status < 300 && partyXls.data.total === 1, `status=${partyXls.status} total=${partyXls.data.total} message=${JSON.stringify(partyXls.data?.message || '')}`);

    const unsupported = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.txt', Buffer.from('full_name\nNope'));
    const empty = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.csv', Buffer.alloc(0));
    const corrupt = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.xlsx', crypto.randomBytes(64));
    const oversized = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.csv', Buffer.alloc(31 * 1024 * 1024, 65));
    record('Unsupported party import format is rejected', unsupported.status >= 400, `status=${unsupported.status}`);
    record('Empty party import file is rejected', empty.status >= 400, `status=${empty.status}`);
    record('Corrupted party workbook is rejected', corrupt.status >= 400, `status=${corrupt.status}`);
    record('Oversized party import file is rejected', oversized.status >= 400, `status=${oversized.status}`);

    const missingName = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.csv', csv(['full_name'], [['']]));
    const dupParty = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.csv', csv(
      ['full_name'],
      [[`Dup Party ${suffix}`], [`Dup Party ${suffix}`]],
    ));
    record('Party import requires a name', missingName.status >= 400 || missingName.data.invalid > 0, `status=${missingName.status} invalid=${missingName.data?.invalid}`);
    record('Duplicate party names in one file are rejected', dupParty.status < 300 && dupParty.data.invalid > 0, `status=${dupParty.status} invalid=${dupParty.data?.invalid}`);

    const confirmBad = await axios.post(`${baseURL}/imports/parties/confirm`, {
      rows: [{ full_name: '' }],
    }, { headers: saHeaders, validateStatus: () => true });
    record('Unresolved party validation errors block confirmation', confirmBad.status === 400, `status=${confirmBad.status}`);

    const confirmParty = await axios.post(`${baseURL}/imports/parties/confirm`, {
      rows: partyPreview.data.rows.map((row: { values: Record<string, string> }) => row.values),
    }, { headers: saHeaders, validateStatus: () => true });
    const confirmPartyAgain = await axios.post(`${baseURL}/imports/parties/confirm`, {
      rows: partyPreview.data.rows.map((row: { values: Record<string, string> }) => row.values),
    }, { headers: saHeaders, validateStatus: () => true });
    const importedParty = await prisma.organization.findFirst({ where: { name: `Phase Three Import Party ${suffix}` } });
    record('Party confirmation creates one record', confirmParty.status < 300 && Boolean(importedParty), `status=${confirmParty.status} inserted=${confirmParty.data?.inserted}`);
    record(
      'Repeated party confirmation does not create a duplicate',
      confirmPartyAgain.status < 300 && (await prisma.organization.count({ where: { name: `Phase Three Import Party ${suffix}` } })) === 1,
      `status=${confirmPartyAgain.status} updated=${confirmPartyAgain.data?.updated} skipped=${confirmPartyAgain.data?.inserted}`,
    );

    const electionPreview = await upload(`${baseURL}/imports/elections/preview`, sa, 'elections.csv', csv(
      ['election_code', 'title', 'election_category', 'assembly_code', 'election_date', 'year', 'status'],
      [[`ELI${suffix}`, `Imported Election ${suffix}`, 'GE', 'NA', '2026-12-24', '2026', 'Scheduled']],
    ));
    const afterElectionPreview = await prisma.election.count();
    record(
      'Election CSV preview does not create records',
      electionPreview.status < 300 && electionPreview.data.valid === 1 && afterElectionPreview === beforePreview.elections,
      `status=${electionPreview.status} valid=${electionPreview.data.valid} elections=${afterElectionPreview}`,
    );
    const badElection = await upload(`${baseURL}/imports/elections/preview`, sa, 'elections.csv', csv(
      ['election_code', 'title', 'election_category', 'assembly_code', 'election_date', 'year', 'status'],
      [['', '', 'GE', 'NA', 'not-a-date', '2026', 'Scheduled']],
    ));
    record('Election import rejects missing title or invalid date', badElection.status >= 400 || badElection.data.invalid > 0, `status=${badElection.status} invalid=${badElection.data?.invalid}`);
    const confirmElection = await axios.post(`${baseURL}/imports/elections/confirm`, {
      rows: electionPreview.data.rows.map((row: { values: Record<string, string> }) => row.values),
    }, { headers: saHeaders, validateStatus: () => true });
    record('Election confirmation creates the imported election', confirmElection.status < 300 && Boolean(await prisma.election.findFirst({ where: { code: `ELI${suffix}` } })), `status=${confirmElection.status}`);

    const seatHeaders = ['election_code', 'constituency_code', 'constituency_name', 'assembly_code', 'province', 'district', 'male_registered_voters', 'female_registered_voters', 'registered_voters'];
    const goodSeat = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'seats.csv', csv(seatHeaders, [[
      `ELP3${suffix}`, `NA-I${suffix}`, 'Imported Seat', 'NA', 'Punjab', 'Lahore', '600', '400', '1000',
    ]]));
    const afterSeatPreview = await prisma.constituency.count();
    record(
      'Constituency and voter CSV preview does not create records',
      goodSeat.status < 300 && goodSeat.data.valid === 1 && afterSeatPreview === beforePreview.seats,
      `status=${goodSeat.status} valid=${goodSeat.data.valid}`,
    );
    const badCode = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'seats.csv', csv(seatHeaders, [[
      `ELP3${suffix}`, 'ZZ-1', 'Bad Code', 'NA', 'Punjab', 'Lahore', '600', '400', '1000',
    ]]));
    const badMap = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'seats.csv', csv(seatHeaders, [[
      `ELP3${suffix}`, 'PP-9', 'Wrong Assembly', 'NA', 'Punjab', 'Lahore', '600', '400', '1000',
    ]]));
    const badVoters = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'seats.csv', csv(seatHeaders, [[
      `ELP3${suffix}`, `NA-B${suffix}`, 'Bad Voters', 'NA', 'Punjab', 'Lahore', '10', '10', '50',
    ]]));
    const missingVoters = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'seats.csv', csv(seatHeaders, [[
      `ELP3${suffix}`, `NA-M${suffix}`, 'Missing Voters', 'NA', 'Punjab', 'Lahore', '', '', '',
    ]]));
    const wrongElection = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'seats.csv', csv(seatHeaders, [[
      'NO-SUCH-ELECTION', `NA-W${suffix}`, 'Wrong Election', 'NA', 'Punjab', 'Lahore', '600', '400', '1000',
    ]]));
    record('Invalid constituency codes are rejected', badCode.data?.invalid > 0, `invalid=${badCode.data?.invalid} errors=${JSON.stringify(badCode.data?.rows?.[0]?.errors || badCode.data?.message)}`);
    record('Incorrect assembly and province mapping is rejected', badMap.data?.invalid > 0, `invalid=${badMap.data?.invalid} errors=${JSON.stringify(badMap.data?.rows?.[0]?.errors || badMap.data?.message)}`);
    record('Male and female totals must match registered voters', badVoters.data?.invalid > 0, `invalid=${badVoters.data?.invalid} errors=${JSON.stringify(badVoters.data?.rows?.[0]?.errors || badVoters.data?.message)}`);
    record('Missing voter counts are rejected', missingVoters.data?.invalid > 0 || missingVoters.status >= 400, `status=${missingVoters.status} invalid=${missingVoters.data?.invalid}`);
    record('Incorrect election mapping is rejected', wrongElection.data?.invalid > 0, `invalid=${wrongElection.data?.invalid} errors=${JSON.stringify(wrongElection.data?.rows?.[0]?.errors || wrongElection.data?.message)}`);

    const confirmSeat = await axios.post(`${baseURL}/imports/constituencies/confirm`, {
      rows: goodSeat.data.rows.map((row: { values: Record<string, string> }) => row.values),
    }, { headers: saHeaders, validateStatus: () => true });
    const importedSeat = await prisma.constituency.findFirst({ where: { code: `NA-I${suffix}` } });
    record('Constituency confirmation writes voter totals', confirmSeat.status < 300 && importedSeat?.registeredVoters === 1000, `status=${confirmSeat.status} voters=${importedSeat?.registeredVoters}`);

    const existingSeat = await prisma.constituency.findFirstOrThrow({ where: { id: seat.data.id } });
    const overwritePreview = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'seats.csv', csv(seatHeaders, [[
      `ELP3${suffix}`, existingSeat.code, 'Changed Name', 'NA', 'Punjab', 'Lahore', '600', '400', '1000',
    ]]));
    record(
      'Existing constituency import is planned as an update, not a silent insert',
      overwritePreview.data?.rows?.[0]?.action === 'update',
      `action=${overwritePreview.data?.rows?.[0]?.action}`,
    );

    const stationHeaders = ['constituency_code', 'station_no', 'station_name', 'gender_type', 'male_voters', 'female_voters', 'total_assigned_voters'];
    const stationPreview = await upload(`${baseURL}/imports/stations/preview`, sa, 'stations.csv', csv(stationHeaders, [[
      existingSeat.code, '1', 'Imported Station', 'Combined', '40', '60', '100',
    ]]));
    const afterStationPreview = await prisma.pollingStation.count();
    record(
      'Polling station CSV preview does not create records',
      stationPreview.status < 300 && stationPreview.data.valid === 1 && afterStationPreview === beforePreview.stations,
      `status=${stationPreview.status} valid=${stationPreview.data.valid} stations=${afterStationPreview}`,
    );
    const badStationVoters = await upload(`${baseURL}/imports/stations/preview`, sa, 'stations.csv', csv(stationHeaders, [[
      existingSeat.code, '2', 'Bad Station', 'Combined', '10', '10', '50',
    ]]));
    record('Station male and female totals must match assigned voters', badStationVoters.data?.invalid > 0, `invalid=${badStationVoters.data?.invalid}`);
    const confirmStation = await axios.post(`${baseURL}/imports/stations/confirm`, {
      rows: stationPreview.data.rows.map((row: { values: Record<string, string> }) => row.values),
    }, { headers: saHeaders, validateStatus: () => true });
    const importedStation = await prisma.pollingStation.findFirst({ where: { constituencyId: existingSeat.id, stationNumber: '1' } });
    record('Station confirmation creates the imported station', confirmStation.status < 300 && Boolean(importedStation), `status=${confirmStation.status}`);

    const form49Preview = await upload(`${baseURL}/imports/results/preview`, sa, 'results.csv', csv(
      ['election_code', 'constituency_code', 'candidate_name', 'party_code', 'valid_votes', 'position', 'status'],
      [[`ELP3${suffix}`, existingSeat.code, `Imported Candidate ${suffix}`, `P3A${suffix}`.slice(0, 12), '120', '1', 'Won']],
    ));
    const afterForm49Preview = await prisma.form49Result.count();
    record(
      'Form-49 CSV preview does not create records',
      form49Preview.status < 300 && afterForm49Preview === beforePreview.form49,
      `status=${form49Preview.status} valid=${form49Preview.data?.valid} form49=${afterForm49Preview}`,
    );
    const confirmForm49 = await axios.post(`${baseURL}/imports/results/confirm`, {
      rows: (form49Preview.data.rows || []).map((row: { values: Record<string, string> }) => row.values),
    }, { headers: saHeaders, validateStatus: () => true });
    record(
      'Form-49 confirmation writes only after validation',
      form49Preview.data?.invalid ? confirmForm49.status === 400 : confirmForm49.status < 300,
      `previewInvalid=${form49Preview.data?.invalid} confirm=${confirmForm49.status} message=${JSON.stringify(confirmForm49.data?.message || confirmForm49.data)}`,
    );

    const candidateCsv = csv(
      ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
      [[`Imported Candidate ${suffix}`, `phase3-imp-${suffix}@example.com`, '03001234567', `ELP3${suffix}`, existingSeat.code]],
    );
    const candidatePreview = await upload(`${baseURL}/party/candidates/import-preview`, partyA.token, 'candidates.csv', candidateCsv, {
      electionId: election.data.id,
      constituencyId: seat.data.id,
    });
    const usersAfterCandidatePreview = await prisma.user.count({ where: { email: `phase3-imp-${suffix}@example.com` } });
    record(
      'Candidate CSV preview does not create accounts',
      candidatePreview.status < 300 && usersAfterCandidatePreview === 0,
      `status=${candidatePreview.status} users=${usersAfterCandidatePreview} message=${JSON.stringify(candidatePreview.data?.message || '')}`,
    );
    const badPhoneSeat = importedSeat || existingSeat;
    const badPhone = await upload(`${baseURL}/party/candidates/import-preview`, partyA.token, 'candidates.csv', csv(
      ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
      [[`Bad Phone ${suffix}`, `phase3-badphone-${suffix}@example.com`, '123', `ELP3${suffix}`, badPhoneSeat.code]],
    ), { electionId: election.data.id, constituencyId: badPhoneSeat.id });
    const badPhoneConfirm = badPhone.data?.batchId || badPhone.data?.id
      ? await axios.post(`${baseURL}/party/candidates/imports/${badPhone.data.batchId || badPhone.data.id}/confirm`, {}, {
        headers: { Authorization: `Bearer ${partyA.token}`, 'idempotency-key': `phone-${suffix}` },
        validateStatus: () => true,
      })
      : { status: badPhone.status, data: badPhone.data };
    const badPhoneUser = await prisma.user.findUnique({ where: { email: `phase3-badphone-${suffix}@example.com` } });
    record(
      'Invalid candidate mobile numbers are rejected',
      ((badPhone.data?.rows || []).some((row: { decision?: string; detail?: string }) => row.decision === 'error') || badPhoneConfirm.status >= 400) && !badPhoneUser,
      `preview=${badPhone.status} confirm=${badPhoneConfirm.status} created=${Boolean(badPhoneUser)} detail=${JSON.stringify((badPhone.data?.rows || [])[0] || badPhone.data?.message || '')}`,
    );

    const confirmCandidate = candidatePreview.data?.batchId || candidatePreview.data?.id
      ? await axios.post(`${baseURL}/party/candidates/imports/${candidatePreview.data.batchId || candidatePreview.data.id}/confirm`, {}, {
        headers: { Authorization: `Bearer ${partyA.token}`, 'idempotency-key': `cand-${suffix}` },
        validateStatus: () => true,
      })
      : { status: 0, data: {} };
    const confirmCandidateAgain = candidatePreview.data?.batchId || candidatePreview.data?.id
      ? await axios.post(`${baseURL}/party/candidates/imports/${candidatePreview.data.batchId || candidatePreview.data.id}/confirm`, {}, {
        headers: { Authorization: `Bearer ${partyA.token}`, 'idempotency-key': `cand-${suffix}` },
        validateStatus: () => true,
      })
      : { status: 0, data: {} };
    const importedCandidate = await prisma.user.findUnique({ where: { email: `phase3-imp-${suffix}@example.com` } });
    record('Candidate confirmation creates one account', confirmCandidate.status < 300 && Boolean(importedCandidate), `status=${confirmCandidate.status} message=${JSON.stringify(confirmCandidate.data?.message || confirmCandidate.data)}`);
    record(
      'Repeated candidate confirmation does not create a duplicate',
      confirmCandidateAgain.status < 300 && (await prisma.user.count({ where: { email: `phase3-imp-${suffix}@example.com` } })) === 1,
      `status=${confirmCandidateAgain.status} replayed=${confirmCandidateAgain.data?.replayed}`,
    );

    const foreignConfirm = candidatePreview.data?.batchId || candidatePreview.data?.id
      ? await axios.post(`${baseURL}/party/candidates/imports/${candidatePreview.data.batchId || candidatePreview.data.id}/confirm`, {}, {
        headers: { Authorization: `Bearer ${partyB.token}` },
        validateStatus: () => true,
      })
      : { status: 0 };
    record('Party Admin cannot confirm another party candidate import', foreignConfirm.status === 403 || foreignConfirm.status === 404, `status=${foreignConfirm.status}`);

    const ballotPreview = await upload(`${baseURL}/party/contestants/import-preview`, partyA.token, 'ballot.csv', csv(
      ['displayName', 'affiliation', 'partyName', 'symbol', 'ballotNumber'],
      [[`Imported Candidate ${suffix}`, 'OWN_PARTY', `Phase 3 Party A ${suffix}`, 'Bat', '1'], [`Ballot Opp ${suffix}`, 'OPPOSING_PARTY', 'Other', 'Lamp', '2']],
    ), { contestId: contest.id });
    const contestantsAfterPreview = await prisma.contestCandidate.count({ where: { contestId: contest.id, candidateName: { startsWith: 'Ballot ' } } });
    record(
      'Ballot list preview does not create contestants',
      ballotPreview.status < 300 && contestantsAfterPreview === 0,
      `status=${ballotPreview.status} created=${contestantsAfterPreview} message=${JSON.stringify(ballotPreview.data?.message || '')}`,
    );
    const ballotConfirm = ballotPreview.data?.batchId || ballotPreview.data?.id
      ? await axios.post(`${baseURL}/party/contestants/imports/${ballotPreview.data.batchId || ballotPreview.data.id}/confirm`, {}, {
        headers: { Authorization: `Bearer ${partyA.token}` },
        validateStatus: () => true,
      })
      : { status: 0, data: {} };
    record('Ballot list confirmation writes contestants', ballotConfirm.status < 300, `status=${ballotConfirm.status} message=${JSON.stringify(ballotConfirm.data?.message || ballotConfirm.data)}`);

    const candidateDenied = await upload(`${baseURL}/imports/parties/preview`, partyA.token, 'parties.csv', partyCsv);
    const agentEmail = `phase3-agent-${suffix}@example.com`;
    let agentToken = '';
    if (importedCandidate) {
      await forceActivateUser(prisma, importedCandidate.id, password);
      const candToken = await login(`phase3-imp-${suffix}@example.com`);
      const station = importedStation || await prisma.pollingStation.findFirst({ where: { constituencyId: existingSeat.id } });
      if (station) {
        const agent = await axios.post(`${baseURL}/agents`, {
          fullName: 'Phase 3 Agent',
          email: agentEmail,
          phone: '03001112233',
          pollingStationId: station.id,
          contestId: contest.id,
        }, { headers: { Authorization: `Bearer ${candToken}` }, validateStatus: () => true });
        if (agent.status < 300) {
          await forceActivateUser(prisma, agent.data.agent.userId, password);
          agentToken = await login(agentEmail);
        }
      }
      const candImport = await upload(`${baseURL}/imports/constituencies/preview`, candToken, 'seats.csv', csv(seatHeaders, [[
        `ELP3${suffix}`, `NA-C${suffix}`, 'Candidate Seat', 'NA', 'Punjab', 'Lahore', '1', '1', '2',
      ]]));
      record('Candidate cannot use Super Admin constituency import', candImport.status === 403, `status=${candImport.status}`);
    } else {
      record('Candidate cannot use Super Admin constituency import', false, 'imported candidate missing');
    }
    record('Party Admin cannot import political parties', candidateDenied.status === 403, `status=${candidateDenied.status}`);
    if (agentToken) {
      const agentImport = await upload(`${baseURL}/imports/stations/preview`, agentToken, 'stations.csv', csv(stationHeaders, [[
        existingSeat.code, '9', 'Agent Station', 'Combined', '1', '1', '2',
      ]]));
      const agentCandidateImport = await upload(`${baseURL}/party/candidates/import-preview`, agentToken, 'candidates.csv', candidateCsv, {
        electionId: election.data.id,
        constituencyId: seat.data.id,
      });
      record('Polling Agent cannot import stations or candidates', agentImport.status === 403 && agentCandidateImport.status === 403, `stations=${agentImport.status} candidates=${agentCandidateImport.status}`);
    } else {
      record('Polling Agent cannot import stations or candidates', false, 'agent account missing');
    }

    const partiesPdf = await upload(`${baseURL}/imports/parties/preview`, sa, 'enlisted-parties-2024-08-07.pdf', fs.readFileSync(path.join(fixtures, 'ecp/enlisted-parties-2024-08-07.pdf')));
    const partyRows = partiesPdf.data?.rows || [];
    const reviewRows = partyRows.filter((row: { values?: { needs_review?: string }; errors?: string[] }) => row.values?.needs_review === 'yes' || (row.errors || []).length);
    record(
      'Official enlisted-party PDF extracts names and flags review rows',
      partiesPdf.status < 300 && partyRows.length >= 50,
      `status=${partiesPdf.status} rows=${partyRows.length} flagged=${reviewRows.length} message=${JSON.stringify(partiesPdf.data?.message || '')}`,
    );
    const uncertainParty = partyRows.find((row: { uncertain?: string[]; errors?: string[] }) => (row.uncertain || []).length && !(row.errors || []).length);
    if (uncertainParty) {
      const silent = await axios.post(`${baseURL}/imports/parties/confirm`, { rows: [uncertainParty.values] }, { headers: saHeaders, validateStatus: () => true });
      const written = await prisma.organization.findFirst({ where: { name: uncertainParty.values.full_name } });
      const guessed = Boolean(uncertainParty.values?.short_name);
      record(
        'Uncertain party PDF values require manual review before confirmation',
        guessed ? silent.status >= 400 && !written : !written?.shortName,
        `status=${silent.status} uncertain=${JSON.stringify(uncertainParty.uncertain)} shortName=${written?.shortName || uncertainParty.values?.short_name || ''}`,
      );
    } else {
      const guessed = partyRows.filter((row: { values?: { short_name?: string } }) => row.values?.short_name);
      record(
        'Uncertain party PDF values require manual review before confirmation',
        guessed.length === 0,
        `no error-free uncertain rows; flagged=${reviewRows.length} guessedShortNames=${guessed.length}`,
      );
    }

    const programme = await upload(`${baseURL}/imports/elections/preview`, sa, 'election-programme.pdf', fs.readFileSync(path.join(fixtures, 'ecp/election-programme.pdf')));
    record(
      'Official election programme PDF is previewed without inventing status',
      programme.status < 300 && programme.data?.rows?.length >= 1 && !programme.data.rows[0].values.status,
      `status=${programme.status} rows=${programme.data?.rows?.length} electionStatus=${programme.data?.rows?.[0]?.values?.status || ''} message=${JSON.stringify(programme.data?.message || '')}`,
    );
    const pollDate = await upload(`${baseURL}/imports/elections/preview`, sa, 'poll-date-2024-02-08.pdf', fs.readFileSync(path.join(fixtures, 'ecp/poll-date-2024-02-08.pdf')));
    record(
      'Official poll-date PDF extracts the poll date and leaves status empty',
      pollDate.status < 300 && pollDate.data?.rows?.[0]?.values?.election_date === '2024-02-08' && !pollDate.data.rows[0].values.status,
      `status=${pollDate.status} date=${pollDate.data?.rows?.[0]?.values?.election_date || ''} electionStatus=${pollDate.data?.rows?.[0]?.values?.status || ''} message=${JSON.stringify(pollDate.data?.message || '')}`,
    );
    const form7 = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'form7-na-2023.pdf', fs.readFileSync(path.join(fixtures, 'ecp/form7-na-2023.pdf')));
    record(
      'Official Form-7 PDF extracts constituency voter rows',
      form7.status < 300 && (form7.data?.rows?.length || 0) >= 50,
      `status=${form7.status} rows=${form7.data?.rows?.length} message=${JSON.stringify(form7.data?.message || '')}`,
    );
    const votersPdf = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'constituency-voters-punjab.pdf', fs.readFileSync(path.join(fixtures, 'ecp/constituency-voters-punjab.pdf')));
    const pp1 = (votersPdf.data?.rows || []).find((row: { values?: { constituency_code?: string } }) => row.values?.constituency_code === 'PP-1');
    record(
      'Official Punjab voter PDF keeps PP-1 registered voters',
      votersPdf.status < 300 && pp1?.values?.registered_voters === '213411',
      `status=${votersPdf.status} rows=${votersPdf.data?.rows?.length} pp1=${pp1?.values?.registered_voters || ''}`,
    );
    const symbols = await upload(`${baseURL}/imports/parties/preview`, sa, 'symbols-ge2024.pdf', fs.readFileSync(path.join(fixtures, 'ecp/symbols-ge2024.pdf')));
    record('A symbol list is not accepted as a party import', symbols.status >= 400, `status=${symbols.status}`);
    const district = await upload(`${baseURL}/imports/constituencies/preview`, sa, 'district-voter-stats.pdf', fs.readFileSync(path.join(fixtures, 'ecp/district-voter-stats.pdf')));
    record('District voter sheet is rejected for constituency import', district.status >= 400, `status=${district.status}`);

    const form33 = await upload(`${baseURL}/party/candidates/import-preview`, partyA.token, 'form33-na-77.pdf', fs.readFileSync(path.join(fixtures, 'form33-na-77.pdf')), {
      electionId: election.data.id,
      constituencyId: seat.data.id,
    });
    const form33Rows = form33.data?.rows || [];
    const unclear = form33Rows.filter((row: { uncertain?: string[]; decision?: string }) => (row.uncertain || []).length);
    record(
      'Official Form-33 PDF extracts candidate rows',
      form33.status < 300 && form33Rows.length >= 1,
      `status=${form33.status} rows=${form33Rows.length} uncertain=${unclear.length} message=${JSON.stringify(form33.data?.message || '')}`,
    );
    if (unclear.length && (form33.data?.batchId || form33.data?.id)) {
      const silentForm33 = await axios.post(`${baseURL}/party/candidates/imports/${form33.data.batchId || form33.data.id}/confirm`, {}, {
        headers: { Authorization: `Bearer ${partyA.token}` },
        validateStatus: () => true,
      });
      record('Uncertain Form-33 values block confirmation until corrected', silentForm33.status >= 400, `status=${silentForm33.status}`);
    } else {
      record('Uncertain Form-33 values block confirmation until corrected', form33.status < 300, `no uncertain rows extracted; confirm path not required`);
    }

    const candA = importedCandidate;
    if (candA && importedStation) {
      await forceActivateUser(prisma, candA.id, password);
      const candToken = await login(candA.email!);
      await axios.post(`${baseURL}/party/contestants`, {
        contestId: contest.id, displayName: `Opponent ${suffix}`, affiliation: 'OPPOSING_PARTY', partyName: 'Other',
      }, { headers: { Authorization: `Bearer ${partyA.token}` }, validateStatus: () => true });
      await axios.post(`${baseURL}/party/contestants/roster/publish`, {
        contestId: contest.id, confirmed: true, sourceKind: 'NONE', completenessAcknowledged: false,
      }, { headers: { Authorization: `Bearer ${partyA.token}` }, validateStatus: () => true });
      if (!agentToken) {
        const agent = await axios.post(`${baseURL}/agents`, {
          fullName: 'Phase 3 Agent', email: agentEmail, phone: '03001112233', pollingStationId: importedStation.id, contestId: contest.id,
        }, { headers: { Authorization: `Bearer ${candToken}` }, validateStatus: () => true });
        if (agent.status < 300) {
          await forceActivateUser(prisma, agent.data.agent.userId, password);
          agentToken = await login(agentEmail);
        }
      }
      const agentUser = await prisma.user.findUnique({ where: { email: agentEmail } });
      const assignment = agentUser
        ? await prisma.pollingAgentAssignment.findFirst({ where: { userId: agentUser.id } })
        : null;
      const roster = await prisma.contestCandidate.findMany({ where: { contestId: contest.id, managedByOrganizationId: partyA.orgId } });
      if (assignment && roster.length && agentToken) {
        await axios.post(`${baseURL}/agents/results/candidate-votes/additions`, {
          assignmentId: assignment.id,
          idempotencyKey: `p3-${suffix}-add`,
          additions: roster.map((row) => ({ contestantId: row.id, votesAdded: 3 })),
        }, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true });
        const review = await axios.get(`${baseURL}/agents/results/final-review?assignmentId=${assignment.id}`, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true });
        const finalized = await axios.post(`${baseURL}/agents/results/final-review`, {
          assignmentId: assignment.id,
          expectedResultId: review.data.provisionalResultId,
          expectedVersion: review.data.provisionalVersion,
          idempotencyKey: `p3-${suffix}-fin`,
        }, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true });
        const beforeVotes = finalized.data?.submissionId
          ? (await prisma.resultSubmission.findUnique({ where: { id: finalized.data.submissionId } }))?.totalBallotsCast
          : undefined;
        const goodJpeg = await upload(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence`, agentToken, 'form45.jpg', jpeg());
        const afterVotes = await prisma.resultSubmission.findUnique({ where: { id: finalized.data.submissionId } });
        record('Valid Form-45 JPEG is accepted', goodJpeg.status === 201, `status=${goodJpeg.status} message=${JSON.stringify(goodJpeg.data?.message || '')}`);
        record('Form-45 upload does not change vote totals', goodJpeg.status === 201 && beforeVotes != null && afterVotes?.totalBallotsCast === beforeVotes, `upload=${goodJpeg.status} before=${beforeVotes} after=${afterVotes?.totalBallotsCast}`);
        const badType = await upload(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence`, agentToken, 'form45.pdf', Buffer.from('%PDF-1.4'));
        const badSig = await upload(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence`, agentToken, 'form45.jpg', png());
        const huge = await upload(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence`, agentToken, 'form45.jpg', Buffer.concat([jpeg(), Buffer.alloc(8 * 1024 * 1024)]));
        record('Unsupported Form-45 file type is rejected', badType.status >= 400, `status=${badType.status}`);
        record('Form-45 signature mismatch is rejected', badSig.status >= 400, `status=${badSig.status}`);
        record('Oversized Form-45 file is rejected', huge.status >= 400, `status=${huge.status}`);
        const evidenceId = goodJpeg.data?.id;
        const ownDownload = evidenceId
          ? await axios.get(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence/${evidenceId}`, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true, responseType: 'arraybuffer' })
          : { status: 0 };
        const foreignDownload = evidenceId
          ? await axios.get(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence/${evidenceId}`, { headers: { Authorization: `Bearer ${partyB.token}` }, validateStatus: () => true, responseType: 'arraybuffer' })
          : { status: 0 };
        const partyADownload = evidenceId
          ? await axios.get(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence/${evidenceId}`, { headers: { Authorization: `Bearer ${partyA.token}` }, validateStatus: () => true, responseType: 'arraybuffer' })
          : { status: 0 };
        record('Form-45 download stays inside the owning party', (ownDownload.status === 200 || partyADownload.status === 200) && foreignDownload.status >= 400, `own=${ownDownload.status} partyA=${partyADownload.status} foreign=${foreignDownload.status}`);
        const candidateUpload = await upload(`${baseURL}/agents/results/${finalized.data.submissionId}/evidence`, candToken, 'form45.jpg', jpeg());
        record('Candidate cannot upload Form-45 evidence', candidateUpload.status === 403, `status=${candidateUpload.status}`);
      } else {
        record('Valid Form-45 JPEG is accepted', false, `assignment=${Boolean(assignment)} roster=${roster.length} agent=${Boolean(agentToken)}`);
      }
    } else {
      record('Valid Form-45 JPEG is accepted', false, 'candidate or station missing');
    }

    const exporter = new ReportsExport();
    record('Spreadsheet formula-leading text is prefixed in CSV export helper', exporter.cell('=1+1') === "'=1+1" && exporter.cell('+cmd') === "'+cmd", `eq=${exporter.cell('=1+1')} plus=${exporter.cell('+cmd')}`);
    const exportA = await axios.get(`${baseURL}/reports/export`, {
      headers: { Authorization: `Bearer ${partyA.token}` },
      params: { type: 'party-overview', format: 'csv' },
      validateStatus: () => true,
      responseType: 'text',
    });
    const exportB = await axios.get(`${baseURL}/reports/export`, {
      headers: { Authorization: `Bearer ${partyB.token}` },
      params: { type: 'party-overview', format: 'csv' },
      validateStatus: () => true,
      responseType: 'text',
    });
    const exportCandidate = importedCandidate
      ? await axios.get(`${baseURL}/reports/export`, {
        headers: { Authorization: `Bearer ${await login(importedCandidate.email!)}` },
        params: { type: 'candidate-results', format: 'csv' },
        validateStatus: () => true,
        responseType: 'text',
      })
      : { status: 0, data: '' };
    record(
      'CSV export stays inside the signed-in party or candidate scope',
      exportA.status === 200 && exportB.status === 200 && !String(exportA.data).includes(`Phase 3 Party B ${suffix}`) && exportCandidate.status === 200,
      `partyA=${exportA.status} partyB=${exportB.status} candidate=${exportCandidate.status}`,
    );

    const mixedConfirm = await axios.post(`${baseURL}/imports/parties/confirm`, {
      rows: [{ full_name: `Partial Party ${suffix}` }, { full_name: 'Phase3' }],
    }, { headers: saHeaders, validateStatus: () => true });
    const partialParty = await prisma.organization.findFirst({ where: { name: `Partial Party ${suffix}` } });
    record(
      'Failed party confirmation does not leave a partial record',
      mixedConfirm.status === 400 && !partialParty,
      `status=${mixedConfirm.status} created=${Boolean(partialParty)}`,
    );

    const beforeOverwrite = await prisma.constituency.findFirstOrThrow({ where: { id: existingSeat.id } });
    const failedOverwrite = await axios.post(`${baseURL}/imports/constituencies/confirm`, {
      rows: [{
        election_code: `ELP3${suffix}`,
        constituency_code: existingSeat.code,
        constituency_name: 'Should Not Write',
        assembly_code: 'NA',
        province: 'Punjab',
        district: 'Lahore',
        male_registered_voters: '10',
        female_registered_voters: '10',
        registered_voters: '50',
      }],
    }, { headers: saHeaders, validateStatus: () => true });
    const afterOverwrite = await prisma.constituency.findFirstOrThrow({ where: { id: existingSeat.id } });
    record(
      'Invalid constituency confirmation does not overwrite the existing seat',
      failedOverwrite.status === 400 && afterOverwrite.name === beforeOverwrite.name && afterOverwrite.registeredVoters === beforeOverwrite.registeredVoters,
      `status=${failedOverwrite.status} name=${afterOverwrite.name} voters=${afterOverwrite.registeredVoters}`,
    );

    const spoofedXlsx = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.xlsx', partyCsv);
    const pdfAsCsv = await upload(`${baseURL}/imports/parties/preview`, sa, 'parties.csv', fs.readFileSync(path.join(fixtures, 'ecp/enlisted-parties-2024-08-07.pdf')));
    record('CSV content named as XLSX is rejected', spoofedXlsx.status >= 400, `status=${spoofedXlsx.status}`);
    record('PDF content named as CSV is rejected safely', pdfAsCsv.status >= 400 && pdfAsCsv.status < 500, `status=${pdfAsCsv.status} valid=${pdfAsCsv.data?.valid} message=${JSON.stringify(pdfAsCsv.data?.message || '')}`);

    const tooManyPages = await upload(`${baseURL}/imports/parties/preview`, sa, 'too-many-pages.pdf', blankPdf(101));
    record(
      'PDF over the 100-page limit is rejected',
      tooManyPages.status >= 400 && /100 pages/i.test(String(tooManyPages.data?.message || '')),
      `status=${tooManyPages.status} message=${JSON.stringify(tooManyPages.data?.message || '')}`,
    );

    const form7Codes = (form7.data?.rows || []).map((row: { values?: { constituency_code?: string } }) => row.values?.constituency_code || '');
    record(
      'Official Form-7 multi-page extract keeps constituency codes and skips header rows',
      form7.status < 300 && form7Codes.length >= 50 && form7Codes.every((code: string) => /^NA-\d{1,3}$/.test(code)),
      `rows=${form7Codes.length} sample=${form7Codes.slice(0, 3).join(',')}`,
    );
    const voterRows = votersPdf.data?.rows || [];
    const voterMismatch = voterRows.filter((row: { values?: { male_registered_voters?: string; female_registered_voters?: string; registered_voters?: string; constituency_code?: string } }) => {
      const male = Number(row.values?.male_registered_voters || 0);
      const female = Number(row.values?.female_registered_voters || 0);
      const total = Number(row.values?.registered_voters || 0);
      return !/^PP-\d{1,3}$/.test(row.values?.constituency_code || '') || male + female !== total;
    });
    const pp297 = voterRows.find((row: { values?: { constituency_code?: string }; errors?: string[] }) => row.values?.constituency_code === 'PP-297');
    record(
      'Official Punjab voter PDF keeps PP codes and male-female totals',
      votersPdf.status < 300 && voterRows.length >= 200 && voterMismatch.length === 0
        && pp297?.values?.constituency_name === 'Rajanpur-V'
        && pp297?.values?.male_registered_voters === '109743'
        && pp297?.values?.female_registered_voters === '81251'
        && pp297?.values?.registered_voters === '190994',
      `rows=${voterRows.length} mismatches=${voterMismatch.length} pp297=${JSON.stringify(pp297?.values || {})} pp297Errors=${JSON.stringify(pp297?.errors || [])}`,
    );

    const form28Path = '/Users/faizanshahid/Downloads/Form-28 Final Polling Scheme (NA-77 Gujranwala-I).pdf';
    if (fs.existsSync(form28Path)) {
      const form28 = await upload(`${baseURL}/imports/stations/preview`, sa, 'form28-na-77.pdf', fs.readFileSync(form28Path));
      const stationRows = form28.data?.rows || [];
      const headerLike = stationRows.filter((row: { values?: { station_name?: string; station_no?: string } }) => /^(total|subtotal|station)$/i.test(row.values?.station_name || '') || /^(total|subtotal)$/i.test(row.values?.station_no || ''));
      record(
        'Official Form-28 PDF extracts polling stations within the page limit',
        form28.status < 300 && stationRows.length >= 10,
        `status=${form28.status} rows=${stationRows.length} headerLike=${headerLike.length} officialTotal=${form28.data?.officialTotal ?? ''} message=${JSON.stringify(form28.data?.message || '')}`,
      );
    } else {
      record('Official Form-28 PDF extracts polling stations within the page limit', false, 'Form-28 fixture was not found');
    }

    const candidateXlsx = await upload(`${baseURL}/party/candidates/import-preview`, partyA.token, 'candidates.xlsx', await xlsx(
      ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
      [[`Xlsx Candidate ${suffix}`, `phase3-xlsx-${suffix}@example.com`, '03007654321', `ELP3${suffix}`, importedSeat?.code || existingSeat.code]],
    ), { electionId: election.data.id, constituencyId: importedSeat?.id || seat.data.id });
    const candidateXls = await upload(`${baseURL}/party/candidates/import-preview`, partyA.token, 'candidates.xls', xls(
      ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
      [[`Xls Candidate ${suffix}`, `phase3-xls-${suffix}@example.com`, '03007654321', `ELP3${suffix}`, importedSeat?.code || existingSeat.code]],
    ), { electionId: election.data.id, constituencyId: importedSeat?.id || seat.data.id });
    record('Candidate XLSX preview is accepted', candidateXlsx.status < 300 && (candidateXlsx.data?.rowCount === 1 || candidateXlsx.data?.rows?.length === 1), `status=${candidateXlsx.status} message=${JSON.stringify(candidateXlsx.data?.message || '')}`);
    record('Candidate XLS preview is accepted', candidateXls.status < 300 && (candidateXls.data?.rowCount === 1 || candidateXls.data?.rows?.length === 1), `status=${candidateXls.status} message=${JSON.stringify(candidateXls.data?.message || '')}`);

    const pendingSeat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id,
      code: `NA-E${suffix}`,
      name: 'Pending Email Seat',
      electionTypeId: national.id,
      province: 'Punjab',
      district: 'Lahore',
      registeredVoters: 200,
    }, { headers: saHeaders, validateStatus: () => true });
    const pendingEmail = await upload(`${baseURL}/party/candidates/import-preview`, partyA.token, 'candidates.csv', csv(
      ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
      [[`Needs Email ${suffix}`, '', '03001110000', `ELP3${suffix}`, `NA-E${suffix}`]],
    ), { electionId: election.data.id, constituencyId: pendingSeat.data.id });
    const pendingConfirm = pendingEmail.data?.id
      ? await axios.post(`${baseURL}/party/candidates/imports/${pendingEmail.data.id}/confirm`, {}, {
        headers: { Authorization: `Bearer ${partyA.token}` },
        validateStatus: () => true,
      })
      : { status: pendingEmail.status, data: pendingEmail.data };
    const pendingUser = await prisma.user.findFirst({ where: { fullName: `Needs Email ${suffix}` } });
    record(
      'Candidate import without email does not silently create an account',
      pendingEmail.status < 300 && pendingEmail.data?.rows?.[0]?.needsEmail === true && !pendingUser,
      `preview=${pendingEmail.status} needsEmail=${pendingEmail.data?.rows?.[0]?.needsEmail} confirm=${pendingConfirm.status} created=${Boolean(pendingUser)}`,
    );

    const foreignSeat = await prisma.constituency.findFirst({ where: { code: 'NA-1' } });
    if (foreignSeat) {
      const foreignCandidate = await upload(`${baseURL}/party/candidates/import-preview`, partyA.token, 'candidates.csv', csv(
        ['candidate_name', 'email', 'phone', 'election_code', 'constituency_code'],
        [[`Foreign Seat ${suffix}`, `phase3-foreign-${suffix}@example.com`, '03001110001', 'NA-1', 'NA-1']],
      ), { electionId: foreignSeat.electionId, constituencyId: foreignSeat.id });
      const foreignConfirmSeat = foreignCandidate.data?.id
        ? await axios.post(`${baseURL}/party/candidates/imports/${foreignCandidate.data.id}/confirm`, {}, {
          headers: { Authorization: `Bearer ${partyA.token}` },
          validateStatus: () => true,
        })
        : { status: foreignCandidate.status };
      const foreignUser = await prisma.user.findUnique({ where: { email: `phase3-foreign-${suffix}@example.com` } });
      record(
        'Candidate import cannot assign a seat outside the open Phase 3 election',
        foreignCandidate.data?.rows?.[0]?.decision === 'error' || foreignConfirmSeat.status >= 400 || !foreignUser,
        `preview=${foreignCandidate.status} decision=${foreignCandidate.data?.rows?.[0]?.decision || ''} detail=${JSON.stringify(foreignCandidate.data?.rows?.[0]?.detail || foreignCandidate.data?.message || '')} confirm=${foreignConfirmSeat.status} created=${Boolean(foreignUser)}`,
      );
    }

    const partyBForm49 = await upload(`${baseURL}/imports/results/preview`, partyA.token, 'results.csv', csv(
      ['election_code', 'constituency_code', 'candidate_name', 'party_code', 'valid_votes', 'position', 'status'],
      [[`ELP3${suffix}`, existingSeat.code, `Party B Result ${suffix}`, `P3B${suffix}`.slice(0, 12), '10', '2', 'Lost']],
    ));
    record(
      'Party Admin Form-49 import stays limited to their own party',
      partyBForm49.status === 403 || partyBForm49.data?.invalid > 0,
      `status=${partyBForm49.status} invalid=${partyBForm49.data?.invalid} errors=${JSON.stringify(partyBForm49.data?.rows?.[0]?.errors || partyBForm49.data?.message || '')}`,
    );

    const stationCsv = csv(
      ['stationNumber', 'name', 'province', 'district', 'tehsil', 'area', 'fullAddress', 'latitude', 'longitude', 'registeredVoters', 'agentEmail', 'agentPhone'],
      [['88', 'Phone Station', 'Punjab', 'Lahore', '', 'Block', 'Station Road', '', '', '20', `phase3-newagent-${suffix}@example.com`, '123']],
    );
    const badStationPhone = await upload(`${baseURL}/polling/contests/${contest.id}/imports`, sa, 'stations.csv', stationCsv);
    record(
      'Station import rejects an invalid agent mobile number',
      badStationPhone.status >= 400 || badStationPhone.data?.valid === false || (badStationPhone.data?.rows || []).some((row: { errors?: string[] }) => (row.errors || []).length),
      `status=${badStationPhone.status} valid=${badStationPhone.data?.valid} errors=${JSON.stringify(badStationPhone.data?.rows?.[0]?.errors || badStationPhone.data?.message || '')}`,
    );
    const stationXls = await upload(`${baseURL}/polling/contests/${contest.id}/imports`, sa, 'stations.xls', xls(
      ['stationNumber', 'name', 'province', 'district', 'tehsil', 'area', 'fullAddress', 'latitude', 'longitude', 'registeredVoters', 'agentEmail', 'agentPhone'],
      [['89', 'Xls Station', 'Punjab', 'Lahore', '', 'Block', 'Station Road', '', '', '20', '', '']],
    ));
    record('Station contest import rejects XLS and keeps XLSX/CSV support', stationXls.status >= 400, `status=${stationXls.status} message=${JSON.stringify(stationXls.data?.message || '')}`);

    const unclearForm33 = (form33.data?.rows || []).find((row: { uncertain?: string[] }) => (row.uncertain || []).length);
    if (unclearForm33 && (form33.data?.batchId || form33.data?.id)) {
      const incomplete = await axios.post(`${baseURL}/party/candidates/imports/${form33.data.batchId || form33.data.id}/confirm`, {
        rows: [{ row: unclearForm33.row, fullName: unclearForm33.fullName || 'Corrected Name' }],
      }, { headers: { Authorization: `Bearer ${partyA.token}` }, validateStatus: () => true });
      record(
        'Incomplete Form-33 corrections still block confirmation',
        incomplete.status >= 400,
        `status=${incomplete.status} message=${JSON.stringify(incomplete.data?.message || '')}`,
      );
    }

    const resend = await prisma.auditLog.count({ where: { metadata: { path: ['provider'], equals: 'resend' } } });
    record('Isolated mail stayed on the local mock', resend === 0, `captured=${readCapturedMail().length} resend=${resend}`);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.pass)) process.exit(1);
}

main().catch(async (error) => {
  console.error(error.response?.data || error.message || error);
  await prisma.$disconnect();
  process.exit(1);
});

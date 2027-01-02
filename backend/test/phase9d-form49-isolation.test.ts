import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
import { forceActivateUser } from './helpers/force-activate';
import { readCapturedMail, startMockSmtp } from './helpers/mock-smtp';

const MAIL_KEYS = new Set([
  'RESEND_API_KEY',
  'RESEND_FROM',
  'RESEND_TEST_TO',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'SMTP_SECURE',
  'MAIL_FROM',
  'MAIL_DEV_LOG_RESET_URL',
]);

const WORKING_DATABASE = 'election_command_dev';
const ISOLATED_DATABASE = 'election_command_phase9d';
const API_PORT = '3028';

function databaseName(connection = process.env.DATABASE_URL || '') {
  try {
    return decodeURIComponent(new URL(connection).pathname.replace(/^\//, '').split('/')[0] || '');
  } catch {
    return '';
  }
}

function assertIsolated() {
  const name = databaseName();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required and must point at the isolated Phase 9D database.');
  }
  if (name !== ISOLATED_DATABASE || name.includes(WORKING_DATABASE)) {
    throw new Error(`Refusing to run. Database is "${name || 'unset'}". These tests require ${ISOLATED_DATABASE}.`);
  }
}

const envFile = path.join(__dirname, '../.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq);
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key === 'DATABASE_URL' || MAIL_KEYS.has(key)) continue;
    if (!process.env[key]) process.env[key] = value;
  }
}

process.env.RESEND_API_KEY = '';
process.env.RESEND_TEST_TO = '';
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = '2541';
process.env.SMTP_SECURE = 'false';
process.env.SMTP_FROM = 'Election Command <no-reply@electioncommand.local>';
process.env.MAIL_DEV_LOG_RESET_URL = 'false';

assertIsolated();

const prisma = new PrismaClient();
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function csv(rows: string[][]) {
  return [
    'election_code,constituency_code,candidate_name,party_code,valid_votes,position,status',
    ...rows.map((row) => row.join(',')),
  ].join('\n');
}

async function login(baseURL: string, email: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`Login failed ${res.status}`);
  return res.data.accessToken as string;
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
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
    }, 2000);
  });
}

async function workingFingerprint() {
  const working = new PrismaClient({
    datasources: { db: { url: 'postgresql://faizanshahid@localhost:5432/election_command_dev?schema=public' } },
  });
  try {
    const [users, elections, submissions, orgs, form49] = await Promise.all([
      working.user.count(),
      working.election.count(),
      working.resultSubmission.count(),
      working.organization.count(),
      working.form49Result.count(),
    ]);
    return { users, elections, submissions, orgs, form49 };
  } finally {
    await working.$disconnect();
  }
}

function startApi() {
  return spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: API_PORT,
      SUPER_ADMIN_CREATE_PARTY: 'true',
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      RESEND_API_KEY: '',
      RESEND_TEST_TO: '',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '2541',
      SMTP_SECURE: 'false',
      SMTP_USER: '',
      SMTP_PASS: '',
    },
    stdio: 'ignore',
  });
}

async function preview(baseURL: string, token: string, body: string) {
  const form = new FormData();
  form.append('file', new Blob([body], { type: 'text/csv' }), 'results.csv');
  return axios.post(`${baseURL}/imports/results/preview`, form, {
    headers: { Authorization: `Bearer ${token}` },
    validateStatus: () => true,
  });
}

async function confirm(baseURL: string, token: string, rows: Record<string, string>[]) {
  return axios.post(`${baseURL}/imports/results/confirm`, { rows }, {
    headers: { Authorization: `Bearer ${token}` },
    validateStatus: () => true,
  });
}

function previewRows(previewRes: { data?: { rows?: { values: Record<string, string> }[] } }) {
  return (previewRes.data?.rows || []).map((row) => row.values);
}

function leaksPrivateValues(payload: unknown) {
  const text = JSON.stringify(payload || {});
  return /"validVotes"\s*:\s*\d+/.test(text) || /valid_votes.:.\d+/.test(text);
}

async function main() {
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const before = await workingFingerprint();
  const startedAt = new Date();
  const suffix = Date.now().toString().slice(-6);
  process.env.MOCK_SMTP_PORT = '2541';
  process.env.MOCK_SMTP_CAPTURE = '/tmp/ec-phase9d-mail.jsonl';
  const smtp = await startMockSmtp(2541);
  const child = startApi();
  const baseURL = `http://127.0.0.1:${API_PORT}`;
  try {
    await waitForHealth(baseURL);
    const superToken = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const superHeaders = { Authorization: `Bearer ${superToken}` };
    const national = await catalogType(prisma, 'National Assembly');

    const makeElection = async (code: string, title: string) => {
      const election = (
        await axios.post(
          `${baseURL}/elections`,
          { title, code, typeIds: [national.id], date: '2026-12-01', isSynthetic: true },
          { headers: superHeaders },
        )
      ).data;
      await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'SCHEDULED' }, { headers: superHeaders });
      await axios.patch(`${baseURL}/elections/${election.id}/status`, { status: 'POLLING_ACTIVE' }, { headers: superHeaders });
      return election;
    };
    const election1 = await makeElection(`E9D1${suffix}`, `Phase 9D One ${suffix}`);
    const election2 = await makeElection(`E9D2${suffix}`, `Phase 9D Two ${suffix}`);
    const seat = async (electionId: string, code: string, name: string) =>
      (
        await axios.post(
          `${baseURL}/constituencies`,
          {
            electionId,
            code,
            name,
            electionTypeId: national.id,
            province: 'Punjab',
            district: 'Lahore',
            registeredVoters: 5000,
          },
          { headers: superHeaders },
        )
      ).data;
    const seat1 = await seat(election1.id, `NA-9D1${suffix}`, 'Form49 Seat 1');
    const seat2 = await seat(election1.id, `NA-9D2${suffix}`, 'Form49 Seat 2');
    const seat3 = await seat(election2.id, `NA-9D3${suffix}`, 'Form49 Seat 3');

    const party = async (code: string, name: string, email: string) => {
      const created = await axios.post(
        `${baseURL}/admin/parties`,
        { code, name, adminFullName: name, adminEmail: email },
        { headers: superHeaders },
      );
      await forceActivateUser(prisma, created.data.partyAdmin.id, 'Password123!Secure');
      return created.data;
    };
    const partyA = await party(`P9DA${suffix}`, `Phase9D Party A ${suffix}`, `p9d_a_${suffix}@party.pk`);
    const partyB = await party(`P9DB${suffix}`, `Phase9D Party B ${suffix}`, `p9d_b_${suffix}@party.pk`);
    const tokenA = await login(baseURL, `p9d_a_${suffix}@party.pk`, 'Password123!Secure');
    const tokenB = await login(baseURL, `p9d_b_${suffix}@party.pk`, 'Password123!Secure');
    const codeA = partyA.organization.code as string;
    const codeB = partyB.organization.code as string;

    const firstPreview = await preview(
      baseURL,
      tokenA,
      csv([[election1.code, seat1.code, `Ali Khan ${suffix}`, codeA, '120', '1', 'Won']]),
    );
    const firstConfirm = await confirm(baseURL, tokenA, previewRows(firstPreview));
    const firstRow = await prisma.form49Result.findFirst({
      where: { electionId: election1.id, constituencyId: seat1.id, candidateName: `Ali Khan ${suffix}` },
    });
    record(
      'Authorized Form-49 import succeeds',
      firstPreview.status < 300 && firstPreview.data.valid === 1 && firstConfirm.status < 300 && firstRow?.organizationId === partyA.organization.id && firstRow.validVotes === 120,
      `preview=${firstPreview.status} confirm=${firstConfirm.status} votes=${firstRow?.validVotes}`,
    );

    const updatePreview = await preview(
      baseURL,
      tokenA,
      csv([[election1.code, seat1.code, `Ali Khan ${suffix}`, codeA, '130', '1', 'Won']]),
    );
    const updateConfirm = await confirm(baseURL, tokenA, previewRows(updatePreview));
    const updatedRow = await prisma.form49Result.findUnique({ where: { id: firstRow!.id } });
    record(
      'Authorized update of an existing Form-49 record succeeds',
      updatePreview.data?.rows?.[0]?.action === 'update' && updateConfirm.status < 300 && updatedRow?.validVotes === 130 && updatedRow.organizationId === partyA.organization.id,
      `action=${updatePreview.data?.rows?.[0]?.action} confirm=${updateConfirm.status} votes=${updatedRow?.validVotes}`,
    );

    const crossPreview = await preview(
      baseURL,
      tokenB,
      csv([[election1.code, seat1.code, `Ali Khan ${suffix}`, codeB, '9', '2', 'Lost']]),
    );
    const crossConfirm = await confirm(baseURL, tokenB, [
      {
        election_code: election1.code,
        constituency_code: seat1.code,
        candidate_name: `Ali Khan ${suffix}`,
        party_code: codeB,
        valid_votes: '9',
        position: '2',
        status: 'Lost',
      },
    ]);
    const afterCross = await prisma.form49Result.findUnique({ where: { id: firstRow!.id } });
    record(
      'Cross-party overwrite is rejected without changing ownership or votes',
      (crossPreview.data?.invalid > 0 || crossConfirm.status === 409) &&
        crossConfirm.status === 409 &&
        afterCross?.organizationId === partyA.organization.id &&
        afterCross.validVotes === 130 &&
        !leaksPrivateValues(crossConfirm.data) &&
        !JSON.stringify(crossConfirm.data || {}).includes('130'),
      `previewInvalid=${crossPreview.data?.invalid} confirm=${crossConfirm.status} owner=${afterCross?.organizationId === partyA.organization.id} votes=${afterCross?.validVotes}`,
    );

    const manipulatedParty = await confirm(baseURL, tokenA, [
      {
        election_code: election1.code,
        constituency_code: seat2.code,
        candidate_name: `Party Code Swap ${suffix}`,
        party_code: codeB,
        valid_votes: '11',
        position: '1',
        status: 'Won',
      },
    ]);
    const manipulatedOrg = await confirm(baseURL, tokenA, [
      {
        election_code: election1.code,
        constituency_code: seat2.code,
        candidate_name: `Org Swap ${suffix}`,
        party_code: codeA,
        valid_votes: '12',
        position: '1',
        status: 'Won',
        organizationId: partyB.organization.id,
      } as Record<string, string>,
    ]);
    const orgSwap = await prisma.form49Result.findFirst({
      where: { electionId: election1.id, constituencyId: seat2.id, candidateName: `Org Swap ${suffix}` },
    });
    record(
      'Manipulated party_code and organizationId are rejected or ignored',
      manipulatedParty.status >= 400 &&
        (await prisma.form49Result.count({ where: { candidateName: `Party Code Swap ${suffix}` } })) === 0 &&
        manipulatedOrg.status >= 400 &&
        !orgSwap,
      `party=${manipulatedParty.status} org=${manipulatedOrg.status} created=${Boolean(orgSwap)}`,
    );

    const otherPartyPreview = await preview(
      baseURL,
      tokenA,
      csv([[election1.code, seat2.code, `Other Party ${suffix}`, codeB, '15', '2', 'Lost']]),
    );
    const otherPartyConfirm = await confirm(baseURL, tokenA, [
      {
        election_code: election1.code,
        constituency_code: seat2.code,
        candidate_name: `Other Party ${suffix}`,
        party_code: codeB,
        valid_votes: '15',
        position: '2',
        status: 'Lost',
      },
    ]);
    record(
      'Cross-party preview and confirmation access is rejected',
      otherPartyPreview.data?.invalid > 0 && otherPartyConfirm.status >= 400 && (await prisma.form49Result.count({ where: { candidateName: `Other Party ${suffix}` } })) === 0,
      `previewInvalid=${otherPartyPreview.data?.invalid} confirm=${otherPartyConfirm.status}`,
    );

    const repeatPreview = await preview(
      baseURL,
      tokenA,
      csv([[election1.code, seat1.code, `Ali Khan ${suffix}`, codeA, '140', '1', 'Won']]),
    );
    const repeatConfirm = await confirm(baseURL, tokenA, previewRows(repeatPreview));
    const repeated = await prisma.form49Result.findUnique({ where: { id: firstRow!.id } });
    record(
      'Repeated import updates the authorized existing record',
      repeatConfirm.status < 300 && repeated?.validVotes === 140 && (await prisma.form49Result.count({ where: { id: firstRow!.id } })) === 1,
      `confirm=${repeatConfirm.status} votes=${repeated?.validVotes}`,
    );

    const concurrentName = `Concurrent ${suffix}`;
    const concurrent = await Promise.all([
      confirm(baseURL, tokenA, [{
        election_code: election1.code,
        constituency_code: seat2.code,
        candidate_name: concurrentName,
        party_code: codeA,
        valid_votes: '50',
        position: '1',
        status: 'Won',
      }]),
      confirm(baseURL, tokenB, [{
        election_code: election1.code,
        constituency_code: seat2.code,
        candidate_name: concurrentName,
        party_code: codeB,
        valid_votes: '40',
        position: '2',
        status: 'Lost',
      }]),
    ]);
    const concurrentRows = await prisma.form49Result.findMany({
      where: { electionId: election1.id, constituencyId: seat2.id, candidateName: concurrentName },
    });
    record(
      'Concurrent conflicting imports do not change ownership',
      concurrentRows.length === 1 &&
        concurrent.filter((row) => row.status < 300).length === 1 &&
        concurrent.some((row) => row.status === 409 || row.status >= 400) &&
        ((concurrentRows[0].organizationId === partyA.organization.id && concurrentRows[0].validVotes === 50) ||
          (concurrentRows[0].organizationId === partyB.organization.id && concurrentRows[0].validVotes === 40)),
      concurrent.map((row) => row.status).join(',') + ` rows=${concurrentRows.length} owner=${concurrentRows[0]?.organizationId === partyA.organization.id ? 'A' : 'B'} votes=${concurrentRows[0]?.validVotes}`,
    );

    const otherSeat = await confirm(baseURL, tokenB, [{
      election_code: election1.code,
      constituency_code: seat2.code,
      candidate_name: `Ali Khan ${suffix}`,
      party_code: codeB,
      valid_votes: '22',
      position: '2',
      status: 'Lost',
    }]);
    const otherElection = await confirm(baseURL, tokenB, [{
      election_code: election2.code,
      constituency_code: seat3.code,
      candidate_name: `Ali Khan ${suffix}`,
      party_code: codeB,
      valid_votes: '23',
      position: '2',
      status: 'Lost',
    }]);
    record(
      'Different elections and constituencies remain separate',
      otherSeat.status < 300 &&
        otherElection.status < 300 &&
        (await prisma.form49Result.count({ where: { candidateName: `Ali Khan ${suffix}` } })) === 3,
      `seat=${otherSeat.status} election=${otherElection.status}`,
    );

    const normalized = await confirm(baseURL, tokenB, [{
      election_code: election1.code,
      constituency_code: seat1.code,
      candidate_name: `ali khan ${suffix}`,
      party_code: codeB,
      valid_votes: '8',
      position: '2',
      status: 'Lost',
    }]);
    const afterNorm = await prisma.form49Result.findUnique({ where: { id: firstRow!.id } });
    record(
      'Existing name normalization cannot bypass isolation',
      normalized.status === 409 && afterNorm?.organizationId === partyA.organization.id && afterNorm.validVotes === 140,
      `confirm=${normalized.status} votes=${afterNorm?.validVotes}`,
    );

    const listA = await axios.get(`${baseURL}/imports/results`, { headers: { Authorization: `Bearer ${tokenA}` }, validateStatus: () => true });
    const listB = await axios.get(`${baseURL}/imports/results`, { headers: { Authorization: `Bearer ${tokenB}` }, validateStatus: () => true });
    const listSuper = await axios.get(`${baseURL}/imports/results`, { headers: superHeaders, validateStatus: () => true });
    const deleteAttempt = await axios.delete(`${baseURL}/imports/results/${firstRow!.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
      validateStatus: () => true,
    });
    const listedA = Array.isArray(listA.data) ? listA.data : [];
    const listedB = Array.isArray(listB.data) ? listB.data : [];
    record(
      'Form-49 list authorization remains party-scoped and delete is unavailable',
      listA.status === 200 &&
        listB.status === 200 &&
        listSuper.status === 200 &&
        listedA.every((row: { organizationId: string }) => row.organizationId === partyA.organization.id) &&
        listedB.every((row: { organizationId: string }) => row.organizationId === partyB.organization.id) &&
        deleteAttempt.status >= 400 &&
        (await prisma.form49Result.findUnique({ where: { id: firstRow!.id } }))?.validVotes === 140,
      `listA=${listA.status} listB=${listB.status} delete=${deleteAttempt.status}`,
    );

    const beforeFail = await prisma.form49Result.findUnique({ where: { id: firstRow!.id } });
    const failedWrite = await confirm(baseURL, tokenB, [{
      election_code: election1.code,
      constituency_code: seat1.code,
      candidate_name: `Ali Khan ${suffix}`,
      party_code: codeB,
      valid_votes: '1',
      position: '2',
      status: 'Lost',
    }]);
    const afterFail = await prisma.form49Result.findUnique({ where: { id: firstRow!.id } });
    const failAudits = await prisma.auditLog.count({
      where: { organizationId: partyB.organization.id, action: { contains: 'Results' }, createdAt: { gte: new Date(Date.now() - 60_000) } },
    });
    record(
      'Failed writes leave original records unchanged',
      failedWrite.status === 409 && afterFail?.validVotes === beforeFail?.validVotes && afterFail?.organizationId === partyA.organization.id,
      `confirm=${failedWrite.status} votes=${afterFail?.validVotes} audits=${failAudits}`,
    );

    const superPreview = await preview(
      baseURL,
      superToken,
      csv([[election1.code, seat1.code, `Super Candidate ${suffix}`, codeA, '77', '1', 'Won']]),
    );
    const superConfirm = await confirm(baseURL, superToken, previewRows(superPreview));
    const superTransfer = await confirm(baseURL, superToken, [{
      election_code: election1.code,
      constituency_code: seat1.code,
      candidate_name: `Ali Khan ${suffix}`,
      party_code: codeB,
      valid_votes: '3',
      position: '2',
      status: 'Lost',
    }]);
    const afterTransfer = await prisma.form49Result.findUnique({ where: { id: firstRow!.id } });
    record(
      'Existing Party Admin and Super Admin workflows remain available without ownership transfer',
      superConfirm.status < 300 &&
        superTransfer.status === 409 &&
        afterTransfer?.organizationId === partyA.organization.id &&
        afterTransfer.validVotes === 140,
      `super=${superConfirm.status} transfer=${superTransfer.status} votes=${afterTransfer?.validVotes}`,
    );

    const resend = await prisma.auditLog.count({
      where: { createdAt: { gte: startedAt }, metadata: { path: ['provider'], equals: 'resend' } },
    });
    const captured = readCapturedMail().length;
    record(
      'Isolated mail stayed on the local mock for this run',
      resend === 0 && captured > 0,
      `captured=${captured} resend=${resend}`,
    );
  } finally {
    await stopServer(child);
    smtp.close();
    await prisma.$disconnect();
    const after = await workingFingerprint();
    const unchanged =
      before.users === after.users &&
      before.elections === after.elections &&
      before.submissions === after.submissions &&
      before.orgs === after.orgs &&
      before.form49 === after.form49;
    record('Working database fingerprint is unchanged', unchanged, `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    const failed = results.filter((row) => !row.ok);
    console.log(`Phase 9D Form-49 isolation: ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

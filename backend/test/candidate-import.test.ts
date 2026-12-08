import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';
import { catalogType, openElection, openSeat } from './helpers/catalog';
import { hashSecret, newSetupSecret } from '../src/auth/token-hash';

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
    setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }, 2000);
  });
}

async function main() {
  const votesBefore = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true } });
  const ballotsBefore = await prisma.contestCandidate.count();
  const agentsBefore = await prisma.pollingAgentAssignment.count();
  const formsBefore = await prisma.resultSubmission.count();
  const port = '3016';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      CANDIDATE_MULTI_CONTEST: 'true',
    },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organizationA = await prisma.organization.create({
      data: { code: `CA${suffix}`, name: `Candidate Party A ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const organizationB = await prisma.organization.create({
      data: { code: `CB${suffix}`, name: `Candidate Party B ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const adminA = await prisma.user.create({
      data: {
        email: `cand_admin_a_${suffix}@party.pk`,
        fullName: 'Candidate Import Admin A',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organizationA.id,
      },
    });
    const adminB = await prisma.user.create({
      data: {
        email: `cand_admin_b_${suffix}@party.pk`,
        fullName: 'Candidate Import Admin B',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organizationB.id,
      },
    });
    const password = 'Password123!Secure';
    await forceActivateUser(prisma, adminA.id, password);
    await forceActivateUser(prisma, adminB.id, password);
    const headersA = { Authorization: `Bearer ${await login(baseURL, adminA.email, password)}` };
    const headersB = { Authorization: `Bearer ${await login(baseURL, adminB.email, password)}` };
    const election = await openElection(prisma, {
      data: {
        code: `EL-C${suffix}`,
        title: `Candidate Import ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const seatA = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-C1${suffix}`,
        name: 'Import Seat 1',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore',
        registeredVoters: 1000,
        isSynthetic: true,
      },
    });
    const seatB = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-C2${suffix}`,
        name: 'Import Seat 2',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore',
        registeredVoters: 1000,
        isSynthetic: true,
      },
    });
    const seatC = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-C3${suffix}`,
        name: 'Import Seat 3',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore',
        registeredVoters: 1000,
        isSynthetic: true,
      },
    });
    const seatD = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-C4${suffix}`,
        name: 'Import Seat 4',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore',
        registeredVoters: 1000,
        isSynthetic: true,
      },
    });
    await prisma.electionContest.create({ data: { constituencyId: seatA.id, contestTitle: 'Seat 1' } });
    await prisma.electionContest.create({ data: { constituencyId: seatB.id, contestTitle: 'Seat 2' } });
    await prisma.electionContest.create({ data: { constituencyId: seatC.id, contestTitle: 'Seat 3' } });
    await prisma.electionContest.create({ data: { constituencyId: seatD.id, contestTitle: 'Seat 4' } });

    const form33 = [
      'FORM-33',
      'List of Contesting Candidates',
      'Serial No.,Name of the Contesting Candidates,Address of the Contesting Candidates,Symbol allocated,Party Affiliation, if any',
      `1,Own Person ${suffix},House 1,Tiger (No.284),${organizationA.name}`,
      `2,Code Person ${suffix},House 2,Arrow,${organizationA.code}`,
      `3,Other Person ${suffix},House 3,Lantern,${organizationB.name}`,
      '4,Free Person,House 4,Kite,Independent',
    ].join('\n');
    const form = new FormData();
    form.append('file', new Blob([form33], { type: 'text/csv' }), 'form-33.csv');
    form.append('electionId', election.id);
    form.append('constituencyId', seatA.id);
    const preview = await axios.post(`${baseURL}/party/candidates/import-preview`, form, { headers: headersA });
    const rows = preview.data.rows as { fullName: string; decision: string; detail: string; symbol: string; needsEmail: boolean }[];
    const own = rows.find((row) => row.fullName === `Own Person ${suffix}`);
    const coded = rows.find((row) => row.fullName === `Code Person ${suffix}`);
    const other = rows.find((row) => row.fullName === `Other Person ${suffix}`);
    const free = rows.find((row) => row.fullName === 'Free Person');
    record(
      'Form-33 keeps own-party rows and skips the others',
      own?.decision === 'import'
        && own.symbol === 'Tiger'
        && own.needsEmail
        && coded?.decision === 'error'
        && /already assigned to another candidate/i.test(coded?.detail || '')
        && other?.decision === 'skip'
        && /opposing/i.test(other?.detail || '')
        && free?.decision === 'skip'
        && /independent/i.test(free?.detail || ''),
      JSON.stringify({ own, coded, other, free, skipped: preview.data.skippedCount }),
    );

    const ownFile = [
      'candidate_name,email,phone,election_code,constituency_code',
      `Own Person ${suffix},own_${suffix}@party.pk,,${election.code},${seatA.code}`,
    ].join('\n');
    const ownForm = new FormData();
    ownForm.append('file', new Blob([ownFile], { type: 'text/csv' }), 'own.csv');
    const ownPreview = await axios.post(`${baseURL}/party/candidates/import-preview`, ownForm, { headers: headersA });
    const usersBefore = await prisma.user.count();
    const confirmed = await axios.post(`${baseURL}/party/candidates/imports/${ownPreview.data.id}/confirm`, {}, {
      headers: { ...headersA, 'Idempotency-Key': ownPreview.data.id },
    });
    const ownUser = await prisma.user.findUnique({
      where: { email: `own_${suffix}@party.pk` },
      include: { candidateProfile: true, accountSetupTokens: true },
    });
    record(
      'Form-33 confirm invites own-party candidates without accounts for skipped rows',
      confirmed.data.created === 1
        && confirmed.data.skipped === 0
        && ownUser?.status === 'INVITED'
        && ownUser.organizationId === organizationA.id
        && (await prisma.user.count({ where: { fullName: { in: [`Other Person ${suffix}`, 'Free Person'] } } })) === 0
        && (await prisma.user.count()) === usersBefore + 1,
      `created ${confirmed.data.created}`,
    );
    const replay = await axios.post(`${baseURL}/party/candidates/imports/${ownPreview.data.id}/confirm`, { emails: [] }, {
      headers: { ...headersA, 'Idempotency-Key': ownPreview.data.id },
    });
    record('Confirm is idempotent', replay.data.replayed === true && (await prisma.user.count({ where: { email: `own_${suffix}@party.pk` } })) === 1);

    const secret = newSetupSecret();
    await prisma.accountSetupToken.updateMany({
      where: { userId: ownUser!.id, usedAt: null },
      data: { tokenHash: hashSecret(secret), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    const activated = await axios.post(`${baseURL}/auth/account-setup`, {
      token: secret,
      password,
      confirmPassword: password,
    });
    const signedIn = await login(baseURL, `own_${suffix}@party.pk`, password);
    record('Imported candidate completes account setup', activated.data.userId === ownUser!.id && Boolean(signedIn));

    const custom = [
      'candidate_name,email,phone,election_code,constituency_code',
      `Multi Person ${suffix},multi_${suffix}@party.pk,03001234567,${election.code},${seatB.code}`,
      `Multi Person ${suffix},multi_${suffix}@party.pk,,${election.code},${seatC.code}`,
      `Pending Person ${suffix},,,${election.code},${seatD.code}`,
    ].join('\n');
    const customForm = new FormData();
    customForm.append('file', new Blob([custom], { type: 'text/csv' }), 'candidates.csv');
    const customPreview = await axios.post(`${baseURL}/party/candidates/import-preview`, customForm, { headers: headersA });
    const customConfirmed = await axios.post(`${baseURL}/party/candidates/imports/${customPreview.data.id}/confirm`, {}, {
      headers: { ...headersA, 'Idempotency-Key': customPreview.data.id },
    });
    const multi = await prisma.user.findUnique({
      where: { email: `multi_${suffix}@party.pk` },
      include: { candidateProfile: { include: { contestRegistrations: true } } },
    });
    const hold = await prisma.candidateImportHold.findFirst({
      where: { organizationId: organizationA.id, fullName: `Pending Person ${suffix}`, status: 'PENDING_EMAIL' },
    });
    record(
      'Custom import assigns two constituencies to one account and holds a missing email',
      customPreview.data.valid === true
        && customConfirmed.data.created === 1
        && customConfirmed.data.pendingEmail === 1
        && multi?.candidateProfile?.contestRegistrations.length === 2
        && Boolean(hold)
        && (await prisma.user.count({ where: { email: `multi_${suffix}@party.pk` } })) === 1,
      `registrations ${multi?.candidateProfile?.contestRegistrations.length}`,
    );

    const duplicate = [
      'candidate_name,email,phone,election_code,constituency_code',
      `Own Person ${suffix},own_${suffix}@party.pk,,${election.code},${seatA.code}`,
    ].join('\n');
    const duplicateForm = new FormData();
    duplicateForm.append('file', new Blob([duplicate], { type: 'text/csv' }), 'duplicate.csv');
    const duplicatePreview = await axios.post(`${baseURL}/party/candidates/import-preview`, duplicateForm, { headers: headersA });
    record(
      'Duplicate constituency assignment is rejected',
      duplicatePreview.data.valid === false && /already assigned/i.test(duplicatePreview.data.rows[0].detail),
      duplicatePreview.data.rows[0].detail,
    );

    const missing = [
      'candidate_name,email,phone,election_code,constituency_code',
      `Missing Seat ${suffix},missing_${suffix}@party.pk,,${election.code},NA-NONE`,
    ].join('\n');
    const missingForm = new FormData();
    missingForm.append('file', new Blob([missing], { type: 'text/csv' }), 'missing.csv');
    const missingPreview = await axios.post(`${baseURL}/party/candidates/import-preview`, missingForm, { headers: headersA });
    record('Unknown constituency is rejected in preview', missingPreview.data.valid === false && /not found/i.test(missingPreview.data.rows[0].detail));

    const invited = await axios.post(`${baseURL}/party/candidates/import-holds/${hold!.id}/invite`, {
      email: `pending_${suffix}@party.pk`,
    }, { headers: headersA });
    const pendingUser = await prisma.user.findUnique({ where: { email: `pending_${suffix}@party.pk` } });
    record(
      'Pending candidate receives an invitation after an email is entered',
      invited.data.invited === true && pendingUser?.status === 'INVITED' && pendingUser.organizationId === organizationA.id,
    );

    try {
      await axios.post(`${baseURL}/party/candidates/imports/${customPreview.data.id}/confirm`, {}, { headers: headersB });
      record('Another party cannot confirm the import', false);
    } catch (err) {
      record('Another party cannot confirm the import', errBody(err).status === 403);
    }

    const pdf = new FormData();
    pdf.append('file', new Blob(['not a pdf']), 'form-33.pdf');
    try {
      await axios.post(`${baseURL}/party/candidates/import-preview`, pdf, { headers: headersA });
      record('A file that is not a Form-33 PDF is rejected', false);
    } catch (err) {
      record('A file that is not a Form-33 PDF is rejected', errBody(err).status === 400);
    }

    const audits = await prisma.auditLog.findMany({
      where: {
        organizationId: organizationA.id,
        action: { in: ['CANDIDATE_IMPORT_PREVIEWED', 'CANDIDATE_IMPORT_CONFIRMED', 'CANDIDATE_IMPORT_HELD', 'CANDIDATE_ACCOUNT_CREATED'] },
      },
    });
    record(
      'Import actions are written to the activity log',
      ['CANDIDATE_IMPORT_PREVIEWED', 'CANDIDATE_IMPORT_CONFIRMED', 'CANDIDATE_IMPORT_HELD', 'CANDIDATE_ACCOUNT_CREATED'].every((action) => audits.some((row) => row.action === action)),
    );
    const votesAfter = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true } });
    record(
      'Existing votes, ballot rows, agents, and Form-45 records stay unchanged',
      JSON.stringify(votesBefore) === JSON.stringify(votesAfter)
        && (await prisma.contestCandidate.count()) === ballotsBefore
        && (await prisma.pollingAgentAssignment.count()) === agentsBefore
        && (await prisma.resultSubmission.count()) === formsBefore,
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

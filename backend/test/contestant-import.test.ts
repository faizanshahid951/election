import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, ElectionType, PrismaClient, UserRole } from '@prisma/client';
import { forceActivateUser } from './helpers/force-activate';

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
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }, 2000);
  });
}

const header = 'displayName,affiliation,partyName,symbol,ballotNumber,candidateProfileId,candidateEmail';

async function main() {
  const votesBefore = await prisma.candidateVoteEntry.findMany({ select: { id: true, votesReceived: true } });
  const orgsBefore = await prisma.organization.count();
  const port = '3014';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  try {
    await waitForHealth(baseURL);
    const suffix = Date.now().toString().slice(-8);
    const organizationA = await prisma.organization.create({
      data: { code: `IA-${suffix}`, name: `Import Party A ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const organizationB = await prisma.organization.create({
      data: { code: `IB-${suffix}`, name: `Import Party B ${suffix}`, status: AccountStatus.ACTIVE, isSynthetic: true },
    });
    const adminA = await prisma.user.create({
      data: {
        email: `import_a_${suffix}@party.pk`,
        fullName: 'Import Admin A',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organizationA.id,
      },
    });
    const adminB = await prisma.user.create({
      data: {
        email: `import_b_${suffix}@party.pk`,
        fullName: 'Import Admin B',
        passwordHash: 'pending',
        role: UserRole.PARTY_ADMIN,
        status: AccountStatus.ACTIVE,
        organizationId: organizationB.id,
      },
    });
    await forceActivateUser(prisma, adminA.id, 'Password123!Secure');
    await forceActivateUser(prisma, adminB.id, 'Password123!Secure');
    const tokenA = await login(baseURL, adminA.email, 'Password123!Secure');
    const tokenB = await login(baseURL, adminB.email, 'Password123!Secure');
    const headersA = { Authorization: `Bearer ${tokenA}` };
    const election = await prisma.election.create({
      data: {
        title: `Import NA ${suffix}`,
        type: ElectionType.NATIONAL_ASSEMBLY,
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const closed = await prisma.election.create({
      data: {
        title: `Import Closed ${suffix}`,
        type: ElectionType.PROVINCIAL_ASSEMBLY,
        date: new Date('2026-11-27'),
        status: 'ARCHIVED',
        isSynthetic: true,
      },
    });
    const seat = await prisma.constituency.create({
      data: {
        electionId: election.id,
        code: `NA-I${suffix}`,
        name: 'Import Seat',
        assembly: 'National Assembly',
        province: 'Punjab',
        district: 'Lahore',
        isSynthetic: true,
      },
    });
    const closedSeat = await prisma.constituency.create({
      data: {
        electionId: closed.id,
        code: `PP-I${suffix}`,
        name: 'Closed Import Seat',
        assembly: 'Punjab Assembly',
        province: 'Punjab',
        district: 'Lahore',
        isSynthetic: true,
      },
    });
    const contest = await prisma.electionContest.create({ data: { constituencyId: seat.id, contestTitle: 'Import contest' } });
    const closedContest = await prisma.electionContest.create({
      data: { constituencyId: closedSeat.id, contestTitle: 'Closed import contest' },
    });

    const csv = [
      header,
      `Party B Person,OPPOSING_PARTY,Party B,Lantern,2,,`,
      `Party C Person,OPPOSING_PARTY,Party C,Arrow,3,,`,
      `Ind One ${suffix},INDEPENDENT,,Kite,4,,`,
      `Ind Two ${suffix},INDEPENDENT,,Chair,5,,`,
    ].join('\n');
    const form = new FormData();
    form.append('contestId', contest.id);
    form.append('file', new Blob([csv], { type: 'text/csv' }), 'contestants.csv');
    const preview = await axios.post(`${baseURL}/party/contestants/import-preview`, form, { headers: headersA });
    record('CSV preview accepts opposing and independent rows', preview.data.valid === true && preview.data.rowCount === 4);

    const confirmed = await axios.post(`${baseURL}/party/contestants/imports/${preview.data.id}/confirm`, {}, {
      headers: { ...headersA, 'Idempotency-Key': preview.data.id },
    });
    record('CSV confirm creates roster rows', confirmed.data.created === 4 && confirmed.data.replayed === false);
    const replay = await axios.post(`${baseURL}/party/contestants/imports/${preview.data.id}/confirm`, {}, {
      headers: { ...headersA, 'Idempotency-Key': preview.data.id },
    });
    const listed = await axios.get(`${baseURL}/party/contestants`, { headers: headersA, params: { contestId: contest.id } });
    record('Import confirm is idempotent', replay.data.replayed === true && listed.data.length === 4);

    const duplicate = [
      header,
      `Party B Person,OPPOSING_PARTY,Party B,Lantern,8,,`,
      `Same Order,OPPOSING_PARTY,Party D,Book,2,,`,
    ].join('\n');
    const dupForm = new FormData();
    dupForm.append('contestId', contest.id);
    dupForm.append('file', new Blob([duplicate], { type: 'text/csv' }), 'duplicates.csv');
    const dupPreview = await axios.post(`${baseURL}/party/contestants/import-preview`, dupForm, { headers: headersA });
    const messages = dupPreview.data.rows.flatMap((row: { errors: string[] }) => row.errors).join(' ');
    record(
      'Duplicate and ballot conflicts are reported by row',
      dupPreview.data.valid === false && /already on your roster/i.test(messages) && /Ballot order conflicts/i.test(messages),
      messages,
    );
    try {
      await axios.post(`${baseURL}/party/contestants/imports/${dupPreview.data.id}/confirm`, {}, { headers: headersA });
      record('Invalid preview cannot be confirmed', false);
    } catch (err) {
      record('Invalid preview cannot be confirmed', errBody(err).status === 400);
    }

    try {
      await axios.post(`${baseURL}/party/contestants/imports/${preview.data.id}/confirm`, {}, { headers: { Authorization: `Bearer ${tokenB}` } });
      record('Other party cannot confirm the import', false);
    } catch (err) {
      record('Other party cannot confirm the import', errBody(err).status === 403);
    }
    const otherList = await axios.get(`${baseURL}/party/contestants`, { headers: { Authorization: `Bearer ${tokenB}` }, params: { contestId: contest.id } });
    record('Imported rows stay in the uploading party workspace', otherList.data.length === 0 && listed.data.every((row: { managedByOrganizationId: string }) => row.managedByOrganizationId === organizationA.id));

    const closedForm = new FormData();
    closedForm.append('contestId', closedContest.id);
    closedForm.append('file', new Blob([csv], { type: 'text/csv' }), 'contestants.csv');
    try {
      await axios.post(`${baseURL}/party/contestants/import-preview`, closedForm, { headers: headersA });
      record('Unauthorized contest import is rejected', false);
    } catch (err) {
      record('Unauthorized contest import is rejected', errBody(err).status === 403);
    }

    const orgsAfter = await prisma.organization.count();
    record('Import does not create political parties', orgsAfter === orgsBefore + 2, `${orgsBefore} -> ${orgsAfter}`);

    const edited = listed.data.find((row: { displayName: string }) => row.displayName === 'Party C Person');
    const patched = await axios.patch(
      `${baseURL}/party/contestants/${edited.id}`,
      { displayName: 'Party C Person Updated', symbol: 'Scale' },
      { headers: headersA },
    );
    record('Draft contestant can be edited', patched.data.displayName === 'Party C Person Updated' && patched.data.symbol === 'Scale');

    let historicalUntouched = true;
    for (const row of votesBefore) {
      const current = await prisma.candidateVoteEntry.findUnique({ where: { id: row.id } });
      if (!current || current.votesReceived !== row.votesReceived) {
        historicalUntouched = false;
        break;
      }
    }
    record('Existing vote totals were not modified', historicalUntouched);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  const failed = results.filter((row) => !row.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { catalogType, openElection, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AccountStatus, PrismaClient, UserRole } from '@prisma/client';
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
    const election = await openElection(prisma, {
      data: {
        title: `Import NA ${suffix}`,
        typeIds: [(await catalogType(prisma, 'National Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'POLLING_ACTIVE',
        isSynthetic: true,
      },
    });
    const closed = await openElection(prisma, {
      data: {
        title: `Import Closed ${suffix}`,
        typeIds: [(await catalogType(prisma, 'Provincial Assembly')).id],
        date: new Date('2026-11-27'),
        status: 'ARCHIVED',
        isSynthetic: true,
      },
    });
    const seat = await openSeat(prisma, {
      data: {
        electionId: election.id,
        code: `NA-I${suffix}`,
        name: 'Import Seat',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const closedSeat = await openSeat(prisma, {
      data: {
        electionId: closed.id,
        code: `PP-I${suffix}`,
        name: 'Closed Import Seat',
        electionTypeId: (await catalogType(prisma, 'Punjab Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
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

    const usersBefore = await prisma.user.count();
    const form33 = [
      'FORM-33',
      'List of Contesting Candidates',
      'Serial No.,Name of the Contesting Candidates,Address of the Contesting Candidates,Symbol allocated,Party Affiliation, if any',
      `20,Form Person One,House 1,Tiger (No.284),${organizationB.name}`,
      '21,Form Person Two,House 2,Kite,Independent',
      `22,Own Party Person,House 3,Arrow,${organizationA.name}`,
    ].join('\n');
    const form33File = new FormData();
    form33File.append('contestId', contest.id);
    form33File.append('file', new Blob([form33], { type: 'text/csv' }), 'form-33.csv');
    const form33Preview = await axios.post(`${baseURL}/party/contestants/import-preview`, form33File, { headers: headersA });
    const formRows = form33Preview.data.rows as { displayName: string; partyName: string; symbol: string | null; affiliation: string; ballotNumber: number; errors: string[] }[];
    const formOne = formRows.find((row) => row.displayName === 'Form Person One');
    const formTwo = formRows.find((row) => row.displayName === 'Form Person Two');
    const formOwn = formRows.find((row) => row.displayName === 'Own Party Person');
    record(
      'Form-33 headings map name, symbol, party, and serial number',
      formOne?.affiliation === 'OPPOSING_PARTY' && formOne.partyName === organizationB.name && formOne.symbol === 'Tiger' && formOne.ballotNumber === 20 && formOne.errors.length === 0,
      JSON.stringify(formOne),
    );
    record('Form-33 independent row does not require a party', formTwo?.affiliation === 'INDEPENDENT' && formTwo.errors.length === 0, JSON.stringify(formTwo));
    record(
      'Form-33 own-party row is not given a login',
      Boolean(formOwn?.errors.some((error) => /existing candidate/i.test(error))),
      formOwn?.errors.join(' '),
    );
    const ready33 = [
      'Serial No.,Name of the Contesting Candidates,Symbol allocated,Party Affiliation, if any',
      `30,Form Person Three,Lantern,${organizationB.name}`,
      '31,Form Person Four,,Independent',
    ].join('\n');
    const readyFile = new FormData();
    readyFile.append('contestId', contest.id);
    readyFile.append('file', new Blob([ready33], { type: 'text/csv' }), 'form-33-ready.csv');
    const readyPreview = await axios.post(`${baseURL}/party/contestants/import-preview`, readyFile, { headers: headersA });
    const readyConfirmed = await axios.post(`${baseURL}/party/contestants/imports/${readyPreview.data.id}/confirm`, {}, {
      headers: { ...headersA, 'Idempotency-Key': readyPreview.data.id },
    });
    const usersAfter = await prisma.user.count();
    const published = await axios.get(`${baseURL}/party/contestants/roster`, { headers: headersA, params: { contestId: contest.id } });
    record(
      'Form-33 confirm adds contestants without publishing or creating accounts',
      readyConfirmed.data.created === 2 && usersAfter === usersBefore && published.data.status !== 'PUBLISHED',
      `created ${readyConfirmed.data.created}, users ${usersBefore}->${usersAfter}, status ${published.data.status}`,
    );
    const audits = await prisma.auditLog.findMany({
      where: { organizationId: organizationA.id, action: { in: ['CONTESTANT_IMPORT_PREVIEWED', 'CONTESTANT_IMPORT_CONFIRMED'] } },
    });
    record('Import preview and confirm are written to the activity log', audits.some((row) => row.action === 'CONTESTANT_IMPORT_PREVIEWED') && audits.some((row) => row.action === 'CONTESTANT_IMPORT_CONFIRMED'));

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

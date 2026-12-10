import { catalogType, openSeat } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!process.env[key]) process.env[key] = value;
  }
}

const prisma = new PrismaClient();
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}
async function login(baseURL: string, email: string, password: string) {
  const res = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password });
  return res.data.accessToken as string;
}
async function waitForHealth(baseURL: string) {
  const start = Date.now();
  while (Date.now() - start < 25000) {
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
const preservedIds = ['3fee15a8-a86b-4346-bdb6-3521682d7b68', '6896cb4f-c90d-4f50-81fd-b8d697b10cfa'];
const preservedContests = ['4da5e004-e292-4572-8f21-ded9d21468d2', '45b69b25-3815-4f64-8672-ade618086a62'];

async function main() {
  const beforeResults = JSON.stringify(
    await prisma.resultSubmission.findMany({
      where: { pollingStationId: { in: preservedIds } },
      select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true },
      orderBy: { id: 'asc' },
    }),
  );
  const beforeContests = JSON.stringify(
    await prisma.electionContest.findMany({
      where: { id: { in: preservedContests } },
      select: { id: true, contestTitle: true, constituencyId: true },
      orderBy: { id: 'asc' },
    }),
  );
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3042';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-8);
  const authHeader = async () => ({ Authorization: `Bearer ${await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password)}` });
  try {
    await waitForHealth(baseURL);
    const headers = await authHeader();
    const election = await axios.post(
      `${baseURL}/elections`,
      { title: `General Election ${suffix}`, code: `ELG${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: '2026-11-28', isSynthetic: true },
      { headers },
    );
    const electionContests = await prisma.electionContest.count({ where: { constituency: { electionId: election.data.id } } });
    record('Creating an election does not create a contest', election.status === 201 && electionContests === 0, `contests=${electionContests}`);
    const seatBody = {
      electionId: election.data.id,
      code: `na-ac${suffix.slice(-4)}`,
      name: 'Automatic Halqa',
      electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
      province: 'Punjab',
      district: 'Lahore', registeredVoters: 500000,
    };
    const created = await axios.post(`${baseURL}/constituencies`, seatBody, { headers });
    const contests = await prisma.electionContest.findMany({ where: { constituencyId: created.data.id }, orderBy: { createdAt: 'asc' } });
    record(
      'A new constituency creates one contest titled from the election and code',
      contests.length === 1 && contests[0].contestTitle === `General Election ${suffix} - NA-AC${suffix.slice(-4)}` && created.data.electionId === election.data.id,
      contests[0]?.contestTitle,
    );
    const duplicate = await axios.post(`${baseURL}/constituencies`, seatBody, { headers, validateStatus: () => true });
    const afterDuplicate = await prisma.electionContest.count({ where: { constituencyId: created.data.id } });
    record('A repeated constituency request conflicts and does not add a contest', duplicate.status === 409 && afterDuplicate === 1, `status=${duplicate.status}`);
    const [first, second] = await Promise.all([
      axios.post(`${baseURL}/constituencies`, { ...seatBody, code: `NA-CC${suffix.slice(-4)}`, name: 'Concurrent A' }, { headers, validateStatus: () => true }),
      axios.post(`${baseURL}/constituencies`, { ...seatBody, code: `NA-CC${suffix.slice(-4)}`, name: 'Concurrent B' }, { headers, validateStatus: () => true }),
    ]);
    const concurrentSeats = await prisma.constituency.findMany({ where: { electionId: election.data.id, code: `NA-CC${suffix.slice(-4)}` }, include: { contests: true } });
    const statuses = [first.status, second.status].sort();
    record(
      'Concurrent creates leave one constituency and one contest',
      statuses[0] === 201 && statuses[1] === 409 && concurrentSeats.length === 1 && concurrentSeats[0].contests.length === 1,
      `statuses=${statuses.join(',')}`,
    );
    const legacy = await openSeat(prisma, {
      data: {
        electionId: election.data.id,
        code: `NA-LG${suffix.slice(-4)}`,
        name: 'Legacy Halqa',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const legacyContest = await prisma.electionContest.create({
      data: { constituencyId: legacy.id, contestTitle: `Kept title ${suffix}` },
    });
    const patched = await axios.patch(`${baseURL}/constituencies/${legacy.id}`, { name: 'Legacy Halqa Updated' }, { headers });
    const reused = await prisma.electionContest.findMany({ where: { constituencyId: legacy.id } });
    record(
      'Saving a constituency reuses its existing contest id and title',
      patched.status === 200 && reused.length === 1 && reused[0].id === legacyContest.id && reused[0].contestTitle === legacyContest.contestTitle,
    );
    const again = await axios.patch(`${baseURL}/constituencies/${legacy.id}`, { district: 'Lahore' }, { headers });
    const still = await prisma.electionContest.count({ where: { constituencyId: legacy.id } });
    record('A second save still reuses that contest', again.status === 200 && still === 1);
    const multi = await openSeat(prisma, {
      data: {
        electionId: election.data.id,
        code: `NA-ML${suffix.slice(-4)}`,
        name: 'Multi Halqa',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const multiIds = [];
    for (const title of ['First existing', 'Second existing']) {
      multiIds.push((await prisma.electionContest.create({ data: { constituencyId: multi.id, contestTitle: `${title} ${suffix}` } })).id);
    }
    await axios.patch(`${baseURL}/constituencies/${multi.id}`, { name: 'Multi Halqa Updated' }, { headers });
    const multiAfter = await prisma.electionContest.findMany({ where: { constituencyId: multi.id }, orderBy: { createdAt: 'asc' } });
    record('An existing pair of contests is not replaced or extended', multiAfter.length === 2 && multiAfter.map((row) => row.id).join() === multiIds.join());
    const otherElection = await axios.post(
      `${baseURL}/elections`,
      { title: `Other Election ${suffix}`, code: `ELX${suffix}`, typeIds: [(await catalogType(prisma, 'Provincial Assembly')).id], date: '2026-11-28', isSynthetic: true },
      { headers },
    );
    const relink = await axios.patch(
      `${baseURL}/constituencies/${legacy.id}`,
      { electionId: otherElection.data.id },
      { headers, validateStatus: () => true },
    );
    const stayed = await prisma.constituency.findUnique({ where: { id: legacy.id } });
    record('The constituency cannot be moved to another election', relink.status === 400 && stayed?.electionId === election.data.id, `status=${relink.status}`);
    const nationalTypeId = (await catalogType(prisma, 'National Assembly')).id;
    const batch = await axios.post(
      `${baseURL}/constituencies/batch`,
      {
        constituencies: [1, 2].map((n) => ({
          electionId: election.data.id,
          code: `NA-B${n}${suffix.slice(-3)}`,
          name: `Batch ${n}`,
          electionTypeId: nationalTypeId,
          province: 'Punjab',
          district: 'Lahore', registeredVoters: 500000,
        })),
      },
      { headers },
    );
    const batchRows = await prisma.constituency.findMany({
      where: { id: { in: batch.data.ids } },
      include: { contests: true, election: true },
    });
    record(
      'A batch links each constituency to one contest',
      batch.status === 201 && batch.data.count === 2 && batchRows.length === 2 && batchRows.every((row) => row.contests.length === 1 && row.contests[0].contestTitle === `${row.election.title} - ${row.code}`),
    );
    const failed = await axios.post(
      `${baseURL}/constituencies/batch`,
      {
        constituencies: [
          { electionId: election.data.id, code: `NA-OK${suffix.slice(-3)}`, name: 'Should roll back', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000 },
          { electionId: election.data.id, code: `PP-BAD${suffix.slice(-3)}`, name: 'Wrong assembly', electionTypeId: (await catalogType(prisma, 'Provincial Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000 },
        ],
      },
      { headers, validateStatus: () => true },
    );
    const leaked = await prisma.constituency.count({ where: { code: { in: [`NA-OK${suffix.slice(-3)}`, `PP-BAD${suffix.slice(-3)}`] } } });
    record('A failed batch creates neither constituency nor contest', failed.status === 400 && leaked === 0, `status=${failed.status} leaked=${leaked}`);
    const party = await axios.post(`${baseURL}/constituencies/batch`, { constituencies: [] }, { headers, validateStatus: () => true });
    record('An empty batch is rejected', party.status === 400, `status=${party.status}`);
    const bare = await openSeat(prisma, {
      data: {
        electionId: election.data.id,
        code: `NA-Z${suffix.slice(-4)}`,
        name: 'Seat without contest',
        electionTypeId: (await catalogType(prisma, 'National Assembly')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
        isSynthetic: true,
      },
    });
    const linked = await axios.patch(`${baseURL}/constituencies/${bare.id}`, { name: 'Seat now has contest' }, { headers });
    const linkedContests = await prisma.electionContest.findMany({ where: { constituencyId: bare.id } });
    record(
      'An existing constituency without a contest receives one on save',
      linked.status === 200 && linkedContests.length === 1 && linkedContests[0].contestTitle === `General Election ${suffix} - NA-Z${suffix.slice(-4)}`,
      linkedContests.map((row) => row.contestTitle).join(', '),
    );
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const adminEmail = `ac_${suffix}@party.pk`;
    const createdParty = await axios.post(
      `${baseURL}/admin/parties`,
      { code: `AC${suffix.slice(-6)}`, name: `Auto Contest ${suffix}`, adminFullName: 'Auto Admin', adminEmail },
      { headers },
    );
    await forceActivateUser(prisma, createdParty.data.partyAdmin.id, 'Password123!Secure');
    const partyHeaders = { Authorization: `Bearer ${await login(baseURL, adminEmail, 'Password123!Secure')}` };
    const visible = await axios.get(`${baseURL}/contests`, { headers: partyHeaders, params: { electionId: election.data.id, limit: 100 } });
    const denied = await axios.post(`${baseURL}/contests`, { constituencyId: bare.id, contestTitle: `Manual ${suffix}` }, { headers: partyHeaders, validateStatus: () => true });
    record(
      'Party Admin can read the automatic contest and cannot create one',
      (visible.data.items || []).some((row: { contestTitle: string }) => row.contestTitle === `General Election ${suffix} - NA-Z${suffix.slice(-4)}`) && denied.status === 403,
      `visible=${visible.status} create=${denied.status}`,
    );
    const afterResults = JSON.stringify(
      await prisma.resultSubmission.findMany({
        where: { pollingStationId: { in: preservedIds } },
        select: { id: true, validBallots: true, isLatestAccepted: true, reportKind: true },
        orderBy: { id: 'asc' },
      }),
    );
    const afterContests = JSON.stringify(
      await prisma.electionContest.findMany({
        where: { id: { in: preservedContests } },
        select: { id: true, contestTitle: true, constituencyId: true },
        orderBy: { id: 'asc' },
      }),
    );
    record('Historical contests and accepted results are unchanged', beforeResults === afterResults && beforeContests === afterContests);
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';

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
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}

async function main() {
  const preserved = await prisma.election.findUnique({
    where: { id: 'bcd50003-ec68-4326-89b5-648eb6e7a878' },
    select: { title: true, status: true },
  });
  const auditBefore = await prisma.auditLog.count();
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3066';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  const createdElectionIds: string[] = [];
  const createdTypeIds: string[] = [];
  try {
    await waitForHealth(baseURL);
    const token = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${token}` };
    const custom = await axios.post(`${baseURL}/election-types`, { name: `Senate ${suffix}` }, { headers, validateStatus: () => true });
    record('Custom election type can be created', custom.status === 201 && custom.data.name === `Senate ${suffix}`, `${custom.status}`);
    if (custom.data?.id) createdTypeIds.push(custom.data.id);
    const national = await catalogType(prisma, 'National Assembly');
    const legacy = await axios.post(
      `${baseURL}/elections`,
      { title: `Legacy ${suffix}`, code: `ELL${suffix}`, type: 'NATIONAL_ASSEMBLY', date: '2026-12-01', isSynthetic: true },
      { headers, validateStatus: () => true },
    );
    record('The old election type enum is rejected', legacy.status === 400, `${legacy.status}`);
    const election = await axios.post(
      `${baseURL}/elections`,
      { title: `Catalog ${suffix}`, code: `ELC${suffix}`, typeIds: [national.id, custom.data.id], date: '2026-12-01', isSynthetic: true },
      { headers, validateStatus: () => true },
    );
    if (election.data?.id) createdElectionIds.push(election.data.id);
    const loaded = election.data?.id
      ? await axios.get(`${baseURL}/elections/${election.data.id}`, { headers, validateStatus: () => true })
      : { data: { types: [] } };
    const names = (loaded.data.types || []).map((row: { name: string }) => row.name).sort();
    record('An election stores every selected catalog type', election.status === 201 && names.join('|') === ['National Assembly', `Senate ${suffix}`].sort().join('|'), names.join('|'));
    const missing = await axios.post(
      `${baseURL}/elections`,
      { title: `No type ${suffix}`, code: `ELN${suffix}`, date: '2026-12-01', isSynthetic: true },
      { headers, validateStatus: () => true },
    );
    record('An election requires at least one type', missing.status === 400, `${missing.status}`);
    const seat = await axios.post(
      `${baseURL}/constituencies`,
      {
        electionId: election.data.id,
        code: `SN-${suffix}`,
        name: 'Senate Halqa',
        electionTypeId: custom.data.id,
        province: 'Punjab',
        district: 'Lahore',
        registeredVoters: 100,
      },
      { headers, validateStatus: () => true },
    );
    const loadedSeat = seat.data?.id
      ? await axios.get(`${baseURL}/constituencies/${seat.data.id}`, { headers, validateStatus: () => true })
      : { data: {} };
    const contest = seat.data?.id
      ? await prisma.electionContest.findFirst({ where: { constituencyId: seat.data.id } })
      : null;
    record('A constituency uses the custom type and still creates one contest', seat.status === 201 && loadedSeat.data.electionType?.name === `Senate ${suffix}` && Boolean(contest), `${seat.status} ${loadedSeat.data.electionType?.name || ''}`);
    const foreign = await axios.post(
      `${baseURL}/constituencies`,
      {
        electionId: election.data.id,
        code: `LG-${suffix}`,
        name: 'Wrong type',
        electionTypeId: (await catalogType(prisma, 'Local Government')).id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
      },
      { headers, validateStatus: () => true },
    );
    record('A constituency cannot use a type the election did not select', foreign.status === 400, `${foreign.status}`);
    let triggerBlocked = false;
    try {
      await prisma.constituency.create({
        data: {
          electionId: election.data.id,
          code: `DB-${suffix}`,
          name: 'Database guard',
          electionTypeId: (await catalogType(prisma, 'Local Government')).id,
          province: 'Punjab',
          district: 'Lahore', registeredVoters: 500000,
        },
      });
    } catch (error) {
      triggerBlocked = error instanceof Error && /not selected/i.test(error.message);
    }
    record('The database rejects an election type that was not selected', triggerBlocked);
    const filtered = await axios.get(`${baseURL}/constituencies`, {
      headers,
      params: { electionType: `Senate ${suffix}`, limit: 20 },
    });
    record('The constituency filter uses the catalog name', (filtered.data.items || []).some((row: { id: string }) => row.id === seat.data.id));
    const contests = await axios.get(`${baseURL}/polling/contests`, { headers });
    const contestRows = Array.isArray(contests.data) ? contests.data : contests.data.items || [];
    const contestRow = contestRows.find((row: { id: string }) => row.id === contest?.id);
    record('Contest lists expose the catalog type', contestRow?.constituency?.electionType?.name === `Senate ${suffix}`, contestRow?.constituency?.electionType?.name || '');
    const station = await axios.post(
      `${baseURL}/polling/contests/${contest!.id}/stations`,
      { stationNumber: `S${suffix}`, name: 'Catalog Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'Road', registeredVoters: 80 },
      { headers, validateStatus: () => true },
    );
    record('A polling station can be added to the custom-type constituency', station.status === 201, `${station.status}`);
    const over = await axios.patch(
      `${baseURL}/constituencies/${seat.data.id}`,
      { registeredVoters: 10 },
      { headers, validateStatus: () => true },
    );
    record('The registered-voter cap still rejects a total below the stations', over.status === 400, `${over.status}`);
    const locked = await axios.patch(
      `${baseURL}/constituencies/${seat.data.id}`,
      { electionTypeId: national.id },
      { headers, validateStatus: () => true },
    );
    record('A constituency with a station cannot change type', locked.status === 409, `${locked.status}`);
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const party = await axios.post(
      `${baseURL}/admin/parties`,
      { code: `P${suffix}`, name: `Catalog Party ${suffix}`, adminFullName: 'Catalog Admin', adminEmail: `catalog_${suffix}@party.pk` },
      { headers, validateStatus: () => true },
    );
    record('Party creation is unchanged', party.status < 300, `${party.status}`);
    const { forceActivateUser } = await import('./helpers/force-activate');
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const adminToken = await login(baseURL, `catalog_${suffix}@party.pk`, 'Password123!Secure');
    const adminHeaders = { Authorization: `Bearer ${adminToken}` };
    const deniedType = await axios.post(`${baseURL}/election-types`, { name: `Blocked ${suffix}` }, { headers: adminHeaders, validateStatus: () => true });
    const overview = await axios.get(`${baseURL}/reports/election-overview`, { headers: adminHeaders, params: { electionId: election.data.id }, validateStatus: () => true });
    const overviewNames = (overview.data.election?.types || []).map((row: { name: string }) => row.name);
    record('Party admin cannot manage election types', deniedType.status === 403, `${deniedType.status}`);
    record('The election overview returns catalog types and no legacy type', overview.status === 200 && overviewNames.includes(`Senate ${suffix}`) && overview.data.election?.type === undefined, `${overview.status}`);
    const removed = await axios.delete(`${baseURL}/elections/${election.data.id}/types`, { headers, validateStatus: () => true });
    record('There is no leftover compatibility route', removed.status === 404, `${removed.status}`);
    const archived = await axios.delete(`${baseURL}/elections/${election.data.id}`, { headers, validateStatus: () => true });
    const kept = await prisma.election.findUnique({ where: { id: election.data.id }, select: { status: true } });
    const seatKept = await prisma.constituency.count({ where: { id: seat.data.id } });
    record('Archiving an election keeps the constituency and its type', archived.status < 300 && kept?.status === 'ARCHIVED' && seatKept === 1, `${archived.status} ${kept?.status}`);
    const disposable = await prisma.election.create({
      data: { title: `Delete ${suffix}`, date: new Date('2026-12-01'), status: 'DRAFT', isSynthetic: true },
    });
    createdElectionIds.push(disposable.id);
    await prisma.electionTypeSelection.create({ data: { electionId: disposable.id, electionTypeId: national.id } });
    const disposableSeat = await prisma.constituency.create({
      data: {
        electionId: disposable.id,
        code: `DL-${suffix}`,
        name: 'Delete Halqa',
        electionTypeId: national.id,
        province: 'Punjab',
        district: 'Lahore', registeredVoters: 500000,
      },
    });
    await prisma.election.delete({ where: { id: disposable.id } });
    const gone = await prisma.constituency.count({ where: { id: disposableSeat.id } });
    record('Deleting an election still removes its constituencies', gone === 0);
    createdElectionIds.splice(createdElectionIds.indexOf(disposable.id), 1);
  } finally {
    await stopServer(child);
    if (createdElectionIds.length) {
      await prisma.election.deleteMany({ where: { id: { in: createdElectionIds } } });
    }
    if (createdTypeIds.length) {
      await prisma.electionTypeCatalog.deleteMany({ where: { id: { in: createdTypeIds }, constituencies: { none: {} }, elections: { none: {} } } });
    }
    const still = await prisma.election.findUnique({
      where: { id: 'bcd50003-ec68-4326-89b5-648eb6e7a878' },
      select: { title: true, status: true },
    });
    const auditAfter = await prisma.auditLog.count();
    record('The existing Test 1 election is unchanged', still?.title === preserved?.title && still?.status === preserved?.status, still?.title || 'missing');
    record('Audit history was not deleted', auditAfter >= auditBefore, `${auditBefore} -> ${auditAfter}`);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

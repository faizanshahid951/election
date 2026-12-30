import { catalogType } from './helpers/catalog';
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
const root = path.join(__dirname, '../..');
const results: { name: string; ok: boolean }[] = [];
function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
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
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }, 2000);
  });
}

async function main() {
  const routing = fs.readFileSync(path.join(root, 'src/app/routing/routing.ts'), 'utf8');
  const superNav = routing.split('SUPER_ADMIN: [')[1].split('PARTY_ADMIN:')[0];
  const labels = [...superNav.matchAll(/label: "([^"]+)"/g)].map((match) => match[1]);
  record(
    'Super Admin sidebar lists Election Types below Elections',
    labels.join('|') === 'Overview|Parties|Elections|Election Types|Constituencies|Polling Stations|Activity Log',
    labels.join(', '),
  );
  const partyNav = routing.split('PARTY_ADMIN: [')[1].split('CANDIDATE:')[0];
  const partyLabels = [...partyNav.matchAll(/label: "([^"]+)"/g)].map((match) => match[1]);
  record(
    'Party Admin sidebar keeps workspace without activity, results, or verification',
    partyLabels.join('|') === 'Overview|Elections|Candidates|Ballot list|Polling Stations',
    partyLabels.join(', '),
  );
  const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const partyRoutes = app.split('path="party-admin"')[1].split('path="candidate"')[0];
  record(
    'Party Admin activity log redirects to the dashboard',
    partyRoutes.includes('path="activity-log" element={<Navigate to="/party-admin/dashboard" replace />}'),
  );
  const superRoutes = app.split('path="super-admin"')[1].split('path="party-admin"')[0];
  record(
    'Removed Super Admin pages redirect instead of rendering',
    superRoutes.includes('path="candidates" element={<Navigate to="/403"') &&
      superRoutes.includes('path="results" element={<Navigate to="/403"') &&
      superRoutes.includes('path="reports" element={<Navigate to="/403"') &&
      superRoutes.includes('path="elections" element={<OpsPage view="Elections"') &&
      superRoutes.includes('path="constituencies" element={<OpsPage view="Constituencies"') &&
      superRoutes.includes('path="stations" element={<OpsPage view="Polling Stations"') &&
      superRoutes.includes('path="activity-log" element={<OpsPage view="Activity Log"'),
  );
  const overview = fs.readFileSync(path.join(root, 'src/features/super-admin/OverviewDashboard.tsx'), 'utf8');
  record('Overview no longer renders result coverage or the seat map', !overview.includes('SeatCommandMap') && !overview.includes('Reporting coverage') && !overview.includes('Org. votes'));
  record(
    'Overview shows four setup cards and unfinished setup counts',
    ['Political Parties', 'Elections', 'Constituencies', 'Polling Stations', 'Draft elections', 'Parties with invited admins', 'Constituencies without stations'].every((label) => overview.includes(label)) &&
      overview.includes('/super-admin/parties') &&
      overview.includes('/super-admin/elections') &&
      overview.includes('/super-admin/constituencies') &&
      overview.includes('/super-admin/stations') &&
      !overview.includes('Recent Activity') &&
      !overview.includes('OverviewScene') &&
      !overview.includes('Create Party') &&
      !overview.includes('System health') &&
      !overview.includes('Recent administration'),
  );

  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3047';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  try {
    await waitForHealth(baseURL);
    const superLogin = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password });
    const headers = { Authorization: `Bearer ${superLogin.data.accessToken}` };
    const overviewData = await axios.get(`${baseURL}/results/command-overview`, { headers });
    record('Overview data includes setup counts', (overviewData.data.kpis || []).some((row: { label: string }) => row.label === 'Elections'));
    const election = await axios.post(`${baseURL}/elections`, { title: `Nav Election ${suffix}`, code: `ELN${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: '2026-11-28', isSynthetic: true }, { headers });
    const seat = await axios.post(`${baseURL}/constituencies`, { electionId: election.data.id, code: `NA-N${suffix}`, name: 'Nav Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000 }, { headers });
    const contest = await prisma.electionContest.findFirst({ where: { constituencyId: seat.data.id } });
    record('A constituency still creates its contest', contest?.contestTitle === `Nav Election ${suffix} - NA-N${suffix}`);
    const station = await axios.post(`${baseURL}/polling/contests/${contest!.id}/stations`, { stationNumber: `N4${suffix}`, name: 'Nav Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'Nav Road', registeredVoters: 10000 }, { headers, validateStatus: () => true });
    const party = await axios.post(`${baseURL}/admin/parties`, { code: `N${suffix}`, name: `Nav ${suffix}`, adminFullName: 'Nav Admin', adminEmail: `nav_${suffix}@party.pk` }, { headers });
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const partyLogin = await axios.post(`${baseURL}/auth/login`, { emailOrPhone: `nav_${suffix}@party.pk`, password: 'Password123!Secure' });
    const denied = await axios.post(`${baseURL}/polling/contests/${contest!.id}/stations`, { stationNumber: `X4${suffix}`, name: 'Denied', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'No', registeredVoters: 10000 }, { headers: { Authorization: `Bearer ${partyLogin.data.accessToken}` }, validateStatus: () => true });
    const parties = await axios.get(`${baseURL}/admin/parties`, { headers });
    const row = (parties.data as { id: string; partyAdmins?: { id: string }[] }[]).find((item) => item.id === party.data.organization.id);
    record('Super Admin can create a station and a Party Admin cannot', station.status === 201 && denied.status === 403, `${station.status}/${denied.status}`);
    record('Party Admin management stays on the party record', row?.partyAdmins?.some((admin) => admin.id === party.data.partyAdmin.id) === true);
    const fresh = await axios.get(`${baseURL}/results/command-overview`, { headers });
    const activity = (fresh.data.activity || []) as { action: string; createdAt: string }[];
    const times = activity.map((item) => new Date(item.createdAt).getTime());
    const blocked = ['PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT', 'COUNTING_COMPLETED', 'EVIDENCE_ATTACHED', 'POLLING_AGENT_ASSIGNED', 'AGENT_ASSIGNED'];
    record(
      'Dashboard activity is the newest setup events',
      activity.length > 0 &&
        activity.length <= 8 &&
        times.every((time, index) => index === 0 || times[index - 1] >= time) &&
        activity.some((item) => item.action === 'ELECTION_CREATED') &&
        activity.some((item) => item.action === 'STATION_CREATED') &&
        activity.every((item) => !blocked.includes(item.action)),
      activity.map((item) => item.action).join(', '),
    );
    const audit = await axios.get(`${baseURL}/audit-logs`, { headers });
    record('The full activity log is still available', audit.status === 200 && Array.isArray(audit.data.rows));
  } finally {
    await stopServer(child);
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

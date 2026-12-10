import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { catalogType } from './helpers/catalog';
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
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3067';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true', PARTY_ADMIN_CREATE_CANDIDATE: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  const createdElectionIds: string[] = [];
  const createdTypeIds: string[] = [];
  const createdOrgIds: string[] = [];
  try {
    await waitForHealth(baseURL);
    const token = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${token}` };
    const national = await catalogType(prisma, 'National Assembly');
    const custom = await axios.post(`${baseURL}/election-types`, { name: `Senate ${suffix}` }, { headers });
    createdTypeIds.push(custom.data.id);
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Candidate Types ${suffix}`,
      code: `ELT${suffix}`,
      typeIds: [national.id, custom.data.id],
      date: '2026-12-01',
      isSynthetic: true,
    }, { headers });
    createdElectionIds.push(election.data.id);
    await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    const nationalSeat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code: `NA-${suffix}`, name: 'National Halqa', electionTypeId: national.id,
      province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers });
    const customSeat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code: `SN-${suffix}`, name: 'Senate Halqa', electionTypeId: custom.data.id,
      province: 'Punjab', district: 'Lahore', registeredVoters: 1000,
    }, { headers });
    const party = await axios.post(`${baseURL}/admin/parties`, {
      code: `C${suffix}`, name: `Candidate Party ${suffix}`, adminFullName: 'Candidate Admin', adminEmail: `ctype_${suffix}@party.pk`,
    }, { headers });
    createdOrgIds.push(party.data.organization.id);
    await forceActivateUser(prisma, party.data.partyAdmin.id, 'Password123!Secure');
    const admin = { Authorization: `Bearer ${await login(baseURL, `ctype_${suffix}@party.pk`, 'Password123!Secure')}` };
    const listed = await axios.get(`${baseURL}/elections`, { headers: admin, params: { search: `Candidate Types ${suffix}`, limit: 20 } });
    const row = (listed.data.items || []).find((item: { id: string }) => item.id === election.data.id);
    const typeNames = (row?.types || []).map((type: { name: string }) => type.name).sort();
    record('The election lists only its selected types', typeNames.join('|') === ['National Assembly', `Senate ${suffix}`].sort().join('|'), typeNames.join('|'));
    const contests = await axios.get(`${baseURL}/contests`, { headers: admin, params: { electionId: election.data.id, limit: 20 } });
    const senateContest = (contests.data.items || []).find((item: { constituency: { id: string } }) => item.constituency.id === customSeat.data.id);
    const nationalContest = (contests.data.items || []).find((item: { constituency: { id: string } }) => item.constituency.id === nationalSeat.data.id);
    record(
      'Constituencies expose their election type',
      senateContest?.constituency?.electionType?.id === custom.data.id && nationalContest?.constituency?.electionType?.id === national.id,
    );
    const mismatched = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Wrong Type ${suffix}`,
      email: `wrong_${suffix}@party.pk`,
      electionId: election.data.id,
      electionTypeId: national.id,
      constituencyId: customSeat.data.id,
      contestId: senateContest.id,
    }, { headers: admin, validateStatus: () => true });
    record('A constituency from another type is rejected', mismatched.status === 400, `${mismatched.status}`);
    const foreign = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Foreign Type ${suffix}`,
      email: `foreign_${suffix}@party.pk`,
      electionId: election.data.id,
      electionTypeId: (await catalogType(prisma, 'Local Government')).id,
      constituencyId: nationalSeat.data.id,
      contestId: nationalContest.id,
    }, { headers: admin, validateStatus: () => true });
    record('An election type that was not selected is rejected', foreign.status === 400, `${foreign.status}`);
    const created = await axios.post(`${baseURL}/party/candidates`, {
      fullName: `Senate Candidate ${suffix}`,
      email: `senate_${suffix}@party.pk`,
      electionId: election.data.id,
      electionTypeId: custom.data.id,
      constituencyId: customSeat.data.id,
      contestId: senateContest.id,
    }, { headers: admin, validateStatus: () => true });
    const profile = created.data?.candidate?.profileId
      ? await prisma.candidateProfile.findUnique({
          where: { id: created.data.candidate.profileId },
          select: { organizationId: true, assignedContest: { select: { constituency: { select: { electionTypeId: true, electionId: true } } } } },
        })
      : null;
    record(
      'A candidate is created for the selected type and constituency',
      created.status < 300 && profile?.organizationId === party.data.organization.id && profile.assignedContest?.constituency.electionTypeId === custom.data.id && profile.assignedContest.constituency.electionId === election.data.id,
      `${created.status}`,
    );
  } finally {
    await stopServer(child);
    if (createdElectionIds.length) await prisma.election.deleteMany({ where: { id: { in: createdElectionIds }, isSynthetic: true } });
    if (createdOrgIds.length) {
      const users = await prisma.user.findMany({ where: { organizationId: { in: createdOrgIds } }, select: { id: true } });
      const userIds = users.map((user) => user.id);
      await prisma.candidateProfile.deleteMany({ where: { organizationId: { in: createdOrgIds } } });
      await prisma.accountSetupToken.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds }, role: { not: 'SUPER_ADMIN' } } });
      await prisma.organization.deleteMany({ where: { id: { in: createdOrgIds } } });
    }
    if (createdTypeIds.length) {
      await prisma.electionTypeCatalog.deleteMany({ where: { id: { in: createdTypeIds }, elections: { none: {} }, constituencies: { none: {} } } });
    }
    await prisma.$disconnect();
  }
  if (results.some((row) => !row.ok)) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

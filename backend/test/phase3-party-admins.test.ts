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
  return axios.post(`${baseURL}/auth/login`, { emailOrPhone: email, password }, { validateStatus: () => true });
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
  const before = (await prisma.user.findMany({ where: { role: 'PARTY_ADMIN' }, select: { id: true }, orderBy: { id: 'asc' } })).map((row) => row.id);
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3046';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port, SUPER_ADMIN_CREATE_PARTY: 'true' },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  const email = `pa3_${suffix}@party.pk`;
  const known = 'Password123!Secure';
  try {
    await waitForHealth(baseURL);
    const superLogin = await login(baseURL, process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password);
    const headers = { Authorization: `Bearer ${superLogin.data.accessToken}` };
    const created = await axios.post(`${baseURL}/admin/parties`, {
      code: `P${suffix}`, name: `Integrated ${suffix}`, adminFullName: 'Integrated Admin', adminEmail: email,
    }, { headers, validateStatus: () => true });
    record('Create party and invite its Party Admin', created.status < 300 && created.data.partyAdmin?.id && created.data.organization?.id, `${created.status}`);
    const orgId = created.data.organization.id as string;
    const adminId = created.data.partyAdmin.id as string;
    const parties = await axios.get(`${baseURL}/admin/parties`, { headers });
    const party = (parties.data as { id: string; partyAdmins?: { id: string; email: string }[] }[]).find((row) => row.id === orgId);
    const listed = await axios.get(`${baseURL}/admin/party-admins`, { headers });
    const account = (listed.data as { id: string; organization?: { id: string } }[]).find((row) => row.id === adminId);
    record('Open the Party Admin from the party record', party?.partyAdmins?.some((row) => row.id === adminId && row.email === email) === true);
    record('Party Admin remains associated with that party', account?.organization?.id === orgId);
    await forceActivateUser(prisma, adminId, known);
    const signedIn = await login(baseURL, email, known);
    record('Existing Party Admin can log in', signedIn.status === 200 && signedIn.data.user?.role === 'PARTY_ADMIN');
    const suspended = await axios.patch(`${baseURL}/admin/parties/${orgId}/status`, { status: 'SUSPENDED' }, { headers });
    const blocked = await login(baseURL, email, known);
    record('A suspended party blocks Party Admin login', suspended.data.organization?.status === 'SUSPENDED' || suspended.status < 300, `${blocked.status}`);
    const blockedOk = blocked.status === 401 || blocked.status === 403;
    record('Suspended login is rejected', blockedOk, `${blocked.status}`);
    await axios.patch(`${baseURL}/admin/parties/${orgId}/status`, { status: 'ACTIVE' }, { headers });
    const restored = await login(baseURL, email, known);
    record('Restoring the party allows login again', restored.status === 200);
    const denied = await axios.post(`${baseURL}/admin/parties`, {
      code: `X${suffix}`, name: 'Denied', adminFullName: 'Nope', adminEmail: `no_${suffix}@party.pk`,
    }, { headers: { Authorization: `Bearer ${restored.data.accessToken}` }, validateStatus: () => true });
    record('A Party Admin cannot create a party or Party Admin', denied.status === 403, `${denied.status}`);
    const after = new Set((await prisma.user.findMany({ where: { role: 'PARTY_ADMIN' }, select: { id: true } })).map((row) => row.id));
    record('Existing Party Admin accounts remain', before.every((id) => after.has(id)));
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

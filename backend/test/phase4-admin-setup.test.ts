import { catalogType } from './helpers/catalog';
import axios from 'axios';
import { spawn, type ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';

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

const preserved = 'd5b8ba4e-d92d-46d6-bee5-7a9f6d480de5';

async function main() {
  const before = JSON.stringify(await prisma.resultSubmission.findUnique({
    where: { id: preserved },
    select: { id: true, validBallots: true, voteEntries: { select: { votesReceived: true }, orderBy: { contestCandidateId: 'asc' } } },
  }));
  const password = process.env.SUPER_ADMIN_PASSWORD;
  if (!password) throw new Error('SUPER_ADMIN_PASSWORD required');
  const port = '3043';
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: port },
    stdio: 'ignore',
  });
  const baseURL = `http://127.0.0.1:${port}`;
  const suffix = Date.now().toString().slice(-6);
  try {
    await waitForHealth(baseURL);
    const token = (await axios.post(`${baseURL}/auth/login`, { emailOrPhone: process.env.SUPER_ADMIN_EMAIL || 'superadmin@electioncommand.internal', password })).data.accessToken as string;
    const headers = { Authorization: `Bearer ${token}` };
    const election = await axios.post(`${baseURL}/elections`, {
      title: `Setup Election ${suffix}`, code: `ELP${suffix}`, typeIds: [(await catalogType(prisma, 'National Assembly')).id], date: '2026-11-28', isSynthetic: true,
    }, { headers });
    const code = `NA-S${suffix}`;
    const seat = await axios.post(`${baseURL}/constituencies`, {
      electionId: election.data.id, code, name: 'Setup Halqa', electionTypeId: (await catalogType(prisma, 'National Assembly')).id, province: 'Punjab', district: 'Lahore', registeredVoters: 500000,
    }, { headers });
    const detail = await axios.get(`${baseURL}/elections/${election.data.id}`, { headers });
    const listed = await axios.get(`${baseURL}/constituencies`, { headers, params: { search: code, limit: 20 } });
    const row = (listed.data.items || []).find((item: { id: string }) => item.id === seat.data.id);
    const expected = `Setup Election ${suffix} - ${code}`;
    record(
      'Election details show the automatic contest',
      detail.data.constituencies?.some((item: { id: string; contests?: { contestTitle: string }[] }) => item.id === seat.data.id && item.contests?.[0]?.contestTitle === expected),
    );
    record(
      'Constituency details show the same contest',
      row?.contests?.length === 1 && row.contests[0].contestTitle === expected && row.election?.title === `Setup Election ${suffix}`,
    );
    const scheduled = await axios.patch(`${baseURL}/elections/${election.data.id}/status`, { status: 'SCHEDULED' }, { headers });
    record('Election status can move from draft to scheduled', scheduled.data.status === 'SCHEDULED');
    const station = await axios.post(`${baseURL}/polling/contests/${row.contests[0].id}/stations`, {
      stationNumber: `P4${suffix}`, name: 'Setup Station', province: 'Punjab', district: 'Lahore', area: 'Block', fullAddress: 'Setup Road', registeredVoters: 10000,
    }, { headers });
    record('Super Admin can create a station on the automatic contest', station.status === 201 && Boolean(station.data.id));
    const manual = await axios.post(`${baseURL}/contests`, { constituencyId: seat.data.id, contestTitle: expected }, { headers, validateStatus: () => true });
    const count = await prisma.electionContest.count({ where: { constituencyId: seat.data.id } });
    record('A duplicate manual contest title is still rejected', manual.status === 409 && count === 1, `status=${manual.status}`);
    const after = JSON.stringify(await prisma.resultSubmission.findUnique({
      where: { id: preserved },
      select: { id: true, validBallots: true, voteEntries: { select: { votesReceived: true }, orderBy: { contestCandidateId: 'asc' } } },
    }));
    record('The PS-001 final result is unchanged', before === after);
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

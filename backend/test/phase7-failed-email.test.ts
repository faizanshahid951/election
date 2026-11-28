import axios from 'axios';
import { spawn } from 'child_process';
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
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

const prisma = new PrismaClient();
const port = '3013';
const baseURL = `http://127.0.0.1:${port}`;

async function waitForHealth(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await axios.get(`${baseURL}/health/ready`, { timeout: 1000 })).status === 200) return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error('flagged server not ready');
}

async function main() {
  const child = spawn(process.execPath, ['dist/src/main.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: port,
      PARTY_ADMIN_CREATE_CANDIDATE: 'true',
      RESEND_API_KEY: 're_invalid_key_for_qa',
    },
    stdio: 'ignore',
  });
  try {
    await waitForHealth();
    const login = await axios.post(`${baseURL}/auth/login`, {
      emailOrPhone: 'qa_a_34899049@party.pk',
      password: 'Password123!Secure',
    });
    const elections = await axios.get(`${baseURL}/auth/registration-elections`);
    const contest = await prisma.electionContest.findFirst({
      where: { constituency: { electionId: elections.data[0].id } },
      include: { constituency: true },
    });
    if (!contest) throw new Error('no contest');
    const email = `failmail_${Date.now()}@example.com`;
    const before = await prisma.user.count({ where: { email } });
    const created = await axios.post(
      `${baseURL}/party/candidates`,
      {
        fullName: 'Fail Mail Candidate',
        email,
        electionId: contest.constituency.electionId,
        contestId: contest.id,
      },
      { headers: { Authorization: `Bearer ${login.data.accessToken}` }, validateStatus: () => true },
    );
    const after = await prisma.user.count({ where: { email } });
    const ok = created.status === 502 && before === 0 && after === 0;
    console.log(JSON.stringify({ status: created.status, before, after, ok, message: created.data?.message }));
    if (!ok) process.exit(1);
  } finally {
    if (child.pid) {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 500));
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

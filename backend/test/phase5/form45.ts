import * as fs from 'fs';
import axios from 'axios';
import { PrismaClient } from '@prisma/client';
import { loadPhase5Env, PHASE5_PASSWORD } from './env';

const { apiBase } = loadPhase5Env();
const prisma = new PrismaClient();
const outDir = process.env.PHASE5_OUT || '/tmp/ec-p5';

async function login(email: string) {
  const res = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: email, password: PHASE5_PASSWORD }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`login ${email} ${res.status}`);
  return res.data.accessToken as string;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const latest = await prisma.resultSubmission.findFirst({
    where: { organization: { code: 'P5A' }, isLatestAccepted: true, reportKind: 'PARTY_REPORTED_CANDIDATE_VOTES' },
    include: { submittingUser: true },
    orderBy: { submissionTime: 'desc' },
  });
  if (!latest) throw new Error('No latest submission');
  const token = await login(latest.submittingUser.email);
  const file = fs.readFileSync('/tmp/ec-p5/form45.jpg');
  const samples = [];
  for (let i = 0; i < 5; i += 1) {
    const form = new FormData();
    form.append('file', new Blob([file], { type: 'image/jpeg' }), 'form45.jpg');
    const before = process.memoryUsage().rss;
    const t0 = process.hrtime.bigint();
    const res = await axios.post(`${apiBase}/agents/results/${latest.id}/evidence`, form, {
      headers: { Authorization: `Bearer ${token}` },
      validateStatus: () => true,
    });
    samples.push({
      status: res.status,
      ms: Number(process.hrtime.bigint() - t0) / 1e6,
      rssDelta: process.memoryUsage().rss - before,
      message: res.data?.message || null,
    });
  }
  const summary = { submissionId: latest.id, samples };
  fs.writeFileSync(`${outDir}/form45.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((error) => {
    console.error(error.response?.data || error.message || error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

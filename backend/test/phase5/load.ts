import * as fs from 'fs';
import axios from 'axios';
import { loadPhase5Env, PHASE5_PASSWORD } from './env';

const { apiBase } = loadPhase5Env();
const outDir = process.env.PHASE5_OUT || '/tmp/ec-p5';
const users = Number(process.env.PHASE5_VUS || 10);
const durationMs = Number(process.env.PHASE5_DURATION_MS || 20000);

type Sample = { ms: number; status: number; ok: boolean; kind: string };

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function login(email: string) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const res = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: email, password: PHASE5_PASSWORD }, { validateStatus: () => true });
    if (res.status === 200) return res.data.accessToken as string;
    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 15000));
      continue;
    }
    throw new Error(`login ${email} ${res.status}`);
  }
  throw new Error(`login ${email} throttled`);
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const adminToken = await login('phase5-admin-a@example.com');
  const party = await axios.get(`${apiBase}/results/party-reported/party`, { headers: { Authorization: `Bearer ${adminToken}` } });
  const contestId = party.data.rows[0].contestId as string;
  const stations = await axios.get(`${apiBase}/results/party-reported/contests/${contestId}/stations`, { headers: { Authorization: `Bearer ${adminToken}` } });
  const stationId = stations.data.stations[0].pollingStationId as string;

  const emails: string[] = ['phase5-admin-a@example.com'];
  for (let i = 2; i <= 40 && emails.length < users; i += 1) emails.push(`phase5-admin-a-${i}@example.com`);
  for (let i = 1; i <= 40 && emails.length < users; i += 1) emails.push(`phase5-cand-a-${i}@example.com`);
  const tokens: string[] = [];
  for (const email of emails.slice(0, users)) tokens.push(await login(email));

  const samples: Sample[] = [];
  const started = Date.now();
  await Promise.all(tokens.map(async (token, index) => {
    const headers = { Authorization: `Bearer ${token}` };
    const candidate = emails[index].includes('-cand-');
    while (Date.now() - started < durationMs) {
      const kind = candidate ? 'candidate-overview' : index % 3 === 0 ? 'station-detail' : 'party-dashboard';
      const url = candidate
        ? `${apiBase}/results/party-reported/candidate/overview`
        : kind === 'station-detail'
          ? `${apiBase}/results/party-reported/contests/${contestId}/stations`
          : `${apiBase}/results/party-reported/party`;
      const t0 = process.hrtime.bigint();
      const res = await axios.get(url, { headers, validateStatus: () => true, timeout: 30000 });
      samples.push({
        ms: Number(process.hrtime.bigint() - t0) / 1e6,
        status: res.status,
        ok: res.status >= 200 && res.status < 400,
        kind,
      });
    }
  }));

  const elapsed = (Date.now() - started) / 1000;
  const latencies = samples.map((row) => row.ms);
  const errors = samples.filter((row) => !row.ok).length;
  const summary = {
    users,
    durationSec: elapsed,
    requests: samples.length,
    rps: samples.length / elapsed,
    avg: latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1),
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    errorRate: samples.length ? errors / samples.length : 0,
    statuses: samples.reduce((acc: Record<string, number>, row) => {
      acc[String(row.status)] = (acc[String(row.status)] || 0) + 1;
      return acc;
    }, {}),
  };
  fs.writeFileSync(`${outDir}/load-${users}.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error.response?.data || error.message || error);
  process.exit(1);
});

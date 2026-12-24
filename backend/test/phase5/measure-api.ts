import * as fs from 'fs';
import axios from 'axios';
import { loadPhase5Env, PHASE5_PASSWORD } from './env';

const { apiBase } = loadPhase5Env();
const outDir = process.env.PHASE5_OUT || '/tmp/ec-p5';

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function timed(label: string, fn: () => Promise<unknown>, samples = 8) {
  const times: number[] = [];
  let last: any;
  let status = 0;
  for (let i = 0; i < samples; i += 1) {
    const start = process.hrtime.bigint();
    const res: any = await fn();
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    times.push(ms);
    last = res.data;
    status = res.status;
  }
  return {
    label,
    status,
    samples,
    avg: times.reduce((a, b) => a + b, 0) / times.length,
    p50: percentile(times, 50),
    p95: percentile(times, 95),
    p99: percentile(times, 99),
    min: Math.min(...times),
    max: Math.max(...times),
    bytes: Buffer.byteLength(JSON.stringify(last || {})),
  };
}

async function login(email: string) {
  const res = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: email, password: PHASE5_PASSWORD }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`login ${email} ${res.status}`);
  return res.data.accessToken as string;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const admin = await login('phase5-admin-a@example.com');
  const candidate = await login('phase5-cand-a-1@example.com');
  const adminHeaders = { Authorization: `Bearer ${admin}` };
  const candHeaders = { Authorization: `Bearer ${candidate}` };
  const party = await axios.get(`${apiBase}/results/party-reported/party`, { headers: adminHeaders });
  const contestId = party.data.rows[0].contestId as string;
  const stations = await axios.get(`${apiBase}/results/party-reported/contests/${contestId}/stations`, { headers: adminHeaders });
  const stationId = stations.data.stations[0].pollingStationId as string;

  const results = [];
  results.push(await timed('party-admin party dashboard', () => axios.get(`${apiBase}/results/party-reported/party`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin comparison constituencies', () => axios.get(`${apiBase}/results/comparison/constituencies`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin command overview', () => axios.get(`${apiBase}/results/command-overview`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin contest stations', () => axios.get(`${apiBase}/results/party-reported/contests/${contestId}/stations`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin comparison stations', () => axios.get(`${apiBase}/results/comparison/contests/${contestId}/stations`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin station detail', () => axios.get(`${apiBase}/results/comparison/contests/${contestId}/stations/${stationId}`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('candidate overview', () => axios.get(`${apiBase}/results/party-reported/candidate/overview`, { headers: candHeaders, validateStatus: () => true })));
  results.push(await timed('candidate contest stations', () => axios.get(`${apiBase}/results/party-reported/contests/${contestId}/stations`, { headers: candHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin election overview report', () => axios.get(`${apiBase}/reports/election-overview`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin contests page', () => axios.get(`${apiBase}/contests?limit=100&page=1`, { headers: adminHeaders, validateStatus: () => true })));
  results.push(await timed('party-admin contests page 2', () => axios.get(`${apiBase}/contests?limit=20&page=2`, { headers: adminHeaders, validateStatus: () => true })));

  const foreign = await axios.get(`${apiBase}/results/party-reported/contests/${contestId}/stations`, {
    headers: { Authorization: `Bearer ${await login('phase5-admin-b@example.com')}` },
    validateStatus: () => true,
  });

  const payload = {
    apiBase,
    contestId,
    stationId,
    isolationStatus: foreign.status,
    results,
  };
  fs.writeFileSync(`${outDir}/api-baseline.json`, JSON.stringify(payload, null, 2));
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((error) => {
  console.error(error.response?.data || error.message || error);
  process.exit(1);
});

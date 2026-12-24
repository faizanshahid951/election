import * as fs from 'fs';
import axios from 'axios';
import { io, Socket } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';
import { loadPhase5Env, PHASE5_PASSWORD } from './env';

const { apiBase } = loadPhase5Env();
const prisma = new PrismaClient();
const outDir = process.env.PHASE5_OUT || '/tmp/ec-p5';
const connections = Number(process.env.PHASE5_SOCKETS || 50);

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function login(email: string) {
  const res = await axios.post(`${apiBase}/auth/login`, { emailOrPhone: email, password: PHASE5_PASSWORD }, { validateStatus: () => true });
  if (res.status !== 200) throw new Error(`login ${email} ${res.status}`);
  return res.data.accessToken as string;
}

function connect(token: string) {
  return io(apiBase, { auth: { token }, transports: ['websocket'], reconnection: false });
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const adminToken = await login('phase5-admin-a@example.com');
  const otherToken = await login('phase5-admin-b@example.com');
  const party = await axios.get(`${apiBase}/results/party-reported/party`, { headers: { Authorization: `Bearer ${adminToken}` } });
  const contestId = party.data.rows[0].contestId as string;

  const beforeMem = process.memoryUsage().rss;
  const sockets: Socket[] = [];
  const connectLatencies: number[] = [];
  for (let i = 0; i < connections; i += 1) {
    const t0 = Date.now();
    const socket = connect(adminToken);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', () => resolve());
      socket.on('connect_error', reject);
    });
    socket.emit('subscribe', { contestId });
    await new Promise<void>((resolve) => socket.once('subscription.ready', () => resolve()));
    connectLatencies.push(Date.now() - t0);
    sockets.push(socket);
  }

  const foreign = connect(otherToken);
  await new Promise<void>((resolve, reject) => {
    foreign.on('connect', () => resolve());
    foreign.on('connect_error', reject);
  });
  const denied = await new Promise<string>((resolve) => {
    foreign.emit('subscribe', { contestId });
    foreign.once('subscription.denied', () => resolve('denied'));
    foreign.once('subscription.ready', () => resolve('ready'));
    setTimeout(() => resolve('timeout'), 3000);
  });

  const assignment = await prisma.pollingAgentAssignment.findFirst({
    where: { contestId, organization: { code: 'P5A' } },
    include: { user: true, contest: { include: { candidates: true } } },
  });
  if (!assignment) throw new Error('No assignment');
  const agentToken = await login(assignment.user.email);
  const eventLatencies: number[] = [];
  const received = sockets.map((socket) => new Promise<number>((resolve) => {
    const t0 = Date.now();
    socket.once('result.accepted', () => resolve(Date.now() - t0));
    socket.once('dashboard.refresh_required', () => resolve(Date.now() - t0));
    setTimeout(() => resolve(-1), 5000);
  }));
  const submitAt = Date.now();
  const submit = await axios.post(`${apiBase}/agents/results/candidate-votes/additions`, {
    assignmentId: assignment.id,
    additions: assignment.contest.candidates.map((row, i) => ({ contestantId: row.id, votesAdded: 2 + i })),
    idempotencyKey: `phase5-ws-${Date.now()}`,
  }, { headers: { Authorization: `Bearer ${agentToken}` }, validateStatus: () => true });
  const deliveries = await Promise.all(received);
  const delivered = deliveries.filter((ms) => ms >= 0);

  sockets.forEach((socket) => socket.emit('subscribe', { contestId }));
  const reconnect = connect(adminToken);
  await new Promise<void>((resolve, reject) => {
    reconnect.on('connect', () => resolve());
    reconnect.on('connect_error', reject);
  });
  reconnect.emit('subscribe', { contestId });
  const reconnected = await new Promise<boolean>((resolve) => {
    reconnect.once('subscription.ready', () => resolve(true));
    setTimeout(() => resolve(false), 3000);
  });

  sockets.forEach((socket) => socket.close());
  foreign.close();
  reconnect.close();
  await new Promise((resolve) => setTimeout(resolve, 500));

  const summary = {
    connections,
    submitStatus: submit.status,
    isolation: denied,
    connectMs: { p50: percentile(connectLatencies, 50), p95: percentile(connectLatencies, 95) },
    deliveryMs: {
      count: delivered.length,
      missed: deliveries.length - delivered.length,
      p50: percentile(delivered, 50),
      p95: percentile(delivered, 95),
      p99: percentile(delivered, 99),
      submitToLastMs: Date.now() - submitAt,
    },
    reconnect: reconnected,
    clientRssDelta: process.memoryUsage().rss - beforeMem,
  };
  fs.writeFileSync(`${outDir}/sockets.json`, JSON.stringify(summary, null, 2));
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

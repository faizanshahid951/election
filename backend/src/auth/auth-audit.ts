import { createHash, randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const SECRET_KEY = /password|secret|token|hash|setupurl|authorization|cookie/i;
const ROLES = new Set(['SUPER_ADMIN', 'PARTY_ADMIN', 'CANDIDATE', 'POLLING_AGENT']);
const IDENTIFIER_WINDOW_MS = 10 * 60 * 1000;
const IDENTIFIER_LIMIT = 5;
const IP_LIMIT = 40;
const GLOBAL_LIMIT = 300;
const GLOBAL_WINDOW_MS = 60 * 1000;

const hits = new Map<string, number[]>();
let globalWindow = 0;
let globalCount = 0;

export function clearFailedLoginAuditLimits() {
  hits.clear();
  globalWindow = 0;
  globalCount = 0;
}

function recent(key: string, now: number) {
  const kept = (hits.get(key) || []).filter((time) => now - time < IDENTIFIER_WINDOW_MS);
  hits.set(key, kept);
  return kept;
}

export function allowFailedLoginAudit(ip: string, rateKey: string) {
  const now = Date.now();
  if (now - globalWindow > GLOBAL_WINDOW_MS) {
    globalWindow = now;
    globalCount = 0;
  }
  if (globalCount >= GLOBAL_LIMIT) return false;
  const identifierKey = `id:${createHash('sha256').update(rateKey.toLowerCase()).digest('hex').slice(0, 16)}`;
  const ipKey = `ip:${(ip || 'unknown').slice(0, 64)}`;
  const identifierHits = recent(identifierKey, now);
  const ipHits = recent(ipKey, now);
  if (identifierHits.length >= IDENTIFIER_LIMIT || ipHits.length >= IP_LIMIT) return false;
  identifierHits.push(now);
  ipHits.push(now);
  globalCount += 1;
  if (hits.size > 5000) {
    const oldest = hits.keys().next().value;
    if (oldest) hits.delete(oldest);
  }
  return true;
}

function cleanValue(value: unknown, depth: number): Prisma.InputJsonValue | undefined {
  if (depth > 3) return undefined;
  if (typeof value === 'string') return value.slice(0, 200);
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, Prisma.InputJsonValue> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) continue;
    const cleaned = cleanValue(inner, depth + 1);
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return out;
}

export async function writeAuthAudit(
  prisma: PrismaService,
  event: {
    action: 'SIGNED_IN' | 'SIGN_IN_FAILED' | 'SIGNED_OUT' | 'AUDIT_LOG_EXPORTED';
    userId?: string | null;
    organizationId?: string | null;
    role?: string | null;
    actorName?: string | null;
    outcome: string;
    ip?: string | null;
    userAgent?: string | null;
    rateKey?: string | null;
    extra?: Record<string, unknown>;
  },
) {
  if (event.action === 'SIGN_IN_FAILED' && !allowFailedLoginAudit(event.ip || '', event.rateKey || event.actorName || 'unknown')) {
    return false;
  }
  const actorName = event.actorName?.trim().replace(/[\u0000-\u001f]/g, '').slice(0, 120) || null;
  const metadata: Record<string, Prisma.InputJsonValue> = { outcome: event.outcome.slice(0, 40) };
  if (event.role && ROLES.has(event.role)) metadata.actorRole = event.role;
  if (actorName) metadata.actorName = actorName;
  const extra = cleanValue(event.extra, 0);
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) Object.assign(metadata, extra);
  await prisma.auditLog.create({
    data: {
      userId: event.userId || null,
      organizationId: event.organizationId || null,
      action: event.action,
      entityType: event.userId ? 'User' : 'Authentication',
      entityId: event.userId || randomUUID(),
      metadata,
      ipAddress: event.ip?.trim().slice(0, 64) || null,
      userAgent: event.userAgent?.trim().slice(0, 300) || null,
    },
  });
  return true;
}


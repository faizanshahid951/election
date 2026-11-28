import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';

export async function allocateUsername(
  tx: Prisma.TransactionClient | { user: { findFirst: Prisma.TransactionClient['user']['findFirst'] } },
  fullName: string,
  fallback = 'user',
) {
  const base =
    fullName
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.|\.$/g, '')
      .slice(0, 40) || fallback;
  for (let i = 0; i < 80; i++) {
    const username = i === 0 ? base : `${base}.${i + 1}`;
    const taken = await tx.user.findFirst({ where: { username } });
    if (!taken) return username;
  }
  return `${base}.${crypto.randomBytes(4).toString('hex')}`;
}

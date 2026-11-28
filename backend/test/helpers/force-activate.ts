import * as argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';

export async function forceActivateUser(prisma: PrismaClient, userId: string, password: string) {
  const passwordHash = await argon2.hash(password);
  await prisma.temporaryCredential.updateMany({
    where: { userId, replacedAt: null, invalidatedAt: null },
    data: { invalidatedAt: new Date(), replacedAt: new Date(), challengeSid: null },
  });
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash, status: 'ACTIVE', refreshTokenHash: null },
  });
}

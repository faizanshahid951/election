export const ABSOLUTE_SESSION_MS = 12 * 60 * 60 * 1000;
export const IDLE_SESSION_MS = 60 * 60 * 1000;
export const ACTIVITY_WRITE_MS = 60 * 1000;

export type SessionDeadlines = {
  idleExpiresAt: string;
  absoluteExpiresAt: string;
};

type SessionUser = {
  id: string;
  refreshTokenHash?: string | null;
  sessionStartedAt?: Date | null;
  lastUserActivityAt?: Date | null;
};

export function sessionDeadlines(user: {
  sessionStartedAt?: Date | null;
  lastUserActivityAt?: Date | null;
}): SessionDeadlines | null {
  if (!user.sessionStartedAt || !user.lastUserActivityAt) return null;
  return {
    idleExpiresAt: new Date(user.lastUserActivityAt.getTime() + IDLE_SESSION_MS).toISOString(),
    absoluteExpiresAt: new Date(user.sessionStartedAt.getTime() + ABSOLUTE_SESSION_MS).toISOString(),
  };
}

export function sessionLimit(user: {
  sessionStartedAt?: Date | null;
  lastUserActivityAt?: Date | null;
}): 'ok' | 'absolute' | 'idle' | 'missing' {
  if (!user.sessionStartedAt || !user.lastUserActivityAt) return 'missing';
  const now = Date.now();
  if (now >= user.sessionStartedAt.getTime() + ABSOLUTE_SESSION_MS) return 'absolute';
  if (now >= user.lastUserActivityAt.getTime() + IDLE_SESSION_MS) return 'idle';
  return 'ok';
}

const clearedSession = {
  refreshTokenHash: null,
  previousRefreshTokenHash: null,
  refreshRotatedAt: null,
};

export async function endSessionIfLimited(
  prisma: { user: { updateMany: (args: {
    where: { id: string; refreshTokenHash: string };
    data: typeof clearedSession;
  }) => Promise<{ count: number }> } },
  user: SessionUser,
) {
  if (sessionLimit(user) === 'ok') return false;
  if (user.refreshTokenHash) {
    await prisma.user.updateMany({
      where: { id: user.id, refreshTokenHash: user.refreshTokenHash },
      data: clearedSession,
    });
  }
  return true;
}

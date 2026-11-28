CREATE TABLE IF NOT EXISTS "TemporaryCredential" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "replacedAt" TIMESTAMP(3),
    "invalidatedAt" TIMESTAMP(3),
    "challengeSid" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TemporaryCredential_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TemporaryCredential_challengeSid_key" ON "TemporaryCredential"("challengeSid");
CREATE INDEX IF NOT EXISTS "TemporaryCredential_userId_replacedAt_invalidatedAt_idx" ON "TemporaryCredential"("userId", "replacedAt", "invalidatedAt");

ALTER TABLE "TemporaryCredential"
  ADD CONSTRAINT "TemporaryCredential_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

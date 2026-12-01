ALTER TABLE "User" ADD COLUMN "previousRefreshTokenHash" TEXT;
ALTER TABLE "User" ADD COLUMN "refreshRotatedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "sessionStartedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "lastUserActivityAt" TIMESTAMP(3);

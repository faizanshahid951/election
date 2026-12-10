CREATE TABLE "ImportPreview" (
    "id" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceName" TEXT NOT NULL,
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportPreview_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ImportPreview_userId_module_createdAt_idx" ON "ImportPreview"("userId", "module", "createdAt");

ALTER TABLE "ImportPreview" ADD CONSTRAINT "ImportPreview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

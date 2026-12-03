CREATE TABLE "RequestRateLimit" (
    "key" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL,
    CONSTRAINT "RequestRateLimit_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "RequestRateLimit_attempts_check" CHECK ("attempts" >= 0)
);

CREATE INDEX "RequestRateLimit_expiresAt_idx" ON "RequestRateLimit"("expiresAt");

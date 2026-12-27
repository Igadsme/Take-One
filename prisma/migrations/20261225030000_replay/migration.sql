-- CreateTable
CREATE TABLE "RefreshReplay" (
    "digest" TEXT NOT NULL,
    "sessionId" UUID NOT NULL,
    "consumedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshReplay_pkey" PRIMARY KEY ("digest")
);

-- CreateIndex
CREATE INDEX "RefreshReplay_sessionId_idx" ON "RefreshReplay"("sessionId");

-- AddForeignKey
ALTER TABLE "RefreshReplay" ADD CONSTRAINT "RefreshReplay_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;


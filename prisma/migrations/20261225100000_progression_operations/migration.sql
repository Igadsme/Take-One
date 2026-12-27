ALTER TABLE "Notification" ADD COLUMN "dedupeKey" TEXT;
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId","readAt");
ALTER TABLE "Job" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "Job_state_updatedAt_idx" ON "Job"("state","updatedAt");
CREATE INDEX "AuditEvent_createdAt_id_idx" ON "AuditEvent"("createdAt","id");
CREATE INDEX "Media_purpose_createdAt_idx" ON "Media"("purpose","createdAt");
CREATE TABLE "Memory"(
 id UUID NOT NULL PRIMARY KEY,
 "userId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "activityId" UUID NOT NULL REFERENCES "Activity"(id) ON DELETE CASCADE,
 note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 2000),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "Memory_userId_activityId_key" ON "Memory"("userId","activityId");
CREATE INDEX "Memory_userId_createdAt_idx" ON "Memory"("userId","createdAt");

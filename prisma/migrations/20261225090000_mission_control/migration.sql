ALTER TABLE "Activity" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "completedAt" TIMESTAMP(3);
ALTER TABLE "Activity" ADD CONSTRAINT activity_revision_positive CHECK ("revision">0);
ALTER TABLE "Poll" ADD COLUMN "closedAt" TIMESTAMP(3);
CREATE INDEX "Poll_activityId_idx" ON "Poll"("activityId");
CREATE INDEX "ActivityTask_activityId_idx" ON "ActivityTask"("activityId");
CREATE INDEX "ActivityTask_assigneeId_idx" ON "ActivityTask"("assigneeId");
-- Preserve legacy completion timestamps as unknown rather than inventing a date.
-- Populate reminders for already-active future missions, only for a still-future reminder.
INSERT INTO "Job" (id,kind,payload,"runAt","dedupeKey")
SELECT gen_random_uuid(),'MISSION_REMINDER',jsonb_build_object('activityId',a.id,'revision',a.revision,'minutes',o.minutes),
 a."scheduledAt"-make_interval(mins=>o.minutes),'mission-reminder:'||a.id||':'||a.revision||':'||o.minutes
FROM "Activity" a CROSS JOIN (VALUES (1440),(60)) o(minutes)
WHERE a.mode='MISSION' AND a.status='ACTIVE' AND a."expiresAt">now() AND a."scheduledAt"-make_interval(mins=>o.minutes)>now()
ON CONFLICT ("dedupeKey") DO NOTHING;

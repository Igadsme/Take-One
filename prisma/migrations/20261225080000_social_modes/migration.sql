ALTER TABLE "Activity" ADD COLUMN "sourceDuoId" UUID, ADD COLUMN "targetDuoId" UUID, ADD COLUMN "pairKey" TEXT;
ALTER TABLE "ActivityMember" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'PARTICIPANT';
-- Legacy invitations did not capture the new roles or duo consent. Do not grandfather live requests.
UPDATE "Activity" SET status='CANCELLED' WHERE mode<>'MISSION' AND status IN ('PENDING','ACTIVE');
UPDATE "ActivityMember" am SET role='ORGANIZER' FROM "Activity" a WHERE a.id=am."activityId" AND a."ownerId"=am."userId";
CREATE INDEX "Activity_pairKey_createdAt_idx" ON "Activity"("pairKey","createdAt");
CREATE INDEX "Activity_sourceDuoId_status_idx" ON "Activity"("sourceDuoId","status");
CREATE INDEX "Activity_targetDuoId_status_idx" ON "Activity"("targetDuoId","status");
CREATE UNIQUE INDEX activity_live_emergency_pair ON "Activity"("pairKey") WHERE mode='EMERGENCY_TWO_MAN' AND status IN ('PENDING','ACTIVE') AND "pairKey" IS NOT NULL;
ALTER TABLE "ActivityMember" ADD CONSTRAINT activity_role_valid CHECK (role IN ('ORGANIZER','PARTICIPANT','WINGMAN','GUEST','SOURCE_PARTNER','TARGET_PARTNER'));
ALTER TABLE "Activity" ADD CONSTRAINT activity_duo_pair_valid CHECK (("sourceDuoId" IS NULL AND "targetDuoId" IS NULL AND "pairKey" IS NULL) OR (mode='EMERGENCY_TWO_MAN' AND "sourceDuoId" IS NOT NULL AND "targetDuoId" IS NOT NULL AND "sourceDuoId"<>"targetDuoId" AND "pairKey" IS NOT NULL));

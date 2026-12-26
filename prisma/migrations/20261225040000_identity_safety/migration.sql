-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "resolution" TEXT,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "subjectId" UUID,
ADD COLUMN     "subjectKind" TEXT NOT NULL DEFAULT 'USER';

-- AlterTable
ALTER TABLE "Media" ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'CHAT';

-- CreateTable
CREATE TABLE "IdentityThrottle" (
    "key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdentityThrottle_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "IdentityThrottle_expiresAt_idx" ON "IdentityThrottle"("expiresAt");


-- Backfill old profile photos and preserve the single-purpose media invariant.
UPDATE "Media" m SET "purpose"='PROFILE' WHERE EXISTS (SELECT 1 FROM "UserProfile" p WHERE p."photoKey"=m."key" AND p."userId"=m."ownerId");
ALTER TABLE "Media" ADD CONSTRAINT "Media_valid_purpose" CHECK ("purpose" IN ('PROFILE','CHAT'));
ALTER TABLE "Report" ADD CONSTRAINT "Report_subject_valid" CHECK (("subjectKind"='USER' AND "subjectId" IS NULL) OR ("subjectKind" IN ('MESSAGE','MEDIA') AND "subjectId" IS NOT NULL));
CREATE UNIQUE INDEX "Report_one_open_per_subject" ON "Report" ("reporterId","targetId","subjectKind",COALESCE("subjectId",'00000000-0000-0000-0000-000000000000'::uuid)) WHERE "status"='OPEN';

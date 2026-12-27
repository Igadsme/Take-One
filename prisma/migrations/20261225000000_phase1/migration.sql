-- DropIndex
DROP INDEX "MatchProposal_duoAId_duoBId_status_key";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "activeDuoId" UUID,
ADD COLUMN     "role" TEXT NOT NULL DEFAULT 'USER';

-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "photoKey" TEXT;

-- AlterTable
ALTER TABLE "Duo" ADD COLUMN     "availableFrom" TIMESTAMP(3),
ADD COLUMN     "availableUntil" TIMESTAMP(3),
ADD COLUMN     "interests" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "inviteExpiresAt" TIMESTAMP(3),
ADD COLUMN     "pairKey" TEXT,
ADD COLUMN     "regionCode" TEXT;

-- AlterTable
ALTER TABLE "DuoMember" ADD COLUMN     "availableFrom" TIMESTAMP(3),
ADD COLUMN     "availableUntil" TIMESTAMP(3),
ADD COLUMN     "regionCode" TEXT;

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "endedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Block" (
    "blockerId" UUID NOT NULL,
    "blockedId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Block_pkey" PRIMARY KEY ("blockerId","blockedId")
);

-- CreateTable
CREATE TABLE "AccountToken" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "AccountToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "directKey" TEXT,
    "matchId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationMember" (
    "conversationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "readAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "ConversationMember_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "clientId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Activity" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "mode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "scheduledAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "place" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityMember" (
    "activityId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "response" TEXT NOT NULL DEFAULT 'PENDING',
    "feedback" TEXT,

    CONSTRAINT "ActivityMember_pkey" PRIMARY KEY ("activityId","userId")
);

-- CreateTable
CREATE TABLE "Poll" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "question" TEXT NOT NULL,
    "options" TEXT[],

    CONSTRAINT "Poll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollVote" (
    "pollId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "choice" INTEGER NOT NULL,

    CONSTRAINT "PollVote_pkey" PRIMARY KEY ("pollId","userId")
);

-- CreateTable
CREATE TABLE "ActivityTask" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "assigneeId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ActivityTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "reporterId" UUID NOT NULL,
    "targetId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "targetId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Job" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "dedupeKey" TEXT,

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Block_blockedId_idx" ON "Block"("blockedId");

-- CreateIndex
CREATE UNIQUE INDEX "AccountToken_digest_key" ON "AccountToken"("digest");

-- CreateIndex
CREATE INDEX "AccountToken_userId_purpose_idx" ON "AccountToken"("userId", "purpose");

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_directKey_key" ON "Conversation"("directKey");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_matchId_key" ON "Conversation"("matchId");

-- CreateIndex
CREATE INDEX "ConversationMember_userId_idx" ON "ConversationMember"("userId");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_id_idx" ON "Message"("conversationId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_senderId_clientId_key" ON "Message"("conversationId", "senderId", "clientId");

-- CreateIndex
CREATE INDEX "Activity_status_expiresAt_idx" ON "Activity"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "ActivityMember_userId_idx" ON "ActivityMember"("userId");

-- CreateIndex
CREATE INDEX "Report_status_createdAt_idx" ON "Report"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Job_dedupeKey_key" ON "Job"("dedupeKey");

-- CreateIndex
CREATE INDEX "Job_state_runAt_idx" ON "Job"("state", "runAt");

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Block" ADD CONSTRAINT "Block_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountToken" ADD CONSTRAINT "AccountToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityMember" ADD CONSTRAINT "ActivityMember_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityMember" ADD CONSTRAINT "ActivityMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Poll" ADD CONSTRAINT "Poll_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollVote" ADD CONSTRAINT "PollVote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "Poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityTask" ADD CONSTRAINT "ActivityTask_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Canonical unordered pairs and live proposal/duo uniqueness. Existing invalid or duplicate
-- rows deliberately fail the migration instead of silently deleting user data.
CREATE UNIQUE INDEX "Friendship_unordered_pair_key" ON "Friendship" (LEAST("senderId","receiverId"), GREATEST("senderId","receiverId"));
UPDATE "Duo" d SET "pairKey" = x.pair
FROM (SELECT "duoId", string_agg("userId"::text, ':' ORDER BY "userId"::text) AS pair FROM "DuoMember" GROUP BY "duoId" HAVING count(*)=2) x
WHERE d."id"=x."duoId";
UPDATE "Duo" SET "inviteExpiresAt" = "createdAt" + interval '7 days' WHERE "status"='PENDING' AND "inviteExpiresAt" IS NULL;
CREATE UNIQUE INDEX "Duo_active_pair_key" ON "Duo" ("pairKey") WHERE "status" IN ('PENDING','ACTIVE');
CREATE UNIQUE INDEX "MatchProposal_live_pair_key" ON "MatchProposal" (LEAST("duoAId","duoBId"),GREATEST("duoAId","duoBId")) WHERE "status" IN ('PENDING','VOTING');
ALTER TABLE "Duo" ADD CONSTRAINT "duo_pair_required" CHECK ("status"='DISSOLVED' OR "pairKey" IS NOT NULL);
ALTER TABLE "Block" ADD CONSTRAINT "block_no_self" CHECK ("blockerId" <> "blockedId");
ALTER TABLE "DuoMember" ADD CONSTRAINT "valid_availability" CHECK (("availableFrom" IS NULL AND "availableUntil" IS NULL) OR ("availableFrom" IS NOT NULL AND "availableUntil" IS NOT NULL AND "availableFrom" < "availableUntil"));
ALTER TABLE "User" ADD CONSTRAINT "valid_role" CHECK ("role" IN ('USER','ADMIN'));
ALTER TABLE "UserProfile" ADD CONSTRAINT "valid_radius" CHECK ("radiusKm" BETWEEN 1 AND 250);
ALTER TABLE "UserProfile" ADD CONSTRAINT "valid_visibility" CHECK ("visibility" IN ('friends_and_discovery','friends','private'));

CREATE FUNCTION take_one_validate_duo(duo_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE duo_state "DuoStatus"; canonical text; stored text; member_count integer; accepted_count integer;
BEGIN
  SELECT "status","pairKey" INTO duo_state,stored FROM "Duo" WHERE "id"=duo_id;
  IF duo_state IS NULL OR duo_state='DISSOLVED' THEN RETURN; END IF;
  SELECT count(*),count("acceptedAt"),string_agg("userId"::text,':' ORDER BY "userId"::text) INTO member_count,accepted_count,canonical FROM "DuoMember" WHERE "duoId"=duo_id;
  IF member_count<>2 OR stored IS DISTINCT FROM canonical OR (duo_state='ACTIVE' AND accepted_count<>2) OR (duo_state='PENDING' AND accepted_count<>1) THEN
    RAISE EXCEPTION 'Invalid duo membership' USING ERRCODE='23514';
  END IF;
END $$;
CREATE FUNCTION take_one_duo_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='Duo' THEN PERFORM take_one_validate_duo(NEW."id");
  ELSE
    IF TG_OP<>'INSERT' THEN PERFORM take_one_validate_duo(OLD."duoId"); END IF;
    IF TG_OP<>'DELETE' THEN PERFORM take_one_validate_duo(NEW."duoId"); END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER duo_membership_check AFTER INSERT OR UPDATE ON "Duo" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_duo_check();
CREATE CONSTRAINT TRIGGER duo_member_check AFTER INSERT OR UPDATE OR DELETE ON "DuoMember" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_duo_check();
DO $$ DECLARE row record; BEGIN FOR row IN SELECT "id" FROM "Duo" LOOP PERFORM take_one_validate_duo(row."id"); END LOOP; END $$;

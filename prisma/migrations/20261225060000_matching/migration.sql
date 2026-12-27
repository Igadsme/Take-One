BEGIN;
-- Canonicalize legacy order and backfill closure timestamps without deleting history.
UPDATE "MatchProposal" SET "duoAId"=LEAST("duoAId","duoBId"),"duoBId"=GREATEST("duoAId","duoBId") WHERE "duoAId">"duoBId";
UPDATE "MatchProposal" SET "finalizedAt"=CASE WHEN "status"='EXPIRED' THEN GREATEST("createdAt","expiresAt") ELSE "createdAt" END
 WHERE "status" NOT IN ('PENDING','VOTING') AND "finalizedAt" IS NULL;
UPDATE "MatchProposal" SET "finalizedAt"=NULL WHERE "status" IN ('PENDING','VOTING');
ALTER TABLE "MatchProposal" ADD CONSTRAINT match_canonical_pair CHECK ("duoAId"<"duoBId");
ALTER TABLE "MatchProposal" ADD CONSTRAINT match_terminal_timestamp CHECK (
 ("status" IN ('PENDING','VOTING') AND "finalizedAt" IS NULL)
 OR ("status" NOT IN ('PENDING','VOTING') AND "finalizedAt" IS NOT NULL));
CREATE INDEX "MatchProposal_duoAId_duoBId_status_finalizedAt_idx" ON "MatchProposal"("duoAId","duoBId","status","finalizedAt");
ALTER TABLE "Match" ADD COLUMN "pairKey" TEXT;
UPDATE "Match" m SET "pairKey"=p."duoAId"::text||':'||p."duoBId"::text FROM "MatchProposal" p WHERE p."id"=m."proposalId";
ALTER TABLE "Match" ALTER COLUMN "pairKey" SET NOT NULL;
CREATE UNIQUE INDEX "Match_active_pair_key" ON "Match"("pairKey") WHERE "endedAt" IS NULL;
CREATE INDEX "MatchProposal_createdAt_id_idx" ON "MatchProposal"("createdAt","id");
CREATE INDEX "DuoMember_regionCode_availableUntil_idx" ON "DuoMember"("regionCode","availableUntil");
CREATE INDEX "DuoMember_cellLat_availableUntil_idx" ON "DuoMember"("cellLat","availableUntil");

CREATE TABLE "MatchParticipant" (
 "proposalId" UUID NOT NULL REFERENCES "MatchProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT "MatchParticipant_pkey" PRIMARY KEY ("proposalId","userId")
);
CREATE INDEX "MatchParticipant_userId_proposalId_idx" ON "MatchParticipant"("userId","proposalId");
INSERT INTO "MatchParticipant" ("proposalId","userId")
 SELECT DISTINCT p."id",m."userId" FROM "MatchProposal" p JOIN "DuoMember" m ON m."duoId" IN (p."duoAId",p."duoBId") WHERE m."acceptedAt" IS NOT NULL;
-- Fail closed for corrupt legacy rows: do not fabricate a participant or discard ballots.
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM "MatchProposal" p WHERE (SELECT count(*) FROM "MatchParticipant" r WHERE r."proposalId"=p."id")<>4)
 THEN RAISE EXCEPTION 'Legacy proposal missing four distinct accepted participants; inspect before upgrade'; END IF;
END $$;
ALTER TABLE "MatchVote" ADD CONSTRAINT "MatchVote_proposalId_userId_fkey" FOREIGN KEY ("proposalId","userId") REFERENCES "MatchParticipant"("proposalId","userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Shared authoritative eligibility function, used by discovery and mutation paths.
-- Compare the same approximate cell centers as M3. Exact user location is never collected.
CREATE FUNCTION take_one_match_eligible(a_id uuid,b_id uuid,at_time timestamp) RETURNS boolean LANGUAGE sql STABLE AS $$
 WITH members AS (
   SELECT m."duoId",m."userId",m."regionCode",m."cellLat",m."cellLng",p."radiusKm"
   FROM "DuoMember" m JOIN "Duo" d ON d."id"=m."duoId" JOIN "User" u ON u."id"=m."userId"
   JOIN "UserProfile" p ON p."userId"=u."id"
   WHERE m."duoId" IN (a_id,b_id) AND d."status"='ACTIVE' AND u."status"='ACTIVE'
    AND m."acceptedAt" IS NOT NULL AND u."emailVerifiedAt" IS NOT NULL AND u."activeDuoId"=m."duoId"
    AND p."visibility"='friends_and_discovery' AND NOT p."isIncognito"
    AND m."availableFrom"<=at_time AND m."availableUntil">at_time AND m."regionCode" IS NOT NULL
    AND p."radiusKm" BETWEEN 1 AND 250
 )
 SELECT a_id<>b_id AND (SELECT count(*) FROM members)=4 AND (SELECT count(DISTINCT "userId") FROM members)=4
 AND (SELECT count(*) FROM members WHERE "duoId"=a_id)=2 AND (SELECT count(*) FROM members WHERE "duoId"=b_id)=2
 AND NOT EXISTS (
   SELECT 1 FROM members x JOIN members y ON x."userId"<y."userId"
   WHERE (x."duoId"=y."duoId" AND NOT EXISTS (
     SELECT 1 FROM "Friendship" f WHERE f."status"='ACCEPTED' AND
       ((f."senderId"=x."userId" AND f."receiverId"=y."userId") OR (f."senderId"=y."userId" AND f."receiverId"=x."userId"))
   )) OR EXISTS (SELECT 1 FROM "Block" z WHERE
       (z."blockerId"=x."userId" AND z."blockedId"=y."userId") OR (z."blockerId"=y."userId" AND z."blockedId"=x."userId"))
   OR CASE
     WHEN x."cellLat" IS NULL AND x."cellLng" IS NULL AND y."cellLat" IS NULL AND y."cellLng" IS NULL THEN x."regionCode"<>y."regionCode"
     WHEN x."cellLat" IS NOT NULL AND x."cellLng" IS NOT NULL AND y."cellLat" IS NOT NULL AND y."cellLng" IS NOT NULL THEN
       6371*2*asin(sqrt(least(1.0,greatest(0.0,
         power(sin(radians((y."cellLat"-x."cellLat")/20.0)),2)+
         cos(radians(x."cellLat"/10.0))*cos(radians(y."cellLat"/10.0))*power(sin(radians((y."cellLng"-x."cellLng")/20.0)),2)
       )))) > least(x."radiusKm",y."radiusKm")
     ELSE true END
 );
$$;
CREATE FUNCTION take_one_public_interests(tags text[]) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
 SELECT ARRAY(SELECT DISTINCT lower(btrim(regexp_replace(t,'[[:space:]]+',' ','g'))) COLLATE "C" FROM unnest(tags) t
  WHERE btrim(regexp_replace(t,'[[:space:]]+',' ','g'))<>'' ORDER BY 1);
$$;

-- The captured participant set must be four distinct accepted members of the proposed duos.
CREATE FUNCTION take_one_validate_match_participants(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p "MatchProposal"%ROWTYPE;
BEGIN
 SELECT * INTO p FROM "MatchProposal" WHERE "id"=p_id;
 IF NOT FOUND THEN RETURN; END IF;
 IF (SELECT count(*) FROM "MatchParticipant" WHERE "proposalId"=p_id)<>4 OR EXISTS(
   SELECT 1 FROM "MatchParticipant" r WHERE r."proposalId"=p_id AND NOT EXISTS(
    SELECT 1 FROM "DuoMember" m WHERE m."userId"=r."userId" AND m."acceptedAt" IS NOT NULL AND m."duoId" IN (p."duoAId",p."duoBId")
   )) THEN RAISE EXCEPTION 'Invalid match participant snapshot' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION take_one_participant_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='MatchProposal' THEN PERFORM take_one_validate_match_participants(NEW."id");
 ELSE
   IF TG_OP<>'INSERT' THEN PERFORM take_one_validate_match_participants(OLD."proposalId"); END IF;
   IF TG_OP<>'DELETE' THEN PERFORM take_one_validate_match_participants(NEW."proposalId"); END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER proposal_participant_check AFTER INSERT OR UPDATE OF "duoAId","duoBId" ON "MatchProposal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_participant_check();
CREATE CONSTRAINT TRIGGER snapshot_participant_check AFTER INSERT OR UPDATE OR DELETE ON "MatchParticipant" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_participant_check();

-- Membership and terminal state are not editable after capture.
CREATE FUNCTION take_one_proposal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."duoAId" IS DISTINCT FROM OLD."duoAId" OR NEW."duoBId" IS DISTINCT FROM OLD."duoBId"
 OR (OLD."status" NOT IN ('PENDING','VOTING') AND NEW."status"<>OLD."status") THEN
   RAISE EXCEPTION 'Proposal pair or terminal state cannot be changed' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER proposal_immutable BEFORE UPDATE OF "duoAId","duoBId","status" ON "MatchProposal" FOR EACH ROW EXECUTE FUNCTION take_one_proposal_immutable();
CREATE FUNCTION take_one_snapshot_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' OR (TG_OP='DELETE' AND EXISTS(SELECT 1 FROM "MatchProposal" WHERE "id"=OLD."proposalId"))
 THEN RAISE EXCEPTION 'Captured participants cannot be changed' USING ERRCODE='23514'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER snapshot_immutable BEFORE UPDATE OR DELETE ON "MatchParticipant" FOR EACH ROW EXECUTE FUNCTION take_one_snapshot_immutable();

-- Terminal ballots cannot be altered; account deletion may still remove one's historic ballot.
CREATE FUNCTION take_one_vote_open() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM "MatchProposal" p WHERE p."id"=NEW."proposalId" AND p."status" IN ('PENDING','VOTING') AND p."expiresAt">(clock_timestamp() AT TIME ZONE 'UTC'))
 THEN RAISE EXCEPTION 'Proposal closed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER match_vote_open BEFORE INSERT OR UPDATE ON "MatchVote" FOR EACH ROW EXECUTE FUNCTION take_one_vote_open();

-- Enforce finalization at commit, not before the service has created the match and its conversation.
CREATE FUNCTION take_one_validate_match(p_id uuid,require_votes boolean) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p_state "MatchProposalStatus"; m_id uuid; c_id uuid; expected_pair text; stored_pair text; a uuid; b uuid; deadline timestamp;
BEGIN
 SELECT "status","duoAId"::text||':'||"duoBId"::text,"duoAId","duoBId","expiresAt" INTO p_state,expected_pair,a,b,deadline FROM "MatchProposal" WHERE "id"=p_id;
 IF p_state IS NULL THEN RETURN; END IF;
 SELECT "id","pairKey" INTO m_id,stored_pair FROM "Match" WHERE "proposalId"=p_id;
 IF p_state<>'MATCHED' THEN
   IF m_id IS NOT NULL THEN RAISE EXCEPTION 'Match created without finalized consent' USING ERRCODE='23514'; END IF;
   RETURN;
 END IF;
 SELECT "id" INTO c_id FROM "Conversation" WHERE "matchId"=m_id AND "kind"='MATCH';
 IF m_id IS NULL OR stored_pair IS DISTINCT FROM expected_pair OR c_id IS NULL OR (require_votes AND ((SELECT count(*) FROM "MatchVote" WHERE "proposalId"=p_id AND "choice"='INTERESTED')<>4 OR deadline<=(clock_timestamp() AT TIME ZONE 'UTC') OR NOT take_one_match_eligible(a,b,clock_timestamp() AT TIME ZONE 'UTC')))
 OR (SELECT count(*) FROM "ConversationMember" WHERE "conversationId"=c_id)<>4 OR EXISTS(
 SELECT 1 FROM "ConversationMember" c WHERE c."conversationId"=c_id AND NOT EXISTS(
   SELECT 1 FROM "MatchParticipant" r WHERE r."proposalId"=p_id AND r."userId"=c."userId"
 )) THEN RAISE EXCEPTION 'Invalid finalized match or conversation' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION take_one_finalize_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='MatchProposal' THEN PERFORM take_one_validate_match(NEW."id",true);
 ELSE
   IF TG_OP<>'INSERT' THEN PERFORM take_one_validate_match(OLD."proposalId",false); END IF;
   IF TG_OP<>'DELETE' THEN PERFORM take_one_validate_match(NEW."proposalId",true); END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER proposal_finalization_check AFTER INSERT OR UPDATE OF "status" ON "MatchProposal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_finalize_check();
CREATE CONSTRAINT TRIGGER match_finalization_check AFTER INSERT OR UPDATE OF "proposalId","pairKey" OR DELETE ON "Match" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_finalize_check();
-- A match conversation must keep exactly the captured group; read/archive timestamps can change freely.
CREATE FUNCTION take_one_chat_match_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pid uuid;
BEGIN
 IF TG_TABLE_NAME='Conversation' THEN
   IF TG_OP<>'INSERT' THEN SELECT "proposalId" INTO pid FROM "Match" WHERE "id"=OLD."matchId"; PERFORM take_one_validate_match(pid,false); END IF;
   IF TG_OP<>'DELETE' THEN
     IF NEW."kind"='MATCH' AND NEW."matchId" IS NULL THEN RAISE EXCEPTION 'Match conversation needs match' USING ERRCODE='23514'; END IF;
     SELECT "proposalId" INTO pid FROM "Match" WHERE "id"=NEW."matchId"; PERFORM take_one_validate_match(pid,false);
   END IF;
 ELSE
   IF TG_OP<>'INSERT' THEN SELECT m."proposalId" INTO pid FROM "Conversation" c JOIN "Match" m ON m."id"=c."matchId" WHERE c."id"=OLD."conversationId"; PERFORM take_one_validate_match(pid,false); END IF;
   IF TG_OP<>'DELETE' THEN SELECT m."proposalId" INTO pid FROM "Conversation" c JOIN "Match" m ON m."id"=c."matchId" WHERE c."id"=NEW."conversationId"; PERFORM take_one_validate_match(pid,false); END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER match_chat_check AFTER INSERT OR UPDATE OF "kind","matchId" OR DELETE ON "Conversation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_chat_match_check();
CREATE CONSTRAINT TRIGGER match_chat_member_check AFTER INSERT OR UPDATE OF "conversationId","userId" OR DELETE ON "ConversationMember" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_chat_match_check();
-- Existing ended matches may have ballots removed through account deletion, but must retain the captured group.
DO $$ DECLARE r record; BEGIN FOR r IN SELECT "id" FROM "MatchProposal" LOOP
 PERFORM take_one_validate_match_participants(r."id");
 PERFORM take_one_validate_match(r."id",false);
END LOOP; END $$;
COMMIT;

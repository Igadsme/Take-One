BEGIN;
ALTER TABLE "Duo" ADD COLUMN "endedAt" TIMESTAMP(3), ADD COLUMN "endReason" TEXT;
ALTER TABLE "DuoMember" ADD COLUMN "cellLat" INTEGER, ADD COLUMN "cellLng" INTEGER;

-- Normalize only live valid legacy availability. Missing/invalid regions must be reconfirmed.
UPDATE "DuoMember" SET "regionCode" = upper(trim("regionCode")) WHERE "regionCode" IS NOT NULL;
UPDATE "DuoMember" m SET "availableFrom"=NULL, "availableUntil"=NULL, "regionCode"=NULL
WHERE "availableFrom" IS NULL OR "regionCode" IS NULL OR "regionCode" !~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'
  OR "availableUntil" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
  OR "availableUntil"-"availableFrom" > interval '7 days'
  OR NOT EXISTS (SELECT 1 FROM "Duo" d JOIN "User" u ON u."id"=m."userId" JOIN "UserProfile" p ON p."userId"=u."id"
    WHERE d."id"=m."duoId" AND d."status"='ACTIVE' AND u."activeDuoId"=d."id" AND u."status"='ACTIVE' AND u."emailVerifiedAt" IS NOT NULL AND p."visibility"='friends_and_discovery' AND NOT p."isIncognito");

-- Retire unused aggregate availability; individual confirmations are authoritative.
UPDATE "Duo" SET "availableFrom"=NULL,"availableUntil"=NULL,"regionCode"=NULL WHERE "availableFrom" IS NOT NULL OR "availableUntil" IS NOT NULL OR "regionCode" IS NOT NULL;
UPDATE "Duo" SET "endedAt"="updatedAt", "endReason"='UNAVAILABLE' WHERE "status"='DISSOLVED';
UPDATE "User" u SET "activeDuoId"=NULL WHERE "activeDuoId" IS NOT NULL AND NOT EXISTS
  (SELECT 1 FROM "DuoMember" m JOIN "Duo" d ON d."id"=m."duoId"
   WHERE m."userId"=u."id" AND m."duoId"=u."activeDuoId" AND m."acceptedAt" IS NOT NULL
     AND d."status"='ACTIVE' AND u."status"='ACTIVE');

-- Flush the existing deferred membership triggers before modifying populated tables.
SET CONSTRAINTS duo_membership_check, duo_member_check IMMEDIATE;

ALTER TABLE "Duo" ADD CONSTRAINT duo_terminal_state CHECK (
 ("status"='DISSOLVED' AND "endedAt" IS NOT NULL AND "endReason" IS NOT NULL AND "endReason" IN ('DECLINED','CANCELLED','EXPIRED','DISSOLVED','UNAVAILABLE'))
 OR ("status"<>'DISSOLVED' AND "endedAt" IS NULL AND "endReason" IS NULL));
ALTER TABLE "Duo" ADD CONSTRAINT duo_invitation_deadline CHECK ("status"<>'PENDING' OR "inviteExpiresAt" IS NOT NULL);
ALTER TABLE "DuoMember" ADD CONSTRAINT duo_availability_region CHECK (
 ("availableFrom" IS NULL AND "regionCode" IS NULL AND "cellLat" IS NULL AND "cellLng" IS NULL)
 OR ("availableFrom" IS NOT NULL AND "regionCode" IS NOT NULL AND "regionCode" ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'
    AND "availableUntil"-"availableFrom" <= interval '7 days'
    AND (("cellLat" IS NULL AND "cellLng" IS NULL) OR ("cellLat" IS NOT NULL AND "cellLng" IS NOT NULL AND "cellLat" BETWEEN -900 AND 900 AND "cellLng" BETWEEN -1800 AND 1799))));
CREATE INDEX "Duo_status_inviteExpiresAt_idx" ON "Duo" ("status","inviteExpiresAt");
CREATE INDEX "DuoMember_availableUntil_idx" ON "DuoMember" ("availableUntil");

-- Final-state checks permit a transaction to select/clear a duo and its window together.
CREATE FUNCTION take_one_validate_selection(user_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE selected uuid; account_state "AccountStatus";
BEGIN
 SELECT "activeDuoId","status" INTO selected,account_state FROM "User" WHERE "id"=user_id;
 IF selected IS NOT NULL AND (account_state <> 'ACTIVE' OR NOT EXISTS (
   SELECT 1 FROM "DuoMember" m JOIN "Duo" d ON d."id"=m."duoId"
   WHERE m."userId"=user_id AND m."duoId"=selected AND m."acceptedAt" IS NOT NULL AND d."status"='ACTIVE'
 )) THEN RAISE EXCEPTION 'Invalid active duo selection' USING ERRCODE='23514'; END IF;
 IF EXISTS (SELECT 1 FROM "DuoMember" m JOIN "Duo" d ON d."id"=m."duoId"
   WHERE m."userId"=user_id AND m."availableFrom" IS NOT NULL AND
    (m."duoId" IS DISTINCT FROM selected OR account_state<>'ACTIVE' OR d."status"<>'ACTIVE' OR m."acceptedAt" IS NULL))
 THEN RAISE EXCEPTION 'Availability requires selected active duo' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION take_one_selection_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE member_id uuid;
BEGIN
 IF TG_TABLE_NAME='User' THEN PERFORM take_one_validate_selection(NEW."id");
 ELSIF TG_TABLE_NAME='Duo' THEN
   FOR member_id IN SELECT "userId" FROM "DuoMember" WHERE "duoId"=NEW."id" LOOP PERFORM take_one_validate_selection(member_id); END LOOP;
 ELSE
   IF TG_OP<>'INSERT' THEN PERFORM take_one_validate_selection(OLD."userId"); END IF;
   IF TG_OP<>'DELETE' THEN PERFORM take_one_validate_selection(NEW."userId"); END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER duo_user_selection_check AFTER INSERT OR UPDATE ON "User" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_selection_check();
CREATE CONSTRAINT TRIGGER duo_selection_check AFTER INSERT OR UPDATE ON "Duo" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_selection_check();
CREATE CONSTRAINT TRIGGER duo_member_selection_check AFTER INSERT OR UPDATE OR DELETE ON "DuoMember" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION take_one_selection_check();

COMMIT;

ALTER TABLE "Conversation" ADD COLUMN "lastSequence" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ConversationMember" ADD COLUMN "readSequence" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "deliveredSequence" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Message" ADD COLUMN "sequence" INTEGER, ADD COLUMN "deletedSequence" INTEGER;
WITH ranked AS (
 SELECT id, row_number() OVER(PARTITION BY "conversationId" ORDER BY "createdAt",id)::int AS seq FROM "Message"
)
UPDATE "Message" m SET "sequence"=r.seq FROM ranked r WHERE r.id=m.id;
UPDATE "Conversation" c SET "lastSequence"=COALESCE((SELECT max(m.sequence) FROM "Message" m WHERE m."conversationId"=c.id),0);
UPDATE "ConversationMember" cm SET "readSequence"=COALESCE((SELECT max(m.sequence) FROM "Message" m WHERE m."conversationId"=cm."conversationId" AND m."createdAt"<=cm."readAt"),0);
UPDATE "ConversationMember" SET "deliveredSequence"="readSequence";
INSERT INTO "Job" (id,kind,payload,"dedupeKey") SELECT gen_random_uuid(),'DELETE_MEDIA',jsonb_build_object('key',m.key),'media-delete:'||m.id::text
 FROM "Media" m JOIN "Message" msg ON msg."mediaId"=m.id WHERE msg."deletedAt" IS NOT NULL
 ON CONFLICT ("dedupeKey") DO NOTHING;
DELETE FROM "Media" m USING "Message" msg WHERE msg."mediaId"=m.id AND msg."deletedAt" IS NOT NULL;
UPDATE "Message" SET text='', "mediaId"=NULL WHERE "deletedAt" IS NOT NULL;
ALTER TABLE "Message" ALTER COLUMN "sequence" SET NOT NULL;
CREATE UNIQUE INDEX "Message_conversationId_sequence_key" ON "Message"("conversationId","sequence");
CREATE INDEX "Message_conversationId_deletedSequence_idx" ON "Message"("conversationId","deletedSequence");
ALTER TABLE "ConversationMember" ADD CONSTRAINT "chat_receipt_order" CHECK ("readSequence">=0 AND "deliveredSequence">="readSequence");
ALTER TABLE "Message" ADD CONSTRAINT "chat_message_sequence" CHECK ("sequence">0 AND ("deletedSequence" IS NULL OR "deletedSequence">"sequence"));
-- All writers, including administrative moderation, create durable deletion markers.
CREATE FUNCTION take_one_chat_tombstone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."deletedAt" IS NULL AND NEW."deletedAt" IS NOT NULL THEN
  UPDATE "Conversation" SET "lastSequence"="lastSequence"+1 WHERE id=NEW."conversationId" RETURNING "lastSequence" INTO NEW."deletedSequence";
  NEW.text=''; NEW."mediaId"=NULL;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER chat_tombstone BEFORE UPDATE ON "Message" FOR EACH ROW EXECUTE FUNCTION take_one_chat_tombstone();

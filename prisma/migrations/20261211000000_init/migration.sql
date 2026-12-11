CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DEACTIVATED', 'DELETED');
CREATE TYPE "FriendshipStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'BLOCKED');
CREATE TYPE "DuoStatus" AS ENUM ('PENDING', 'ACTIVE', 'DISSOLVED');
CREATE TYPE "MatchProposalStatus" AS ENUM ('PENDING', 'VOTING', 'MATCHED', 'DECLINED', 'EXPIRED', 'CANCELLED', 'INVALIDATED');
CREATE TYPE "MatchVoteChoice" AS ENUM ('INTERESTED', 'NOT_INTERESTED', 'NOT_NOW');

CREATE TABLE "User" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "email" TEXT NOT NULL, "username" TEXT NOT NULL,
  "displayName" TEXT NOT NULL, "dateOfBirth" TIMESTAMP(3) NOT NULL, "passwordHash" TEXT NOT NULL,
  "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE', "emailVerifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "User_email_key" ON "User"("email"); CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

CREATE TABLE "UserProfile" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "userId" UUID NOT NULL, "bio" TEXT,
  "interests" TEXT[] NOT NULL, "timezone" TEXT NOT NULL DEFAULT 'UTC', "radiusKm" INTEGER NOT NULL DEFAULT 25,
  "isIncognito" BOOLEAN NOT NULL DEFAULT false, "visibility" TEXT NOT NULL DEFAULT 'friends_and_discovery',
  CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UserProfile_userId_key" ON "UserProfile"("userId");
ALTER TABLE "UserProfile" ADD CONSTRAINT "UserProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Session" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "userId" UUID NOT NULL, "refreshTokenHash" TEXT NOT NULL,
  "familyId" TEXT NOT NULL, "deviceName" TEXT, "expiresAt" TIMESTAMP(3) NOT NULL, "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId", "revokedAt"); CREATE INDEX "Session_familyId_revokedAt_idx" ON "Session"("familyId", "revokedAt");
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Friendship" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "senderId" UUID NOT NULL, "receiverId" UUID NOT NULL,
  "status" "FriendshipStatus" NOT NULL DEFAULT 'PENDING', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Friendship_pkey" PRIMARY KEY ("id"), CONSTRAINT "Friendship_no_self" CHECK ("senderId" <> "receiverId")
);
CREATE UNIQUE INDEX "Friendship_senderId_receiverId_key" ON "Friendship"("senderId", "receiverId"); CREATE INDEX "Friendship_receiverId_status_idx" ON "Friendship"("receiverId", "status");
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Friendship" ADD CONSTRAINT "Friendship_receiverId_fkey" FOREIGN KEY ("receiverId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Duo" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "name" TEXT NOT NULL, "description" TEXT, "status" "DuoStatus" NOT NULL DEFAULT 'PENDING', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "Duo_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "DuoMember" (
  "duoId" UUID NOT NULL, "userId" UUID NOT NULL, "acceptedAt" TIMESTAMP(3), "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "DuoMember_pkey" PRIMARY KEY ("duoId", "userId")
);
CREATE INDEX "DuoMember_userId_acceptedAt_idx" ON "DuoMember"("userId", "acceptedAt");
ALTER TABLE "DuoMember" ADD CONSTRAINT "DuoMember_duoId_fkey" FOREIGN KEY ("duoId") REFERENCES "Duo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DuoMember" ADD CONSTRAINT "DuoMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "MatchProposal" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "duoAId" UUID NOT NULL, "duoBId" UUID NOT NULL, "status" "MatchProposalStatus" NOT NULL DEFAULT 'PENDING', "expiresAt" TIMESTAMP(3) NOT NULL, "finalizedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "MatchProposal_pkey" PRIMARY KEY ("id"), CONSTRAINT "MatchProposal_no_self" CHECK ("duoAId" <> "duoBId")
);
CREATE UNIQUE INDEX "MatchProposal_duoAId_duoBId_status_key" ON "MatchProposal"("duoAId", "duoBId", "status"); CREATE INDEX "MatchProposal_status_expiresAt_idx" ON "MatchProposal"("status", "expiresAt");
ALTER TABLE "MatchProposal" ADD CONSTRAINT "MatchProposal_duoAId_fkey" FOREIGN KEY ("duoAId") REFERENCES "Duo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MatchProposal" ADD CONSTRAINT "MatchProposal_duoBId_fkey" FOREIGN KEY ("duoBId") REFERENCES "Duo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "MatchVote" (
  "proposalId" UUID NOT NULL, "userId" UUID NOT NULL, "choice" "MatchVoteChoice" NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "MatchVote_pkey" PRIMARY KEY ("proposalId", "userId")
);
ALTER TABLE "MatchVote" ADD CONSTRAINT "MatchVote_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "MatchProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MatchVote" ADD CONSTRAINT "MatchVote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Match" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "proposalId" UUID NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Match_proposalId_key" ON "Match"("proposalId");
ALTER TABLE "Match" ADD CONSTRAINT "Match_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "MatchProposal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

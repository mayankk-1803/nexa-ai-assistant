-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Kind" AS ENUM ('tasks', 'notes', 'reminders', 'expenses');

-- CreateTable
CREATE TABLE "Session" (
    "hash" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "Entry" (
    "id" UUID NOT NULL,
    "kind" "Kind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "done" BOOLEAN,
    "dueAt" TIMESTAMPTZ(3),
    "notifiedAt" TIMESTAMPTZ(3),
    "amountMinor" INTEGER,
    "currency" TEXT,
    "category" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Proposal" (
    "id" UUID NOT NULL,
    "session" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,
    "used" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Session_expires_idx" ON "Session"("expires");

-- CreateIndex
CREATE INDEX "Entry_kind_createdAt_idx" ON "Entry"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "Entry_kind_notifiedAt_dueAt_idx" ON "Entry"("kind", "notifiedAt", "dueAt");

-- CreateIndex
CREATE INDEX "Proposal_expires_idx" ON "Proposal"("expires");

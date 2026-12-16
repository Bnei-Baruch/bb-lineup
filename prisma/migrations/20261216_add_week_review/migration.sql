-- CreateTable
CREATE TABLE "ReviewMark" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dayId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "part" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT,
    "checked" BOOLEAN,
    "note" TEXT,
    "markedBy" TEXT NOT NULL,
    "markedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fingerprint" TEXT,
    "stale" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "ReviewMark_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "LineupDay" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LineupChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dayId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "part" INTEGER NOT NULL DEFAULT 0,
    "previous" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clearedAt" DATETIME,
    CONSTRAINT "LineupChange_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "LineupDay" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DayFingerprint" (
    "dayId" TEXT NOT NULL PRIMARY KEY,
    "fingerprint" TEXT NOT NULL,
    "snapshot" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "ReviewMark_dayId_kind_part_key" ON "ReviewMark"("dayId", "kind", "part");
CREATE INDEX "LineupChange_dayId_idx" ON "LineupChange"("dayId");

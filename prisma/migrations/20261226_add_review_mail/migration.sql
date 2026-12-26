-- CreateTable
CREATE TABLE "ReviewMail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "dayId" TEXT NOT NULL,
    "part" INTEGER NOT NULL,
    "previous" TEXT,
    "current" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sendAfter" DATETIME,
    "claim" TEXT,
    "claimedAt" DATETIME
);

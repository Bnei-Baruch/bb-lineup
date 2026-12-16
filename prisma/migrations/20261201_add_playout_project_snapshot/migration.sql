-- CreateTable
CREATE TABLE "PlayoutProjectSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'current',
    "json" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

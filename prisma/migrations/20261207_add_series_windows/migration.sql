-- CreateTable
CREATE TABLE "SeriesWindow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "seriesId" TEXT NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SeriesWindow_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SeriesWindow_seriesId_idx" ON "SeriesWindow"("seriesId");

-- AlterTable
ALTER TABLE "PlanEntry" ADD COLUMN "lessonPartId" TEXT;

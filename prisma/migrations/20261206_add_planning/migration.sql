-- CreateTable
CREATE TABLE "CalendarEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL DEFAULT 'kli',
    "date" DATETIME NOT NULL,
    "endDate" DATETIME,
    "startTime" TEXT,
    "endTime" TEXT,
    "allDay" BOOLEAN NOT NULL DEFAULT false,
    "type" TEXT NOT NULL DEFAULT 'special',
    "titleHe" TEXT,
    "titleEn" TEXT,
    "titlesJson" TEXT,
    "studyLink" TEXT,
    "isHoliday" BOOLEAN NOT NULL DEFAULT false,
    "regularMode" TEXT NOT NULL DEFAULT 'skip',
    "continueSeriesIds" TEXT,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CalendarEvent_date_idx" ON "CalendarEvent"("date");

-- CreateTable
CREATE TABLE "PlanEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" DATETIME NOT NULL,
    "sessionIndex" INTEGER NOT NULL DEFAULT 0,
    "kind" TEXT NOT NULL DEFAULT 'note',
    "seriesId" TEXT,
    "lessonId" TEXT,
    "label" TEXT,
    "notes" TEXT,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "PlanEntry_date_idx" ON "PlanEntry"("date");

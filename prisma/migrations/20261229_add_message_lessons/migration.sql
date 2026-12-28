-- Which lessons of the day a message is shown in. Existing messages stay in the morning.
ALTER TABLE "LineupMessage" ADD COLUMN "lessons" TEXT NOT NULL DEFAULT '["morning"]';

-- The day's order and hidden messages are now kept per lesson.
CREATE TABLE "new_LineupMessageOrder" (
    "date" TEXT NOT NULL,
    "lesson" TEXT NOT NULL,
    "ids" TEXT NOT NULL,
    "hidden" TEXT NOT NULL DEFAULT '[]',
    "updatedBy" TEXT,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("date", "lesson")
);
INSERT INTO "new_LineupMessageOrder" ("date", "lesson", "ids", "updatedBy", "updatedAt")
    SELECT "date", 'morning', "ids", "updatedBy", "updatedAt" FROM "LineupMessageOrder";
DROP TABLE "LineupMessageOrder";
ALTER TABLE "new_LineupMessageOrder" RENAME TO "LineupMessageOrder";

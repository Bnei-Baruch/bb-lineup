-- CreateTable
CREATE TABLE "RecordingCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recording" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromSec" INTEGER NOT NULL,
    "toSec" INTEGER NOT NULL,
    "status" TEXT,
    "checked" BOOLEAN,
    "note" TEXT,
    "markedBy" TEXT NOT NULL,
    "markedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "RecordingCheck_recording_kind_fromSec_toSec_key" ON "RecordingCheck"("recording", "kind", "fromSec", "toSec");

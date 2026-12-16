-- AlterTable: a window can run "in the template slots of" another series (a replacement)
ALTER TABLE "SeriesWindow" ADD COLUMN "slotSeriesId" TEXT;

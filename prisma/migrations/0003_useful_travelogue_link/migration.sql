BEGIN;

CREATE TABLE "UsefulTravelogueLink" (
    "tripId" TEXT NOT NULL,
    "apiBaseUrl" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "bookId" INTEGER NOT NULL,
    "bookTitle" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UsefulTravelogueLink_pkey" PRIMARY KEY ("tripId")
);

ALTER TABLE "UsefulTravelogueLink" ADD CONSTRAINT "UsefulTravelogueLink_tripId_fkey"
    FOREIGN KEY ("tripId") REFERENCES "TripRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;

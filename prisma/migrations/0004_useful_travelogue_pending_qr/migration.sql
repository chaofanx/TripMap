BEGIN;

CREATE TABLE "UsefulTraveloguePendingQr" (
    "tripId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "apiBaseUrl" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "pollToken" TEXT NOT NULL,
    "tripName" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsefulTraveloguePendingQr_pkey" PRIMARY KEY ("tripId")
);

CREATE UNIQUE INDEX "UsefulTraveloguePendingQr_requestId_key" ON "UsefulTraveloguePendingQr"("requestId");

ALTER TABLE "UsefulTraveloguePendingQr" ADD CONSTRAINT "UsefulTraveloguePendingQr_tripId_fkey"
    FOREIGN KEY ("tripId") REFERENCES "TripRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;

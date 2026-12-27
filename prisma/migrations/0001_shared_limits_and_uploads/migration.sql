BEGIN;

-- CreateTable
CREATE TABLE "TripUpload" (
    "tripId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,

    CONSTRAINT "TripUpload_pkey" PRIMARY KEY ("tripId","fileId")
);

-- CreateTable
CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" BIGINT NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "TripUpload_fileId_idx" ON "TripUpload"("fileId");

-- CreateIndex
CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket"("resetAt");

-- AddForeignKey
ALTER TABLE "TripUpload" ADD CONSTRAINT "TripUpload_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "TripRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripUpload" ADD CONSTRAINT "TripUpload_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "UploadedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve existing links only when the uploader belongs to this trip.
-- Pre-account uploads can be retained if they have a single workspace owner.
WITH links AS (
  SELECT DISTINCT t.id AS trip, t."workspaceId" AS owner, f.id AS file, f."uploadedById" AS uploader
  FROM "TripRecord" t
  CROSS JOIN LATERAL jsonb_path_query(t.data, '$.places[*].images[*]') AS img
  JOIN "UploadedFile" f ON '/uploads/' || f.id = img #>> '{}'
  UNION
  SELECT DISTINCT t.id, t."workspaceId", f.id, f."uploadedById"
  FROM "TripRecord" t
  CROSS JOIN LATERAL jsonb_path_query(t.data, '$.bookings[*].images[*]') AS img
  JOIN "UploadedFile" f ON '/uploads/' || f.id = img #>> '{}'
)
INSERT INTO "TripUpload" ("tripId", "fileId")
SELECT trip, file FROM links l
WHERE uploader = owner OR EXISTS (
  SELECT 1 FROM "TripMember" m WHERE m."tripId" = l.trip AND m."userId" = l.uploader
) OR (uploader IS NULL AND NOT EXISTS (
  SELECT 1 FROM links other WHERE other.file = l.file AND other.owner <> l.owner
));

COMMIT;

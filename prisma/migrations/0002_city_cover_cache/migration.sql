BEGIN;

-- AlterTable
ALTER TABLE "AppConfig" ADD COLUMN "unsplashAccessKey" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "CityCoverCache" (
    "city" TEXT NOT NULL,
    "imageUrl" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'none',
    "creditName" TEXT NOT NULL DEFAULT '',
    "creditUrl" TEXT NOT NULL DEFAULT '',
    "fetchedAt" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CityCoverCache_pkey" PRIMARY KEY ("city")
);

COMMIT;

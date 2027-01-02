ALTER TABLE "AppConfig"
  ADD COLUMN "jevBaseUrl" TEXT NOT NULL DEFAULT 'https://api.typesafe.ai/v1',
  ADD COLUMN "jevModel" TEXT NOT NULL DEFAULT 'jev-1.16.0';

import fs from 'node:fs';
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma ORM v7 no longer loads .env files automatically.
dotenv.config({ quiet: true });
if (fs.existsSync('.env.local')) {
  dotenv.config({ path: '.env.local', override: true, quiet: true });
}

const databaseUrl =
  process.env.DATABASE_URL ||
  process.env.DATABASE_URL_POOLED ||
  process.env.POSTGRES_URL ||
  process.env.PRISMA_DATABASE_URL ||
  '';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: databaseUrl,
  },
});

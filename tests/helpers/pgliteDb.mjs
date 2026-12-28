import { execFileSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../../server/generated/prisma/client.ts';

let cachedSchemaSql;

export async function createTestDb(t) {
  if (!cachedSchemaSql) {
    cachedSchemaSql = execFileSync(
      process.execPath,
      ['node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'],
      { encoding: 'utf8' }
    );
  }
  const db = new PGlite();
  await db.exec(cachedSchemaSql);
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  globalThis.__tripmapPrisma = prisma;
  t.after(async () => {
    delete globalThis.__tripmapPrisma;
    await prisma.$disconnect();
    await db.close();
  });
  return { db, prisma };
}

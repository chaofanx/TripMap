import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';
import { currencies } from '../src/types/currency.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('/server/') && specifier.endsWith('.js')) {
      try {
        return nextResolve(specifier, context);
      } catch {
        return nextResolve(specifier.replace(/\.js$/, '.ts'), context);
      }
    }
    return nextResolve(specifier, context);
  },
});

let db;
let prisma;

before(async () => {
  db = new PGlite();
  const sql = execFileSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'],
    { encoding: 'utf8' }
  );
  await db.exec(sql);
  prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  globalThis.__tripmapPrisma = prisma;
});

after(async () => {
  delete globalThis.__tripmapPrisma;
  await prisma?.$disconnect();
  await db?.close();
});

test('ExchangeRateCache persists and updates rate snapshots in PostgreSQL', async () => {
  const { loadExchangeRatesCache, saveExchangeRatesCache } = await import('../server/storage.ts');
  assert.equal(await loadExchangeRatesCache(), null);

  const firstRates = Object.fromEntries(currencies.map(code => [code, code === 'CNY' ? 1 : 2]));
  const first = { fetchedAt: 1_766_000_000_000, rates: firstRates };
  await saveExchangeRatesCache(first);
  assert.deepEqual(await loadExchangeRatesCache(), first);

  const updated = {
    fetchedAt: 1_766_000_120_000,
    rates: { ...firstRates, USD: 0.145, JPY: 22.5 },
  };
  await saveExchangeRatesCache(updated);
  assert.deepEqual(await loadExchangeRatesCache(), updated);
  assert.equal(await prisma.exchangeRateCache.count(), 1);
});

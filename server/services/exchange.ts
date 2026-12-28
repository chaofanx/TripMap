import { z } from 'zod';
import { currencies, currencySchema, ratesSchema, type Rates } from '../../src/types/currency.ts';
import { loadExchangeRatesCache, saveExchangeRatesCache } from '../storage.ts';

const TTL_MS = 12 * 60 * 60_000;
const REFRESH_COOLDOWN_MS = 60_000;
const quotes = currencies.filter((code) => code !== 'CNY');
const responseSchema = z.array(
  z.object({
    base: z.literal('CNY'),
    quote: currencySchema.exclude(['CNY']),
    rate: z.number().positive(),
  })
);
let pending: Promise<Rates> | undefined;

async function fetchRates(): Promise<Rates> {
  const response = await fetch(
    `https://api.frankfurter.dev/v2/rates?base=CNY&quotes=${quotes.join(',')}`,
    { signal: AbortSignal.timeout(8000) }
  );
  if (!response.ok) throw new Error('汇率服务不可用');
  const rows = responseSchema.parse(await response.json());
  const rates = Object.fromEntries(rows.map((row) => [row.quote, row.rate]));
  return ratesSchema.parse({ fetchedAt: Date.now(), rates: { CNY: 1, ...rates } });
}

export async function getExchangeRates(refresh = false): Promise<Rates | null> {
  const now = Date.now();
  const cached = await loadExchangeRatesCache();
  if (cached) {
    const age = now - cached.fetchedAt;
    if (!refresh && age < TTL_MS) return cached;
    if (refresh && age < REFRESH_COOLDOWN_MS) return cached;
  }
  try {
    pending ??= fetchRates()
      .then(async (fresh) => {
        await saveExchangeRatesCache(fresh);
        return fresh;
      })
      .finally(() => {
        pending = undefined;
      });
    return await pending;
  } catch {
    return cached;
  }
}

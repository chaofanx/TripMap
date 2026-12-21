import { z } from 'zod';
import { currencies, currencySchema, ratesSchema, type Rates } from '../../src/types/currency.ts';
import { sendJson } from '../routeUtils.js';
import { loadExchangeRatesCache, saveExchangeRatesCache } from '../storage.js';
import type { RouteDefinition } from './types.js';

const TTL_MS = 12 * 60 * 60_000;
const REFRESH_COOLDOWN_MS = 60_000;
const quotes = currencies.filter(code => code !== 'CNY');
const responseSchema = z.array(z.object({
  base: z.literal('CNY'), quote: currencySchema.exclude(['CNY']), rate: z.number().positive(),
}));
let pending: Promise<Rates> | undefined;

async function fetchRates(): Promise<Rates> {
  const response = await fetch(`https://api.frankfurter.dev/v2/rates?base=CNY&quotes=${quotes.join(',')}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('汇率服务不可用');
  const rows = responseSchema.parse(await response.json());
  const rates = Object.fromEntries(rows.map(row => [row.quote, row.rate]));
  return ratesSchema.parse({ fetchedAt: Date.now(), rates: { CNY: 1, ...rates } });
}

export const exchangeRoutes: RouteDefinition[] = [{
  method: 'GET', path: '/api/exchange-rates',
  async handle({ res, parsedUrl }) {
    try {
      const refresh = parsedUrl.searchParams.get('refresh') === '1';
      const now = Date.now();
      const cached = await loadExchangeRatesCache();
      if (cached) {
        const age = now - cached.fetchedAt;
        if (!refresh && age < TTL_MS) {
          sendJson(res, 200, cached);
          return;
        }
        if (refresh && age < REFRESH_COOLDOWN_MS) {
          sendJson(res, 200, cached);
          return;
        }
      }
      pending ??= fetchRates()
        .then(async fresh => {
          await saveExchangeRatesCache(fresh);
          return fresh;
        })
        .finally(() => { pending = undefined; });
      const fresh = await pending;
      sendJson(res, 200, fresh);
    } catch {
      sendJson(res, 502, { error: '获取汇率失败，请稍后重试' });
    }
  },
}];

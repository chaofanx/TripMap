import { createHash } from 'node:crypto';
import { getPrisma } from './prismaClient.js';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

function getClientIp(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded?.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = headers.get('x-real-ip');
  if (realIp?.trim()) {
    return realIp.trim();
  }
  return 'unknown';
}

// Each fixed window is shared across function instances. Only a digest of the
// bucket name and IP is stored. Expired rows are reclaimed in bounded batches.
export async function checkRateLimit(
  headers: Headers,
  name: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const key = createHash('sha256').update(`${name}:${getClientIp(headers)}`).digest('hex');
  const now = BigInt(Date.now());
  const next = now + BigInt(windowMs);
  const db = getPrisma();
  const [bucket] = await db.$queryRaw<{ count: number; resetAt: bigint }[]>`
    INSERT INTO "RateLimitBucket" AS b ("key", "count", "resetAt") VALUES (${key}, 1, ${next})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN b."resetAt" <= ${now} THEN 1 ELSE b."count" + 1 END,
      "resetAt" = CASE WHEN b."resetAt" <= ${now} THEN ${next} ELSE b."resetAt" END
    RETURNING "count", "resetAt"
  `;
  if (Math.random() < 0.025) {
    await db.$executeRaw`
      DELETE FROM "RateLimitBucket" WHERE "key" IN (
        SELECT "key" FROM "RateLimitBucket" WHERE "resetAt" <= ${now}
        ORDER BY "resetAt" LIMIT 100 FOR UPDATE SKIP LOCKED
      )
    `;
  }
  return {
    allowed: bucket.count <= limit,
    limit,
    remaining: Math.max(0, limit - bucket.count),
    retryAfterSeconds: Math.max(1, Math.ceil(Number(bucket.resetAt - now) / 1000)),
  };
}

export async function enforceRateLimitResponse(
  headers: Headers,
  name: string,
  limit: number,
  windowMs: number
): Promise<Response | null> {
  const rl = await checkRateLimit(headers, name, limit, windowMs);
  if (rl.allowed) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: `请求过于频繁，请 ${rl.retryAfterSeconds} 秒后再试`,
      message: `请求过于频繁，请 ${rl.retryAfterSeconds} 秒后再试`,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': String(rl.retryAfterSeconds),
        'X-RateLimit-Limit': String(rl.limit),
        'X-RateLimit-Remaining': String(rl.remaining),
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      },
    }
  );
}

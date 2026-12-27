import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { getPrisma } from './prismaClient.js';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

function getClientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

// Each fixed window is shared across function instances. Only a digest of the
// bucket name and IP is stored. Expired rows are reclaimed in bounded batches.
export async function checkRateLimit(
  req: IncomingMessage,
  name: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const key = createHash('sha256').update(name + ':' + getClientIp(req)).digest('hex');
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

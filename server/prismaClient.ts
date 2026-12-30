import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.ts';

const globalForPrisma = globalThis as unknown as {
  __tripmapPrisma?: PrismaClient;
};

export function resolvePostgresUrl(): string {
  const candidates = [
    process.env.DATABASE_URL_POOLED,
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.PRISMA_DATABASE_URL,
  ];
  for (const c of candidates) {
    const val = String(c || '').trim();
    if (val.startsWith('postgres://') || val.startsWith('postgresql://')) {
      // Require certificate and hostname verification when a TLS mode is specified.
      const url = new URL(val);
      const mode = url.searchParams.get('sslmode');
      if (mode && ['prefer', 'require', 'verify-ca'].includes(mode)) {
        url.searchParams.set('sslmode', 'verify-full');
      }
      return url.href;
    }
  }
  return '';
}

export function isDatabaseConfigured(): boolean {
  return Boolean(resolvePostgresUrl());
}

export function getPrisma(): PrismaClient {
  if (!globalForPrisma.__tripmapPrisma) {
    const url = resolvePostgresUrl();
    if (!url) {
      throw new Error(
        '未配置 Prisma Postgres 数据库连接（请检查 DATABASE_URL_POOLED / DATABASE_URL / POSTGRES_URL）'
      );
    }
    const adapter = new PrismaPg({ connectionString: url });
    globalForPrisma.__tripmapPrisma = new PrismaClient({ adapter });
  }
  return globalForPrisma.__tripmapPrisma;
}

import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  type AuthenticatedContext,
  getSessionContext,
} from './auth.ts';

export async function getServerHeaders(): Promise<Headers> {
  const h = await headers();
  return new Headers(h);
}

const loadCachedServerSession = cache(async (): Promise<AuthenticatedContext | null> => {
  const h = await getServerHeaders();
  return getSessionContext(h);
});

export async function getServerSession(): Promise<AuthenticatedContext | null> {
  return loadCachedServerSession();
}

export async function requireServerSession(nextPath?: string): Promise<AuthenticatedContext> {
  const session = await getServerSession();
  if (!session) {
    const query = nextPath && nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '';
    redirect(`/login${query}`);
  }
  return session;
}

/**
 * Applies raw Set-Cookie header strings returned by Better Auth / Web Standard handlers
 * onto Next.js `cookies()` store inside Server Actions.
 */
export async function applySetCookies(setCookies: string[]): Promise<void> {
  if (!setCookies.length) return;
  const cookieStore = await cookies();
  for (const raw of setCookies) {
    const parts = raw.split(';').map((p) => p.trim()).filter(Boolean);
    if (!parts.length) continue;
    const eqIndex = parts[0].indexOf('=');
    if (eqIndex <= 0) continue;
    const name = parts[0].slice(0, eqIndex);
    let value = parts[0].slice(eqIndex + 1);
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep raw cookie value if not URI-encoded
    }

    const opts: {
      httpOnly?: boolean;
      secure?: boolean;
      path?: string;
      domain?: string;
      maxAge?: number;
      expires?: Date;
      sameSite?: 'lax' | 'strict' | 'none';
    } = {};

    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i];
      const attrEq = attr.indexOf('=');
      const attrKey = (attrEq >= 0 ? attr.slice(0, attrEq) : attr).toLowerCase();
      const attrVal = attrEq >= 0 ? attr.slice(attrEq + 1) : '';
      switch (attrKey) {
        case 'httponly':
          opts.httpOnly = true;
          break;
        case 'secure':
          opts.secure = true;
          break;
        case 'path':
          opts.path = attrVal || '/';
          break;
        case 'domain':
          opts.domain = attrVal || undefined;
          break;
        case 'max-age': {
          const parsed = Number.parseInt(attrVal, 10);
          if (Number.isFinite(parsed)) opts.maxAge = parsed;
          break;
        }
        case 'expires': {
          const d = new Date(attrVal);
          if (!Number.isNaN(d.getTime())) opts.expires = d;
          break;
        }
        case 'samesite': {
          const ss = attrVal.toLowerCase();
          if (ss === 'lax' || ss === 'strict' || ss === 'none') {
            opts.sameSite = ss;
          }
          break;
        }
      }
    }

    cookieStore.set(name, value, opts);
  }
}

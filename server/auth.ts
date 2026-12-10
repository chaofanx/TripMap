import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const COOKIE_NAME = 'tripmap_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export function getConfiguredAccessCode(): string {
  return String(process.env.APP_ACCESS_CODE || '').trim();
}

export function isAuthRequired(): boolean {
  return Boolean(getConfiguredAccessCode());
}

export function isAllowUnauthenticated(): boolean {
  return String(process.env.ALLOW_UNAUTHENTICATED || '').trim().toLowerCase() === 'true';
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

/**
 * In production / Vercel deployments, APP_ACCESS_CODE must be configured unless
 * ALLOW_UNAUTHENTICATED=true is explicitly set.
 */
export function isAuthMisconfigured(): boolean {
  if (isAuthRequired() || isAllowUnauthenticated()) return false;
  return isProductionRuntime();
}

function getSigningKey(accessCode: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`tripmap-session-v1:${accessCode}`)
    .digest();
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAccessCode(candidate: string): boolean {
  if (isAuthMisconfigured()) return false;
  const expected = getConfiguredAccessCode();
  if (!expected) return true;
  return timingSafeEqualStr(String(candidate || '').trim(), expected);
}

function createSessionToken(accessCode: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = String(exp);
  const sig = crypto
    .createHmac('sha256', getSigningKey(accessCode))
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string, accessCode: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const exp = Number(payload);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey(accessCode))
    .update(payload)
    .digest('base64url');
  return timingSafeEqualStr(sig, expectedSig);
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function isRequestAuthorized(req: IncomingMessage): boolean {
  if (isAuthMisconfigured()) return false;
  const accessCode = getConfiguredAccessCode();
  if (!accessCode) return true;
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return false;
  return verifySessionToken(token, accessCode);
}

function isHttpsRequest(req: IncomingMessage): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (xfProto === 'https') return true;
  return Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
}

export function setSessionCookie(req: IncomingMessage, res: ServerResponse): void {
  const accessCode = getConfiguredAccessCode();
  if (!accessCode) return;
  const token = createSessionToken(accessCode);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: IncomingMessage, res: ServerResponse): void {
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

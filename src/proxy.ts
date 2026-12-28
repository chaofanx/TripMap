import { type NextRequest, NextResponse } from 'next/server';

const BLOCKED_BOT_RE =
  /(?:[Cc]laude(?:[Bb]ot|-[Ww]eb|-[Uu]ser|-[Ss]earch[Bb]ot|-[Cc]ode)|[Aa]nthropic-[Aa][Ii])/;

function resolveExpectedOrigin(req: NextRequest): string | null {
  const configured = process.env.BETTER_AUTH_URL || process.env.APP_ORIGIN;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      return null;
    }
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  if (process.env.NODE_ENV === 'production') return null;
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!host) return null;
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'http';
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname !== '/robots.txt') {
    const ua = req.headers.get('user-agent') || '';
    if (BLOCKED_BOT_RE.test(ua)) {
      return new NextResponse('Forbidden', { status: 403 });
    }
  }

  if (pathname.startsWith('/api/') && req.method !== 'GET' && req.method !== 'HEAD') {
    const reqOrigin = req.headers.get('origin');
    if (reqOrigin) {
      const expected = resolveExpectedOrigin(req);
      if (expected && reqOrigin !== expected) {
        return NextResponse.json(
          { ok: false, error: '请求来源不匹配', message: '请求来源不匹配' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico|tripmap\\.svg|apple-touch-icon\\.png|icon-.*\\.png).*)'],
};

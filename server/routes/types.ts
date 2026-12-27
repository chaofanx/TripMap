import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthenticatedContext } from '../auth.js';

export interface RouteContext {
  startedAt: number;
  req: IncomingMessage;
  res: ServerResponse;
  pathname: string;
  parsedUrl: URL;
  currentUser: AuthenticatedContext['user'];
  isAdmin: boolean;
}

export interface RouteDefinition {
  method: string;
  path: string;
  handle: (ctx: RouteContext) => void | Promise<void>;
}

// Leave 20s of the 120s Vercel budget for startup, teardown and network overhead.
export function modelTimeoutMs(startedAt: number) {
  return process.env.VERCEL ? Math.max(1, 100_000 - (Date.now() - startedAt)) : 240_000;
}

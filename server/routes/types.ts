import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthenticatedContext } from '../auth.js';

export interface RouteContext {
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

/** Runs the matching route for this request; returns false when no route matched. */
export async function dispatchRoutes(
  routes: RouteDefinition[],
  ctx: RouteContext
): Promise<boolean> {
  const route = routes.find((r) => r.path === ctx.pathname && r.method === ctx.req.method);
  if (!route) return false;
  await route.handle(ctx);
  return true;
}

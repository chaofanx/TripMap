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

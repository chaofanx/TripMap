import { finished } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleTripMapRequest } from '../server/apiHandler.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const handled = await handleTripMapRequest(req, res);
  if (handled && !res.writableFinished && !res.destroyed) await finished(res);
  if (!handled) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Not found' }));
  }
}

import type { Plugin } from 'vite';
import { handleTripMapRequest } from './apiHandler.js';

export function tripMapApiPlugin(): Plugin {
  return {
    name: 'tripmap-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleTripMapRequest(req, res);
        if (!handled) {
          next();
        }
      });
    },
  };
}

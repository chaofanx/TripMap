import path from 'node:path';
import type { Plugin } from 'vite';
import { handleTripMapRequest } from './apiHandler.js';

export function tripMapApiPlugin(): Plugin {
  const dataDir = path.resolve(process.cwd(), 'data');

  return {
    name: 'tripmap-api',
    configureServer(server) {
      server.watcher.unwatch([
        dataDir,
        path.join(dataDir, '**'),
        dataDir.replace(/\\/g, '/') + '/**',
      ]);

      server.middlewares.use(async (req, res, next) => {
        const handled = await handleTripMapRequest(req, res);
        if (!handled) {
          next();
        }
      });
    },
  };
}

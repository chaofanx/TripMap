import type { Plugin } from 'vite';

export function tripMapApiPlugin(): Plugin {
  return {
    name: 'tripmap-api',
    async configureServer(server) {
      // Prisma sets globalThis.__dirname, which breaks PWA plugin initialization during builds.
      const { handleTripMapRequest } = await import('./apiHandler.js');
      server.middlewares.use(async (req, res, next) => {
        const handled = await handleTripMapRequest(req, res);
        if (!handled) {
          next();
        }
      });
    },
  };
}

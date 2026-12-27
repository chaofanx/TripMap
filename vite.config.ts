import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { tripMapApiPlugin } from './server/apiPlugin.ts';

export default defineConfig(({ mode }) => {
  // Load .env / .env.local into process.env so local dev middleware uses Prisma Postgres directly
  const env = loadEnv(mode, process.cwd(), '');
  for (const [key, val] of Object.entries(env)) {
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }

  return {
    plugins: [
      react(), tailwindcss(), tripMapApiPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: false,
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/uploads\//],
          runtimeCaching: [
            {
              urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/uploads/'),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'tripmap-vouchers-v2',
                expiration: { maxEntries: 150, maxAgeSeconds: 24 * 60 * 60 },
                cacheableResponse: { statuses: [200] },
                plugins: [{
                  fetchDidSucceed: async ({ request, response }) => {
                    if ([401, 403, 404].includes(response.status)) {
                      const cache = await caches.open('tripmap-vouchers-v2');
                      await cache.delete(request);
                    }
                    return response;
                  },
                }],
              },
            },
            {
              urlPattern: /^https:\/\/[^/]*\.(?:autonavi|amap)\.com\//i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'tripmap-map-tiles',
                expiration: { maxEntries: 400, maxAgeSeconds: 14 * 24 * 60 * 60 },
              },
            },
          ],
        },
      }),
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-heroui',
                test: /node_modules[\\/](@heroui|@react-aria|@react-stately|react-aria|react-aria-components|react-stately|tailwind-variants|@internationalized)[\\/]/,
                priority: 15,
              },
            ],
          },
        },
      },
    },
    server: {
      port: 5173,
      host: '127.0.0.1',
      watch: {
        ignored: ['**/*.tsbuildinfo'],
      },
    },
  };
});

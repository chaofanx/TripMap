import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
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
    plugins: [react(), tailwindcss(), tripMapApiPlugin()],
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

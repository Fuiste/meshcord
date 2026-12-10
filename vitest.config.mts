import { resolve } from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  test: {
    maxWorkers: process.env.VITEST_MAX_WORKERS ? Number(process.env.VITEST_MAX_WORKERS) : undefined,
    projects: [
      {
        extends: true,
        test: {
          name: 'station',
          environment: 'node',
          // Profile imports and migrations exercise real SQLite files and OS permissions.
          testTimeout: 15_000,
          include: ['src/{main,shared,architecture}/**/*.test.ts', 'scripts/*.test.mjs'],
        },
      },
      {
        extends: true,
        test: {
          name: 'desktop',
          environment: 'jsdom',
          setupFiles: ['./src/renderer/vitest.setup.ts'],
          include: ['src/renderer/**/*.test.{ts,tsx}'],
        },
      },
    ],
  },
});

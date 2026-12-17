import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@anodos/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@anodos/design-tokens': path.resolve(__dirname, 'packages/design-tokens/src/index.ts'),
      '@anodos/validation': path.resolve(__dirname, 'packages/validation/src/index.ts'),
      '@anodos/codeforces': path.resolve(__dirname, 'packages/codeforces/src/index.ts'),
      '@anodos/analytics': path.resolve(__dirname, 'packages/analytics/src/index.ts'),
      '@anodos/training': path.resolve(__dirname, 'packages/training/src/index.ts'),
      '@anodos/arena': path.resolve(__dirname, 'packages/arena/src/index.ts'),
      '@anodos/local-core': path.resolve(__dirname, 'packages/local-core/src/index.ts'),
      '@anodos/ml': path.resolve(__dirname, 'packages/ml/src/index.ts'),
      '@anodos/contest-intel': path.resolve(__dirname, 'packages/contest-intel/src/index.ts'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: [
      'packages/**/*.test.ts',
      'apps/api/**/*.test.ts',
      'apps/mobile/src/**/*.test.ts',
      'tests/integration/**/*.test.ts',
    ],
    testTimeout: 15000,
  },
});

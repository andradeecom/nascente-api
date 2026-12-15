import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globalSetup: './test/database.setup.ts',
    setupFiles: ['./test/local-env.ts'],
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
  },
});

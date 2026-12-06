import { defineConfig } from 'vitest/config';

// One test run for the whole workspace. Only logic that needs no screen is tested here.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
  },
});

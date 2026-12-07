import { defineConfig } from 'vitest/config';

// One test run for the whole workspace. Only logic that needs no screen is tested here.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    // Long simulated runs take a few seconds alone and several times that when every file runs at
    // once on a busy or small machine (a CI runner has two cores). Speed is not what they check.
    testTimeout: 30_000,
  },
});

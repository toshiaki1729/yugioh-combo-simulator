import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/rules/*.emulator.ts'],
    environment: 'node',
    testTimeout: 60000,
    hookTimeout: 30000,
  },
});

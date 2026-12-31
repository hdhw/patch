import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['{apps,packages,tools,services}/**/test/**/*.test.ts'], globalSetup: ['./vitest.setup.ts'], testTimeout: 20_000, hookTimeout: 60_000 },
});

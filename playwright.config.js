import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './test',
  timeout: 300000,  // 5 minutter per test (komprimering kan tage tid)
  retries: 0,
  use: {
    baseURL: 'http://localhost:8000',
    headless: true,
  },
  reporter: [['list']],
});

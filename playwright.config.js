const { defineConfig, devices } = require('@playwright/test');
const path = require('node:path');
const dotenv = require('dotenv');

const envFile = path.resolve(__dirname, '.env');
dotenv.config({ path: envFile });

const baseURL = process.env.BEECEPTER_BASE_URL || 'https://app.beeceptor.com';
const headless = process.env.PW_HEADLESS !== 'false';
const ci = Boolean(process.env.CI);

module.exports = defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 2 : 1,
  workers: ci ? 1 : undefined,
  reporter: [
    ['html', { open: 'never', outputFolder: 'reports/html' }],
    ['list'],
  ],
  outputDir: 'reports/test-artifacts',
  use: {
    baseURL,
    headless,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15000,
    navigationTimeout: 30000,
    ignoreHTTPSErrors: false,
  },
  timeout: 120_000,
  expect: {
    timeout: 10000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});

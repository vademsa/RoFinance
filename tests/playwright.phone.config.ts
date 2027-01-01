import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/** The real phone bundle in a phone-sized browser. Build it first with `npm run build:mobile`. */
export default defineConfig({
  testDir: './phone',
  outputDir: process.env.PHONE_RESULTS || './artifacts/phone-results',
  timeout: 90000,
  expect: { timeout: 15000 },
  fullyParallel: true,
  workers: 3,
  use: {
    baseURL: 'http://127.0.0.1:5181', timezoneId: 'Asia/Ho_Chi_Minh', reducedMotion: 'reduce', screenshot: 'only-on-failure',
    viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, colorScheme: 'light',
    // The phone's web view calls the server from another origin; every such request is answered by the test.
    launchOptions: { args: ['--disable-web-security'] },
  },
  webServer: {
    cwd: fileURLToPath(new URL('../RoFinance-Mobile/', import.meta.url)),
    command: `npx vite preview --outDir ${process.env.PHONE_BUILD || 'dist'} --host 127.0.0.1 --port 5181 --strictPort`,
    url: 'http://127.0.0.1:5181',
    reuseExistingServer: false,
  },
});

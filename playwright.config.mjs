import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './test/browser', timeout: 30000, workers: 1,
  reporter: [['list']],
  use: { baseURL: 'https://localhost:8443', ignoreHTTPSErrors: true, trace: 'off', screenshot: 'off', video: 'off' },
  webServer: { command: 'node --env-file=.env src/server.mjs', url: 'https://localhost:8443/health',
    ignoreHTTPSErrors: true, reuseExistingServer: false, timeout: 10000, stdout: 'ignore', stderr: 'pipe' }
});

import { defineConfig } from '@playwright/test';
import base from './team-targets.playwright.config';
const server = base.webServer;
if (!server || Array.isArray(server)) throw new Error('Expected isolated test server');
export default defineConfig({ ...base, testMatch: /daily-hero\.ui\.spec\.ts$/, use: { ...base.use, video: 'on' },
  webServer: [
    { command: 'node tests/e2e/hero-upstream.mjs', url: 'http://127.0.0.1:54340', reuseExistingServer: false },
    { ...server, env: { ...server.env, DAILY_HERO_SCHEDULER: 'false', SALES_ARENA_EVENT_BUS: 'postgres', NODE_OPTIONS: '--require ./tests/e2e/night-clock.cjs', SALES_ARENA_TIMEZONE: 'America/New_York', SALES_ARENA_API_URL: 'http://127.0.0.1:54340', SALES_ARENA_API_TOKEN: 'isolated-test-fixture' } },
  ],
});

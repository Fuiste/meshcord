import { defineConfig } from '@playwright/test';

const isCi = !!process.env.CI;

// These suites exercise protocol selection, cross-protocol navigation or upgrades in Cascadia.
export const cascadiaReferenceSpecs = [
  '**/first-run-wizard.spec.ts',
  '**/meshtastic-chat.spec.ts',
  '**/protocol-switch.spec.ts',
  '**/panelMatrix.spec.ts',
  '**/packaged-artifact.spec.ts',
  '**/radio-chat-legacy.spec.ts',
];
export default defineConfig({
  testDir: 'e2e',
  testIgnore: cascadiaReferenceSpecs,
  fullyParallel: false,
  workers: 1,
  retries: isCi ? 2 : 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  forbidOnly: isCi,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    trace: 'retain-on-failure',
  },
});

import path from 'node:path';

import { defineConfig } from '@playwright/test';

import shipping, { cascadiaReferenceSpecs } from './playwright.config';

const referenceRoot = process.env.MESH_CASCADIA_REFERENCE_ROOT;
if (!referenceRoot)
  throw new Error(
    'set MESH_CASCADIA_REFERENCE_ROOT to the built Cascadia checkout to run its reference suites',
  );
process.env.MESH_E2E_USE_CASCADIA_REFERENCE = '1';
export default defineConfig({
  ...shipping,
  testDir: path.resolve('e2e'),
  testIgnore: [],
  testMatch: cascadiaReferenceSpecs,
  outputDir: 'test-results/cascadia',
});

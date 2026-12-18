import { describe, expect, test } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { shouldSkip } = require('../../scripts/ensure-playwright-browser.js');

// Any non-empty CI value skipped the browser download, so CI=false (a value
// people set to say "not CI") skipped it too, and the e2e lane then had no browser.
describe('postinstall browser download gate', () => {
  test('a plain local install downloads the browser', () => {
    expect(shouldSkip({})).toBe(false);
    expect(shouldSkip({ CI: '' })).toBe(false);
  });

  test('CI=false and CI=0 mean "not CI"', () => {
    expect(shouldSkip({ CI: 'false' })).toBe(false);
    expect(shouldSkip({ CI: 'FALSE' })).toBe(false);
    expect(shouldSkip({ CI: '0' })).toBe(false);
  });

  test('CI and the explicit opt-out still skip', () => {
    expect(shouldSkip({ CI: 'true' })).toBe(true);
    expect(shouldSkip({ CI: '1' })).toBe(true);
    expect(shouldSkip({ CI: 'woodpecker' })).toBe(true);
    expect(shouldSkip({ PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' })).toBe(true);
  });

  test('requiring the module does not run the install', () => {
    expect(typeof shouldSkip).toBe('function');
  });
});

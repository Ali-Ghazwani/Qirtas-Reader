import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { readFileSync } from 'fs';

// __dirname is not defined in an ES module.
const __dirname = dirname(fileURLToPath(import.meta.url));
const coverageThresholds = JSON.parse(
  readFileSync(resolve(__dirname, 'config/coverage-thresholds.json'), 'utf8'),
);

export default defineConfig({
  test: {
    name: 'node',
    environment: 'node',
    globals: true,
    include: ['tests/unit/**/*.test.js'],
    // A test that asserts nothing fails instead of passing silently.
    expect: { requireAssertions: true },
    // tests/helpers/timing.js collects garbage before each timed run, so one run's garbage is
    // not paid for inside the next measurement.
    execArgv: ['--expose-gc'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      reportsDirectory: './coverage/node',
      // Measure PRODUCT code only — never test files or test-support helpers
      // (e.g. tests/helpers/main-harness.js), whose unused mock closures would
      // otherwise drag the function/line totals below the gate.
      include: ['src/**/*.js'],
      // src/renderer/app.js + theme-boot.js are the renderer ENTRY/glue (DOM wiring, DI
      // seams) kept out of index.html for the strict CSP. They are exercised by the
      // Playwright e2e suite, not unit tests — the PURE logic they import (i18n/theme/state/markdown/bidi/…) stays fully
      // unit-covered. Excluding them keeps the gate measuring unit-testable product code.
      exclude: ['src/renderer/app.js', 'src/renderer/theme-boot.js', 'src/renderer/trusted-types-boot.js', 'src/renderer/editor/codemirror-adapter.js'],
      // Coverage gate: SAFE thresholds set BELOW the measured coverage, so the gate
      // enforces a regression floor without false-failing on normal runs.
      thresholds: coverageThresholds.unit,
    },
  },
  resolve: {
    alias: {
      electron: resolve(__dirname, 'tests/__mocks__/electron.cjs'),
    },
  },
});

#!/usr/bin/env node
'use strict';
/**
 * The `postinstall` step: download the Chromium the browser tests use. It is skipped when
 * PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 or CI is set (CI installs the browser in its own job);
 * `npm run browser:install` fetches it by hand.
 *
 * Only the pinned local devDependency's own CLI is executed — never `npx`, which would
 * resolve the latest playwright from the registry and run it inside a package lifecycle
 * hook. An install without devDependencies skips.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** CI=false or CI=0 is someone saying "not CI", so only those and an unset CI download. */
function shouldSkip(env) {
  if (env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD === '1') return true;
  return Boolean(env.CI) && !/^(?:false|0)$/i.test(env.CI);
}

function main() {
  if (shouldSkip(process.env)) return 0;
  const localCli = path.join(__dirname, '..', 'node_modules', 'playwright', 'cli.js');
  if (!fs.existsSync(localCli)) return 0;
  const result = spawnSync(process.execPath, [localCli, 'install', 'chromium'], {
    stdio: 'inherit',
  });
  return result.status == null ? 1 : result.status;
}

if (require.main === module) process.exit(main());

module.exports = { shouldSkip };

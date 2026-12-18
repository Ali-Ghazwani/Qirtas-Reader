/**
 * e2e-assertions.test.js — a Playwright web-first assertion (`toHaveClass`, `toBeEmpty`,
 * …) returns a promise. Written without `await`, or with the `await` on the Locator instead
 * of on the assertion (`expect(await page.locator(x)).not.toHaveClass(…)`), the promise is
 * dropped and the test passes whatever the page shows. The lint config has no Playwright
 * plugin, so this scan of the spec sources is the guard.
 */
import { describe, test, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

const ROOT = join(__dirname, '..', '..');
const E2E = join(ROOT, 'tests', 'e2e');

const WEB_FIRST = 'toBeAttached|toBeChecked|toBeDisabled|toBeEditable|toBeEmpty|toBeEnabled|toBeFocused|toBeHidden|toBeInViewport|toBeVisible|toContainText|toHaveAccessibleName|toHaveAttribute|toHaveClass|toHaveCount|toHaveCSS|toHaveId|toHaveJSProperty|toHaveText|toHaveTitle|toHaveURL|toHaveValue|toHaveValues|toHaveScreenshot|toHaveRole|toHaveAccessibleDescription|toHaveAccessibleErrorMessage|toContainClass|toMatchAriaSnapshot|toPass';
// expect(await <x>.locator(…)[.first()/.last()/.nth(n)/.locator(…)]) — the argument ENDS at a
// Locator, so the await resolved nothing; `expect(await x.locator(…).count())` is a value and fine.
const CALL = String.raw`\((?:[^()]|\([^()]*\))*\)`;
const AWAITED_LOCATOR = new RegExp(String.raw`expect\(\s*await\s+[\w$.]+\.(?:locator|getBy\w+)${CALL}(?:\.(?:first|last|nth|locator|filter|getBy\w+)${CALL})*\s*\)\.`);
// A statement that starts with expect(…).[not.]<web-first>( — nothing awaits it. Same for
// expect.poll(…) and expect(…).resolves/.rejects, which are async whatever the matcher.
// The scan is line-based: an expect split over several lines is not seen.
const UNAWAITED_WEB_FIRST = new RegExp(`^\\s*expect(?:\\.soft)?\\(.*\\)\\.(?:not\\.)?(?:${WEB_FIRST})\\(`);
const UNAWAITED_ASYNC = /^\s*expect(?:\.poll\(|(?:\.soft)?\(.*\)\.(?:resolves|rejects)\.)/;

function specFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return specFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

function findings(source) {
  return source.split('\n').flatMap((line, i) => (
    AWAITED_LOCATOR.test(line) || UNAWAITED_WEB_FIRST.test(line) || UNAWAITED_ASYNC.test(line) ? [`${i + 1}: ${line.trim()}`] : []
  ));
}

describe('Playwright web-first assertions are awaited', () => {
  test('the scan catches both dropped-promise shapes and passes the awaited ones', () => {
    expect(findings("    expect(await page.locator('#x')).not.toHaveClass(/open/);")).toHaveLength(1);
    expect(findings("    expect(await row.getByRole('button')).toBeVisible();")).toHaveLength(1);
    expect(findings("    expect(page.locator('#x')).toBeVisible();")).toHaveLength(1);
    expect(findings("    await expect(page.locator('#x')).not.toHaveClass(/open/);")).toEqual([]);
    expect(findings('    expect(await page.evaluate(() => 1)).toBe(1);')).toEqual([]);
    expect(findings("    expect(await row.locator('.n').textContent()).toBe('a');")).toEqual([]);
    expect(findings("    expect(await page.locator('.tree-file').count()).toBe(2);")).toEqual([]);
    expect(findings("    expect(await page.locator('.a', { hasText: 'b' }).first()).toBeVisible();")).toHaveLength(1);
    expect(findings("    expect(page.locator('#x')).toHaveRole('button');")).toHaveLength(1);
    expect(findings('    expect.poll(() => n()).toBe(2);')).toHaveLength(1);
    expect(findings('    expect(p).resolves.toBe(2);')).toHaveLength(1);
    expect(findings('    await expect.poll(() => n()).toBe(2);')).toEqual([]);
    expect(findings('    await expect(p).rejects.toThrow();')).toEqual([]);
  });

  test('no spec under tests/e2e drops a web-first assertion', () => {
    const files = specFiles(E2E);
    expect(files.length).toBeGreaterThan(50);
    const bad = files.flatMap((file) => findings(readFileSync(file, 'utf8')).map((f) => `${relative(ROOT, file)}:${f}`));
    expect(bad).toEqual([]);
  });
});

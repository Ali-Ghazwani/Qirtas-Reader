/**
 * icon-sprite.test.js — the toolbar needs four icons: a sepia-theme sun, a pencil for edit mode, and expand/shrink for fullscreen.
 * They must come through scripts/sync-vendor.js's iconMap + `npm run vendor:sync`,
 * not a hand-pasted <symbol> — the generator rewrites the whole sprite block and a
 * hand-authored addition there would be silently overwritten on the next sync.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

// The pen is first-party artwork, so it sits in the
// hand-authored #icLocalSprite block, which the vendor sync never rewrites.
describe('the app pen (ic-qalam)', () => {
  test('is defined once, in the hand-authored sprite', () => {
    const local = /<svg[^>]*id="icLocalSprite"[^>]*>([\s\S]*?)<\/svg>/.exec(html);
    expect(local, 'icLocalSprite block').toBeTruthy();
    expect(local[1]).toMatch(/<symbol id="ic-qalam" viewBox="0 0 24 24">/);
    expect(html.match(/<symbol id="ic-qalam"/g)).toHaveLength(1);
  });

  test('is not mirrored in the Arabic layout: a pen has no reading direction', () => {
    const css = readFileSync(path.join(root, 'src', 'renderer', 'styles', 'components.css'), 'utf8');
    expect(css).not.toMatch(/ic-qalam/);
  });
});

describe('icon sprite carries the toolbar icons', () => {
  for (const id of ['ic-pencil', 'ic-expand', 'ic-shrink']) {
    test(`defines <symbol id="${id}">`, () => {
      expect(html, `missing symbol ${id}`).toMatch(new RegExp(`<symbol id="${id}"`));
    });
  }
});

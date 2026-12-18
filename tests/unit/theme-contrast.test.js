/**
 * theme-contrast.test.js — a per-theme WCAG contrast pin.
 *
 * The tokens live in CSS, so a regression is invisible to every other test (the axe scans
 * run per theme now, but they only see the surfaces a page happens to render). This file
 * parses the token VALUES out of the stylesheets and pins the ratios that matter for text
 * legibility, so darkening/lightening a token cannot silently drop below AA.
 *
 * Thresholds: body/UI text pairs need WCAG AA 4.5:1; the callout accent border/dot needs
 * the 3:1 non-text contrast floor.
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

/** WCAG 2.x relative luminance of a #rrggbb colour. */
function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/** WCAG contrast ratio between two hex colours (1..21). */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Collect `--token: #rrggbb` declarations from a CSS block (comment-stripped). */
function tokensIn(css) {
  const out = {};
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)) {
    out[name] = value.toUpperCase();
  }
  return out;
}

/** The block for one theme: `:root` for paper, `[data-theme="x"]` otherwise. */
function themeTokens(theme) {
  const base = tokensIn(read('src/renderer/styles/base.css'));
  const themes = read('src/renderer/styles/themes.css');
  const blocks = {};
  for (const [, name, body] of themes.matchAll(/\[data-theme="([\w-]+)"\]\s*\{([\s\S]*?)\n\}/g)) {
    blocks[name] = tokensIn(body);
  }
  if (theme === 'paper') return [...Object.entries(base)];
  return Object.entries({ ...base, ...blocks[theme] });
}

// [foreground, background, minimum ratio]
// `plum` and `teal` are TEXT tokens too — italic body copy / CM6 emphasis and hljs
// keyword+type+literal use --plum (components.css:1151,1349; codemirror-adapter.js:55),
// the callout-info accent uses --teal — so a dark theme must redeclare them like ink does.
// The chrome adds the desk surfaces (chrome background), the direction inks and --green, so
// sidebar/inspector/menu text, LTR/RTL link text and hljs strings are pinned too.
const PAIRS = [
  ['ink', 'paper', 4.5],
  ['ink', 'paper-deep', 4.5],
  ['ink-soft', 'paper', 4.5],
  ['ink-mute', 'paper-deep', 4.5],
  ['accent', 'paper', 4.5],
  ['gold', 'paper-deep', 4.5],
  ['plum', 'paper', 4.5],
  ['plum', 'paper-deep', 4.5],
  ['teal', 'paper', 4.5],
  ['teal', 'paper-deep', 4.5],
  ['caution', 'paper-deep', 3.0], // non-text accent floor
  ['caution', 'paper', 3.0],
  ['ink', 'desk', 4.5],
  ['ink', 'desk-3', 4.5],
  ['ink-soft', 'desk', 4.5],
  ['ink-soft', 'desk-2', 4.5],
  ['ink-mute', 'paper', 4.5],
  ['ink-mute', 'desk', 4.5],
  ['ink-mute', 'desk-2', 4.5],
  ['ltr-ink', 'paper', 4.5],
  ['ltr-ink', 'paper-deep', 4.5],
  ['ltr-ink', 'desk', 4.5],
  ['rtl-ink', 'paper', 4.5],
  ['rtl-ink', 'paper-deep', 4.5],
  ['rtl-ink', 'desk', 4.5],
  ['gold', 'paper', 4.5],
  ['accent', 'paper-deep', 4.5],
  ['green', 'paper', 4.5],
];

describe('per-theme WCAG contrast', () => {
  for (const theme of ['paper', 'ink', 'sepia', 'oasis']) {
    describe(theme, () => {
      const tokens = Object.fromEntries(themeTokens(theme));

      test('declares every pinned token', () => {
        for (const [fg, bg] of PAIRS) {
          expect(tokens[fg], `${theme} is missing --${fg}`).toMatch(/^#[0-9A-F]{6}$/);
          expect(tokens[bg], `${theme} is missing --${bg}`).toMatch(/^#[0-9A-F]{6}$/);
        }
      });

      for (const [fg, bg, min] of PAIRS) {
        test(`${fg} on ${bg} ≥ ${min}:1`, () => {
          const ratio = contrast(tokens[fg], tokens[bg]);
          expect(ratio, `${theme}: ${fg} ${tokens[fg]} on ${bg} ${tokens[bg]} = ${ratio.toFixed(2)}:1`)
            .toBeGreaterThanOrEqual(min);
        });
      }

      // The contrast math above is only meaningful if it can FAIL — pin one
      // deliberately impossible pair so a broken helper cannot pass everything silently.
      test('the ratio helper rejects an obviously failing pair', () => {
        expect(contrast('#FFFFFF', '#FFFFFE')).toBeLessThan(1.05);
      });
    });
  }

  // Sepia owns its --backdrop/--caution instead of riding :root's. Owning them
  // (even at the same value) means a future :root edit cannot silently restyle sepia.
  test('sepia declares its own --backdrop and --caution', () => {
    const sepia = Object.fromEntries(themeTokens('sepia'));
    expect(sepia['--backdrop'] ?? sepia.backdrop).toBeDefined();
    const sepiaBlock = /\[data-theme="sepia"\]\s*\{([\s\S]*?)\n\}/.exec(read('src/renderer/styles/themes.css'))[1];
    expect(sepiaBlock).toMatch(/--backdrop:\s*#[0-9A-Fa-f]{6}\s*;/);
    expect(sepiaBlock).toMatch(/--caution:\s*#[0-9A-Fa-f]{6}\s*;/);
  });
});

// The conflict banner's "Reload from disk" and "Keep <encoding>" buttons carry a fixed
// white label, so their fill must be a token that holds white text in every theme. --accent
// is a text colour: the dark themes lighten it, and white on it was 2.68:1 (ink), 1.78:1 (oasis).
describe('conflict banner primary button', () => {
  const rule = /\.conflict-banner \.cf-reload\s*\{([^}]*)\}/.exec(read('src/renderer/styles/components.css'))[1];
  const fill = /(?:^|[;\s])background:\s*var\(--([\w-]+)\)/.exec(rule)[1];
  // Throws (fails the suite) unless the label is the fixed white this test assumes.
  /(?:^|[;\s])color:\s*(#fff\b|#ffffff\b|white\b)/i.exec(rule)[1];
  for (const theme of ['paper', 'ink', 'sepia', 'oasis']) {
    test(`white on --${fill} ≥ 4.5:1 in ${theme}`, () => {
      const tokens = Object.fromEntries(themeTokens(theme));
      const ratio = contrast('#FFFFFF', tokens[fill]);
      expect(ratio, `${theme}: white on --${fill} ${tokens[fill]} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    });
  }
});

// The block-direction badge rests faded over the note. At 0.55 opacity its letter fell to
// 2.2-4.2:1 and its edge to 2.2-3.8:1. Faded or not, the letter is text (4.5:1) and the edge
// is a control's boundary (3:1). The code badge is a disabled control and is exempt.
describe('block-direction badge at rest', () => {
  const css = read('src/renderer/styles/components.css');
  const ruleOf = (selector) => {
    const escaped = selector.replace(/[.[\]"=]/g, (c) => `\\${c}`);
    return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)[1];
  };
  const opacity = Number(/(?:^|[;\s])opacity:\s*([\d.]+)/.exec(ruleOf('.dir-badge[data-tip]'))[1]);
  const fillOf = (selector) => /(?:^|[;\s])background:\s*var\(--([\w-]+)\)/.exec(ruleOf(selector))[1];
  const pinnedLtr = fillOf('.dir-badge.pinned');
  const pinnedRtl = fillOf('.dir-badge.pinned.is-rtl');
  /** `fg` drawn at `alpha` over `bg`, as #rrggbb. */
  const over = (fg, bg, alpha) => '#' + [1, 3, 5].map((i) => {
    const v = Math.round(alpha * parseInt(fg.slice(i, i + 2), 16) + (1 - alpha) * parseInt(bg.slice(i, i + 2), 16));
    return v.toString(16).padStart(2, '0');
  }).join('').toUpperCase();
  for (const theme of ['paper', 'ink', 'sepia', 'oasis']) {
    const tk = Object.fromEntries(themeTokens(theme));
    // [state, letter, face, edge]; the badge sits on the note's paper.
    const states = [
      ['LTR auto', tk['ltr-ink'], tk.paper, tk.ltr],
      ['RTL auto', tk['rtl-ink'], tk.paper, tk.rtl],
      ['LTR pinned', tk.paper, tk[pinnedLtr], tk[pinnedLtr]],
      ['RTL pinned', tk.paper, tk[pinnedRtl], tk[pinnedRtl]],
    ];
    for (const [state, letter, face, edge] of states) {
      test(`${theme}: ${state} letter ≥ 4.5:1 and edge ≥ 3:1 at the resting opacity`, () => {
        const glyph = contrast(over(letter, tk.paper, opacity), over(face, tk.paper, opacity));
        const boundary = contrast(over(edge, tk.paper, opacity), tk.paper);
        expect(glyph, `${theme} ${state} letter ${glyph.toFixed(2)}:1 at ${opacity}`).toBeGreaterThanOrEqual(4.5);
        expect(boundary, `${theme} ${state} edge ${boundary.toFixed(2)}:1 at ${opacity}`).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

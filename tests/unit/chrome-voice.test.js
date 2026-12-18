/**
 * chrome-voice.test.js — the "one chrome voice" rule: Inter for
 * chrome labels, mono reserved for keys and code. The first pass applied it to 2 of
 * the 14 selectors it covers; this pins the rest.
 *
 * Runs in Node: reads components.css as text and checks the consolidated rule exists
 * with its full selector list and declarations, and that the four individually-tuned
 * selectors (.pi-meta, .prop-key, .read-time, .tag) match too.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const components = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'renderer', 'styles', 'components.css'),
  'utf8',
);

// The radius SCALE lives in base.css :root.
const base = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'renderer', 'styles', 'base.css'),
  'utf8',
);

/** Body of the first rule whose selector list is exactly `selector` (after trimming). */
function ruleBody(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/,\s*/g, '\\s*,\\s*');
  const m = new RegExp(`(^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  return m ? m[2] : null;
}

describe('the shared "one chrome voice" rule', () => {
  const SHARED_SELECTOR = '.insp-title, .recent-label, .pal-section-label,\n.set-group-label, .table-controls .tc-label, .about-version';

  test('exists with the design\'s exact selector list', () => {
    const body = ruleBody(components, SHARED_SELECTOR);
    expect(body, 'the consolidated rule (or its selector list) is missing').not.toBeNull();
  });

  test('declares JetBrains Mono caps: weight 500, letter-spacing 0.12em', () => {
    const body = ruleBody(components, SHARED_SELECTOR) || '';
    expect(body).toMatch(/font-family:\s*var\(--mono\)/);
    expect(body).toMatch(/font-weight:\s*500/);
    expect(body).toMatch(/letter-spacing:\s*0\.12em/);
  });

  test('Arabic labels switch to the Arabic face with no tracking and no caps', () => {
    expect(components).toMatch(/html\[lang="ar"\] :is\(\.insp-title[^{]*\)\s*\{\s*font-family:\s*var\(--arabic\);[^}]*letter-spacing:\s*0;[^}]*text-transform:\s*none/);
  });

  test('.insp-section h4 is a serif italic section heading', () => {
    const body = ruleBody(components, '.insp-section h4') || '';
    expect(body).toMatch(/font:\s*italic\s+700\s+1\.02rem\/1\.2\s+var\(--serif\)/);
  });

  // None of the 8 declares its own font-family/letter-spacing/font-weight —
  // those come from the shared rule. A stray mono declaration on any of them
  // would win by source order (same specificity) and silently defeat the shared rule.
  for (const selector of ['.insp-title', '.recent-label', '.set-group-label', '.about-version']) {
    test(`${selector} declares no font-family/letter-spacing of its own`, () => {
      const body = ruleBody(components, selector) || '';
      expect(body, `${selector} still sets its own font-family`).not.toMatch(/font-family:/);
      expect(body, `${selector} still sets its own letter-spacing`).not.toMatch(/letter-spacing:/);
    });
  }

  // These use --sans; a letter-spacing of their own (0.12em / 0.08em) would beat the
  // design's shared 0.09em.
  test('.pal-section-label sets no letter-spacing of its own', () => {
    const body = ruleBody(components, '.pal-section-label') || '';
    expect(body, '.pal-section-label still sets its own letter-spacing').not.toMatch(/letter-spacing:/);
  });

  test('.dd-section-label is the menu label: JetBrains Mono caps, weight 500, 0.12em', () => {
    const body = ruleBody(components, '.dd-section-label') || '';
    expect(body).toMatch(/font:\s*500\s+0\.6875rem\/1\.2\s+var\(--mono\)/);
    expect(body).toMatch(/letter-spacing:\s*0\.12em/);
    expect(body).toMatch(/text-transform:\s*uppercase/);
  });

  test('.table-controls .tc-label sets no letter-spacing of its own', () => {
    const body = ruleBody(components, '.table-controls .tc-label') || '';
    expect(body, '.tc-label still sets its own letter-spacing').not.toMatch(/letter-spacing:/);
  });
});

describe('the four individually-tuned chrome-voice selectors', () => {
  test('.pi-meta: JetBrains Mono caps, weight 500, letter-spacing 0.06em', () => {
    const body = ruleBody(components, '.pi-meta') || '';
    expect(body).toMatch(/font:\s*500\s+0\.6875rem\/1\s+var\(--mono\)/);
    expect(body).toMatch(/letter-spacing:\s*0\.06em/);
  });

  test('.prop-key: serif italic with a dotted leader', () => {
    const body = ruleBody(components, '.prop-key') || '';
    expect(body).toMatch(/font:\s*italic\s+400\s+0\.86rem\/1\.3\s+var\(--serif\)/);
    expect(components).toMatch(/\.prop-key::after\s*\{[^}]*border-bottom:\s*1px dotted/);
  });

  test('.read-time: Inter 600, letter-spacing 0.08em (was mono, 0.1em)', () => {
    const body = ruleBody(components, '.read-time') || '';
    expect(body).toMatch(/font-family:\s*var\(--sans\)/);
    expect(body).toMatch(/font-weight:\s*600/);
    expect(body).toMatch(/letter-spacing:\s*0\.08em/);
  });

  // Font-size is deliberately NOT changed to the design's 0.75rem: ui-regressions.spec.js's
  // AC4 acceptance criterion (Issues #4/#9) requires every side-panel label to stay >= 13px
  // for readability, and that pre-existing app requirement overrides the design's literal
  // value. Only the family (mono -> Inter) changed here.
  test('.tag: a serif italic cloud whose smallest tag is still 0.8125rem (13px) — the readability floor', () => {
    const body = ruleBody(components, '.tag') || '';
    expect(body).toMatch(/font-family:\s*var\(--serif\)/);
    expect(body).toMatch(/font-style:\s*italic/);
    expect(body).toMatch(/font-size:\s*calc\(0\.8125rem\s*\+\s*var\(--s\)\s*\*\s*0\.55rem\)/);
  });
});

describe('the remaining three radii', () => {
  // These are TOKENS now. Each test pins the token usage AND the token's declared
  // value, so a change to either the rule or the scale still fails here.
  const radiusToken = (name) => {
    const root = ruleBody(base, ':root') || '';
    const m = root.match(new RegExp('--' + name + ':\\s*(\\d+px)'));
    return m && m[1];
  };

  test('.modal-close: the medium radius token (9px, not 8px)', () => {
    const body = ruleBody(components, '.modal-close') || '';
    expect(body).toMatch(/border-radius:\s*var\(--r-md\)/);
    expect(radiusToken('r-md')).toBe('9px');
  });

  test('.shortcut-keys .kbd: the small radius token (6px)', () => {
    const body = ruleBody(components, '.shortcut-keys .kbd') || '';
    expect(body).toMatch(/border-radius:\s*var\(--r-sm\)/);
    expect(radiusToken('r-sm')).toBe('6px');
  });

  test('.set-desc .kbd: the small radius token (6px)', () => {
    const body = ruleBody(components, '.set-desc .kbd') || '';
    expect(body).toMatch(/border-radius:\s*var\(--r-sm\)/);
    expect(radiusToken('r-sm')).toBe('6px');
  });
});

describe('unchanged reference points (already matched the design before this fix)', () => {
  test('.sb-tab is a serif tab: italic when idle, upright and bold when active (not part of the shared rule)', () => {
    const body = ruleBody(components, '.sb-tab') || '';
    expect(body).toMatch(/font-family:\s*var\(--serif\)/);
    expect(body).toMatch(/font-style:\s*italic/);
    const active = ruleBody(components, '.sb-tab.active') || '';
    expect(active).toMatch(/font-style:\s*normal/);
    expect(active).toMatch(/font-weight:\s*700/);
  });

  test('.editor .doc-meta keeps its own Inter 600 / 0.12em (not part of the shared rule)', () => {
    const body = ruleBody(components, '.editor .doc-meta') || '';
    expect(body).toMatch(/font-family:\s*var\(--sans\)/);
    expect(body).toMatch(/letter-spacing:\s*0\.12em/);
  });
});
